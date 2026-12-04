// รอบ 97: Tiny RTC (DS1307) + RTClib 2.1.4 ต้นฉบับ (Adafruit, MIT) บน Uno
// SDA A4 · SCL A5 · SQ → D2 (INT0) นับขอบลงของคลื่น 1 Hz
#include <RTClib.h>
RTC_DS1307 rtc;
volatile unsigned long ticks = 0;
void tick() { ticks++; }
void setup() {
  Serial.begin(115200);
  if (!rtc.begin()) { Serial.println("NO RTC"); while (1) delay(10); }
  Serial.print("RUN "); Serial.println(rtc.isrunning());
  if (!rtc.isrunning()) rtc.adjust(DateTime(2026, 12, 31, 23, 59, 58));
  rtc.writeSqwPinMode(DS1307_SquareWave1HZ);
  Serial.print("SQW "); Serial.println(rtc.readSqwPinMode(), HEX);
  uint8_t w[3] = {0x11, 0x22, 0x33};
  rtc.writenvram(0, 0x5A);
  rtc.writenvram(53, w, 3);
  uint8_t r[3];
  rtc.readnvram(r, 3, 53);
  Serial.print("NV "); Serial.print(rtc.readnvram(0), HEX); Serial.print(' ');
  for (int i = 0; i < 3; i++) { Serial.print(r[i], HEX); Serial.print(' '); }
  Serial.println();
  attachInterrupt(digitalPinToInterrupt(2), tick, FALLING);
}
void loop() {
  DateTime n = rtc.now();
  char buf[] = "YYYY-MM-DD hh:mm:ss";
  Serial.print("T "); Serial.print(n.toString(buf));
  Serial.print(" W "); Serial.print(n.dayOfTheWeek());
  noInterrupts(); unsigned long k = ticks; interrupts();
  Serial.print(" K "); Serial.println(k);
  delay(250);
}
