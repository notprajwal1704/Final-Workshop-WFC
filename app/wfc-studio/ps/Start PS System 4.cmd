@echo off
setlocal
cd /d "%~dp0"
set "PORT=8796"
if exist "%~dp0runtime\node.exe" (
  set "PS_SYSTEM_NODE=%~dp0runtime\node.exe"
) else (
  where node >nul 2>nul
  if errorlevel 1 (
    echo Restore runtime\node.exe or install Node.js 20 or newer.
    pause
    exit /b 1
  )
  set "PS_SYSTEM_NODE=node"
)
"%PS_SYSTEM_NODE%" "%~dp0server.mjs" --open
pause
