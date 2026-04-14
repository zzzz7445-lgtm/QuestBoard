@echo off
echo ============================================
echo   Quest Board Installer
echo ============================================
echo.
cd /d "%~dp0"
echo [1/2] Creating desktop shortcut...
cscript //nologo "%~dp0mklink.vbs" desktop
echo       Done
echo [2/2] Adding to startup...
cscript //nologo "%~dp0mklink.vbs" startup
echo       Done
echo.
echo ============================================
echo   Install complete! Run Quest Board from desktop.
echo ============================================
pause