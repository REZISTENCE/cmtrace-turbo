#!/usr/bin/env python3
"""CMTrace Turbo - tiny zero-dependency local server.

Serves the static app and a small read-only file API so the browser can open logs
by path (including UNC paths), browse log folders and follow files live.

    python serve.py [--port 8732] [--no-browser] [--verbose]

Binds to 127.0.0.1 only. Requires Python 3.8+ (no third-party packages).
"""
import argparse
import json
import os
import sys
import threading
import time
import webbrowser
from datetime import datetime
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

APP_NAME = "CMTrace Turbo"
VERSION = "1.0.0"
ROOT = os.path.dirname(os.path.abspath(__file__))
SAMPLES = os.path.join(ROOT, "samples")
LOG_EXTENSIONS = (".log", ".lo_", ".lo", ".txt")
MAX_READ = 8 * 1024 * 1024
MAX_LIST = 3000

QUICK_DIRS = [
    ("CCM client logs", r"C:\Windows\CCM\Logs"),
    ("Intune IME logs", r"C:\ProgramData\Microsoft\IntuneManagementExtension\Logs"),
    ("Samples", SAMPLES),
]
if os.environ.get("LOCALAPPDATA"):
    QUICK_DIRS.insert(2, ("Intune Management Extension", os.path.join(os.environ["LOCALAPPDATA"], "Microsoft", "IntuneManagementExtension", "Logs")))
QUICK_DIRS.append(("Windows CBS", r"C:\Windows\Logs\CBS"))


def now_ms():
    return int(time.time() * 1000)


def resolve_path(raw):
    if not raw:
        return ""
    p = os.path.expandvars(os.path.expanduser(raw.strip().strip('"')))
    if not os.path.isabs(p):
        p = os.path.join(ROOT, p)
    return os.path.normpath(p)


def quick_dirs():
    return [{"label": label, "path": path, "exists": os.path.isdir(path)} for label, path in QUICK_DIRS]


def default_browse_dir():
    for _, path in QUICK_DIRS[:2]:
        if os.path.isdir(path):
            return path
    return SAMPLES


# --------------------------------------------------------------------------- live demo writer
_live_lock = threading.Lock()
_live_state = {"running": False, "path": None}

_live_initial = [
    '<![LOG[Enforcing application deployment type Contoso Live Demo - MSI (Revision: 1).]LOG]!><time="{t}" date="{d}" component="AppEnforce" context="" type="1" thread="7420" file="appprovider.cpp">',
    '<![LOG[Prepared command line: "C:\\WINDOWS\\system32\\msiexec.exe" /i "ContosoLive.msi" /qn /norestart]LOG]!><time="{t}" date="{d}" component="AppEnforce" context="" type="1" thread="7420" file="appprovider.cpp">',
    '<![LOG[No user is logged on. Running the installer in system context.]LOG]!><time="{t}" date="{d}" component="AppEnforce" context="" type="2" thread="7420" file="appprovider.cpp">',
    '<![LOG[Process 6312 started successfully.]LOG]!><time="{t}" date="{d}" component="AppEnforce" context="" type="1" thread="7420" file="appprovider.cpp">',
]
_live_pool = [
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
]


def run_live_demo():
    live_dir = os.path.join(SAMPLES, "live")
    os.makedirs(live_dir, exist_ok=True)
    path = os.path.join(live_dir, "AppEnforce.log")
    _live_state["path"] = path
    try:
        with open(path, "w", encoding="utf-8", newline="") as f:
            for template in _live_initial:
                t = datetime.now()
                f.write(template.format(t=t.strftime("%H:%M:%S.") + "%03d-300" % (t.microsecond // 1000), d=t.strftime("%m-%d-%Y")) + "\r\n")
                f.flush()
                time.sleep(0.25)
        cycle = 0
        while _live_state["running"]:
            for _ in range(2):
                if not _live_state["running"]:
                    break
                typ, msg = _live_pool[cycle % len(_live_pool)]
                cycle += 1
                if cycle % len(_live_pool) == 1 and cycle > len(_live_pool):
                    msg = "Retry cycle %d: %s" % ((cycle // len(_live_pool)) + 1, msg)
                t = datetime.now()
                line = '<![LOG[%s]LOG]!><time="%s%03d-300" date="%s" component="AppEnforce" context="" type="%d" thread="7420" file="appprovider.cpp">\r\n' % (
                    msg, t.strftime("%H:%M:%S."), t.microsecond // 1000, t.strftime("%m-%d-%Y"), typ,
                )
                with open(path, "a", encoding="utf-8", newline="") as f:
                    f.write(line)
                time.sleep(0.8)
            time.sleep(0.6)
    except Exception as exc:  # pragma: no cover - demo helper
        sys.stderr.write("live demo stopped: %s\n" % exc)
    finally:
        with _live_lock:
            _live_state["running"] = False


def start_live_demo():
    path = os.path.join(SAMPLES, "live", "AppEnforce.log")
    with _live_lock:
        # Remember the path before the writer thread starts so the first request always gets it.
        _live_state["path"] = path
        if not _live_state["running"]:
            _live_state["running"] = True
            threading.Thread(target=run_live_demo, daemon=True).start()
    return path


# --------------------------------------------------------------------------- request handler
class TurboHTTPServer(ThreadingHTTPServer):
    request_queue_size = 64
    daemon_threads = True
    allow_reuse_address = True


class Handler(SimpleHTTPRequestHandler):
    server_version = "CMTraceTurbo/" + VERSION
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        if getattr(self.server, "verbose", False):
            sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))

    # -- helpers -----------------------------------------------------------
    def _send_json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def _send_bytes(self, body, status=200, content_type="application/octet-stream", headers=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (headers or {}).items():
            self.send_header(k, str(v))
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass

    def end_headers(self):
        # Revalidate static assets so edits show up immediately; fonts are still 304-cached.
        if self.command in ("GET", "HEAD") and not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def _query(self):
        parsed = urlparse(self.path)
        return parsed.path, parse_qs(parsed.query)

    # -- routing -----------------------------------------------------------
    def do_GET(self):
        path, q = self._query()
        if path.startswith("/api/"):
            try:
                self._handle_api_get(path, q)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass
            except Exception as exc:  # keep the server alive
                self._send_json({"ok": False, "error": "%s: %s" % (type(exc).__name__, exc)}, 500)
            return
        super().do_GET()

    def do_HEAD(self):
        path, q = self._query()
        if path.startswith("/api/"):
            self._handle_api_get(path, q)
            return
        super().do_HEAD()

    def do_POST(self):
        path, q = self._query()
        length = int(self.headers.get("Content-Length") or 0)
        if length:
            try:
                self.rfile.read(min(length, 65536))
            except Exception:
                pass
        if path == "/api/live-demo/start":
            try:
                db_path = start_live_demo()
                rel = os.path.relpath(db_path, ROOT).replace("\\", "/")
                self._send_json({"ok": True, "path": rel, "name": "AppEnforce.log"})
            except Exception as exc:
                self._send_json({"ok": False, "error": "%s: %s" % (type(exc).__name__, exc)}, 500)
            return
        self._send_json({"ok": False, "error": "Unknown endpoint"}, 404)

    def _handle_api_get(self, path, q):
        if path == "/api/ping":
            self._send_json({
                "ok": True,
                "name": APP_NAME,
                "version": VERSION,
                "root": ROOT,
                "samples": SAMPLES,
                "defaultDir": default_browse_dir(),
                "quickDirs": quick_dirs(),
                "liveDemoRunning": _live_state["running"],
            })
            return
        if path == "/api/list":
            self._api_list(q)
            return
        if path == "/api/stat":
            self._api_stat(q)
            return
        if path == "/api/read":
            self._api_read(q)
            return
        self._send_json({"ok": False, "error": "Unknown endpoint"}, 404)

    def _api_list(self, q):
        raw_dir = (q.get("dir") or [""])[0]
        directory = resolve_path(raw_dir) if raw_dir else default_browse_dir()
        show_all = (q.get("all") or ["0"])[0] == "1"
        if not os.path.isdir(directory):
            self._send_json({"ok": False, "error": "Folder not found: %s" % directory, "dir": directory, "quickDirs": quick_dirs()}, 404)
            return
        dirs, files, skipped = [], [], 0
        try:
            with os.scandir(directory) as it:
                for entry in it:
                    try:
                        if entry.is_dir():
                            dirs.append({"name": entry.name, "path": entry.path, "isDir": True, "size": 0, "mtime": 0})
                        elif entry.is_file():
                            low = entry.name.lower()
                            if not show_all and not low.endswith(LOG_EXTENSIONS):
                                continue
                            st = entry.stat()
                            files.append({"name": entry.name, "path": entry.path, "isDir": False, "size": st.st_size, "mtime": int(st.st_mtime * 1000)})
                    except OSError:
                        skipped += 1
        except PermissionError as exc:
            self._send_json({"ok": False, "error": "Access denied: %s" % exc, "dir": directory, "quickDirs": quick_dirs()}, 403)
            return
        dirs.sort(key=lambda e: e["name"].lower())
        files.sort(key=lambda e: (-e["mtime"], e["name"].lower()))
        entries = (dirs + files)[:MAX_LIST]
        parent = os.path.dirname(directory)
        self._send_json({
            "ok": True,
            "dir": directory,
            "parent": parent if parent != directory else "",
            "entries": entries,
            "total": len(dirs) + len(files),
            "truncated": len(dirs) + len(files) > MAX_LIST,
            "quickDirs": quick_dirs(),
        })

    def _api_stat(self, q):
        raw = (q.get("path") or [""])[0]
        p = resolve_path(raw)
        if not raw:
            self._send_json({"ok": False, "exists": False, "error": "No path given"}, 400)
            return
        try:
            st = os.stat(p)
        except FileNotFoundError:
            self._send_json({"ok": True, "exists": False, "path": p, "name": os.path.basename(p)})
            return
        except OSError as exc:
            self._send_json({"ok": False, "exists": False, "error": str(exc), "path": p}, 400)
            return
        self._send_json({
            "ok": True,
            "exists": True,
            "isFile": os.path.isfile(p),
            "path": p,
            "name": os.path.basename(p),
            "size": st.st_size,
            "mtime": int(st.st_mtime * 1000),
            "ino": getattr(st, "st_ino", 0),
        })

    def _api_read(self, q):
        raw = (q.get("path") or [""])[0]
        p = resolve_path(raw)
        try:
            offset = max(0, int((q.get("offset") or ["0"])[0]))
            length = int((q.get("len") or ["0"])[0])
        except ValueError:
            self._send_json({"ok": False, "error": "Bad offset/len"}, 400)
            return
        length = max(0, min(length or MAX_READ, MAX_READ))
        try:
            with open(p, "rb") as f:
                st = os.fstat(f.fileno())
                size = st.st_size
                start = min(offset, size)
                f.seek(start)
                data = f.read(min(length, size - start))
        except FileNotFoundError:
            self._send_json({"ok": False, "error": "File not found", "path": p}, 404)
            return
        except PermissionError as exc:
            self._send_json({"ok": False, "error": "Access denied: %s" % exc, "path": p}, 403)
            return
        except OSError as exc:
            self._send_json({"ok": False, "error": str(exc), "path": p}, 400)
            return
        self._send_bytes(data, 200, "application/octet-stream", {
            "X-File-Size": size,
            "X-Mtime": int(st.st_mtime * 1000),
            "X-Ino": getattr(st, "st_ino", 0),
            "X-Start": start,
            "X-End": start + len(data),
            "Access-Control-Expose-Headers": "X-File-Size, X-Mtime, X-Ino, X-Start, X-End",
        })


def main():
    global ROOT, SAMPLES, QUICK_DIRS
    parser = argparse.ArgumentParser(description=APP_NAME + " local server")
    parser.add_argument("--port", type=int, default=8732, help="preferred port (default 8732)")
    parser.add_argument("--no-browser", action="store_true", help="do not open the browser automatically")
    parser.add_argument("--verbose", action="store_true", help="log every request")
    parser.add_argument("--root", default=ROOT, help="folder to serve (default: this script's folder)")
    args = parser.parse_args()

    ROOT = os.path.abspath(args.root)
    SAMPLES = os.path.join(ROOT, "samples")
    QUICK_DIRS = [(label, (os.path.join(ROOT, "samples") if path == os.path.join(os.path.dirname(os.path.abspath(__file__)), "samples") else path)) for label, path in QUICK_DIRS]

    handler = partial(Handler, directory=ROOT)
    httpd = None
    port = args.port
    for candidate in range(args.port, args.port + 25):
        try:
            httpd = TurboHTTPServer(("127.0.0.1", candidate), handler)
            port = candidate
            break
        except OSError:
            continue
    if httpd is None:
        sys.stderr.write("Could not bind to a port between %d and %d.\n" % (args.port, args.port + 24))
        return 1
    httpd.daemon_threads = True
    httpd.verbose = args.verbose
    url = "http://127.0.0.1:%d/" % port
    print("")
    print("  %s %s" % (APP_NAME, VERSION))
    print("  Local:   %s" % url)
    print("  Root:    %s" % ROOT)
    print("  API:     open logs by path, browse log folders, follow live files")
    print("  Stop:    Ctrl+C in this window")
    print("")
    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever(poll_interval=0.25)
    except KeyboardInterrupt:
        print("\nStopping.")
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
