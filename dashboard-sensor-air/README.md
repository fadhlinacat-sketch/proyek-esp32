# AquaMonitor ESP32 — Dashboard Sensor Air (API / USB Serial Tanpa WiFi)

Dashboard web realtime untuk memantau sensor ketinggian air ESP32 (`GPIO 34`) **tanpa WiFi** menggunakan **REST API lokal + USB Serial Bridge (`COM5`, `115200` baud)**. Mode **MQTT WebSocket** tetap tersedia sebagai opsi di menu Pengaturan.

## Struktur File
- `server.js` — Server statis + **REST API** + **SSE** + **USB Serial Bridge** (zero-dependency, tanpa `npm install`).
- `index.html`, `styles.css`, `app.js` — Tampilan dashboard, visualisasi tangki, grafik realtime, 4 diagram analisis tambahan, kalibrasi, log, export CSV, mode simulasi, dan tema gelap/terang.
- `mqtt-ws.js` — Klien MQTT over WebSocket opsional.
- `start-dashboard.bat` — Pintasan Windows untuk membuka API & dashboard.

## Firmware ESP32 (Tanpa WiFi)
- **Direkomendasikan:** `../proyek sesnor air/water_sensor_serial/water_sensor_serial.ino` (kirim JSON ke USB Serial `115200` setiap 500 ms).
- **Kompatibel langsung dengan sketch lama:** `sketch_dec17a.ino` (`Nilai Water Sensor: 1850`) atau angka polos juga otomatis terbaca!

## Endpoint REST API
| Method | Endpoint | Fungsi |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Status server & koneksi USB serial |
| `GET` | `/api/sensor` | Pembacaan sensor air terbaru |
| `GET` | `/api/history` | Riwayat pembacaan (maks. 300 data) |
| `POST` | `/api/sensor` | Kirim data sensor (JSON atau angka polos) |
| `GET` | `/api/stream` | Stream realtime (Server-Sent Events) |
| `GET` | `/api/ports` | Daftar port COM USB yang terdeteksi |
| `POST` | `/api/serial/connect` | Hubungkan port USB (`{"port":"COM5","baud":115200}`) |
| `POST` | `/api/serial/disconnect` | Putus koneksi port USB |

Contoh kirim data manual via API:
```powershell
curl.exe -X POST http://localhost:3000/api/sensor -H "Content-Type: application/json" -d '{"nilai_air":2200}'
```

## Cara Menjalankan (Tanpa WiFi)
1. Colokkan ESP32 ke PC lewat kabel USB (terdeteksi mis. `COM5`).
2. **Tutup Serial Monitor di Arduino IDE** (agar port `COM5` tidak bentrok).
3. Klik ganda `start-dashboard.bat` (atau jalankan `node server.js` di folder ini).
4. Di dashboard (`http://localhost:3000`), pilih port **`COM5`** pada bar hijau **API • TANPA WIFI** lalu klik **Hubungkan USB**.
5. Jarum gauge, tangki air, dan semua diagram langsung bergerak realtime!
