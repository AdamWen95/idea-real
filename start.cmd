@echo off
setlocal
cd /d "%~dp0"
call scripts\entry.cmd start %*
exit /b %errorlevel%
