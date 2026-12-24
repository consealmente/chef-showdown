@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Chef Showdown needs Node.js 22 or newer for online rooms.
  echo The standalone chef-showdown.html build can be opened without Node.js.
  pause
  exit /b 1
)
node scripts/launch.mjs
if errorlevel 1 pause
