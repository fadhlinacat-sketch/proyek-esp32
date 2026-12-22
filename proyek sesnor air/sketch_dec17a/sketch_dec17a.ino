
#define WATER_PIN 34

void setup() {
  Serial.begin(115200);
}

void loop() {
  int nilaiAir = analogRead(WATER_PIN);

  Serial.print("Nilai Water Sensor: ");
  Serial.println(nilaiAir);

  delay(1000);
}
