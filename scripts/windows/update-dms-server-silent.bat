@echo off
setlocal
cd /d "%~dp0..\.."
if errorlevel 1 exit /b 1
if not exist logs mkdir logs
for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmss"') do set "stamp=%%i"
set "logfile=%CD%\logs\update-%stamp%.log"
call "%~dp0update-dms-server.bat" --unattended > "%logfile%" 2>&1
set "result=%errorlevel%"
if "%result%"=="0" (echo Update complete.) else (echo Update failed.)
echo Log: "%logfile%"
pause
exit /b %result%
