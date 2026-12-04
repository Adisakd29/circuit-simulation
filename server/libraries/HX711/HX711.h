// HX711 — Circuit Lab 3D implementation (MIT License, see LICENSE)
// Written from scratch from the AVIA HX711 datasheet (serial interface, PD_SCK pulse count → channel/gain, power down).
// The public API matches the widely used Arduino HX711 library (begin, is_ready, read, read_average, get_value,
// get_units, tare, set_scale, set_offset, set_gain, power_down, power_up) so typical sketches compile unchanged;
// no code was taken from that library.
#ifndef CIRCUITLAB_HX711_H
#define CIRCUITLAB_HX711_H
#include <Arduino.h>

class HX711 {
public:
  HX711() {}
  // gain: 128 หรือ 64 = ช่อง A · 32 = ช่อง B
  void begin(byte dout, byte pd_sck, byte gain = 128);
  bool is_ready();
  void wait_ready(unsigned long delay_ms = 0);
  bool wait_ready_retry(int retries = 3, unsigned long delay_ms = 0);
  bool wait_ready_timeout(unsigned long timeout = 1000, unsigned long delay_ms = 0);
  void set_gain(byte gain = 128);
  // ค่าดิบ 24 บิตแบบมีเครื่องหมาย (รอจน DOUT ต่ำก่อน)
  long read();
  long read_average(byte times = 10);
  double get_value(byte times = 1) { return read_average(times) - OFFSET; }
  float get_units(byte times = 1) { return get_value(times) / SCALE; }
  void tare(byte times = 10) { set_offset(read_average(times)); }
  void set_scale(float scale = 1.f) { SCALE = scale; }
  float get_scale() { return SCALE; }
  void set_offset(long offset = 0) { OFFSET = offset; }
  long get_offset() { return OFFSET; }
  void power_down();
  void power_up();

private:
  byte PD_SCK = 0, DOUT = 0, GAIN = 1;
  long OFFSET = 0;
  float SCALE = 1;
};
#endif
