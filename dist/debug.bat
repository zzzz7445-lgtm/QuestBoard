@echo off
cd /d "%~dp0"
echo Starting Quest Board server...
echo.
node.exe main.js
echo.
echo Server stopped. Check error above.
pause