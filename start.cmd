@echo off
setlocal
cd /d "%~dp0"
title CMTrace Turbo
where py >nul 2>nul
if %errorlevel%==0 (
  py -3 serve.py %*
) else (
  where python >nul 2>nul
  if errorlevel 1 (
    echo Python 3 was not found. Install it from https://www.python.org/downloads/ and run start.cmd again.
    pause
    exit /b 1
  )
  python serve.py %*
)
if errorlevel 1 pause
