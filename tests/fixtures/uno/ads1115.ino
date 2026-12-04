// รอบ 99: ADS1115 + Adafruit_ADS1X15 2.6.2 ต้นฉบับ (BSD) บน Uno
// SDA A4 · SCL A5 · ALRT → D2 (INT0, INPUT_PULLUP)
// A0 = 5 V × 10k/(10k+10k) · A1 = 3.3V ของ Uno · A2 = 5 V × 4.7k/14.7k · A3 = 5 V × R10/(10k+R10)
#include <Adafruit_ADS1X15.h>
Adafruit_ADS1115 ads;
volatile unsigned int alerts = 0;
void onAlert() { alerts++; }
void setup() {
  Serial.begin(115200);
  pinMode(2, INPUT_PULLUP);
  if (!ads.begin(0x48)) { Serial.println("NO ADS"); while (1) delay(10); }
  ads.setGain(GAIN_ONE); // ±4.096 V
  for (int c = 0; c < 4; c++) {
    int16_t v = ads.readADC_SingleEnded(c);
    Serial.print("S"); Serial.print(c); Serial.print(' '); Serial.print(v); Serial.print(' '); Serial.println(ads.computeVolts(v), 4);
  }
  int16_t d = ads.readADC_Differential_0_1();
  Serial.print("D01 "); Serial.print(d); Serial.print(' '); Serial.println(ads.computeVolts(d), 4);
  ads.setGain(GAIN_FOUR); // ±1.024 V — A0 2.5 V เกินช่วง
  Serial.print("CLIP "); Serial.println(ads.readADC_SingleEnded(0));
  ads.setGain(GAIN_ONE);
  // ตัวเปรียบเทียบบน A3: ขีดบน 2.0 V (แลตช์, active low)
  ads.startComparator_SingleEnded(3, 16000);
  attachInterrupt(digitalPinToInterrupt(2), onAlert, FALLING);
}
void loop() {
  int16_t v = ads.getLastConversionResults();
  noInterrupts(); unsigned int k = alerts; interrupts();
  Serial.print("C "); Serial.print(v); Serial.print(" P "); Serial.print(digitalRead(2)); Serial.print(" K "); Serial.println(k);
  delay(200);
}
