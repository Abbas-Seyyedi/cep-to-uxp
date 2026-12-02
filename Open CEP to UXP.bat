@echo off
cd /d "%~dp0"
if exist "release\win-unpacked\CEP to UXP.exe" (
  start "" "release\win-unpacked\CEP to UXP.exe"
  exit /b 0
)
if not exist "node_modules\electron\dist\electron.exe" (
  echo First launch installs the app. Please wait.
  call npm install
  if errorlevel 1 (
    echo Install failed. Install Node.js 18 or newer from https://nodejs.org and run this file again.
    pause
    exit /b 1
  )
)
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
