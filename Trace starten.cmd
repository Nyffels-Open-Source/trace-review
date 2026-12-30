@echo off
setlocal
cd /d "%~dp0"
if not exist "dist\Trace.exe" (
  echo Bouw eerst Trace met npm run build.
  pause
  exit /b 1
)
if "%~1"=="" (
  start "" "%~dp0dist\Trace.exe"
) else (
  start "" "%~dp0dist\Trace.exe" "%~f1"
)
