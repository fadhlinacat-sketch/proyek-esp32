@echo off
cd /d "%~dp0"
echo Menjalankan USB Serial Bridge ke Node-RED (Port 1880)...
echo Pastikan Serial Monitor Arduino IDE SUDAH DITUTUP!
start "" "http://localhost:1880/dashboard/"
node usb-to-nodered.js
pause
