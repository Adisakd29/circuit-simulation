// รอบ 103: PCF8574 (DIP-16) + Adafruit PCF8574 1.1.2 ต้นฉบับ (BSD) บน Uno
// SDA A4 · SCL A5 (ตัวดึงขึ้น 4.7 kΩ บนเบรดบอร์ด) · A0–A2 → GND (0x20)
// P0 ขับ LED แบบขับต่ำ (5V → 1 kΩ → LED → P0) · P1 ← D7 · INT → D2 (INPUT_PULLUP, INT0)
#include <Adafruit_PCF8574.h>
Adafruit_PCF8574 pcf;
volatile unsigned int hits = 0;
void onInt() { hits++; }
void setup() {
  Serial.begin(115200);
  pinMode(7, OUTPUT); digitalWrite(7, HIGH);
  pinMode(2, INPUT_PULLUP);
  if (!pcf.begin(0x20, &Wire)) { Serial.println("NO PCF"); while (1) delay(10); }
  Serial.print("POR "); Serial.println(pcf.digitalReadByte(), HEX);
  for (uint8_t p = 1; p < 8; p++) pcf.pinMode(p, INPUT); // ไลบรารีเริ่มบัฟเฟอร์ที่ 0 — ต้องตั้งขาเข้าเป็น 1 ก่อน
  pcf.pinMode(0, OUTPUT);
  pcf.digitalWrite(0, LOW); // LED ติด
  delay(2);
  Serial.print("R "); Serial.print(pcf.digitalReadByte(), HEX); Serial.print(' '); Serial.println(digitalRead(2));
  attachInterrupt(digitalPinToInterrupt(2), onInt, FALLING);
  digitalWrite(7, LOW);
  delay(2);
  Serial.print("I1 "); Serial.print(hits); Serial.print(' '); Serial.print(digitalRead(2)); Serial.print(' ');
  Serial.print(pcf.digitalRead(1)); Serial.print(' '); Serial.println(digitalRead(2));
  digitalWrite(7, HIGH);
  delay(2);
  Serial.print("I2 "); Serial.print(hits); Serial.print(' '); Serial.println(pcf.digitalReadByte(), HEX);
}
bool on = true;
void loop() {
  on = !on;
  pcf.digitalWrite(0, on ? LOW : HIGH);
  delay(250);
  Serial.print("L "); Serial.println(on);
}
