// เซนเซอร์ชุด 5: MAX30102 ด้วยไลบรารี SparkFun MAX3010x ต้นฉบับ แบบ Example5_HeartRate (heartRate.h: checkForBeat)
// setup() ค่าเริ่มต้นของไลบรารี: LED 0x1F, เฉลี่ย 4, 3 ช่อง (ช่อง 3 ไม่มี LED บน MAX30102), 400 sps → 100 ตัวอย่าง/วินาที, 411 µs, 4096 nA
#include <Wire.h>
#include "MAX30105.h"
#include "heartRate.h"
MAX30105 particleSensor;
const byte RATE_SIZE = 4;
byte rates[RATE_SIZE];
byte rateSpot = 0;
long lastBeat = 0;
float beatsPerMinute;
int beatAvg;
byte n = 0;
void setup() {
  Serial.begin(115200);
  if (!particleSensor.begin(Wire, I2C_SPEED_FAST)) { Serial.println(F("NOTFOUND")); while (1); }
  particleSensor.setup();
  particleSensor.setPulseAmplitudeRed(0x0A);
  particleSensor.setPulseAmplitudeGreen(0);
  Serial.println(F("READY"));
}
void loop() {
  long irValue = particleSensor.getIR();
  if (checkForBeat(irValue) == true) {
    long delta = millis() - lastBeat;
    lastBeat = millis();
    beatsPerMinute = 60 / (delta / 1000.0);
    if (beatsPerMinute < 255 && beatsPerMinute > 20) {
      rates[rateSpot++] = (byte)beatsPerMinute;
      rateSpot %= RATE_SIZE;
      beatAvg = 0;
      for (byte x = 0; x < RATE_SIZE; x++) beatAvg += rates[x];
      beatAvg /= RATE_SIZE;
    }
    Serial.print(F("BEAT ")); Serial.print(beatsPerMinute); Serial.print(F(" AVG ")); Serial.println(beatAvg);
  }
  if (++n == 0) { Serial.print(F("IR ")); Serial.print(irValue); if (irValue < 50000) Serial.print(F(" No finger?")); Serial.println(); }
}
