@echo off
powershell -NoProfile -File "%~dp0enable-zerotier-access.ps1" %*
exit /b %ERRORLEVEL%
