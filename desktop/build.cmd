@echo off
rem Build the CMTrace Turbo desktop app (Tauri 2 + Rust).
rem Outputs the .exe plus MSI/NSIS installers under desktop\target\release\bundle.
setlocal
cd /d "%~dp0"
set "PATH=%USERPROFILE%\.cargo\bin;%~dp0..\tools\desktop-build\mingw64\mingw64\bin;%~dp0..\tools\desktop-build\tauri-cli;%PATH%"
if "%CARGO_BUILD_JOBS%"=="" set CARGO_BUILD_JOBS=4
cargo-tauri build %*
if errorlevel 1 pause
