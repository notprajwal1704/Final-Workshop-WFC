@echo off
setlocal
cd /d "%~dp0"
set "NODE_EXE="
if exist "%~dp0runtime\node.exe" set "NODE_EXE=%~dp0runtime\node.exe"
if not defined NODE_EXE if exist "%~dp0..\runtime\node.exe" set "NODE_EXE=%~dp0..\runtime\node.exe"
if not defined NODE_EXE where node >nul 2>nul && for /f "delims=" %%I in ('where node') do if not defined NODE_EXE set "NODE_EXE=%%I"
if not defined NODE_EXE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE_EXE if exist "C:\Program Files\nodejs\node.exe" set "NODE_EXE=C:\Program Files\nodejs\node.exe"
if not defined NODE_EXE (
  echo Install Node.js 20 or later, then run this launcher again.
  pause
  exit /b 1
)
echo Open http://127.0.0.1:5174/ in your browser.
echo Keep this window open while using the app. Press Ctrl+C to stop.
"%NODE_EXE%" app\curve-studio\serve.mjs --open
pause
