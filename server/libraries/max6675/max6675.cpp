// MAX6675 — Circuit Lab 3D implementation (MIT License, see LICENSE)
#include "max6675.h"

MAX6675::MAX6675(int8_t SCLK, int8_t CS, int8_t MISO) : sclk(SCLK), cs(CS), miso(MISO) {}

void MAX6675::init_pins() {
  if (ready) return;
  pinMode(cs, OUTPUT);
  digitalWrite(cs, HIGH);
  pinMode(sclk, OUTPUT);
  digitalWrite(sclk, LOW);
  pinMode(miso, INPUT);
  ready = true;
}

// อ่าน 8 บิต MSB ก่อน: ดึง SCK ลง (ชิปเลื่อนบิตถัดไปออก) → อ่าน SO → ยก SCK ขึ้น
// บิตแรก (D15) ออกมาตั้งแต่ CS ลง — ขอบลงแรกของ SCK ไม่มีเพราะ SCK อยู่ต่ำอยู่แล้ว
uint8_t MAX6675::spiread() {
  uint8_t d = 0;
  for (int8_t i = 7; i >= 0; i--) {
    digitalWrite(sclk, LOW);
    delayMicroseconds(10);
    if (digitalRead(miso)) d |= (1 << i);
    digitalWrite(sclk, HIGH);
    delayMicroseconds(10);
  }
  return d;
}

uint16_t MAX6675::readRaw() {
  init_pins();
  digitalWrite(sclk, LOW);
  digitalWrite(cs, LOW);
  delayMicroseconds(10);
  uint16_t v = spiread();
  v <<= 8;
  v |= spiread();
  digitalWrite(cs, HIGH); // เริ่มแปลงค่าครั้งถัดไป
  digitalWrite(sclk, LOW);
  return v;
}

float MAX6675::readCelsius() {
  uint16_t v = readRaw();
  if (v & 0x4) return NAN; // หัววัดขาด
  return (v >> 3) * 0.25;
}
