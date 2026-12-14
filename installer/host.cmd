@echo off
"%~dp0node.exe" "%~dp0host.js" %*
set "dmsExit=%errorlevel%"
pause
exit /b %dmsExit%
