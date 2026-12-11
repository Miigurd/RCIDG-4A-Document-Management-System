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

echo ===========================================
echo DMS is running in production mode.
echo.
if "%DMS_URL%"=="NO_ZEROTIER_URL" (
    echo DMS URL unavailable. No ZeroTier IPv4 address matches the listener.
) else (
    echo Open your browser to: %DMS_URL%
)
echo.
echo Keep the server window open while using DMS.
echo ===========================================
echo.
pause
