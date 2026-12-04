// เซนเซอร์ชุด 5: อัลกอริทึม SpO2 ของ Maxim บน Uno (บัฟเฟอร์ 16 บิตแบบตัวอย่างของ SparkFun) — ใช้ตรวจหน่วยความจำ:
// ตัวแปรคงที่ ≈ 1.87 KB จาก 2 KB (บัฟเฟอร์ 400 B + an_x/an_y ของอัลกอริทึม 800 B + Wire/Serial) เหลือสแตกไม่กี่สิบไบต์
#include <Wire.h>
#include "MAX30105.h"
#include "spo2_algorithm.h"
MAX30105 particleSensor;
uint16_t irBuffer[100];
uint16_t redBuffer[100];
extern char __bss_end;
int32_t spo2; int8_t validSPO2; int32_t heartRate; int8_t validHeartRate;
void setup() {
  Serial.begin(115200);
  if (!particleSensor.begin(Wire, I2C_SPEED_FAST)) { Serial.println(F("NOTFOUND")); while (1); }
  particleSensor.setup(60, 4, 2, 100, 411, 16384);
}
void loop() {
  Serial.print(F("FREE ")); Serial.println((int)SP - (int)&__bss_end);
  for (byte i = 0; i < 100; i++) {
    while (particleSensor.available() == false) particleSensor.check();
    redBuffer[i] = particleSensor.getFIFORed();
    irBuffer[i] = particleSensor.getFIFOIR();
    particleSensor.nextSample();
  }
  maxim_heart_rate_and_oxygen_saturation(irBuffer, 100, redBuffer, &spo2, &validSPO2, &heartRate, &validHeartRate);
  Serial.print(F("HR ")); Serial.print(heartRate); Serial.print(F(" SPO2 ")); Serial.println(spo2);
}
