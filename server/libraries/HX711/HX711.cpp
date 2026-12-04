// HX711 — Circuit Lab 3D implementation (MIT License, see LICENSE)
#include "HX711.h"

void HX711::begin(byte dout, byte pd_sck, byte gain) {
  PD_SCK = pd_sck;
  DOUT = dout;
  pinMode(PD_SCK, OUTPUT);
  pinMode(DOUT, INPUT);
  set_gain(gain);
}

bool HX711::is_ready() { return digitalRead(DOUT) == LOW; }

void HX711::wait_ready(unsigned long delay_ms) {
  while (!is_ready()) delay(delay_ms);
}

bool HX711::wait_ready_retry(int retries, unsigned long delay_ms) {
  for (int k = 0; k < retries; k++) {
    if (is_ready()) return true;
    delay(delay_ms);
  }
  return false;
}

bool HX711::wait_ready_timeout(unsigned long timeout, unsigned long delay_ms) {
  unsigned long start = millis();
  while (millis() - start < timeout) {
    if (is_ready()) return true;
    delay(delay_ms);
  }
  return false;
}

// พัลส์เพิ่มหลัง 24 บิต: 1 = ช่อง A ×128, 2 = ช่อง B ×32, 3 = ช่อง A ×64 (รวม 25/26/27 พัลส์ — เอกสาร HX711)
void HX711::set_gain(byte gain) {
  switch (gain) {
    case 64: GAIN = 3; break;
    case 32: GAIN = 2; break;
    default: GAIN = 1; break;
  }
  // ค่าตั้งมีผลกับการแปลงครั้งถัดไป: อ่านทิ้งหนึ่งครั้ง
  digitalWrite(PD_SCK, LOW);
  read();
}

long HX711::read() {
  wait_ready();
  unsigned long v = 0;
  // ปิดอินเทอร์รัปต์ระหว่างเลื่อนบิต: PD_SCK สูงนานเกิน 60 µs = HX711 เข้าโหมดปิดเครื่อง (ข้อมูลขาด)
  noInterrupts();
  for (byte i = 0; i < 24; i++) {
    digitalWrite(PD_SCK, HIGH);
    delayMicroseconds(1);
    v = (v << 1) | (digitalRead(DOUT) ? 1UL : 0UL);
    digitalWrite(PD_SCK, LOW);
    delayMicroseconds(1);
  }
  for (byte i = 0; i < GAIN; i++) {
    digitalWrite(PD_SCK, HIGH);
    delayMicroseconds(1);
    digitalWrite(PD_SCK, LOW);
    delayMicroseconds(1);
  }
  interrupts();
  // ขยายเครื่องหมายจาก 24 บิต
  if (v & 0x800000UL) v |= 0xFF000000UL;
  return (long)v;
}

long HX711::read_average(byte times) {
  if (times == 0) times = 1;
  long sum = 0;
  for (byte i = 0; i < times; i++) {
    sum += read();
    delay(0);
  }
  return sum / times;
}

void HX711::power_down() {
  digitalWrite(PD_SCK, LOW);
  digitalWrite(PD_SCK, HIGH);
}

void HX711::power_up() {
  digitalWrite(PD_SCK, LOW);
}
