@echo off
setlocal
chcp 65001 >nul
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Node.js 24 is required. Install it from https://nodejs.org/ and open a new terminal.
  goto failure
)
node -e "process.exit(Number(process.versions.node.split('.')[0])===24?0:1)"
if errorlevel 1 (
  echo This project requires Node.js 24. Current version:
  node --version
  goto failure
)
node scripts\ideareel.mjs %*
if errorlevel 1 goto failure
if /i "%~1"=="doctor" if not defined IDEAREEL_NO_PAUSE pause
exit /b 0
:failure
if not defined IDEAREEL_NO_PAUSE pause
exit /b 1
