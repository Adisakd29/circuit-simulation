// รอบ 98: INA3221 + Adafruit_INA3221 1.0.3 ต้นฉบับ (MIT) บน Uno
// SDA A4 · SCL A5 · CRI → D2 (INT0, INPUT_PULLUP) · WRN → D5 (INPUT_PULLUP) · VALID → D4 (ดึงขึ้นไป VPU บนโมดูล)
#include <Adafruit_INA3221.h>
Adafruit_INA3221 ina;
volatile unsigned int crit = 0;
void onCrit() { crit++; }
void setup() {
  Serial.begin(115200);
  pinMode(2, INPUT_PULLUP); pinMode(5, INPUT_PULLUP); pinMode(4, INPUT);
  if (!ina.begin(0x40, &Wire)) { Serial.println("NO INA"); while (1) delay(10); }
  Serial.print("ID "); Serial.print(ina.getManufacturerID(), HEX); Serial.print(' '); Serial.println(ina.getDieID(), HEX);
  for (uint8_t i = 0; i < 3; i++) ina.setShuntResistance(i, 0.05);
  ina.setAveragingMode(INA3221_AVG_4_SAMPLES);
  ina.setWarningAlertThreshold(0, 0.1);
  ina.setCriticalAlertThreshold(2, 0.2);
  ina.setPowerValidLimits(4.5, 4.8);
  attachInterrupt(digitalPinToInterrupt(2), onCrit, FALLING);
}
void loop() {
  for (uint8_t i = 0; i < 3; i++) {
    Serial.print('C'); Serial.print(i + 1); Serial.print(' ');
    Serial.print(ina.getBusVoltage(i), 3); Serial.print(' ');
    Serial.print(ina.getCurrentAmps(i) * 1000, 1); Serial.print(' ');
  }
  Serial.print("P "); Serial.print(digitalRead(2)); Serial.print(digitalRead(5)); Serial.print(digitalRead(4));
  Serial.print(" F "); Serial.print(ina.getFlags(), HEX);
  noInterrupts(); unsigned int k = crit; interrupts();
  Serial.print(" K "); Serial.println(k);
  delay(200);
}
