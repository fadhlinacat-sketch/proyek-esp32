@echo off
cd /d "%~dp0"
echo Menjalankan AquaMonitor ESP32 API & Dashboard di http://localhost:3000 ...
echo Mode default: API Lokal / USB Serial (TANPA WiFi).
echo Pastikan Serial Monitor Arduino IDE ditutup sebelum klik Hubungkan USB.
start "" "http://localhost:3000"
node server.js
pause
