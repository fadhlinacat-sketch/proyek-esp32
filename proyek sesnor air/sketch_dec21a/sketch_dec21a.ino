#include <WiFi.h>
#include <PubSubClient.h>

// =================KONFIGURASI WIFI=================
const char* ssid = "TIF";
const char* password = "PASSWORD_WIFI";

// =================KONFIGURASI MQTT=================
const char* mqtt_server = "10.40.2.3";
const int mqtt_port = 1883;

// Jika broker menggunakan autentikasi, masukkan username dan password.
const char* mqtt_user = "nama_user_mqtt";
const char* mqtt_password = "pass_user_mqtt";

// =================MQTT TOPIC=================
const char* mqtt_topic = "praktikum/iot";

// ================SENSOR TOUCH=================
#define TOUCH_PIN 4

// =================MQTT CLIENT================
WiFiClient espClient;
PubSubClient client(espClient);

unsigned long lastPublish = 0;
const long interval = 1000;

// =================KONEKSI WIFI=================
void setup_wifi() {
  Serial.println();
  Serial.println("Menghubungkan ke WiFi...");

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

// =================KONEKSI MQTT=================
void reconnect() {
  while (!client.connected()) {
    Serial.print("Menghubungkan MQTT Broker...");

    String clientId = "ESP32-Touch-";
    clientId += String((uint32_t)ESP.getEfuseMac(), HEX);

    bool connected;

    if (strlen(mqtt_user) > 0) {
      connected = client.connect(
        clientId.c_str(),
        mqtt_user,
        mqtt_password
      );
    } else {
      connected = client.connect(clientId.c_str());
    }

    if (connected) {
      Serial.println("MQTT Terhubung!");
      Serial.print("Broker: ");
      Serial.println(mqtt_server);
      Serial.print("Topic: ");
      Serial.println(mqtt_topic);
    } else {
      Serial.print("Gagal, status: ");
      Serial.println(client.state());
      Serial.println("Mencoba kembali...");
      delay(3000);
    }
  }
}

// ================SETUP=================
void setup() {
  Serial.begin(115200);
  delay(1000);

  Serial.println("==============================");
  Serial.println("PRAKTIKUM ESP32 MQTT");
  Serial.println("==============================");

  setup_wifi();

  client.setServer(mqtt_server, mqtt_port);

  Serial.println("Konfigurasi MQTT selesai.");
}

// ===============LOOP==================
void loop() {
  if (WiFi.status() != WL_CONNECTED) {
    WiFi.reconnect();
    delay(500);
    return;
  }

  if (!client.connected()) {
    reconnect();
  }

  client.loop();

  if (millis() - lastPublish >= interval) {
    lastPublish = millis();

    int touchValue = touchRead(TOUCH_PIN);
    String status;

    if (touchValue < 1800) {
      status = "TERSENTUH";
    } else {
      status = "TIDAK TERSENTUH";
    }

    // FORMAT DATA JSON
    char payload[150];

    snprintf(
      payload,
      sizeof(payload),
      "{\"nilai_touch\":%d,\"status\":\"%s\"}",
      touchValue,
      status.c_str()
    );

    // KIRIM DATA KE MQTT
    bool sent = client.publish(
      mqtt_topic,
      payload
    );

    Serial.print("Nilai Touch: ");
    Serial.print(touchValue);
    Serial.print(" | Status: ");
    Serial.print(status);

    if (sent) {
      Serial.println(" | MQTT TERKIRIM");
    } else {
      Serial.println(" | MQTT GAGAL");
    }
  }
}