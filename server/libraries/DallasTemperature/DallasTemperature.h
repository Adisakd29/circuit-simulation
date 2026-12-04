// DallasTemperature — Circuit Lab 3D implementation (MIT License, see LICENSE)
// Written from scratch from the DS18B20 datasheet (Maxim/Analog Devices). The public API matches the commonly used
// subset of the Arduino DallasTemperature library so typical sketches compile unchanged; no code was taken from it.
// รองรับ DS18B20 / DS18S20 / DS1822 (family 28h 10h 22h) แบบมีไฟเลี้ยง VDD · โหมด parasite: ขับสายสูงระหว่างแปลงค่า (ตามเอกสาร)
#ifndef CIRCUITLAB_DALLASTEMPERATURE_H
#define CIRCUITLAB_DALLASTEMPERATURE_H
#include <Arduino.h>
#include <OneWire.h>

#define DEVICE_DISCONNECTED_C -127
#define DEVICE_DISCONNECTED_F -196.6
#define DEVICE_DISCONNECTED_RAW -7040

typedef uint8_t DeviceAddress[8];
typedef uint8_t ScratchPad[9];

class DallasTemperature {
public:
  struct request_t {
    bool result;
    unsigned long timestamp;
    operator bool() { return result; }
  };
  DallasTemperature() {}
  explicit DallasTemperature(OneWire *w) : wire(w) {}
  void setOneWire(OneWire *w) { wire = w; }
  void begin(void);
  uint8_t getDeviceCount(void) { return devices; }
  uint8_t getDS18Count(void) { return ds18Count; }
  bool validAddress(const uint8_t *deviceAddress);
  bool validFamily(const uint8_t *deviceAddress);
  bool getAddress(uint8_t *deviceAddress, uint8_t index);
  bool isConnected(const uint8_t *deviceAddress);
  bool isConnected(const uint8_t *deviceAddress, uint8_t *scratchPad);
  bool readScratchPad(const uint8_t *deviceAddress, uint8_t *scratchPad);
  void writeScratchPad(const uint8_t *deviceAddress, const uint8_t *scratchPad);
  bool readPowerSupply(const uint8_t *deviceAddress = nullptr);
  uint8_t getResolution() { return bitResolution; }
  void setResolution(uint8_t newResolution);
  uint8_t getResolution(const uint8_t *deviceAddress);
  bool setResolution(const uint8_t *deviceAddress, uint8_t newResolution, bool skipGlobalBitResolutionCalculation = false);
  void setWaitForConversion(bool flag) { waitForConversion = flag; }
  bool getWaitForConversion(void) { return waitForConversion; }
  void setCheckForConversion(bool flag) { checkForConversion = flag; }
  bool getCheckForConversion(void) { return checkForConversion; }
  bool isConversionComplete(void);
  int16_t millisToWaitForConversion(uint8_t bitResolution);
  int16_t millisToWaitForConversion() { return millisToWaitForConversion(bitResolution); }
  request_t requestTemperatures(void);
  request_t requestTemperaturesByAddress(const uint8_t *deviceAddress);
  request_t requestTemperaturesByIndex(uint8_t index);
  // ค่าดิบในหน่วย 1/128 °C (แบบเดียวกับไลบรารีเดิม) · DEVICE_DISCONNECTED_RAW เมื่ออ่านไม่ได้
  int32_t getTemp(const uint8_t *deviceAddress);
  float getTempC(const uint8_t *deviceAddress);
  float getTempF(const uint8_t *deviceAddress);
  float getTempCByIndex(uint8_t index);
  float getTempFByIndex(uint8_t index);
  bool isParasitePowerMode(void) { return parasite; }
  void setHighAlarmTemp(const uint8_t *deviceAddress, int8_t celsius);
  void setLowAlarmTemp(const uint8_t *deviceAddress, int8_t celsius);
  int8_t getHighAlarmTemp(const uint8_t *deviceAddress);
  int8_t getLowAlarmTemp(const uint8_t *deviceAddress);
  bool hasAlarm(const uint8_t *deviceAddress);
  static float toFahrenheit(float celsius) { return celsius * 1.8f + 32.0f; }
  static float toCelsius(float fahrenheit) { return (fahrenheit - 32.0f) * 0.555555556f; }
  static float rawToCelsius(int32_t raw) { return raw <= DEVICE_DISCONNECTED_RAW ? DEVICE_DISCONNECTED_C : (float)raw * 0.0078125f; }
  static float rawToFahrenheit(int32_t raw) { return raw <= DEVICE_DISCONNECTED_RAW ? DEVICE_DISCONNECTED_F : toFahrenheit(rawToCelsius(raw)); }

private:
  OneWire *wire = nullptr;
  uint8_t devices = 0, ds18Count = 0, bitResolution = 9;
  bool parasite = false, waitForConversion = true, checkForConversion = true;
  void blockTillConversionComplete(uint8_t resolution, unsigned long start);
  int32_t calculateTemperature(const uint8_t *deviceAddress, const uint8_t *sp);
};
#endif
