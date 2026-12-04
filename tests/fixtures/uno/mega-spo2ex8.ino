// เซนเซอร์ชุด 5: MAX30102 + อัลกอริทึม SpO2 ของ Maxim บน Mega 2560 (RAM 8 KB, บัฟเฟอร์ 32 บิต) ค่าตั้งเดียวกับ Example8_SPO2 ของ SparkFun
// รูปแบบการอ่านเดียวกับ Example8_SPO2: getRed()/getIR() หลัง available() — ทั้งสองฟังก์ชันเรียก safeCheck() ที่รอตัวอย่างใหม่ทุกครั้ง
// บัฟเฟอร์จึงได้ตัวอย่างห่างกัน 2–3 ตัว แต่อัลกอริทึมคิดว่าเป็น 25 ตัวอย่าง/วินาที
#include <Wire.h>
#include "MAX30105.h"
#include "spo2_algorithm.h"
MAX30105 particleSensor;
uint32_t irBuffer[100];
uint32_t redBuffer[100];
int32_t spo2; int8_t validSPO2; int32_t heartRate; int8_t validHeartRate;
void setup() {
  Serial.begin(115200);
  if (!particleSensor.begin(Wire, I2C_SPEED_FAST)) { Serial.println(F("NOTFOUND")); while (1); }
  Serial.print(F("REV ")); Serial.println(particleSensor.getRevisionID());
  particleSensor.setup(60, 4, 2, 100, 411, 4096);
  Serial.print(F("T ")); Serial.println(particleSensor.readTemperature(), 2);
}
void loop() {
  for (byte i = 0; i < 100; i++) {
    while (particleSensor.available() == false) particleSensor.check();
    redBuffer[i] = particleSensor.getRed();
    irBuffer[i] = particleSensor.getIR();
    particleSensor.nextSample();
  }
  maxim_heart_rate_and_oxygen_saturation(irBuffer, 100, redBuffer, &spo2, &validSPO2, &heartRate, &validHeartRate);
  Serial.print(F("HR ")); Serial.print(heartRate); Serial.print(F(" HV ")); Serial.print(validHeartRate);
  Serial.print(F(" SPO2 ")); Serial.print(spo2); Serial.print(F(" SV ")); Serial.print(validSPO2);
  Serial.print(F(" IR ")); Serial.print(irBuffer[99]); Serial.print(F(" RED ")); Serial.println(redBuffer[99]);
}
