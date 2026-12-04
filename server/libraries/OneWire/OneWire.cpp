// OneWire — Circuit Lab 3D implementation (MIT License, see LICENSE)
#include "OneWire.h"

void OneWire::begin(uint8_t pin) {
  uint8_t port = digitalPinToPort(pin);
  mask = digitalPinToBitMask(pin);
  inReg = portInputRegister(port);
  outReg = portOutputRegister(port);
  modeReg = portModeRegister(port);
  lineRelease();
  reset_search();
}

// AN126 ช่วงเวลามาตรฐาน: รีเซ็ต H 480 µs / I 70 µs / J 410 µs · เขียน 1: A 6 µs + B 64 µs · เขียน 0: C 60 µs + D 10 µs · อ่าน: A 6 µs, E 9 µs, F 55 µs
uint8_t OneWire::reset(void) {
  uint8_t retries = 125;
  lineRelease();
  // รอให้สายกลับสูง (ตัวดึงขึ้น) ไม่เกิน ≈ 250 µs
  do {
    if (--retries == 0) return 0;
    delayMicroseconds(2);
  } while (!lineRead());
  noInterrupts();
  lineLow();
  interrupts();
  delayMicroseconds(480);
  noInterrupts();
  lineRelease();
  delayMicroseconds(70);
  uint8_t present = !lineRead();
  interrupts();
  delayMicroseconds(410);
  return present;
}

void OneWire::write_bit(uint8_t v) {
  noInterrupts();
  lineLow();
  if (v & 1) {
    delayMicroseconds(6);
    lineRelease();
    interrupts();
    delayMicroseconds(64);
  } else {
    delayMicroseconds(60);
    lineRelease();
    interrupts();
    delayMicroseconds(10);
  }
}

uint8_t OneWire::read_bit(void) {
  noInterrupts();
  lineLow();
  delayMicroseconds(3);
  lineRelease();
  delayMicroseconds(9);
  uint8_t r = lineRead();
  interrupts();
  delayMicroseconds(53);
  return r;
}

void OneWire::write(uint8_t v, uint8_t power) {
  for (uint8_t k = 0; k < 8; k++) write_bit((v >> k) & 1);
  if (power) { noInterrupts(); *outReg |= mask; *modeReg |= mask; interrupts(); }
}

void OneWire::write_bytes(const uint8_t *buf, uint16_t count, bool power) {
  for (uint16_t i = 0; i < count; i++) write(buf[i]);
  if (power) { noInterrupts(); *outReg |= mask; *modeReg |= mask; interrupts(); }
}

uint8_t OneWire::read(void) {
  uint8_t r = 0;
  for (uint8_t k = 0; k < 8; k++) if (read_bit()) r |= (uint8_t)(1 << k);
  return r;
}

void OneWire::read_bytes(uint8_t *buf, uint16_t count) { for (uint16_t i = 0; i < count; i++) buf[i] = read(); }

void OneWire::select(const uint8_t rom[8]) {
  write(0x55);
  for (uint8_t i = 0; i < 8; i++) write(rom[i]);
}

void OneWire::skip(void) { write(0xCC); }

void OneWire::depower(void) { noInterrupts(); lineRelease(); interrupts(); }

void OneWire::reset_search() {
  lastDiscrepancy = 0;
  lastDevice = false;
  lastFamilyDiscrepancy = 0;
  for (uint8_t i = 0; i < 8; i++) romNo[i] = 0;
}

void OneWire::target_search(uint8_t family_code) {
  romNo[0] = family_code;
  for (uint8_t i = 1; i < 8; i++) romNo[i] = 0;
  lastDiscrepancy = 64;
  lastFamilyDiscrepancy = 0;
  lastDevice = false;
}

// ค้นหา ROM ตาม AN187: ทุกบิตอ่านบิตและบิตกลับของทุกอุปกรณ์ (wired-AND) แล้วเขียนทิศที่เลือก
bool OneWire::search(uint8_t *newAddr, bool search_mode) {
  uint8_t idBit = 1, lastZero = 0, romByte = 0, romMask = 1;
  bool found = false;
  if (!lastDevice) {
    if (!reset()) { reset_search(); return false; }
    write(search_mode ? 0xF0 : 0xEC);
    do {
      uint8_t b = read_bit(), cb = read_bit();
      if (b && cb) break; // ไม่มีอุปกรณ์ตอบ
      uint8_t dir;
      if (b != cb) dir = b;
      else {
        if (idBit < lastDiscrepancy) dir = (romNo[romByte] & romMask) ? 1 : 0;
        else dir = (idBit == lastDiscrepancy) ? 1 : 0;
        if (dir == 0) { lastZero = idBit; if (lastZero < 9) lastFamilyDiscrepancy = lastZero; }
      }
      if (dir) romNo[romByte] |= romMask; else romNo[romByte] &= ~romMask;
      write_bit(dir);
      idBit++;
      romMask <<= 1;
      if (romMask == 0) { romByte++; romMask = 1; }
    } while (romByte < 8);
    if (idBit >= 65) {
      lastDiscrepancy = lastZero;
      if (lastDiscrepancy == 0) lastDevice = true;
      found = true;
    }
  }
  if (!found || !romNo[0]) { reset_search(); return false; }
  for (uint8_t i = 0; i < 8; i++) newAddr[i] = romNo[i];
  return true;
}

// CRC-8 แบบ Dallas/Maxim: X^8 + X^5 + X^4 + 1 เลื่อนบิตต่ำก่อน (พหุนามกลับด้าน 0x8C) ค่าเริ่ม 0
uint8_t OneWire::crc8(const uint8_t *addr, uint8_t len) {
  uint8_t crc = 0;
  while (len--) {
    uint8_t x = *addr++;
    for (uint8_t k = 0; k < 8; k++) {
      uint8_t mix = (crc ^ x) & 1;
      crc >>= 1;
      if (mix) crc ^= 0x8C;
      x >>= 1;
    }
  }
  return crc;
}

// CRC-16 แบบ Dallas/Maxim: X^16 + X^15 + X^2 + 1 (พหุนามกลับด้าน 0xA001)
uint16_t OneWire::crc16(const uint8_t *input, uint16_t len, uint16_t crc) {
  while (len--) {
    crc ^= *input++;
    for (uint8_t k = 0; k < 8; k++) crc = (crc & 1) ? (crc >> 1) ^ 0xA001 : crc >> 1;
  }
  return crc;
}

bool OneWire::check_crc16(const uint8_t *input, uint16_t len, const uint8_t *inverted_crc, uint16_t crc) {
  crc = ~crc16(input, len, crc);
  return (crc & 0xFF) == inverted_crc[0] && (crc >> 8) == inverted_crc[1];
}
