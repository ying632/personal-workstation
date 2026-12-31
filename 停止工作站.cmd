@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0" || exit /b 1
node src\launch.js stop
if errorlevel 1 (
  pause
  exit /b 1
)
