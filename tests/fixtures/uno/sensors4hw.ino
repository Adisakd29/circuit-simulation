// เซนเซอร์ชุด 4 บน Uno แบบฮาร์ดแวร์: MAX6675 ทาง SPI.h (D13 SCK, D12 MISO, D10 CS) · GPS → Serial ฮาร์ดแวร์ (D0) 9600 + TinyGPS++
#include <SPI.h>
#include <TinyGPS++.h>

TinyGPSPlus gps;
const int CS = 10;
unsigned long last = 0;

uint16_t readTc() {
  SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
  digitalWrite(CS, LOW);
  uint16_t v = SPI.transfer16(0);
  digitalWrite(CS, HIGH);
  SPI.endTransaction();
  return v;
}

void setup() {
  Serial.begin(9600);
  pinMode(CS, OUTPUT);
  digitalWrite(CS, HIGH);
  SPI.begin();
  delay(300);
}

void loop() {
  while (Serial.available()) gps.encode(Serial.read());
  if (millis() - last >= 400) {
    last = millis();
    uint16_t v = readTc();
    Serial.print("W "); Serial.print(v, HEX);
    Serial.print(" G ");
    if (gps.location.isValid()) Serial.print(gps.location.lat(), 5); else Serial.print('-');
    Serial.print(" C "); Serial.println(gps.passedChecksum());
  }
}
