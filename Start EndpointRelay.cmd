@echo off
cd /d "%~dp0"
where node >nul 2>nul || (
  echo Install Node.js 24 or later from https://nodejs.org/ and open this launcher again.
  pause
  exit /b 1
)
node server/index.js --open
if errorlevel 1 pause
