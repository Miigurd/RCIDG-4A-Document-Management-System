@echo off
setlocal
cd /d "%~dp0..\.."
if errorlevel 1 exit /b 1

if /i "%~1"=="--unattended" goto :update
call :update
set "result=%errorlevel%"
pause
exit /b %result%

:update
echo Updating from origin/main...
git pull --ff-only origin main
if errorlevel 1 exit /b 1

echo Installing locked dependencies...
call npm ci --no-audit --no-fund
if errorlevel 1 exit /b 1
call npm ci --prefix server --no-audit --no-fund
if errorlevel 1 exit /b 1

echo Building the frontend...
call npm run build
if errorlevel 1 exit /b 1

echo Restarting DMS Production...
taskkill /FI "WINDOWTITLE eq DMS Production*" /T /F >nul 2>nul
start "DMS Production" /D "%CD%" cmd /k "npm run start:live"
exit /b %errorlevel%
