// เซนเซอร์ชุด 6: VL6180X ด้วยไลบรารี Adafruit_VL6180X ต้นฉบับ (ตามตัวอย่าง vl6180x ของไลบรารี + พิมพ์รหัสสถานะ)
#include <Wire.h>
#include "Adafruit_VL6180X.h"
Adafruit_VL6180X vl = Adafruit_VL6180X();
void setup() {
  Serial.begin(115200);
  Serial.println(F("Adafruit VL6180x test!"));
  if (!vl.begin()) { Serial.println(F("Failed to find sensor")); while (1); }
  Serial.println(F("Sensor found!"));
}
void loop() {
  float lux = vl.readLux(VL6180X_ALS_GAIN_5);
  Serial.print(F("Lux: ")); Serial.println(lux);
  uint8_t range = vl.readRange();
  uint8_t status = vl.readRangeStatus();
  if (status == VL6180X_ERROR_NONE) { Serial.print(F("Range: ")); Serial.println(range); }
  else if (status == VL6180X_ERROR_NOCONVERGE) Serial.println(F("No convergence"));
  else if (status == VL6180X_ERROR_RANGEOFLOW) Serial.println(F("Range reading overflow"));
  else if (status == VL6180X_ERROR_RANGEUFLOW) Serial.println(F("Range reading underflow"));
  else { Serial.print(F("Status ")); Serial.println(status); }
  delay(50);
}
