@echo off
setlocal
pushd "%~dp0" || exit /b 1
set "runtime=node"
if exist "runtime\node.exe" set "runtime=%~dp0runtime\node.exe"
"%runtime%" -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)" >nul 2>&1
if errorlevel 1 (
  echo EndpointRelay requires Node.js 24 or later. Use the portable Windows ZIP or install Node.js.
  pause
  exit /b 1
)
"%runtime%" server\index.js --open %*
if errorlevel 1 pause
popd
