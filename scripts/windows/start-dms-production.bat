@echo off
setlocal
cd /d "%~dp0..\.."
echo ========================================
echo    DMS - Production Mode
echo ========================================
echo.
echo Starting DMS Production Server...
echo.

set "DMS_URL="
for /f "delims=" %%U in ('node scripts\windows\launch-live.js') do set "DMS_URL=%%U"
if not defined DMS_URL (
    echo Startup could not be confirmed. Check the DMS Production server window.
    pause
    exit /b 1
)

echo Backend + Frontend: %DMS_URL%
echo.
echo.
echo ===========================================
echo DMS is starting in production mode...
echo.
echo Open your browser to: %DMS_URL%
echo.
echo Keep the server window open while using DMS.
echo ===========================================
echo.
pause
