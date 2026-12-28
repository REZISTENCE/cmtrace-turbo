//! Embedded local HTTP server for CMTrace Turbo.
//!
//! Embedded local HTTP server: it serves the web UI and exposes the small file
//! API the front-end uses to open logs by path, browse folders and follow live
//! files. Bound to 127.0.0.1 on a preferred port (ephemeral fallback) so the
//! webview origin - and with it the stored preferences - stays stable.

use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, UNIX_EPOCH};

use chrono::Local;
use serde_json::{json, Value};

pub const APP_NAME: &str = "CMTrace Turbo";
pub const VERSION: &str = "1.1.0";

const LOG_EXTENSIONS: [&str; 4] = [".log", ".lo_", ".lo", ".txt"];
const MAX_READ: u64 = 8 * 1024 * 1024;
const MAX_LIST: usize = 3000;
const MAX_HEADER: usize = 64 * 1024;

// --------------------------------------------------------------------------- live demo
struct LiveState {
    running: bool,
    path: Option<PathBuf>,
}

static LIVE: Mutex<LiveState> = Mutex::new(LiveState { running: false, path: None });

const LIVE_INITIAL: [&str; 4] = [
    "Enforcing application deployment type Contoso Live Demo - MSI (Revision: 1).",
    "Prepared command line: \"C:\\WINDOWS\\system32\\msiexec.exe\" /i \"ContosoLive.msi\" /qn /norestart",
    "No user is logged on. Running the installer in system context.",
    "Process 6312 started successfully.",
];

const LIVE_POOL: [(u8, &str); 14] = [
    (1, "Waiting for installer process 6312 to finish..."),
    (1, "Installer wrote progress: 25 percent complete."),
    (1, "Installer wrote progress: 50 percent complete."),
    (1, "Installer wrote progress: 75 percent complete."),
    (2, "Installer has not reported progress for 20 seconds. Still waiting."),
    (1, "Process 6312 completed with exit code 0."),
    (1, "Looking for exit code 0 in exit codes table..."),
    (1, "Matched exit code 0 to a Success entry in exit codes table."),
    (1, "Performing detection of app deployment type Contoso Live Demo - MSI for system."),
    (3, "Detection attempt failed with error 0x80070002 (The system cannot find the file specified.)"),
    (2, "Detection returned NotDiscovered on attempt 1. Retrying in 5 seconds."),
    (1, "Detection returned Installed = True on attempt 2."),
    (1, "+++ Application discovered."),
    (1, "Enforcement success for Contoso Live Demo - MSI."),
];

fn live_line(kind: u8, msg: &str) -> String {
    let now = Local::now();
    format!(
        "<![LOG[{}]LOG]!><time=\"{}-300\" date=\"{}\" component=\"AppEnforce\" context=\"\" type=\"{}\" thread=\"7420\" file=\"appprovider.cpp\">\r\n",
        msg,
        now.format("%H:%M:%S%.3f"),
        now.format("%m-%d-%Y"),
        kind
    )
}

fn run_live_demo(path: PathBuf) {
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let mut out = match File::create(&path) {
        Ok(f) => f,
        Err(_) => {
            if let Ok(mut st) = LIVE.lock() {
                st.running = false;
            }
            return;
        }
    };
    for msg in LIVE_INITIAL {
        let _ = out.write_all(live_line(1, msg).as_bytes());
        let _ = out.flush();
        thread::sleep(Duration::from_millis(250));
    }
    drop(out);
    let mut cycle: usize = 0;
    loop {
        {
            let running = LIVE.lock().map(|s| s.running).unwrap_or(false);
            if !running {
                break;
            }
        }
        for _ in 0..2 {
            {
                let running = LIVE.lock().map(|s| s.running).unwrap_or(false);
                if !running {
                    break;
                }
            }
            let (kind, base) = LIVE_POOL[cycle % LIVE_POOL.len()];
            cycle += 1;
            let msg = if cycle % LIVE_POOL.len() == 1 && cycle > LIVE_POOL.len() {
                format!("Retry cycle {}: {}", cycle / LIVE_POOL.len() + 1, base)
            } else {
                base.to_string()
            };
            if let Ok(mut f) = OpenOptions::new().append(true).open(&path) {
                let _ = f.write_all(live_line(kind, &msg).as_bytes());
            }
            thread::sleep(Duration::from_millis(800));
        }
        thread::sleep(Duration::from_millis(600));
    }
}

fn start_live_demo(root: &Path) -> PathBuf {
    let path = root.join("samples").join("live").join("AppEnforce.log");
    if let Ok(mut st) = LIVE.lock() {
        st.path = Some(path.clone());
        if !st.running {
            st.running = true;
            let p = path.clone();
            thread::spawn(move || run_live_demo(p));
        }
    }
    path
}

// --------------------------------------------------------------------------- paths & helpers
fn mtime_ms(meta: &fs::Metadata) -> u128 {
    meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis()).unwrap_or(0)
}

fn file_index(meta: &fs::Metadata) -> u64 {
    // No stable inode number on Windows: use the creation timestamp as a rotation hint.
    #[cfg(windows)]
    {
        meta.created()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| (d.as_secs() << 32) ^ (d.subsec_nanos() as u64))
            .unwrap_or(0)
    }
    #[cfg(not(windows))]
    {
        use std::os::unix::fs::MetadataExt;
        meta.ino()
    }
}

fn expand_vars(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let chars: Vec<char> = raw.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '%' {
            if let Some(end) = chars[i + 1..].iter().position(|&c| c == '%') {
                let name: String = chars[i + 1..i + 1 + end].iter().collect();
                if let Ok(val) = std::env::var(&name) {
                    out.push_str(&val);
                    i += end + 2;
                    continue;
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn normalize(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn resolve_path(raw: &str, root: &Path) -> PathBuf {
    if raw.trim().is_empty() {
        return PathBuf::new();
    }
    let mut p = raw.trim().trim_matches('"').to_string();
    p = expand_vars(&p);
    if p == "~" || p.starts_with("~/") || p.starts_with("~\\") {
        let home = std::env::var("USERPROFILE").unwrap_or_default();
        p = format!("{}{}", home, &p[1..]);
    }
    let pb = PathBuf::from(&p);
    let full = if pb.is_absolute() { pb } else { root.join(pb) };
    normalize(&full)
}

fn quick_dirs(root: &Path) -> Vec<Value> {
    let mut list: Vec<(&str, PathBuf)> = vec![
        ("CCM client logs", PathBuf::from(r"C:\Windows\CCM\Logs")),
        ("Intune IME logs", PathBuf::from(r"C:\ProgramData\Microsoft\IntuneManagementExtension\Logs")),
    ];
    if let Ok(la) = std::env::var("LOCALAPPDATA") {
        list.push(("Intune Management Extension", Path::new(&la).join(r"Microsoft\IntuneManagementExtension\Logs")));
    }
    list.push(("Samples", root.join("samples")));
    list.push(("Windows CBS", PathBuf::from(r"C:\Windows\Logs\CBS")));
    list.iter()
        .map(|(label, path)| json!({ "label": label, "path": path.to_string_lossy(), "exists": path.is_dir() }))
        .collect()
}

fn default_browse_dir(root: &Path) -> PathBuf {
    for p in [PathBuf::from(r"C:\Windows\CCM\Logs"), PathBuf::from(r"C:\ProgramData\Microsoft\IntuneManagementExtension\Logs")] {
        if p.is_dir() {
            return p;
        }
    }
    root.join("samples")
}

// --------------------------------------------------------------------------- HTTP plumbing
struct Request {
    method: String,
    path: String,
    query: HashMap<String, String>,
}

fn find_headers_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

fn read_request(stream: &mut TcpStream) -> Option<Request> {
    let mut buf: Vec<u8> = Vec::new();
    let mut tmp = [0u8; 8192];
    let header_end = loop {
        if let Some(pos) = find_headers_end(&buf) {
            break pos;
        }
        if buf.len() > MAX_HEADER {
            return None;
        }
        match stream.read(&mut tmp) {
            Ok(0) => return None,
            Ok(n) => buf.extend_from_slice(&tmp[..n]),
            Err(_) => return None,
        }
    };
    let head = String::from_utf8_lossy(&buf[..header_end]).to_string();
    let mut lines = head.split("\r\n");
    let mut parts = lines.next()?.split_whitespace();
    let method = parts.next()?.to_string();
    let target = parts.next().unwrap_or("/").to_string();
    let mut content_length: usize = 0;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            if k.eq_ignore_ascii_case("content-length") {
                content_length = v.trim().parse().unwrap_or(0);
            }
        }
    }
    // Drain the request body (the API ignores it, but the socket must be consumed).
    let mut remaining = content_length.saturating_sub(buf.len().saturating_sub(header_end + 4));
    while remaining > 0 {
        let want = remaining.min(tmp.len());
        match stream.read(&mut tmp[..want]) {
            Ok(0) | Err(_) => break,
            Ok(n) => remaining -= n,
        }
    }
    let (raw_path, raw_query) = target.split_once('?').unwrap_or((target.as_str(), ""));
    let mut query = HashMap::new();
    for pair in raw_query.split('&').filter(|s| !s.is_empty()) {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        query.entry(percent_decode(k, true)).or_insert_with(|| percent_decode(v, true));
    }
    Some(Request { method, path: percent_decode(raw_path, false), query })
}

fn percent_decode(s: &str, plus_is_space: bool) -> String {
    let bytes = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok());
                match hex {
                    Some(b) => {
                        out.push(b);
                        i += 3;
                    }
                    None => {
                        out.push(bytes[i]);
                        i += 1;
                    }
                }
            }
            b'+' if plus_is_space => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn respond(stream: &mut TcpStream, status: u16, reason: &str, content_type: &str, extra: &[(&str, String)], body: &[u8], head_only: bool) {
    let mut head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n",
        status,
        reason,
        content_type,
        body.len()
    );
    for (k, v) in extra {
        head.push_str(&format!("{}: {}\r\n", k, v));
    }
    head.push_str("\r\n");
    let _ = stream.write_all(head.as_bytes());
    if !head_only {
        let _ = stream.write_all(body);
    }
    let _ = stream.flush();
}

fn respond_json(stream: &mut TcpStream, value: &Value, status: u16, reason: &str) {
    let body = value.to_string();
    respond(stream, status, reason, "application/json; charset=utf-8", &[], body.as_bytes(), false);
}

fn content_type(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "ico" => "image/x-icon",
        "svg" => "image/svg+xml",
        "txt" | "log" | "lo_" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn handle(mut stream: TcpStream, root: &Path) {
    let req = match read_request(&mut stream) {
        Some(r) => r,
        None => return,
    };
    let head_only = req.method == "HEAD";
    if req.path.starts_with("/api/") {
        if req.method == "POST" {
            if req.path == "/api/live-demo/start" {
                let path = start_live_demo(root);
                let rel = path.strip_prefix(root).unwrap_or(&path).to_string_lossy().replace('\\', "/");
                respond_json(&mut stream, &json!({ "ok": true, "path": rel, "name": "AppEnforce.log" }), 200, "OK");
            } else {
                respond_json(&mut stream, &json!({ "ok": false, "error": "Unknown endpoint" }), 404, "Not Found");
            }
            return;
        }
        let result = std::panic::catch_unwind(|| handle_api(&req, root));
        match result {
            Ok(ApiResponse::Json(value, status, reason)) => respond_json(&mut stream, &value, status, reason),
            Ok(ApiResponse::Bytes(body, headers)) => {
                respond(&mut stream, 200, "OK", "application/octet-stream", &headers, &body, head_only)
            }
            Err(_) => respond_json(&mut stream, &json!({ "ok": false, "error": "Internal error" }), 500, "Internal Server Error"),
        }
        return;
    }
    // Static files.
    let rel: PathBuf = req.path.trim_start_matches('/').split('/').filter(|s| !s.is_empty()).collect();
    if rel.components().any(|c| matches!(c, Component::ParentDir | Component::RootDir | Component::Prefix(_))) {
        respond(&mut stream, 403, "Forbidden", "text/plain; charset=utf-8", &[], b"Forbidden", head_only);
        return;
    }
    let file = if rel.as_os_str().is_empty() { root.join("index.html") } else { root.join(&rel) };
    match fs::read(&file) {
        Ok(body) if file.is_file() => {
            respond(&mut stream, 200, "OK", content_type(&file), &[], &body, head_only);
        }
        _ => {
            respond(&mut stream, 404, "Not Found", "text/plain; charset=utf-8", &[], b"Not Found", head_only);
        }
    }
}

enum ApiResponse {
    Json(Value, u16, &'static str),
    Bytes(Vec<u8>, Vec<(&'static str, String)>),
}

/// Produces the response for an /api/ GET request.
fn handle_api(req: &Request, root: &Path) -> ApiResponse {
    match req.path.as_str() {
        "/api/ping" => ApiResponse::Json(
            json!({
                "ok": true,
                "name": APP_NAME,
                "version": VERSION,
                "root": root.to_string_lossy(),
                "samples": root.join("samples").to_string_lossy(),
                "defaultDir": default_browse_dir(root).to_string_lossy(),
                "quickDirs": quick_dirs(root),
                "liveDemoRunning": LIVE.lock().map(|s| s.running).unwrap_or(false),
            }),
            200,
            "OK",
        ),
        "/api/list" => api_list(req, root),
        "/api/stat" => api_stat(req, root),
        "/api/read" => api_read(req, root),
        _ => ApiResponse::Json(json!({ "ok": false, "error": "Unknown endpoint" }), 404, "Not Found"),
    }
}

fn api_list(req: &Request, root: &Path) -> ApiResponse {
    let raw_dir = req.query.get("dir").cloned().unwrap_or_default();
    let directory = if raw_dir.trim().is_empty() { default_browse_dir(root) } else { resolve_path(&raw_dir, root) };
    let show_all = req.query.get("all").map(|v| v == "1").unwrap_or(false);
    if !directory.is_dir() {
        return ApiResponse::Json(
            json!({ "ok": false, "error": format!("Folder not found: {}", directory.display()), "dir": directory.to_string_lossy(), "quickDirs": quick_dirs(root) }),
            404,
            "Not Found",
        );
    }
    let mut dirs: Vec<Value> = Vec::new();
    let mut files: Vec<(u128, Value)> = Vec::new();
    let read = fs::read_dir(&directory);
    match read {
        Ok(iter) => {
            for entry in iter.flatten() {
                let path = entry.path();
                let meta = match entry.metadata() {
                    Ok(m) => m,
                    Err(_) => continue,
                };
                let name = entry.file_name().to_string_lossy().into_owned();
                if meta.is_dir() {
                    dirs.push(json!({ "name": name, "path": path.to_string_lossy(), "isDir": true, "size": 0, "mtime": 0 }));
                } else if meta.is_file() {
                    let low = name.to_ascii_lowercase();
                    if !show_all && !LOG_EXTENSIONS.iter().any(|e| low.ends_with(e)) {
                        continue;
                    }
                    let mt = mtime_ms(&meta);
                    files.push((mt, json!({ "name": name, "path": path.to_string_lossy(), "isDir": false, "size": meta.len(), "mtime": mt as u64 })));
                }
            }
        }
        Err(err) => {
            let denied = matches!(err.kind(), std::io::ErrorKind::PermissionDenied);
            let msg = if denied { format!("Access denied: {}", err) } else { err.to_string() };
            return ApiResponse::Json(
                json!({ "ok": false, "error": msg, "dir": directory.to_string_lossy(), "quickDirs": quick_dirs(root) }),
                if denied { 403 } else { 404 },
                if denied { "Forbidden" } else { "Not Found" },
            );
        }
    }
    dirs.sort_by_key(|d| d["name"].as_str().unwrap_or("").to_ascii_lowercase());
    files.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| {
        a.1["name"].as_str().unwrap_or("").to_ascii_lowercase().cmp(&b.1["name"].as_str().unwrap_or("").to_ascii_lowercase())
    }));
    let total = dirs.len() + files.len();
    let mut entries = dirs;
    entries.extend(files.into_iter().map(|(_, v)| v));
    entries.truncate(MAX_LIST);
    let parent = directory.parent().map(|p| p.to_path_buf()).filter(|p| p != &directory);
    ApiResponse::Json(
        json!({
            "ok": true,
            "dir": directory.to_string_lossy(),
            "parent": parent.map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(),
            "entries": entries,
            "total": total,
            "truncated": total > MAX_LIST,
            "quickDirs": quick_dirs(root),
        }),
        200,
        "OK",
    )
}

fn api_stat(req: &Request, root: &Path) -> ApiResponse {
    let raw = req.query.get("path").cloned().unwrap_or_default();
    if raw.trim().is_empty() {
        return ApiResponse::Json(json!({ "ok": false, "exists": false, "error": "No path given" }), 400, "Bad Request");
    }
    let p = resolve_path(&raw, root);
    let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    match fs::metadata(&p) {
        Ok(meta) => ApiResponse::Json(
            json!({
                "ok": true,
                "exists": true,
                "isFile": meta.is_file(),
                "path": p.to_string_lossy(),
                "name": name,
                "size": meta.len(),
                "mtime": mtime_ms(&meta) as u64,
                "ino": file_index(&meta),
            }),
            200,
            "OK",
        ),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            ApiResponse::Json(json!({ "ok": true, "exists": false, "path": p.to_string_lossy(), "name": name }), 200, "OK")
        }
        Err(err) => ApiResponse::Json(json!({ "ok": false, "exists": false, "error": err.to_string(), "path": p.to_string_lossy() }), 400, "Bad Request"),
    }
}

fn api_read(req: &Request, root: &Path) -> ApiResponse {
    let raw = req.query.get("path").cloned().unwrap_or_default();
    let p = resolve_path(&raw, root);
    let offset: u64 = req.query.get("offset").and_then(|v| v.parse().ok()).unwrap_or(0);
    let length: u64 = req.query.get("len").and_then(|v| v.parse().ok()).unwrap_or(0);
    let length = if length == 0 { MAX_READ } else { length.min(MAX_READ) };
    let mut file = match File::open(&p) {
        Ok(f) => f,
        Err(err) => {
            let (status, reason) = match err.kind() {
                std::io::ErrorKind::NotFound => (404, "Not Found"),
                std::io::ErrorKind::PermissionDenied => (403, "Forbidden"),
                _ => (400, "Bad Request"),
            };
            let msg = match err.kind() {
                std::io::ErrorKind::NotFound => "File not found".to_string(),
                std::io::ErrorKind::PermissionDenied => format!("Access denied: {}", err),
                _ => err.to_string(),
            };
            return ApiResponse::Json(json!({ "ok": false, "error": msg, "path": p.to_string_lossy() }), status, reason);
        }
    };
    let meta = match file.metadata() {
        Ok(m) => m,
        Err(err) => return ApiResponse::Json(json!({ "ok": false, "error": err.to_string(), "path": p.to_string_lossy() }), 400, "Bad Request"),
    };
    let size = meta.len();
    let start = offset.min(size);
    let want = length.min(size - start);
    let _ = file.seek(SeekFrom::Start(start));
    let mut data = Vec::with_capacity(want as usize);
    let _ = file.take(want).read_to_end(&mut data);
    ApiResponse::Bytes(
        data,
        vec![
            ("X-File-Size", size.to_string()),
            ("X-Mtime", mtime_ms(&meta).to_string()),
            ("X-Ino", file_index(&meta).to_string()),
            ("X-Start", start.to_string()),
            ("X-End", (start + want).to_string()),
        ],
    )
}

// --------------------------------------------------------------------------- entry point

/// Preferred ports, tried in order. A stable origin keeps the webview's local
/// storage (palette, columns, recents) intact between launches; the ephemeral
/// fallback only kicks in when the whole range is occupied by other software.
const PREFERRED_PORTS: [u16; 16] = [
    8732, 8733, 8734, 8735, 8736, 8737, 8738, 8739,
    8740, 8741, 8742, 8743, 8744, 8745, 8746, 8747,
];

pub fn start(root: PathBuf) -> std::io::Result<u16> {
    let listener = PREFERRED_PORTS
        .iter()
        .filter_map(|port| TcpListener::bind(("127.0.0.1", *port)).ok())
        .next()
        .or_else(|| TcpListener::bind(("127.0.0.1", 0)).ok())
        .ok_or_else(|| {
            std::io::Error::new(std::io::ErrorKind::AddrInUse, "no free local port found")
        })?;
    let port = listener.local_addr()?.port();
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let root = root.clone();
            thread::spawn(move || handle(stream, &root));
        }
    });
    Ok(port)
}
