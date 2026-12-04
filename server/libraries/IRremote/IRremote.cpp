// IRremote — Circuit Lab 3D implementation (MIT License, see LICENSE)
#include "IRremote.hpp"

IRrecv IrReceiver;

// สถานะตัวเก็บสัญญาณ (ISR ทุก 50 µs)
static IRrecv *active = nullptr;
static volatile uint8_t *inReg = nullptr;
static uint8_t inMask = 0;
static volatile uint8_t rawbuf[RAW_BUFFER_LENGTH];
static volatile uint8_t rawlen = 0;
static volatile uint16_t ticks = 0;
static volatile bool level = false; // true = กำลังเป็น mark (ขาออกตัวรับต่ำ)
static volatile bool frameDone = false;
static volatile bool overflow = false;
static uint32_t lastRaw = 0;
static uint16_t lastAddr = 0, lastCmd = 0;
static bool haveLast = false;

#define TICK_US 50
#define GAP_TICKS 100 // ช่องว่าง > 5 ms = จบหนึ่งชุดรหัส

void IRrecv::begin(uint8_t pin, bool enableLEDFeedback, uint8_t feedbackLEDPin) {
  recvPin = pin;
  ledFeedback = enableLEDFeedback;
  ledPin = feedbackLEDPin ? feedbackLEDPin : LED_BUILTIN;
  enableIRIn();
}

void IRrecv::enableIRIn() {
  active = this;
  pinMode(recvPin, INPUT);
  if (ledFeedback) pinMode(ledPin, OUTPUT);
  uint8_t port = digitalPinToPort(recvPin);
  inReg = portInputRegister(port);
  inMask = digitalPinToBitMask(recvPin);
  noInterrupts();
  // Timer2 โหมด CTC พรีสเกล 8 → ขัดจังหวะทุก 50 µs (F_CPU / 8 / 20000)
  TCCR2A = _BV(WGM21);
  TCCR2B = _BV(CS21);
  OCR2A = (uint8_t)(F_CPU / 8 / 20000 - 1);
  TCNT2 = 0;
  TIMSK2 = _BV(OCIE2A);
  rawlen = 0; ticks = 0; level = false; frameDone = false; overflow = false;
  interrupts();
}

void IRrecv::stop() { TIMSK2 &= ~_BV(OCIE2A); }

void IRrecv::resume() {
  noInterrupts();
  rawlen = 0; ticks = 0; level = false; frameDone = false; overflow = false;
  interrupts();
}

bool IRrecv::available() { return frameDone; }
bool IRrecv::isIdle() { return !frameDone && rawlen == 0; }

void IRrecv::tick() {
  bool mark = !(*inReg & inMask);
  if (ledFeedback) digitalWrite(ledPin, mark ? HIGH : LOW);
  if (frameDone) return; // รอ resume()
  if (mark == level) {
    if (ticks < 0xFFFF) ticks++;
    // จบชุดรหัส: อยู่ในช่วงว่างนานเกิน 5 ms หลังจากรับไปแล้วอย่างน้อยหนึ่ง mark
    if (!level && rawlen > 0 && ticks > GAP_TICKS) frameDone = true;
    return;
  }
  // ระดับเปลี่ยน: บันทึกความยาวช่วงที่จบลง (ช่วงว่างก่อน mark แรกไม่บันทึก)
  if (level || rawlen > 0) {
    if (rawlen < RAW_BUFFER_LENGTH) rawbuf[rawlen++] = ticks > 255 ? 255 : (uint8_t)ticks;
    else overflow = true;
  }
  level = mark;
  ticks = 1;
}

ISR(TIMER2_COMPA_vect) { if (active) active->tick(); }

static bool near(uint8_t v, uint8_t lo, uint8_t hi) { return v >= lo && v <= hi; }

// NEC (หน่วย 50 µs): mark นำ 9 ms ≈ 180 · ช่องนำ 4.5 ms ≈ 90 (ข้อมูล) / 2.25 ms ≈ 45 (รหัสซ้ำ)
// บิต: mark 562.5 µs ≈ 11 · ช่อง 562.5 µs ≈ 11 (บิต 0) / 1687.5 µs ≈ 34 (บิต 1)
bool IRrecv::decodeNec() {
  uint8_t n = rawlen;
  if (n < 3 || !near(rawbuf[0], 150, 220)) return false;
  if (near(rawbuf[1], 35, 55) && near(rawbuf[2], 6, 18)) {
    if (!haveLast) return false;
    decodedIRData.protocol = NEC;
    decodedIRData.address = lastAddr;
    decodedIRData.command = lastCmd;
    decodedIRData.decodedRawData = lastRaw;
    decodedIRData.numberOfBits = 0;
    decodedIRData.flags = IRDATA_FLAGS_IS_REPEAT;
    return true;
  }
  if (!near(rawbuf[1], 75, 105) || n < 67) return false;
  uint32_t raw = 0;
  for (uint8_t k = 0; k < 32; k++) {
    uint8_t m = rawbuf[2 + 2 * k], s = rawbuf[3 + 2 * k];
    if (!near(m, 6, 18)) return false;
    if (near(s, 25, 42)) raw |= (1UL << k);
    else if (!near(s, 6, 18)) return false;
  }
  uint8_t a = raw & 0xFF, na = (raw >> 8) & 0xFF, c = (raw >> 16) & 0xFF, nc = (raw >> 24) & 0xFF;
  decodedIRData.protocol = NEC;
  decodedIRData.address = ((a ^ na) == 0xFF) ? a : (uint16_t)(raw & 0xFFFF); // NEC แบบขยาย: ที่อยู่ 16 บิต
  decodedIRData.command = c;
  decodedIRData.decodedRawData = raw;
  decodedIRData.numberOfBits = 32;
  decodedIRData.flags = ((c ^ nc) == 0xFF) ? 0 : IRDATA_FLAGS_PARITY_FAILED;
  lastRaw = raw; lastAddr = decodedIRData.address; lastCmd = c; haveLast = true;
  return true;
}

bool IRrecv::decode() {
  if (!frameDone) return false;
  decodedIRData.flags = 0;
  if (!decodeNec()) {
    decodedIRData.protocol = UNKNOWN;
    decodedIRData.address = 0;
    decodedIRData.command = 0;
    decodedIRData.decodedRawData = 0;
    decodedIRData.numberOfBits = rawlen / 2;
    decodedIRData.flags = overflow ? IRDATA_FLAGS_WAS_OVERFLOW : 0;
  }
  return true;
}

bool IRrecv::decode(decode_results *r) {
  if (!decode()) return false;
  r->decode_type = decodedIRData.protocol;
  r->address = decodedIRData.address;
  r->rawlen = rawlen;
  r->overflow = overflow;
  if (decodedIRData.protocol == NEC && (decodedIRData.flags & IRDATA_FLAGS_IS_REPEAT)) { r->value = REPEAT; r->bits = 0; return true; }
  // แบบเดิม: บิตแรกที่รับอยู่บิตสูงสุด
  uint32_t v = 0, raw = decodedIRData.decodedRawData;
  for (uint8_t k = 0; k < 32; k++) v = (v << 1) | ((raw >> k) & 1);
  r->value = decodedIRData.protocol == NEC ? v : 0;
  r->bits = decodedIRData.protocol == NEC ? 32 : 0;
  return true;
}

const char *getProtocolString(decode_type_t p) { return p == NEC ? "NEC" : "UNKNOWN"; }

void IRrecv::printIRResultShort(Print *s) {
  s->print(F("Protocol="));
  s->print(getProtocolString(decodedIRData.protocol));
  if (decodedIRData.protocol == UNKNOWN) { s->print(F(" (")); s->print(rawlen); s->println(F(" timing entries)")); return; }
  s->print(F(" Address=0x"));
  s->print(decodedIRData.address, HEX);
  s->print(F(" Command=0x"));
  s->print(decodedIRData.command, HEX);
  if (decodedIRData.flags & IRDATA_FLAGS_IS_REPEAT) { s->println(F(" Repeat")); return; }
  s->print(F(" Raw-Data=0x"));
  s->print(decodedIRData.decodedRawData, HEX);
  s->print(F(" 32 bits LSB first"));
  if (decodedIRData.flags & IRDATA_FLAGS_PARITY_FAILED) s->print(F(" Parity fail"));
  s->println();
}
