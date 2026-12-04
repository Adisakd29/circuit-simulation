// รอบ 104: TCA9548A + MCP4725 สองตัวที่อยู่เดียวกัน (0x62) บน Uno — ฟังก์ชัน tcaselect แบบในคู่มือของ Adafruit + Adafruit MCP4725 2.0.2
// SDA A4 · SCL A5 · ช่อง 0 → DAC1 (EEPROM 1000, VOUT → A0) · ช่อง 1 → DAC2 (EEPROM 3000, VOUT → A1)
#include <Wire.h>
#include <Adafruit_MCP4725.h>
#define TCAADDR 0x70
Adafruit_MCP4725 dac;
void tcaselect(uint8_t i) {
  if (i > 7) return;
  Wire.beginTransmission(TCAADDR);
  Wire.write(1 << i);
  Wire.endTransmission();
}
void scan(const char *tag) {
  Serial.print(tag);
  for (uint8_t a = 1; a < 127; a++) { Wire.beginTransmission(a); if (Wire.endTransmission() == 0) { Serial.print(" 0x"); Serial.print(a, HEX); } }
  Serial.println();
}
uint16_t ee() {
  Wire.requestFrom(0x62, 5);
  uint8_t b[5]; for (int i = 0; i < 5; i++) b[i] = Wire.read();
  return (((uint16_t)b[3] & 0x0F) << 8) | b[4];
}
void setup() {
  Serial.begin(115200);
  Wire.begin();
  scan("S");
  tcaselect(0); scan("S0");
  Serial.print("E0 "); Serial.println(ee());
  dac.begin(0x62); dac.setVoltage(1024, false);
  tcaselect(1);
  Serial.print("E1 "); Serial.println(ee());
  dac.begin(0x62); dac.setVoltage(3072, false);
  Wire.requestFrom(TCAADDR, 1); Serial.print("REG "); Serial.println(Wire.read());
  delay(2);
  Serial.print("A "); Serial.print(analogRead(A0)); Serial.print(' '); Serial.println(analogRead(A1));
  Wire.beginTransmission(TCAADDR); Wire.write(0x03); Wire.endTransmission();
  Serial.print("BOTH "); Serial.println(ee());
}
void loop() { delay(100); }
