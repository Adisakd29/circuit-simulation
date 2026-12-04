// MAX6675 — Circuit Lab 3D implementation (MIT License, see LICENSE)
// Written from scratch from the Maxim MAX6675 datasheet (read-only serial interface: CS low → D15 on SO,
// data changes on SCK falling edge, 16 bits D15..D0, D14–D3 = temperature × 4, D2 = open thermocouple).
// The public API matches the widely used Arduino "MAX6675 library" (constructor (SCLK, CS, MISO), readCelsius,
// readFahrenheit) so typical sketches compile unchanged; no code was taken from that library.
#ifndef CIRCUITLAB_MAX6675_H
#define CIRCUITLAB_MAX6675_H
#include <Arduino.h>

class MAX6675 {
public:
  // ขาสลับเอง (bit-bang): SCK, CS, SO (MISO)
  MAX6675(int8_t SCLK, int8_t CS, int8_t MISO);
  void begin() { init_pins(); }
  // อุณหภูมิ °C (ละเอียด 0.25 °C) · คืน NAN เมื่อหัววัดขาด (บิต D2) · อ่านห่างกัน ≥ 220 ms (เวลาแปลงค่าของชิป)
  float readCelsius();
  float readFahrenheit() { float c = readCelsius(); return isnan(c) ? c : c * 9.0 / 5.0 + 32; }
  float readFarenheit() { return readFahrenheit(); }
  // คำ 16 บิตดิบตามเอกสาร
  uint16_t readRaw();
private:
  int8_t sclk, cs, miso;
  bool ready = false;
  void init_pins();
  uint8_t spiread();
};
#endif
