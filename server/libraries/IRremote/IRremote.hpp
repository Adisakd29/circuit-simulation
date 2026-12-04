// IRremote — Circuit Lab 3D implementation (MIT License, see LICENSE)
// Written from scratch: samples the receiver output every 50 µs with Timer2 (compare-match A) and decodes the NEC
// protocol (9 ms mark, 4.5 ms space, 32 bits LSB first; repeat code 9 ms + 2.25 ms). The public API matches the commonly
// used subset of the Arduino IRremote library — both the current style (IrReceiver.begin / decode() / decodedIRData /
// resume()) and the older style (IRrecv irrecv(pin); enableIRIn(); decode(&results); results.value) — so typical
// sketches compile unchanged; no code was taken from that library.
// ข้อจำกัด: ถอดรหัสเฉพาะ NEC (โปรโตคอลอื่นคืน UNKNOWN) · ใช้ Timer2 จึงใช้ร่วมกับ tone() ไม่ได้ (เหมือนไลบรารีเดิมบน Uno)
#ifndef CIRCUITLAB_IRREMOTE_HPP
#define CIRCUITLAB_IRREMOTE_HPP
#include <Arduino.h>

#define DECODE_NEC
#define ENABLE_LED_FEEDBACK true
#define DISABLE_LED_FEEDBACK false
#define USE_DEFAULT_FEEDBACK_LED_PIN 0
#define IRDATA_FLAGS_IS_REPEAT 0x01
#define IRDATA_FLAGS_IS_AUTO_REPEAT 0x02
#define IRDATA_FLAGS_PARITY_FAILED 0x04
#define IRDATA_FLAGS_WAS_OVERFLOW 0x40
#define REPEAT 0xFFFFFFFFUL
#define RAW_BUFFER_LENGTH 100

typedef enum { UNKNOWN = 0, NEC = 8 } decode_type_t;

struct IRData {
  decode_type_t protocol;
  uint16_t address;
  uint16_t command;
  uint32_t decodedRawData;
  uint16_t numberOfBits;
  uint8_t flags;
};

// รูปแบบผลแบบเดิม (IRremote 2.x): value = บิตเรียงตามลำดับที่รับ (บิตแรกอยู่บิตสูง) · REPEAT = กดค้าง
struct decode_results {
  decode_type_t decode_type;
  uint16_t address;
  uint32_t value;
  int16_t bits;
  uint16_t rawlen;
  bool overflow;
};

const char *getProtocolString(decode_type_t protocol);

class IRrecv {
public:
  IRrecv() {}
  explicit IRrecv(uint8_t pin) { recvPin = pin; }
  IRrecv(uint8_t pin, uint8_t feedbackLEDPin) { recvPin = pin; ledPin = feedbackLEDPin; }
  void begin(uint8_t pin, bool enableLEDFeedback = false, uint8_t feedbackLEDPin = USE_DEFAULT_FEEDBACK_LED_PIN);
  void enableIRIn();
  void start() { enableIRIn(); }
  void stop();
  void disableIRIn() { stop(); }
  bool available();
  bool isIdle();
  bool decode();
  bool decode(decode_results *results);
  void resume();
  void printIRResultShort(Print *aSerial);
  IRData decodedIRData;
  // ใช้ภายใน (ISR)
  void tick();

private:
  uint8_t recvPin = 0;
  uint8_t ledPin = 0;
  bool ledFeedback = false;
  bool decodeNec();
};

extern IRrecv IrReceiver;
#endif
