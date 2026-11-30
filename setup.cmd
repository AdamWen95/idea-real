@echo off
setlocal
cd /d "%~dp0"
call scripts\entry.cmd setup %*
exit /b %errorlevel%
