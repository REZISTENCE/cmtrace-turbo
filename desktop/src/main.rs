//! CMTrace Turbo desktop shell.
//!
//! Embeds the web UI, extracts it to a per-user cache folder, starts the local
//! HTTP server on an ephemeral port and shows it in a native WebView2 window.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod server;

use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use include_dir::{include_dir, Dir};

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
            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::External(parsed))
                .title("CMTrace Turbo")
                .inner_size(1280.0, 820.0)
                .min_inner_size(760.0, 480.0)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running CMTrace Turbo");
}
