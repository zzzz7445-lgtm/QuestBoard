@echo off
taskkill /IM QuestBoard.exe /F >/dev/null 2>&1
for /f "tokens=5" %%a in ('netstat -ano ^| findstr :3456 ^| findstr LISTENING') do taskkill /PID %%a /F >/dev/null 2>&1
echo Done
timeout /t 2