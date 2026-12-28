//! CMTrace Turbo desktop shell.
//!
//! Embeds the web UI, extracts it to a per-user cache folder, starts the local
//! HTTP server on a stable port and shows it in a native WebView2 window.
//! The window remembers its position, size and maximized state between launches.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod server;

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use include_dir::{include_dir, Dir};
use serde_json::{json, Value};
use tauri::{Manager, WindowEvent};

static INDEX_HTML: &[u8] = include_bytes!("../../index.html");
static CSS: Dir = include_dir!("$CARGO_MANIFEST_DIR/../css");
static JS: Dir = include_dir!("$CARGO_MANIFEST_DIR/../js");
static DATA: Dir = include_dir!("$CARGO_MANIFEST_DIR/../data");
static FONTS: Dir = include_dir!("$CARGO_MANIFEST_DIR/../assets/fonts");
static SAMPLES: Dir = include_dir!("$CARGO_MANIFEST_DIR/../samples");

/// Write every embedded file to `dest`, replacing files whose content differs.
fn extract(dir: &Dir, dest: &Path) {
    for file in dir.files() {
        let target = dest.join(file.path());
        if let Some(parent) = target.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let contents = file.contents();
        if fs::read(&target).map(|existing| existing == contents).unwrap_or(false) {
            continue;
        }
        let _ = fs::write(&target, contents);
    }
}

fn write_file(target: &Path, contents: &[u8]) {
    if let Some(parent) = target.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if fs::read(target).map(|existing| existing == contents).unwrap_or(false) {
        return;
    }
    let _ = fs::write(target, contents);
}

/// Extract the embedded web app (and samples) into a per-user cache folder and return it.
fn ensure_web_root() -> PathBuf {
    let base = env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| env::temp_dir());
    let root = base.join("CMTraceTurbo").join("web").join(server::VERSION);
    let _ = fs::create_dir_all(&root);
    write_file(&root.join("index.html"), INDEX_HTML);
    extract(&CSS, &root.join("css"));
    extract(&JS, &root.join("js"));
    extract(&DATA, &root.join("data"));
    extract(&FONTS, &root.join("assets").join("fonts"));
    extract(&SAMPLES, &root.join("samples"));
    root
}

/// Percent-encode a file path for use as a query value.
fn percent_encode(value: &str) -> String {
    let mut out = String::with_capacity(value.len() * 3);
    for b in value.bytes() {
        let keep = b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~' | b'/' | b':' | b'\\');
        if keep {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

// --------------------------------------------------------------------------- window state

const DEFAULT_SIZE: (f64, f64) = (1280.0, 820.0);
const MIN_SIZE: (f64, f64) = (760.0, 480.0);

/// Last window geometry in physical pixels, as reported by the window manager.
#[derive(Clone, Copy)]
struct WindowState {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

fn window_state_file(app: &tauri::App) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join("window-state.json"))
}

fn load_window_state(file: &Path) -> Option<WindowState> {
    let value: Value = serde_json::from_str(&fs::read_to_string(file).ok()?).ok()?;
    let state = WindowState {
        x: value.get("x")?.as_i64()? as i32,
        y: value.get("y")?.as_i64()? as i32,
        width: value.get("width")?.as_u64()? as u32,
        height: value.get("height")?.as_u64()? as u32,
        maximized: value.get("maximized").and_then(Value::as_bool).unwrap_or(false),
    };
    if state.width < 400 || state.height < 300 {
        return None; // nonsense values - fall back to the default size
    }
    Some(state)
}

fn save_window_state(file: &Path, state: &WindowState) {
    let payload = json!({
        "x": state.x,
        "y": state.y,
        "width": state.width,
        "height": state.height,
        "maximized": state.maximized,
    });
    if let Some(parent) = file.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = fs::write(file, payload.to_string());
}

fn snapshot_window(window: &tauri::WebviewWindow) -> Option<WindowState> {
    let position = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;
    Some(WindowState {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        maximized: window.is_maximized().unwrap_or(false),
    })
}

/// Coalesces bursts of move/resize events into a single debounced write, so
/// dragging the window does not hammer the disk with one file write per pixel.
fn spawn_state_saver(window: tauri::WebviewWindow, file: PathBuf) -> mpsc::Sender<()> {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut pending = false;
        loop {
            match rx.recv_timeout(Duration::from_millis(450)) {
                Ok(()) => pending = true,
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if pending {
                        pending = false;
                        if let Some(state) = snapshot_window(&window) {
                            save_window_state(&file, &state);
                        }
                    }
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    if pending {
                        if let Some(state) = snapshot_window(&window) {
                            save_window_state(&file, &state);
                        }
                    }
                    break;
                }
            }
        }
    });
    tx
}

/// Translate a saved physical geometry into logical builder arguments, but only
/// when the saved position still lies on a connected monitor (an unplugged or
/// disabled display would otherwise park the window off-screen).
fn restore_geometry(app: &tauri::App, state: &WindowState) -> Option<(f64, f64, f64, f64)> {
    for monitor in app.available_monitors().unwrap_or_default() {
        let origin = monitor.position();
        let extent = monitor.size();
        let on_screen = state.x >= origin.x
            && state.y >= origin.y
            && state.x + 120 <= origin.x + extent.width as i32
            && state.y + 80 <= origin.y + extent.height as i32;
        if on_screen {
            let scale = monitor.scale_factor().max(0.5);
            return Some((
                state.x as f64 / scale,
                state.y as f64 / scale,
                (state.width as f64 / scale).max(MIN_SIZE.0),
                (state.height as f64 / scale).max(MIN_SIZE.1),
            ));
        }
    }
    None
}

fn main() {
    let root = ensure_web_root();
    let port = server::start(root).expect("could not start the local server");
    let mut url = format!("http://127.0.0.1:{}/", port);
    if let Some(arg) = env::args().skip(1).find(|a| !a.starts_with('-') && Path::new(a).is_file()) {
        url.push_str("?path=");
        url.push_str(&percent_encode(&arg));
    }

    tauri::Builder::default()
        .setup(move |app| {
            let parsed: tauri::Url = url.parse().expect("invalid local URL");
            let state_file = window_state_file(app);
            let saved = state_file.as_deref().and_then(load_window_state);

            let mut builder = tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::External(parsed))
                .title("CMTrace Turbo")
                .resizable(true)
                .min_inner_size(MIN_SIZE.0, MIN_SIZE.1);

            match saved {
                Some(state) if state.maximized => {
                    builder = builder.maximized(true);
                }
                Some(state) => match restore_geometry(app, &state) {
                    Some((x, y, width, height)) => {
                        builder = builder.position(x, y).inner_size(width, height);
                    }
                    None => {
                        builder = builder.inner_size(DEFAULT_SIZE.0, DEFAULT_SIZE.1).center();
                    }
                },
                None => {
                    builder = builder.inner_size(DEFAULT_SIZE.0, DEFAULT_SIZE.1).center();
                }
            }

            let window = builder.build()?;

            if let Some(file) = state_file {
                let tx = spawn_state_saver(window.clone(), file.clone());
                let persist = window.clone();
                window.on_window_event(move |event| {
                    match event {
                        WindowEvent::Moved(_)
                        | WindowEvent::Resized(_)
                        | WindowEvent::ScaleFactorChanged { .. }
                        | WindowEvent::Focused(false) => {
                            let _ = tx.send(());
                        }
                        WindowEvent::Destroyed => {
                            // Last chance to record the geometry before the window goes away.
                            if let Some(state) = snapshot_window(&persist) {
                                save_window_state(&file, &state);
                            }
                        }
                        _ => {}
                    }
                });
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running CMTrace Turbo");
}