@echo off
title blissify dashboard
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Download it from https://nodejs.org & pause & exit /b 1)
start "" /min cmd /c "timeout /t 2 >nul & start http://localhost:5400/admin/"
node admin/server.js
pause
