# Proyek ESP32 — Monitoring Sensor Ketinggian Air

Sistem monitoring ketinggian air berbasis **ESP32 (`GPIO 34`)** yang dapat dijalankan **tanpa WiFi** menggunakan **kabel USB Serial → REST API → Node-RED Dashboard (port `1880`)**, maupun menggunakan **WiFi + MQTT Mosquitto**.

---

## Fitur Utama
- **Mode USB Serial / API (Tanpa WiFi):** Membaca data sensor langsung dari kabel USB ESP32 (`COM5`, `115200` baud) dan meneruskannya ke **Node-RED Dashboard** di `http://localhost:1880/dashboard/`.
- **Visualisasi Lengkap di Node-RED (`1880`):**
  - Gauge Ketinggian Air (`%`) & Gauge Nilai ADC (`0–4095`)
  - Status Air (`KERING`, `RENDAH`, `SEDANG`, `BAHAYA`) & Tegangan Estimasi (`0–3.3V`)
  - Progress Bar Level Air
  - Grafik Realtime Ketinggian Air (`%`), Grafik Nilai ADC, dan Histogram Distribusi Zona Status
  - Tombol **Reset Grafik & Statistik**
- **Mode Dashboard Web Alternatif (`3000`):** Dashboard HTML/CSS/JS standalone (`AquaMonitor ESP32`) lengkap dengan animasi tangki, mode simulasi, export CSV, dan tema Gelap/Terang.
- **Mode WiFi + MQTT (Opsional):** Menggunakan Docker `eclipse-mosquitto:2` (port `1883` & WebSocket `9001`).

---

## Struktur Proyek
```text
proyek-esp32/
├── mosquitto-docker/
│   ├── docker-compose.yml              # Container Mosquitto (1883/9001) & Node-RED (1880)
│   ├── config/mosquitto.conf           # Konfigurasi broker MQTT & WebSocket
│   ├── usb-to-nodered.js               # Bridge USB Serial (ESP32) -> API Node-RED (:1880)
│   ├── start-nodered-usb.bat           # Pintasan menjalankan bridge & membuka port 1880
│   └── nodered-water-sensor-flow.json  # Flow Node-RED Dashboard 2.0 siap impor
├── proyek sesnor air/
│   ├── sketch_dec17a/                  # Sketch dasar pembacaan analogRead(34) ke Serial
│   ├── sketch_dec21a/                  # Sketch praktikum sensor touch + MQTT
│   ├── water_sensor_serial/            # Sketch sensor air JSON via USB Serial (tanpa WiFi)
│   └── water_sensor_mqtt/              # Sketch sensor air JSON via WiFi + MQTT
└── dashboard-sensor-air/
    ├── index.html, styles.css, app.js  # Dashboard web standalone (AquaMonitor ESP32)
    ├── mqtt-ws.js                      # Klien MQTT over WebSocket zero-dependency
    ├── server.js                       # Server HTTP + REST API + USB bridge (port 3000)
    └── start-dashboard.bat             # Pintasan membuka dashboard web
```

---

## Wiring Hardware (ESP32 ↔ Sensor Air)
| Pin Sensor Air | Pin ESP32 | Keterangan |
| :--- | :--- | :--- |
| **`S`** (Signal) | **`GPIO 34` (`D34`)** | Input analog ADC1 (12-bit: `0–4095`) |
| **`+`** (VCC) | **`3V3`** | Tegangan catu sensor |
| **`-`** (GND) | **`GND`** | Ground |

---

## Cara Menggunakan

### Opsi 1 — Node-RED Port `1880` via USB (Tanpa WiFi — Disarankan)
1. **Jalankan Docker** (Node-RED & Mosquitto):
   ```powershell
   cd mosquitto-docker
   docker compose up -d
   ```
2. **Upload sketch ke ESP32** menggunakan Arduino IDE:
   - Pakai `proyek sesnor air/water_sensor_serial/water_sensor_serial.ino` *(atau `sketch_dec17a.ino` — bridge otomatis mengenali keduanya)*.
3. **Tutup Serial Monitor di Arduino IDE** agar port COM (mis. `COM5`) tidak terkunci.
4. **Jalankan Bridge USB → Node-RED**:
   - Klik ganda `mosquitto-docker/start-nodered-usb.bat`, **atau** lewat terminal:
     ```powershell
     cd mosquitto-docker
     node usb-to-nodered.js
     ```
5. Buka **`http://localhost:1880/dashboard/`** di browser, lalu uji sensor dengan mencelupkannya ke air.

---

### Opsi 2 — Dashboard Web Standalone (`AquaMonitor ESP32`)
Jika ingin membuka dashboard web ringan dengan animasi tangki, mode simulasi, dan export CSV:
1. Klik ganda `dashboard-sensor-air/start-dashboard.bat` (atau jalankan `node server.js` di folder `dashboard-sensor-air`).
2. Buka `http://localhost:3000`.
3. Pilih port COM pada bar **API • TANPA WIFI** lalu klik **Hubungkan USB**, atau klik **Simulasi** untuk mencoba tanpa hardware.

---

### Opsi 3 — Mode WiFi + MQTT
1. Buka `proyek sesnor air/water_sensor_mqtt/water_sensor_mqtt.ino`.
2. Sesuaikan `ssid`, `password`, dan `mqtt_server` (IP komputer yang menjalankan Docker Mosquitto), lalu upload ke ESP32.
3. Pastikan port `1883` tidak diblokir Windows Firewall jika menggunakan jaringan lokal.

---

## Endpoint REST API (Node-RED Port `1880`)
| Method | Endpoint | Fungsi |
| :--- | :--- | :--- |
| `POST` | `/api/sensor` | Kirim data sensor (JSON, angka polos, atau teks `Nilai Water Sensor: 1850`) |
| `GET` | `/api/sensor` | Ambil data pembacaan terbaru & statistik zona status |
| `POST` | `/api/reset` | Reset grafik & hitungan statistik pada dashboard |

Contoh format JSON payload:A
```json
{
  "nilai_air": 1850,
  "persen": 45.2,
  "tegangan": 1.49,
  "status": "RENDAH"
}
```

---

## Troubleshooting Singkat
- **Bridge menampilkan `Access to the port 'COM5' is denied`:** Tutup tab **Serial Monitor** di Arduino IDE. Bridge otomatis mencoba ulang setiap 2 detik.
- **Nilai di dashboard selalu `0` meski sensor dibasahi:** Pastikan kabel sinyal (`S`) sensor terhubung benar ke **`GPIO 34` (`D34`)**, serta kabel `3V3` dan `GND` tidak longgar.
- **Node-RED tidak bisa diakses:** Pastikan Docker Desktop aktif dan jalankan `docker compose up -d` di folder `mosquitto-docker`.
