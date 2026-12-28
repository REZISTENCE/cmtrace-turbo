# CMTrace Turbo

A retro log viewer for Microsoft Configuration Manager (CCM), Intune and plain-text logs — a loving, **clean-room** tribute to the classic CMTrace workflow: open, tail, merge, filter, find, highlight and decode errors. Ships as a native Windows app (**Tauri 2 + Rust**, no Python/Node runtime), dressed in a Turbo Pascal palette and set entirely in Nerd Fonts.

![CMTrace Turbo — Turbo Pascal palette](screenshots/demo-pascal.jpeg)

**[Download for Windows](https://github.com/REZISTENCE/cmtrace-turbo/releases/latest)** · [Screenshots](#screenshots) · [Quick start](#quick-start) · [Windows desktop app](#windows-desktop-app)

> **Clean-room notice.** Microsoft CMTrace is a proprietary tool shipped with the Configuration Manager toolkit; it is not open source. CMTrace Turbo shares no code with it, is not a redistribution of it, and is not affiliated with or endorsed by Microsoft. “CMTrace” is referenced only to describe the log format and workflow being emulated.

---

## Quick start

**Requirements:** Windows 10/11 with WebView2 (preinstalled). Nothing else — no Python, no Node, no build step, no third-party packages at runtime.

1. Download the latest release ([GitHub Releases](https://github.com/REZISTENCE/cmtrace-turbo/releases/latest)) and run the NSIS/MSI installer — or just use the standalone `cmtrace-turbo.exe`, which needs no installation.
2. Launch **CMTrace Turbo** and click **Try the demo logs** on the welcome screen, or **Open files…** / **Browse logs…** / **Open path…**.

The window is fully resizable down to 760×480 and **remembers its position, size and maximized state** between launches. Logs can also be opened from a command line or via “Open with”:

```powershell
& "C:\Program Files\CMTrace Turbo\CMTrace Turbo.exe" "C:\Windows\CCM\Logs\AppEnforce.log"
```

The app embeds its own local HTTP/file server bound to `127.0.0.1` on a preferred port (8732–8747, ephemeral fallback), so path/UNC opening, folder browsing and live tailing always work — and the stable origin keeps your preferences, recents and palette intact between launches.

### Static / offline mode

`index.html` is a plain static page with no bundler and no modules, so you can also open it straight from disk (`file:///…/CMTraceTurbo/index.html`) or host it on any static web server for a read-only preview: Open files, drag & drop, the bundled demo logs, find, filter, highlight, error lookup, export, both palettes and all the keyboard shortcuts. Path/UNC opening, folder browsing and live tailing need the embedded server, which the desktop app always runs; the UI tells you when they are unavailable.

Useful query parameters (static mode): `?demo=embedded` (open the demo logs), `?demo=live` (start the live tail demo), `?path=C:\Windows\CCM\Logs\AppEnforce.log` (open a path; add `&tail=1` to ignore existing lines).

---

## Screenshots

| | |
|---|---|
| ![Welcome](screenshots/welcome.jpeg) | ![Turbo Pascal Modern](screenshots/demo-pascal-modern.jpeg) |
| Welcome screen — Turbo Pascal classic | The same log in **Turbo Pascal Modern** |
| ![Error lookup](screenshots/lookup.jpeg) | ![Settings](screenshots/settings.jpeg) |
| Offline error lookup with decoded ConfigMgr / Win32 / HRESULT codes | Settings: palettes, fonts, columns, merge and tail options |
| ![Command palette](screenshots/palette.jpeg) | |
| Command palette (`Ctrl+K`) | |

---

## Windows desktop app

The viewer is a native Windows application built with **Tauri 2 + Rust** (`desktop/`). The UI is unchanged HTML/CSS/JS rendered in a native window by **WebView2** (preinstalled on Windows 10/11), and a small Rust HTTP/file server is embedded in the executable — no Python, Node or separate server needed. The window is dynamically resizable (no overlapping panes at any size, minimum 760×480) and persists its geometry to `%APPDATA%\com.cmtraceturbo.viewer\window-state.json`.

### Download

Grab the latest release from **[GitHub Releases](https://github.com/REZISTENCE/cmtrace-turbo/releases/latest)**:

| File | Description |
|---|---|
| `CMTrace.Turbo_1.1.0_x64-setup.exe` | NSIS installer (recommended) |
| `CMTrace.Turbo_1.1.0_x64_en-US.msi` | MSI installer |
| `cmtrace-turbo.exe` | Standalone executable — no installation needed |

- **Run**: launch `CMTrace Turbo.exe` (or install the MSI/NSIS package). Logs can also be opened from the command line or via “Open with”: `CMTrace Turbo.exe "C:\Windows\CCM\Logs\AppEnforce.log"`.
- **Where it runs**: everything stays on the machine. The embedded server binds to `127.0.0.1` on a preferred port (8732–8747) and is only reachable locally; it runs while the app is open and stops when you close it.
- **Build from source**: `desktop\build.cmd` (release `.exe` + installers), or `desktop\run.cmd` for a quick debug run. It needs the Rust toolchain (MSVC or GNU target), a C toolchain for the linker, and the Tauri CLI (`cargo install tauri-cli`) for bundling.
- **Installers**: MSI (WiX) and NSIS `setup.exe` are produced under `desktop\target\release\bundle\`.

---

## What it does

### CMTrace workflow parity

- **Log formats**
  - CCM / ConfigMgr format: `<![LOG[message]LOG]!><time="14:32:07.123" date="12-19-2026" component="AppEnforce" context="" type="1" thread="7420" file="appprovider.cpp">`, including multi-line messages, `type` 1/2/3 severity mapping and the `lo_` rotation naming (default `AppDiscovery.lo_`).
  - Legacy `$$<Component><date time><thread=1234 …>` format.
  - Plain-text logs (e.g. `ccmsetup.log`, `CBS.log`) with keyword-based warning/error detection and best-effort timestamp parsing.
- **Open anything**: local files (File System Access API, with a classic file-picker fallback), drag & drop (Shift to force merge), paths and UNC shares, or a built-in folder browser with quick links (CCM client logs, Intune IME logs, samples, Windows CBS).
- **Live tail & follow**: server-polled incremental reads (default 500 ms, changeable), encoding detection (UTF-8 / UTF-16 LE/BE), rotation and truncation handling, *Pause/Resume*, **Ignore existing lines** (tail mode), and a “N new lines — jump to latest” pill when you scroll away from the bottom.
- **Merge timelines**: multiple files are merged into one time-sorted view with colour-coded source tags, optional Source column and per-file error summary in the tab tooltip.
- **Tabs**: every opened file or merged set gets its own tab, with live/static/live-demo icons, severity badge, close button and middle-click close.
- **Finding**: `Ctrl+F` bar with live match count, highlight-all-matches, `F3` / `Shift+F3` navigation, case-sensitive and regex modes with clear invalid-regex feedback.
- **Filtering**: severity chips (All / Info / Warn / Error) with live counts plus a rule builder — fields *Log text, Any field, Component, Thread, Severity, Source, File, Date/Time*; conditions *contains, does not contain, equals, not equals, starts with, matches regex, greater than, less than*; combine with AND / OR. Filters are per-tab and survive live appends.
- **Highlighting**: comma-separated terms, match case; numeric (or hex) entries such as `7420` or `0x1CFC` highlight every row of that thread, just like CMTrace’s Highlight box.
- **Error lookup**: `Ctrl+L`, the toolbar button, or click any error-code chip in the details pane. Works fully offline. Win32 / MSI codes, `HRESULT_FROM_WIN32` (`0x8007xxxx`) decoded to the Win32 message, WinHTTP (`12001–12186`), WMI (`0x800410xx`), common HRESULTs, certificate errors and Configuration Manager application errors (`0x87D0xxxx` / `0x87D1xxxx`). Accepts hex, unsigned decimal, signed decimal and pasted log snippets, and shows hex / unsigned / signed forms plus hints for common failures such as `0x87D00324`, `0x87D00607` and `0x80070005`.
- **Row selection & clipboard**: click, `Ctrl`+click, `Shift`+click or `Shift`+arrows; `Ctrl+C` copies the selected rows as tab-separated text (headers included), `Ctrl+A` selects all visible rows.
- **Export**: visible rows → `.tsv` (filtered view gets a `.filtered.tsv` suffix).
- **Details pane**: severity badge, local timestamp with original offset, component, thread, source file and line, full multi-line message, and clickable decoded error codes. Status bar shows elapsed time between selected/first and latest entry.
- **CMTrace-style extra**: per-tab **severity timeline** — a strip mirroring the whole filtered log with info/warn/error marks and a viewport window; click or drag to jump.

### Added beyond the original

- **Turbo Pascal Modern palette by default** — the navy-slate / gold reinterpretation is the default look, with the classic DOS IDE palette (blue field, yellow text, grey menu bar, cyan window frames) one keypress away. `Alt+P` or the palette button cycles them.
- **Nerd Font everything** — bundled JetBrainsMono Nerd Font (Regular + Bold) and Symbols Nerd Font for every icon in menus, toolbar, tabs, rows and dialogs. No network fonts, no icon CDN.
- **Command palette** (`Ctrl+K`) — fuzzy-search all commands, switch to another tab, change palette or reopen a recent file.
- **Virtualised log grid** — only the visible rows are in the DOM, so large files scroll smoothly; column visibility, font family and 10–24 px font size are configurable and persisted.
- **Built-in settings** saved locally (palette, font, size, columns, merge default, ignore-existing default, update interval, details pane, timeline, local-time conversion) with *Restore defaults* — and the desktop window remembers its **position, size and maximized state** between launches.
- **Live tail demo** — one click starts a server-side writer that appends a new AppEnforce line every second or so, so you can watch tailing, follow, pause and filters in action.
- **Local-time conversion** with the original UTC offset shown in the details pane.
- **Welcome screen** with recent files, drag-and-drop overlay, toasts, mouse and keyboard help (`F1`), and a clean error state with *Retry* for missing files.
- **No telemetry, no network access** — everything runs on `127.0.0.1`; the error database and fonts ship with the app.

---

## Keyboard shortcuts

| Action | Shortcut |
|---|---|
| Open files | `Ctrl+O` |
| Open path / UNC | `Ctrl+Shift+O` |
| Find | `Ctrl+F` |
| Find next / previous | `F3` / `Shift+F3` |
| Advanced filter | `Ctrl+Shift+F` |
| Highlight terms / threads | `Ctrl+H` |
| Error lookup | `Ctrl+L` |
| Command palette | `Ctrl+K` |
| Pause / resume tailing | `Ctrl+P` |
| Show / hide details pane | `Ctrl+I` |
| Copy selected rows (TSV) | `Ctrl+C` |
| Select all visible rows | `Ctrl+A` |
| Close tab | `Ctrl+W` |
| Cycle colour palette | `Alt+P` |
| Menus | `Alt+F`, `Alt+E`, `Alt+V`, `Alt+T` (Tools), `Alt+H` |
| Move focus | `↑` `↓` `PgUp` `PgDn` `Home` `End` |
| Extend selection | `Shift` + arrows / click |
| Toggle a row in the selection | `Ctrl`+click |
| Deselect / close menu, find bar or dialog | `Esc` |
| Help | `F1` or `?` |

---

## Project layout

```
CMTraceTurbo/
├─ index.html              app shell (no frameworks, no bundler)
├─ desktop/                native Windows app (Tauri 2 + Rust)
│  ├─ src/main.rs          embedded assets, extraction, native window + window-state memory
│  ├─ src/server.rs        embedded HTTP + file API + live demo writer (stable 127.0.0.1 port)
│  ├─ tauri.conf.json      window / bundle configuration
│  ├─ icons/               app icon (generated by tools/desktop-build/make_icon.py)
│  ├─ build.cmd            build release exe + MSI/NSIS installers
│  └─ run.cmd              debug run
├─ css/
│  ├─ themes.css           palette tokens + @font-face for the bundled Nerd Fonts
│  └─ app.css              layout, components, responsive tweaks
├─ js/
│  ├─ core.js              DOM helpers, formatting, clipboard, download, fuzzy match, storage
│  ├─ parser.js            CCM / legacy / plain-text log parsers, incremental line decoding
│  ├─ errorlookup.js       offline error lookup on top of data/error-codes.js
│  ├─ sources.js           ServerReader, HandleReader, SnapshotReader
│  ├─ store.js             tabs, readers, polling, filters, find, highlight, selection, preferences
│  ├─ view.js              virtualised grid, overlay, timeline, details pane, status bar
│  └─ app.js               actions registry, menus, shortcuts, dialogs, drag & drop
├─ data/
│  ├─ error-codes.js       generated Win32 / WinHTTP / WMI message tables (~366 KB)
│  └─ demo-logs.js         embedded demo logs (works without the server)
├─ assets/fonts/           JetBrainsMonoNerdFont-{Regular,Bold}.ttf, SymbolsNerdFont-Regular.ttf
├─ samples/                sample logs for browsing / demos (AppEnforce, AppDiscovery, ccmsetup, sender, …)
├─ tools/
│  ├─ build_errors.ps1     regenerates data/error-codes.js from the local Windows message tables
│  └─ make_samples.py      regenerates the sample logs and embedded demo logs
├─ screenshots/            images used in this README
└─ README.md
```

### Local server API (all bound to 127.0.0.1)

| Endpoint | Purpose |
|---|---|
| `GET /api/ping` | capabilities, version, quick-browse folders |
| `GET /api/list?dir=…&all=0\|1` | folders + `*.log` / `*.lo_` / `*.txt` files (or all files) with size and mtime |
| `GET /api/stat?path=…` | file existence, size, mtime, inode (used for tail polling) |
| `GET /api/read?path=…&start=…&end=…` | byte-range read for incremental tailing |
| `POST /api/live-demo/start` | start/refresh the live demo writer (`samples/live/AppEnforce.log`) |

`~` and `%ENVVAR%` in paths are expanded server-side. Reading arbitrary local files is the whole point of a log viewer, so the embedded server binds to `127.0.0.1` only, runs while CMTrace Turbo is open and stops when you close the app.

---

## Fonts & credits

- **CMTrace Turbo** is created by **JustJ**.
- **JetBrainsMono Nerd Font** (Regular, Bold) and **Symbols Nerd Font** are bundled unmodified from the [Nerd Fonts](https://www.nerdfonts.com/) project and licensed under the **SIL Open Font License 1.1**. JetBrains Mono is by JetBrains; the Nerd Fonts patching is by the Nerd Fonts project.
- Glyphs used throughout the UI are Font Awesome codepoints supplied by those patched fonts.
- Error messages in `data/error-codes.js` come from the local Windows message tables (Win32, `winhttp.dll`, WMI). Configuration Manager application error codes and descriptions are based on the Microsoft Learn *Application installation error codes reference*; HRESULT/certificate entries are curated by hand. Regenerate the Windows tables any time with `pwsh tools/build_errors.ps1`.
- Sample logs are synthetic and generated by `tools/make_samples.py`; product and company names in them are fictional.
- “Turbo Pascal” refers to Borland’s classic IDE palette as an aesthetic homage; no Borland code or assets are included.

## Known limitations

- Live tailing and path/UNC opening need the embedded local server, which the desktop app always runs. Opening `index.html` as a static page (no server) gives read-only snapshots.
- Clipboard copy uses the async Clipboard API when the page has focus and falls back to `execCommand('copy')`; some browsers may ask for permission or refuse when the window is unfocused.
- Plain-text logs have no standard timestamp; date/time parsing is best-effort and sorting of those rows falls back to file order.
- The demo logs and lookup database are static data files that ship with the app; rebuild the lookup tables on a different Windows build if you need that build’s exact message wording.
