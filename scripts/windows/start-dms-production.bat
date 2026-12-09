@echo off
setlocal
title DMS Production
cd /d "%~dp0..\.."
echo Starting DMS with live updates. Open a Local or Network URL printed below.
call npm run start:live
if errorlevel 1 pause
