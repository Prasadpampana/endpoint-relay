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
if not exist "runtime\node.exe" if exist "client\main.jsx" (
  if not exist "node_modules\vite\bin\vite.js" (
    echo Source dependencies are missing. Use the extracted portable Windows package.
    pause
    exit /b 1
  )
  "%runtime%" node_modules\vite\bin\vite.js build
  if errorlevel 1 (
    echo Could not build the dashboard. Check the errors above.
    pause
    exit /b 1
  )
)
if not exist "dist\index.html" (
  echo Dashboard files missing. Extract the entire Windows ZIP before starting EndpointRelay.
  pause
  exit /b 1
)
"%runtime%" server\index.js --open %*
if errorlevel 1 pause
popd
