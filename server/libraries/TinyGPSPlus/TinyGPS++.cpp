// TinyGPS++ — Circuit Lab 3D implementation (MIT License, see LICENSE)
#include "TinyGPS++.h"
#include <math.h>
#include <string.h>
#include <stdlib.h>

TinyGPSPlus::TinyGPSPlus()
  : parity(0), isChecksumTerm(false), curSentence(S_OTHER), termNumber(0), termOffset(0), fixFlag(false), started(false),
    locSeen(false), dateSeen(false), timeSeen(false), speedSeen(false), courseSeen(false), altSeen(false), satSeen(false), hdopSeen(false),
    chars(0), withFix(0), failed(0), passed(0) { term[0] = 0; }

int TinyGPSPlus::fromHex(char a) {
  if (a >= 'A' && a <= 'F') return a - 'A' + 10;
  if (a >= 'a' && a <= 'f') return a - 'a' + 10;
  return a - '0';
}

bool TinyGPSPlus::encode(char c) {
  ++chars;
  switch (c) {
    case ',':
      parity ^= (uint8_t)c;
      // fall through
    case '\r':
    case '\n':
    case '*': {
      bool done = false;
      if (started && termOffset < sizeof(term)) {
        term[termOffset] = 0;
        done = endOfTerm();
      }
      ++termNumber;
      termOffset = 0;
      isChecksumTerm = c == '*';
      if (c == '\r' || c == '\n') started = false;
      return done;
    }
    case '$':
      started = true;
      termNumber = termOffset = 0;
      parity = 0;
      curSentence = S_OTHER;
      isChecksumTerm = false;
      fixFlag = false;
      locSeen = dateSeen = timeSeen = speedSeen = courseSeen = altSeen = satSeen = hdopSeen = false;
      return false;
    default:
      if (termOffset < sizeof(term) - 1) term[termOffset++] = c;
      if (!isChecksumTerm) parity ^= (uint8_t)c;
      return false;
  }
}

// ฟิลด์จบแล้ว: ประโยคที่รู้จัก (RMC, GGA จากระบบใดก็ได้ GP/GN/GL/GA) เก็บค่าไว้ชั่วคราว · จบที่เช็กซัมถูก → บันทึกจริง
bool TinyGPSPlus::endOfTerm() {
  if (isChecksumTerm) {
    if (strlen(term) < 2) { ++failed; return false; }
    uint8_t cs = (uint8_t)(16 * fromHex(term[0]) + fromHex(term[1]));
    if (cs != parity) { ++failed; return false; }
    ++passed;
    if (fixFlag) ++withFix;
    if (curSentence == S_RMC || curSentence == S_GGA) {
      if (timeSeen) time.commit();
      if (fixFlag) {
        if (locSeen) location.commit();
        if (curSentence == S_RMC) { if (dateSeen) date.commit(); if (speedSeen) speed.commit(); if (courseSeen) course.commit(); }
        if (curSentence == S_GGA && altSeen) altitude.commit();
      } else if (curSentence == S_RMC && dateSeen) date.commit();
      if (curSentence == S_GGA) { if (satSeen) satellites.commit(); if (hdopSeen) hdop.commit(); }
    }
    return true;
  }
  if (termNumber == 0) {
    size_t n = strlen(term);
    curSentence = n == 5 && strcmp(term + 2, "RMC") == 0 ? S_RMC : n == 5 && strcmp(term + 2, "GGA") == 0 ? S_GGA : S_OTHER;
    return false;
  }
  if (curSentence == S_OTHER || !term[0]) return false;
  const uint8_t k = termNumber;
  if (curSentence == S_RMC) {
    switch (k) {
      case 1: time.newTime = (uint32_t)parseDecimal(term); timeSeen = true; break;
      case 2: fixFlag = term[0] == 'A'; break;
      case 3: parseDegrees(term, location.newLat); locSeen = true; break;
      case 4: location.newLat.negative = term[0] == 'S'; break;
      case 5: parseDegrees(term, location.newLng); break;
      case 6: location.newLng.negative = term[0] == 'W'; break;
      case 7: speed.newval = parseDecimal(term); speedSeen = true; break;
      case 8: course.newval = parseDecimal(term); courseSeen = true; break;
      case 9: date.newDate = (uint32_t)atol(term); dateSeen = true; break;
    }
  } else {
    switch (k) {
      case 1: time.newTime = (uint32_t)parseDecimal(term); timeSeen = true; break;
      case 2: parseDegrees(term, location.newLat); locSeen = true; break;
      case 3: location.newLat.negative = term[0] == 'S'; break;
      case 4: parseDegrees(term, location.newLng); break;
      case 5: location.newLng.negative = term[0] == 'W'; break;
      case 6: fixFlag = term[0] > '0'; break;
      case 7: satellites.newval = (uint32_t)atol(term); satSeen = true; break;
      case 8: hdop.newval = parseDecimal(term); hdopSeen = true; break;
      case 9: altitude.newval = parseDecimal(term); altSeen = true; break;
    }
  }
  return false;
}

// "123.45" → 12345 (ค่า × 100, ตัดทศนิยมเกิน 2 ตำแหน่ง)
int32_t TinyGPSPlus::parseDecimal(const char *t) {
  bool neg = *t == '-';
  if (neg) ++t;
  int32_t v = 100L * atol(t);
  while (*t >= '0' && *t <= '9') ++t;
  if (*t == '.') {
    if (t[1] >= '0' && t[1] <= '9') {
      v += 10 * (t[1] - '0');
      if (t[2] >= '0' && t[2] <= '9') v += t[2] - '0';
    }
  }
  return neg ? -v : v;
}

// "dddmm.mmmmm" → องศา + ส่วนพันล้านขององศา (นาที ÷ 60 คำนวณแบบจำนวนเต็ม ไม่เสียความละเอียดบน AVR ที่ double = 32 บิต)
void TinyGPSPlus::parseDegrees(const char *t, RawDegrees &deg) {
  uint32_t whole = (uint32_t)atol(t);
  uint32_t minutes = whole % 100;
  // นาทีในหน่วย 1e-7 นาที
  uint32_t m7 = minutes * 10000000UL;
  while (*t >= '0' && *t <= '9') ++t;
  if (*t == '.') {
    uint32_t mul = 1000000UL;
    for (++t; *t >= '0' && *t <= '9' && mul > 0; ++t, mul /= 10) m7 += (uint32_t)(*t - '0') * mul;
  }
  deg.deg = (uint16_t)(whole / 100);
  // 1e-7 นาที × (1e9 / (60 × 1e7)) = × 5/3 (ปัดเศษ)
  deg.billionths = (m7 * 5UL + 1) / 3;
  deg.negative = false;
}

double TinyGPSLocation::lat() {
  updated = false;
  double v = lat_.deg + lat_.billionths / 1000000000.0;
  return lat_.negative ? -v : v;
}
double TinyGPSLocation::lng() {
  updated = false;
  double v = lng_.deg + lng_.billionths / 1000000000.0;
  return lng_.negative ? -v : v;
}

uint16_t TinyGPSDate::year() { updated = false; return (uint16_t)(date % 100) + 2000; }
uint8_t TinyGPSDate::month() { updated = false; return (date / 100) % 100; }
uint8_t TinyGPSDate::day() { updated = false; return date / 10000; }
uint8_t TinyGPSTime::hour() { updated = false; return time / 1000000; }
uint8_t TinyGPSTime::minute() { updated = false; return (time / 10000) % 100; }
uint8_t TinyGPSTime::second() { updated = false; return (time / 100) % 100; }
uint8_t TinyGPSTime::centisecond() { updated = false; return time % 100; }

double TinyGPSPlus::distanceBetween(double lat1, double long1, double lat2, double long2) {
  // สูตร haversine รัศมีโลกเฉลี่ย 6372795 m
  double dl = radians(long1 - long2);
  double p1 = radians(lat1), p2 = radians(lat2);
  double a = sin((p2 - p1) / 2), b = sin(dl / 2);
  double h = a * a + cos(p1) * cos(p2) * b * b;
  return 2 * 6372795.0 * asin(sqrt(h));
}

double TinyGPSPlus::courseTo(double lat1, double long1, double lat2, double long2) {
  double dl = radians(long2 - long1);
  double p1 = radians(lat1), p2 = radians(lat2);
  double y = sin(dl) * cos(p2);
  double x = cos(p1) * sin(p2) - sin(p1) * cos(p2) * cos(dl);
  double c = atan2(y, x);
  if (c < 0) c += 2 * PI;
  return degrees(c);
}

const char *TinyGPSPlus::cardinal(double course) {
  static const char *names[] = {"N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"};
  int i = (int)((course + 11.25) / 22.5);
  return names[i % 16];
}
