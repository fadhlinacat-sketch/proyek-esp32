// =====================================================
// ESP32 SENSOR AIR - MODE API / USB SERIAL (TANPA WIFI)
// =====================================================
// Data dikirim lewat kabel USB ke PC (115200 baud).
// server.js di folder dashboard-sensor-air membaca port COM
// (mis. COM5) lalu menyediakannya sebagai REST API & SSE:
//   - GET  http://localhost:3000/api/sensor
//   - GET  http://localhost:3000/api/history
//   - GET  http://localhost:3000/api/stream
//   - POST http://localhost:3000/api/sensor
//
// PENTING: Tutup Serial Monitor di Arduino IDE sebelum
// menghubungkan port COM dari dashboard agar tidak bentrok!

#define WATER_PIN 34

// Nilai kalibrasi ADC (sesuaikan dengan sensor Anda)
const int WATER_ADC_DRY = 0;
const int WATER_ADC_WET = 4095;

// Ambang batas status dalam persen (%)
const int THRESHOLD_LOW  = 15;
const int THRESHOLD_MID  = 50;
const int THRESHOLD_HIGH = 80;

const unsigned long sendInterval = 500; // ms (2x per detik, jarum responsif)
unsigned long lastSend = 0;

int readWaterAdcAverage(int samples = 10) {
  long total = 0;
  for (int i = 0; i < samples; i++) {
    total += analogRead(WATER_PIN);
    delay(4);
  }
  return (int)(total / samples);
}

float calculatePercent(int adc) {
  int span = WATER_ADC_WET - WATER_ADC_DRY;
  if (span <= 0) return 0.0f;
  float pct = ((float)(adc - WATER_ADC_DRY) / (float)span) * 100.0f;
  if (pct < 0.0f) pct = 0.0f;
  if (pct > 100.0f) pct = 100.0f;
  return pct;
}

const char* classifyStatus(float pct) {
  if (pct >= THRESHOLD_HIGH) return "BAHAYA";
  if (pct >= THRESHOLD_MID)  return "SEDANG";
  if (pct >= THRESHOLD_LOW)  return "RENDAH";
  return "KERING";
}

void setup() {
  Serial.begin(115200);
  analogReadResolution(12); // 0 - 4095
  delay(500);
}

void loop() {
  unsigned long now = millis();
  if (now - lastSend >= sendInterval) {
    lastSend = now;

    int nilaiAir = readWaterAdcAverage(10);
    float persen = calculatePercent(nilaiAir);
    float tegangan = (nilaiAir / 4095.0f) * 3.3f;
    const char* status = classifyStatus(persen);

    // Output JSON 1 baris per pengiriman untuk API Bridge
    char payload[160];
    snprintf(
      payload,
      sizeof(payload),
      "{\"nilai_air\":%d,\"persen\":%.1f,\"tegangan\":%.2f,\"status\":\"%s\"}",
      nilaiAir,
      persen,
      tegangan,
      status
    );

    Serial.println(payload);
  }
}
