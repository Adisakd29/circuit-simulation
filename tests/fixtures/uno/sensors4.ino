// เซนเซอร์ชุด 4 บน Uno: MAX6675 (ไลบรารี max6675 สลับขาเอง D6/D7/D8) · ACS712 → A0 · GPS → SoftwareSerial D4 + TinyGPS++
#include <max6675.h>
#include <SoftwareSerial.h>
#include <TinyGPS++.h>

MAX6675 tc(6, 7, 8);
SoftwareSerial ss(4, 3);
TinyGPSPlus gps;
unsigned long last = 0;

void setup() {
  Serial.begin(115200);
  ss.begin(9600);
  delay(300);
}

void loop() {
  while (ss.available()) gps.encode(ss.read());
  if (millis() - last >= 400) {
    last = millis();
    float c = tc.readCelsius();
    int a = analogRead(A0);
    Serial.print("T ");
    if (isnan(c)) Serial.print("open"); else Serial.print(c, 2);
    Serial.print(" A "); Serial.print(a);
    Serial.print(" G ");
    if (gps.location.isValid()) { Serial.print(gps.location.lat(), 6); Serial.print(','); Serial.print(gps.location.lng(), 6); } else Serial.print('-');
    Serial.print(" S "); Serial.print(gps.satellites.value());
    Serial.print(" K "); Serial.print(gps.speed.kmph(), 1);
    Serial.print(" U "); Serial.print(gps.time.hour()); Serial.print(':'); Serial.print(gps.time.minute()); Serial.print(':'); Serial.print(gps.time.second());
    Serial.print(" D "); Serial.print(gps.date.year()); Serial.print('-'); Serial.print(gps.date.month()); Serial.print('-'); Serial.print(gps.date.day());
    Serial.print(" C "); Serial.print(gps.passedChecksum()); Serial.print('/'); Serial.println(gps.failedChecksum());
  }
}
