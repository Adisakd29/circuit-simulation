// DallasTemperature — Circuit Lab 3D implementation (MIT License, see LICENSE)
#include "DallasTemperature.h"

// คำสั่งตามเอกสาร DS18B20
#define DS_CONVERT 0x44
#define DS_READ_SP 0xBE
#define DS_WRITE_SP 0x4E
#define DS_COPY_SP 0x48
#define DS_READ_PWR 0xB4

static bool isDs18(uint8_t fam) { return fam == 0x28 || fam == 0x10 || fam == 0x22 || fam == 0x3B || fam == 0x42; }

bool DallasTemperature::validAddress(const uint8_t *a) { return OneWire::crc8(a, 7) == a[7]; }
bool DallasTemperature::validFamily(const uint8_t *a) { return isDs18(a[0]); }

void DallasTemperature::begin(void) {
  DeviceAddress a;
  devices = 0; ds18Count = 0; parasite = false; bitResolution = 9;
  if (!wire) return;
  wire->reset_search();
  while (wire->search(a)) {
    if (!validAddress(a)) continue;
    devices++;
    if (validFamily(a)) {
      ds18Count++;
      if (!parasite && readPowerSupply(a)) parasite = true;
      uint8_t r = getResolution(a);
      if (r > bitResolution) bitResolution = r;
    }
  }
}

bool DallasTemperature::getAddress(uint8_t *deviceAddress, uint8_t index) {
  if (!wire) return false;
  uint8_t depth = 0;
  wire->reset_search();
  while (depth <= index && wire->search(deviceAddress)) {
    if (depth == index && validAddress(deviceAddress)) return true;
    depth++;
  }
  return false;
}

bool DallasTemperature::readScratchPad(const uint8_t *deviceAddress, uint8_t *sp) {
  if (!wire->reset()) return false;
  wire->select(deviceAddress);
  wire->write(DS_READ_SP);
  for (uint8_t i = 0; i < 9; i++) sp[i] = wire->read();
  return wire->reset() == 1;
}

bool DallasTemperature::isConnected(const uint8_t *deviceAddress, uint8_t *sp) {
  bool ok = readScratchPad(deviceAddress, sp);
  // สายลอย/ไม่มีอุปกรณ์อ่านได้ FF ทุกไบต์ — CRC ของ FF×8 ไม่ใช่ FF จึงถูกปฏิเสธด้วย
  return ok && OneWire::crc8(sp, 8) == sp[8];
}
bool DallasTemperature::isConnected(const uint8_t *deviceAddress) { ScratchPad sp; return isConnected(deviceAddress, sp); }

void DallasTemperature::writeScratchPad(const uint8_t *deviceAddress, const uint8_t *sp) {
  wire->reset();
  wire->select(deviceAddress);
  wire->write(DS_WRITE_SP);
  wire->write(sp[2]);
  wire->write(sp[3]);
  if (deviceAddress[0] != 0x10) wire->write(sp[4]);
  wire->reset();
  wire->select(deviceAddress);
  // คัดลอกลง EEPROM: ใช้เวลา ≤ 10 ms (ขับสายสูงไว้สำหรับโหมด parasite)
  wire->write(DS_COPY_SP, parasite);
  delay(20);
  if (parasite) wire->depower();
  wire->reset();
}

bool DallasTemperature::readPowerSupply(const uint8_t *deviceAddress) {
  bool para = false;
  if (!wire->reset()) return false;
  if (deviceAddress) wire->select(deviceAddress); else wire->skip();
  wire->write(DS_READ_PWR);
  if (wire->read_bit() == 0) para = true;
  wire->reset();
  return para;
}

void DallasTemperature::setResolution(uint8_t newResolution) {
  bitResolution = constrain(newResolution, 9, 12);
  DeviceAddress a;
  for (uint8_t i = 0; i < devices; i++) if (getAddress(a, i)) setResolution(a, bitResolution, true);
}

uint8_t DallasTemperature::getResolution(const uint8_t *deviceAddress) {
  if (deviceAddress[0] == 0x10) return 12; // DS18S20 ความละเอียดคงที่ (ขยายได้ด้วย COUNT_REMAIN)
  ScratchPad sp;
  if (!isConnected(deviceAddress, sp)) return 0;
  return 9 + ((sp[4] >> 5) & 3);
}

bool DallasTemperature::setResolution(const uint8_t *deviceAddress, uint8_t newResolution, bool skipGlobal) {
  newResolution = constrain(newResolution, 9, 12);
  ScratchPad sp;
  if (!isConnected(deviceAddress, sp)) return false;
  if (deviceAddress[0] != 0x10) {
    uint8_t cfg = (uint8_t)(0x1F | ((newResolution - 9) << 5));
    if (sp[4] != cfg) { sp[4] = cfg; writeScratchPad(deviceAddress, sp); }
  }
  if (!skipGlobal) {
    bitResolution = newResolution;
    DeviceAddress a;
    for (uint8_t i = 0; i < devices; i++) if (getAddress(a, i)) { uint8_t r = getResolution(a); if (r > bitResolution) bitResolution = r; }
  }
  return true;
}

// เวลาแปลงค่าสูงสุดตามเอกสาร: 9 บิต 93.75 ms, 10 บิต 187.5 ms, 11 บิต 375 ms, 12 บิต 750 ms
int16_t DallasTemperature::millisToWaitForConversion(uint8_t res) {
  switch (res) { case 9: return 94; case 10: return 188; case 11: return 375; default: return 750; }
}

bool DallasTemperature::isConversionComplete(void) { return wire->read_bit() == 1; }

void DallasTemperature::blockTillConversionComplete(uint8_t resolution, unsigned long start) {
  unsigned long limit = (unsigned long)millisToWaitForConversion(resolution);
  if (checkForConversion && !parasite) {
    // ไฟเลี้ยงภายนอก: ช่องอ่านได้ 0 ระหว่างแปลงค่า และ 1 เมื่อเสร็จ (เอกสาร: Convert T)
    while (!isConversionComplete() && millis() - start < limit) yield();
  } else {
    unsigned long d = limit - (millis() - start);
    if ((long)d > 0) delay(d);
    if (parasite) wire->depower();
  }
}

DallasTemperature::request_t DallasTemperature::requestTemperatures(void) {
  request_t req = { false, millis() };
  if (!wire || !wire->reset()) return req;
  wire->skip();
  wire->write(DS_CONVERT, parasite);
  req.result = true;
  if (waitForConversion) blockTillConversionComplete(bitResolution, req.timestamp);
  return req;
}

DallasTemperature::request_t DallasTemperature::requestTemperaturesByAddress(const uint8_t *deviceAddress) {
  request_t req = { false, millis() };
  uint8_t res = getResolution(deviceAddress);
  if (res == 0 || !wire->reset()) return req;
  wire->select(deviceAddress);
  wire->write(DS_CONVERT, parasite);
  req.result = true;
  if (waitForConversion) blockTillConversionComplete(res, req.timestamp);
  return req;
}

DallasTemperature::request_t DallasTemperature::requestTemperaturesByIndex(uint8_t index) {
  DeviceAddress a;
  if (!getAddress(a, index)) { request_t r = { false, millis() }; return r; }
  return requestTemperaturesByAddress(a);
}

// ค่าดิบ 1/128 °C: DS18B20/DS1822 = รีจิสเตอร์ 16 บิต (1/16 °C) × 8 · DS18S20 = ค่า 0.5 °C ปรับด้วย COUNT_REMAIN ตามเอกสาร DS18S20
int32_t DallasTemperature::calculateTemperature(const uint8_t *deviceAddress, const uint8_t *sp) {
  int16_t raw = (int16_t)(((uint16_t)sp[1] << 8) | sp[0]);
  if (deviceAddress[0] == 0x10) {
    int32_t t = ((int32_t)(raw & 0xFFFE) << 6) - 32 + (((int32_t)(sp[7] - sp[6]) << 7) / sp[7]);
    return t;
  }
  return (int32_t)raw << 3;
}

int32_t DallasTemperature::getTemp(const uint8_t *deviceAddress) {
  ScratchPad sp;
  if (!isConnected(deviceAddress, sp)) return DEVICE_DISCONNECTED_RAW;
  return calculateTemperature(deviceAddress, sp);
}

float DallasTemperature::getTempC(const uint8_t *deviceAddress) { return rawToCelsius(getTemp(deviceAddress)); }
float DallasTemperature::getTempF(const uint8_t *deviceAddress) { return rawToFahrenheit(getTemp(deviceAddress)); }
float DallasTemperature::getTempCByIndex(uint8_t index) {
  DeviceAddress a;
  if (!getAddress(a, index)) return DEVICE_DISCONNECTED_C;
  return getTempC(a);
}
float DallasTemperature::getTempFByIndex(uint8_t index) {
  DeviceAddress a;
  if (!getAddress(a, index)) return DEVICE_DISCONNECTED_F;
  return getTempF(a);
}

void DallasTemperature::setHighAlarmTemp(const uint8_t *deviceAddress, int8_t celsius) {
  ScratchPad sp;
  if (isConnected(deviceAddress, sp)) { sp[2] = (uint8_t)celsius; writeScratchPad(deviceAddress, sp); }
}
void DallasTemperature::setLowAlarmTemp(const uint8_t *deviceAddress, int8_t celsius) {
  ScratchPad sp;
  if (isConnected(deviceAddress, sp)) { sp[3] = (uint8_t)celsius; writeScratchPad(deviceAddress, sp); }
}
int8_t DallasTemperature::getHighAlarmTemp(const uint8_t *deviceAddress) { ScratchPad sp; return isConnected(deviceAddress, sp) ? (int8_t)sp[2] : DEVICE_DISCONNECTED_C; }
int8_t DallasTemperature::getLowAlarmTemp(const uint8_t *deviceAddress) { ScratchPad sp; return isConnected(deviceAddress, sp) ? (int8_t)sp[3] : DEVICE_DISCONNECTED_C; }

// เตือนตามเอกสาร: T ≤ TL หรือ T > TH (เทียบเฉพาะส่วนจำนวนเต็ม บิต 11–4)
bool DallasTemperature::hasAlarm(const uint8_t *deviceAddress) {
  ScratchPad sp;
  if (!isConnected(deviceAddress, sp)) return false;
  int16_t t = (int16_t)(((uint16_t)sp[1] << 8) | sp[0]) >> 4;
  return t <= (int8_t)sp[3] || t > (int8_t)sp[2];
}
