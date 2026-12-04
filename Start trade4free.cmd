@echo off
rem Starts NinjaTrader (if it is not running), the trade4free app, and opens it in your browser.
setlocal
cd /d "%~dp0"

set "NT=%ProgramFiles%\NinjaTrader 8\bin\NinjaTrader.exe"
tasklist /FI "IMAGENAME eq NinjaTrader.exe" 2>nul | find /I "NinjaTrader.exe" >nul
if errorlevel 1 if exist "%NT%" start "" "%NT%"

rem The app has to run on port 5173: the NinjaTrader bridge only accepts orders from that address.
netstat -ano | findstr /R /C:"127.0.0.1:5173 .*LISTENING" >nul
if errorlevel 1 start "trade4free server" /min powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\server.ps1"

timeout /t 2 /nobreak >nul
start "" "http://localhost:5173"
endlocal
