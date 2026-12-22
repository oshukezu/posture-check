@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Please install Node.js: https://nodejs.org & pause & exit /b 1)
node tools\serve.mjs
pause
