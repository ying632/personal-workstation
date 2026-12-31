@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0" || exit /b 1
node src\launch.js start
if errorlevel 1 (
  echo 启动失败，请检查 Node.js 24 和上方信息。
  pause
  exit /b 1
)
