// รอบ 101: MCP4725 + Adafruit MCP4725 2.0.2 ต้นฉบับ (BSD) บน Uno
// SDA A4 · SCL A5 · VCC 5V · VOUT → A0 (analogRead) · A0 ของโมดูลปล่อย → 0x62
#include <Adafruit_MCP4725.h>
#include <Wire.h>
Adafruit_MCP4725 dac;
void st(const char *tag) {
  Wire.requestFrom(0x62, 5);
  uint8_t b[5]; for (int i = 0; i < 5; i++) b[i] = Wire.read();
  Serial.print(tag); Serial.print(' '); Serial.print(b[0], HEX); Serial.print(' ');
  Serial.print(((uint16_t)b[1] << 4) | (b[2] >> 4)); Serial.print(' ');
  Serial.print((b[3] >> 5) & 3); Serial.print(' '); Serial.println((((uint16_t)b[3] & 0x0F) << 8) | b[4]);
}
void setup() {
  Serial.begin(115200);
  if (!dac.begin(0x62)) { Serial.println("NO DAC"); while (1) delay(10); }
  st("POR");
  delay(2); Serial.print("MID "); Serial.println(analogRead(A0));
  const uint16_t codes[] = {0, 1024, 2048, 4095};
  for (int i = 0; i < 4; i++) { dac.setVoltage(codes[i], false); delay(2); Serial.print("V"); Serial.print(codes[i]); Serial.print(' '); Serial.println(analogRead(A0)); }
  dac.setVoltage(3000, true);
  st("BUSY");
  dac.setVoltage(100, false); // ถูกละเลยระหว่างเขียน EEPROM
  delay(2); Serial.print("IGN "); Serial.println(analogRead(A0));
  delay(40);
  st("DONE");
  Wire.beginTransmission(0x62); Wire.write(0x10 | 0x0B); Wire.write(0xB8); Wire.endTransmission(); // Fast Mode PD = 01 (1 kΩ) รหัส 3000
  delay(2); st("PD"); Serial.print("PDV "); Serial.println(analogRead(A0));
  Wire.beginTransmission(0x00); Wire.write(0x09); Wire.endTransmission(); // General Call wake-up
  delay(2); Serial.print("WAKE "); Serial.println(analogRead(A0));
  Wire.beginTransmission(0x00); Wire.write(0x06); Wire.endTransmission(); // General Call reset → EEPROM
  delay(2); st("RST"); Serial.print("RSTV "); Serial.println(analogRead(A0));
}
void loop() {
  // คลื่นสามเหลี่ยม 0 → 4095 ทีละ 512
  static uint16_t v = 0; static int8_t dir = 1;
  dac.setVoltage(v, false);
  v += dir * 512; if (v >= 4095) { v = 4095; dir = -1; } if (v == 0 || v > 4095) { v = 0; dir = 1; }
  delay(20);
}
