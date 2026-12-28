@echo off
rem Run the desktop app in debug mode (fast rebuilds).
setlocal
cd /d "%~dp0"
set "PATH=%USERPROFILE%\.cargo\bin;%~dp0..\tools\desktop-build\mingw64\mingw64\bin;%~dp0..\tools\desktop-build\tauri-cli;%PATH%"
if "%CARGO_BUILD_JOBS%"=="" set CARGO_BUILD_JOBS=4
cargo run %*
