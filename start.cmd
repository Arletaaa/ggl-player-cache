@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 20 or newer is required. Install it from https://nodejs.org/
  pause
  exit /b 1
)

if not exist "node_modules\hls.js" (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo npm install failed.
    pause
    exit /b 1
  )
)

start "Buffer Room Server" /D "%~dp0" cmd /k node src/server.mjs
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:8787/"
endlocal
