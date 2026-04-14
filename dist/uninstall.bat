@echo off
echo Removing Quest Board...
taskkill /IM QuestBoard.exe /F >/dev/null 2>&1
for /f "tokens=5" %%a in ('netstat -ano ^| findstr :3456 ^| findstr LISTENING') do taskkill /PID %%a /F >/dev/null 2>&1
del "%USERPROFILE%DesktopQuestBoard.lnk" 2>nul
del "%APPDATA%MicrosoftWindowsStart MenuProgramsStartupQuestBoard.lnk" 2>nul
echo Done
pause