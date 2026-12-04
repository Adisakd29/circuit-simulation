// TinyGPS++ — Circuit Lab 3D implementation (MIT License, see LICENSE)
// Written from scratch from the NMEA 0183 sentence formats ($xxRMC, $xxGGA) as output by u-blox 6 receivers.
// The public API matches the commonly used subset of the TinyGPS++ library (encode, location, date, time, speed,
// course, altitude, satellites, hdop, isValid/isUpdated/age, distanceBetween, courseTo, cardinal, statistics)
// so typical sketches compile unchanged; no code was taken from that library (which is LGPL).
// ไม่มี: TinyGPSCustom (อ่านฟิลด์ประโยคอื่นเอง) — ใช้แล้วคอมไพล์ไม่ผ่าน
#ifndef CIRCUITLAB_TINYGPSPLUS_H
#define CIRCUITLAB_TINYGPSPLUS_H
#include <Arduino.h>
#include <limits.h>

#define _GPS_VERSION "1.0.3-circuitlab"
#define _GPS_MPH_PER_KNOT 1.15077945
#define _GPS_MPS_PER_KNOT 0.51444444
#define _GPS_KMPH_PER_KNOT 1.852
#define _GPS_MILES_PER_METER 0.00062137112
#define _GPS_KM_PER_METER 0.001
#define _GPS_FEET_PER_METER 3.2808399
#define _GPS_MAX_FIELD_SIZE 15

struct RawDegrees {
  uint16_t deg;
  uint32_t billionths;
  bool negative;
  RawDegrees() : deg(0), billionths(0), negative(false) {}
};

class TinyGPSPlus;

class TinyGPSLocation {
  friend class TinyGPSPlus;
public:
  bool isValid() const { return valid; }
  bool isUpdated() const { return updated; }
  uint32_t age() const { return valid ? millis() - stamp : (uint32_t)ULONG_MAX; }
  const RawDegrees &rawLat() { updated = false; return lat_; }
  const RawDegrees &rawLng() { updated = false; return lng_; }
  double lat();
  double lng();
  TinyGPSLocation() : valid(false), updated(false), stamp(0) {}
private:
  bool valid, updated;
  RawDegrees lat_, lng_, newLat, newLng;
  uint32_t stamp;
  void commit() { lat_ = newLat; lng_ = newLng; valid = updated = true; stamp = millis(); }
};

class TinyGPSDate {
  friend class TinyGPSPlus;
public:
  bool isValid() const { return valid; }
  bool isUpdated() const { return updated; }
  uint32_t age() const { return valid ? millis() - stamp : (uint32_t)ULONG_MAX; }
  // ddmmyy
  uint32_t value() { updated = false; return date; }
  uint16_t year();
  uint8_t month();
  uint8_t day();
  TinyGPSDate() : valid(false), updated(false), date(0), newDate(0), stamp(0) {}
private:
  bool valid, updated;
  uint32_t date, newDate, stamp;
  void commit() { date = newDate; valid = updated = true; stamp = millis(); }
};

class TinyGPSTime {
  friend class TinyGPSPlus;
public:
  bool isValid() const { return valid; }
  bool isUpdated() const { return updated; }
  uint32_t age() const { return valid ? millis() - stamp : (uint32_t)ULONG_MAX; }
  // hhmmsscc
  uint32_t value() { updated = false; return time; }
  uint8_t hour();
  uint8_t minute();
  uint8_t second();
  uint8_t centisecond();
  TinyGPSTime() : valid(false), updated(false), time(0), newTime(0), stamp(0) {}
private:
  bool valid, updated;
  uint32_t time, newTime, stamp;
  void commit() { time = newTime; valid = updated = true; stamp = millis(); }
};

class TinyGPSDecimal {
  friend class TinyGPSPlus;
public:
  bool isValid() const { return valid; }
  bool isUpdated() const { return updated; }
  uint32_t age() const { return valid ? millis() - stamp : (uint32_t)ULONG_MAX; }
  // ค่า × 100
  int32_t value() { updated = false; return val; }
  TinyGPSDecimal() : valid(false), updated(false), stamp(0), val(0), newval(0) {}
private:
  bool valid, updated;
  uint32_t stamp;
  int32_t val, newval;
  void commit() { val = newval; valid = updated = true; stamp = millis(); }
};

class TinyGPSInteger {
  friend class TinyGPSPlus;
public:
  bool isValid() const { return valid; }
  bool isUpdated() const { return updated; }
  uint32_t age() const { return valid ? millis() - stamp : (uint32_t)ULONG_MAX; }
  uint32_t value() { updated = false; return val; }
  TinyGPSInteger() : valid(false), updated(false), stamp(0), val(0), newval(0) {}
private:
  bool valid, updated;
  uint32_t stamp, val, newval;
  void commit() { val = newval; valid = updated = true; stamp = millis(); }
};

struct TinyGPSSpeed : TinyGPSDecimal {
  double knots() { return value() / 100.0; }
  double mph() { return _GPS_MPH_PER_KNOT * value() / 100.0; }
  double mps() { return _GPS_MPS_PER_KNOT * value() / 100.0; }
  double kmph() { return _GPS_KMPH_PER_KNOT * value() / 100.0; }
};
struct TinyGPSCourse : public TinyGPSDecimal { double deg() { return value() / 100.0; } };
struct TinyGPSAltitude : TinyGPSDecimal {
  double meters() { return value() / 100.0; }
  double miles() { return _GPS_MILES_PER_METER * value() / 100.0; }
  double kilometers() { return _GPS_KM_PER_METER * value() / 100.0; }
  double feet() { return _GPS_FEET_PER_METER * value() / 100.0; }
};
struct TinyGPSHDOP : TinyGPSDecimal { double hdop() { return value() / 100.0; } };

class TinyGPSPlus {
public:
  TinyGPSPlus();
  // ป้อนอักขระจาก GPS ทีละตัว — คืน true เมื่อจบประโยคที่เช็กซัมถูกต้อง
  bool encode(char c);
  TinyGPSPlus &operator<<(char c) { encode(c); return *this; }

  TinyGPSLocation location;
  TinyGPSDate date;
  TinyGPSTime time;
  TinyGPSSpeed speed;
  TinyGPSCourse course;
  TinyGPSAltitude altitude;
  TinyGPSInteger satellites;
  TinyGPSHDOP hdop;

  static const char *libraryVersion() { return _GPS_VERSION; }
  // ระยะทางตามวงกลมใหญ่ (เมตร) และทิศจากจุด 1 ไปจุด 2 (องศาจากเหนือ)
  static double distanceBetween(double lat1, double long1, double lat2, double long2);
  static double courseTo(double lat1, double long1, double lat2, double long2);
  static const char *cardinal(double course);
  static int32_t parseDecimal(const char *term);
  static void parseDegrees(const char *term, RawDegrees &deg);

  uint32_t charsProcessed() const { return chars; }
  uint32_t sentencesWithFix() const { return withFix; }
  uint32_t failedChecksum() const { return failed; }
  uint32_t passedChecksum() const { return passed; }

private:
  enum { S_OTHER = 0, S_GGA, S_RMC };
  uint8_t parity;
  bool isChecksumTerm;
  char term[_GPS_MAX_FIELD_SIZE];
  uint8_t curSentence;
  uint8_t termNumber;
  uint8_t termOffset;
  bool fixFlag;
  bool started;
  bool locSeen, dateSeen, timeSeen, speedSeen, courseSeen, altSeen, satSeen, hdopSeen;
  uint32_t chars, withFix, failed, passed;
  bool endOfTerm();
  static int fromHex(char a);
};
#endif
