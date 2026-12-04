// รอบ 102: MCP23017 (DIP-28) + Adafruit MCP23017 Arduino Library 2.3.2 ต้นฉบับ (BSD) บน Uno
// SDA A4 · SCL A5 (ตัวดึงขึ้น 4.7 kΩ บนเบรดบอร์ด) · A0–A2 → GND (0x20) · RESET → 5V
// GPA0 (ขา 21) → 1 kΩ → LED · GPB0 (ขา 1) ← D7 · INTA (ขา 20) → D2 (INT0) · MIRROR
#include <Adafruit_MCP23X17.h>
Adafruit_MCP23X17 mcp;
volatile unsigned int hits = 0;
void onInt() { hits++; }
void setup() {
  Serial.begin(115200);
  pinMode(7, OUTPUT); digitalWrite(7, HIGH);
  pinMode(2, INPUT);
  if (!mcp.begin_I2C(0x20)) { Serial.println("NO MCP"); while (1) delay(10); }
  Serial.println("OK");
  for (uint8_t p = 0; p < 16; p++) if (p != 8 && p != 9) mcp.pinMode(p, OUTPUT); // GPA7/GPB7 ต้องเป็นขาออก
  mcp.pinMode(8, INPUT_PULLUP);
  mcp.pinMode(9, INPUT_PULLUP);
  mcp.digitalWrite(0, HIGH);
  delay(2);
  Serial.print("A0 "); Serial.println(mcp.digitalRead(0));
  Serial.print("B "); Serial.print(mcp.digitalRead(8)); Serial.print(' '); Serial.println(mcp.digitalRead(9));
  mcp.setupInterrupts(true, false, LOW);
  mcp.setupInterruptPin(8, CHANGE);
  mcp.clearInterrupts();
  attachInterrupt(digitalPinToInterrupt(2), onInt, FALLING);
  Serial.print("I0 "); Serial.println(digitalRead(2));
  digitalWrite(7, LOW);
  delay(5);
  Serial.print("I1 "); Serial.print(hits); Serial.print(' '); Serial.print(digitalRead(2)); Serial.print(' ');
  Serial.print(mcp.getLastInterruptPin()); Serial.print(' '); Serial.println(mcp.getCapturedInterrupt(), HEX);
  Serial.print("I2 "); Serial.println(digitalRead(2));
  digitalWrite(7, HIGH);
  delay(5);
  Serial.print("I3 "); Serial.print(hits); Serial.print(' '); Serial.println(mcp.getLastInterruptPin());
  mcp.clearInterrupts();
  mcp.writeGPIOAB(0x8001);
  Serial.print("AB "); Serial.println(mcp.readGPIOAB(), HEX);
}
bool on = true;
void loop() {
  on = !on;
  mcp.digitalWrite(0, on);
  delay(250);
  Serial.print("L "); Serial.println(on);
}
