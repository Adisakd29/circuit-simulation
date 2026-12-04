// เซนเซอร์ชุด 6: VL6180X ด้วยไลบรารี VL6180X ของ Pololu ต้นฉบับ (ตามตัวอย่าง RangeSingleShotScaling) — วนสเกล ×1 ×2 ×3 + วัดแสง
#include <Wire.h>
#include <VL6180X.h>
VL6180X sensor;
byte n = 0;
void setup() {
  Serial.begin(115200);
  Wire.begin();
  sensor.init();
  sensor.configureDefault();
  sensor.setTimeout(500);
  Serial.println(F("READY"));
}
void loop() {
  byte sc = (n++ % 3) + 1;
  sensor.setScaling(sc);
  Serial.print(F("SC ")); Serial.print(sensor.getScaling());
  Serial.print(F(" R ")); Serial.print(sensor.readRangeSingleMillimeters());
  if (sensor.timeoutOccurred()) Serial.print(F(" TIMEOUT"));
  Serial.print(F(" A ")); Serial.println(sensor.readAmbientSingle());
}
