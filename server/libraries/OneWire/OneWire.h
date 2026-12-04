// OneWire — Circuit Lab 3D implementation (MIT License, see LICENSE)
// Written from scratch from the Maxim/Analog Devices 1-Wire timing (application note 126) and ROM search
// algorithm (application note 187). The public API matches the widely used Arduino OneWire library so common
// sketches compile unchanged; no code was taken from that library.
#ifndef CIRCUITLAB_ONEWIRE_H
#define CIRCUITLAB_ONEWIRE_H
#include <Arduino.h>

class OneWire {
public:
  OneWire() {}
  explicit OneWire(uint8_t pin) { begin(pin); }
  void begin(uint8_t pin);
  // รีเซ็ตบัส: คืน 1 เมื่อมีอุปกรณ์ตอบ (presence) · 0 = ไม่มีอุปกรณ์หรือสายค้างต่ำ
  uint8_t reset(void);
  void select(const uint8_t rom[8]);
  void skip(void);
  // power = 1: หลังเขียนไบต์ขับสายสูงค้าง (strong pull-up สำหรับโหมด parasite) จนกว่าจะเรียก depower()
  void write(uint8_t v, uint8_t power = 0);
  void write_bytes(const uint8_t *buf, uint16_t count, bool power = 0);
  uint8_t read(void);
  void read_bytes(uint8_t *buf, uint16_t count);
  void write_bit(uint8_t v);
  uint8_t read_bit(void);
  void depower(void);
  void reset_search();
  void target_search(uint8_t family_code);
  bool search(uint8_t *newAddr, bool search_mode = true);
  static uint8_t crc8(const uint8_t *addr, uint8_t len);
  static bool check_crc16(const uint8_t *input, uint16_t len, const uint8_t *inverted_crc, uint16_t crc = 0);
  static uint16_t crc16(const uint8_t *input, uint16_t len, uint16_t crc = 0);

private:
  volatile uint8_t *inReg = 0;
  volatile uint8_t *outReg = 0;
  volatile uint8_t *modeReg = 0;
  uint8_t mask = 0;
  // สถานะการค้นหา ROM (AN187)
  uint8_t romNo[8];
  uint8_t lastDiscrepancy = 0;
  uint8_t lastFamilyDiscrepancy = 0;
  bool lastDevice = false;
  inline void lineLow() { *outReg &= ~mask; *modeReg |= mask; }
  inline void lineRelease() { *modeReg &= ~mask; *outReg &= ~mask; }
  inline uint8_t lineRead() { return (*inReg & mask) ? 1 : 0; }
};
#endif
