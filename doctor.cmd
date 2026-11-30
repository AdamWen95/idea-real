@echo off
setlocal
cd /d "%~dp0"
call scripts\entry.cmd doctor %*
exit /b %errorlevel%
