#include <WiFi.h>
#include <PubSubClient.h>

// ================= KONFIGURASI WIFI =================
const char* ssid = "TIF";
const char* password = "PASSWORD_WIFI";

// ================= KONFIGURASI MQTT =================
// IP komputer yang menjalankan Mosquitto Docker saat ini (hasil ipconfig): 10.40.2.152
const char* mqtt_server = "10.40.2.152";
const int mqtt_port = 1883;

// mosquitto.conf saat ini menggunakan allow_anonymous true.
// Kosongkan jika tanpa autentikasi, atau isi jika auth diaktifkan.
const char* mqtt_user = "";
const char* mqtt_password = "";

// ================= MQTT TOPIC =================
// 1) Topic JSON untuk dashboard AquaMonitor (http://localhost:3000)
const char* mqtt_topic_json = "praktikum/iot/air";
// 2) Topic angka persen (0-100) untuk Gauge Node-RED (http://localhost:1880/dashboard/)
const char* mqtt_topic_nodered = "Sensor-Air";

// ================= SENSOR AIR =================
// Gunakan pin ADC1 (GPIO 32-39) agar tidak bentrok dengan WiFi ESP32.
#define WATER_PIN 34

// Nilai kalibrasi ADC (sesuaikan dengan hasil pembacaan sensor Anda)
// Catat nilai analogRead() saat sensor kering (WATER_ADC_DRY)
// dan saat terendam penuh sampai batas atas sensor (WATER_ADC_WET).
const int WATER_ADC_DRY = 0;
const int WATER_ADC_WET = 4095;

// Ambang batas status dalam persen (%)
const int THRESHOLD_LOW  = 15;
const int THRESHOLD_MID  = 50;
const int THRESHOLD_HIGH = 80;

// ================= MQTT CLIENT =================
WiFiClient espClient;
PubSubClient client(espClient);

unsigned long lastPublish = 0;
unsigned long lastReconnectAttempt = 0;
const unsigned long publishInterval = 1000;
const unsigned long reconnectInterval = 3000;

// ================= FUNGSI PEMBANTU =================
int readWaterAdcAverage(int samples = 10) {
  long total = 0;
  for (int i = 0; i < samples; i++) {
    total += analogRead(WATER_PIN);
    delay(5);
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

// ================= KONEKSI WIFI =================
void setup_wifi() {
  Serial.println();
  Serial.print("Menghubungkan ke WiFi ");
  Serial.println(ssid);

  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid, password);

  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }

  Serial.println();
  Serial.println("WiFi Berhasil Terhubung!");
  Serial.print("IP ESP32: ");
  Serial.println(WiFi.localIP());
}

// ================= KONEKSI MQTT (NON-BLOCKING) =================
boolean reconnectMqtt() {
  Serial.print("Menghubungkan MQTT Broker...");

  String clientId = "ESP32-Water-";
  clientId += String((uint32_t)ESP.getEfuseMac(), HEX);

  bool connected;
  if (strlen(mqtt_user) > 0) {
    connected = client.connect(clientId.c_str(), mqtt_user, mqtt_password);
  } else {
    connected = client.connect(clientId.c_str());
  }

  if (connected) {
    Serial.println(" TERHUBUNG!");
    Serial.print("Broker: ");
    Serial.println(mqtt_server);
    Serial.print("Topic JSON    : ");
    Serial.println(mqtt_topic_json);
    Serial.print("Topic NodeRED : ");
    Serial.println(mqtt_topic_nodered);
  } else {
    Serial.print(" GAGAL, rc=");
    Serial.println(client.state());
  }

  return connected;
}

// ================= SETUP =================
void setup() {
  Serial.begin(115200);
  delay(1000);

  analogReadResolution(12); // 0 - 4095

  Serial.println("==============================");
  Serial.println("ESP32 WATER SENSOR + MQTT");
  Serial.println("==============================");

  setup_wifi();

  client.setServer(mqtt_server, mqtt_port);
  Serial.println("Konfigurasi MQTT selesai.");
}

// ================= LOOP =================
void loop() {
  if (WiFi.status() != WL_CONNECTED) {
    WiFi.reconnect();
    delay(500);
    return;
  }

  if (!client.connected()) {
    unsigned long now = millis();
    if (now - lastReconnectAttempt >= reconnectInterval) {
      lastReconnectAttempt = now;
      if (reconnectMqtt()) {
        lastReconnectAttempt = 0;
      }
    }
    return;
  }

  client.loop();

  unsigned long now = millis();
  if (now - lastPublish >= publishInterval) {
    lastPublish = now;

    int nilaiAir = readWaterAdcAverage(10);
    float persen = calculatePercent(nilaiAir);
    float tegangan = (nilaiAir / 4095.0f) * 3.3f;
    const char* status = classifyStatus(persen);

    // Format JSON yang langsung terbaca oleh dashboard AquaMonitor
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

    bool sentJson = client.publish(mqtt_topic_json, payload);

    // Kirim angka persen (0-100) untuk Gauge Node-RED existing (topic: Sensor-Air)
    char pctPayload[16];
    snprintf(pctPayload, sizeof(pctPayload), "%.1f", persen);
    bool sentNodeRed = client.publish(mqtt_topic_nodered, pctPayload);

    Serial.print("ADC: ");
    Serial.print(nilaiAir);
    Serial.print(" | Level: ");
    Serial.print(persen, 1);
    Serial.print("% | V: ");
    Serial.print(tegangan, 2);
    Serial.print("V | Status: ");
    Serial.print(status);
    Serial.print(" | JSON: ");
    Serial.print(sentJson ? "OK" : "GAGAL");
    Serial.print(" | NodeRED: ");
    Serial.println(sentNodeRed ? "OK" : "GAGAL");
  }
}
