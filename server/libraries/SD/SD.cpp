/* SD.cpp — ดู SD.h (Circuit Lab 3D, MIT) */
#include "SD.h"

namespace SDLib {

SDClass SD;

/* ชื่อทางแบบไลบรารี SD: ทุกส่วนต้องเป็น 8.3 (ชื่อ 1–8 ตัว นามสกุล 0–3 ตัว) → แปลงเป็นตัวพิมพ์ใหญ่ */
static bool sdPath(const char* in, char* out, size_t n) {
  size_t o = 0;
  int base = 0, ext = -1;  // จำนวนอักษรของชื่อ / นามสกุลในส่วนปัจจุบัน (ext = -1: ยังไม่พบจุด)
  if (!in || n < 2) return false;
  if (*in == '/') { out[o++] = '/'; in++; }
  for (const char* p = in;; p++) {
    char c = *p;
    if (c == '/' || c == 0) {
      if (base == 0) {               // ส่วนว่าง: "//" หรือ "/" ท้ายทาง — ข้าม
        if (ext >= 0) return false;
        if (c == 0) break;
        continue;
      }
      if (ext == 0) return false;    // จุดท้ายชื่อ เช่น "LOG."
      base = 0; ext = -1;
      if (c == 0) break;
      if (o + 1 >= n) return false;
      out[o++] = '/';
      continue;
    }
    if (c == '.') {
      if (ext >= 0 || base == 0) return false;
      ext = 0;
    } else {
      if (c <= ' ' || strchr("\"*+,:;<=>?[\\]|", c)) return false;
      if (ext >= 0) { if (++ext > 3) return false; }
      else if (++base > 8) return false;
      if (c >= 'a' && c <= 'z') c -= 32;
    }
    if (o + 1 >= n) return false;
    out[o++] = c;
  }
  while (o > 1 && out[o - 1] == '/') o--;
  if (o == 0) out[o++] = '/';
  out[o] = 0;
  return true;
}

bool SDClass::begin(uint8_t csPin) { return begin(SD_SCK_MHZ(4), csPin); }
bool SDClass::begin(uint32_t clock, uint8_t csPin) {
  _ok = _fs.begin(SdSpiConfig(csPin, SHARED_SPI, clock));
  return _ok;
}
void SDClass::end() { _fs.end(); _ok = false; }

File SDClass::open(const char* filename, oflag_t mode) {
  char p[80];
  if (!_ok || !sdPath(filename, p, sizeof(p))) return File();
  File32* f = new File32();
  if (!f) return File();
  if (!f->open(&_fs, p, mode)) { delete f; return File(); }
  const char* last = strrchr(p, '/');
  return File(f, last && last[1] ? last + 1 : p);
}
bool SDClass::exists(const char* filepath) { char p[80]; return _ok && sdPath(filepath, p, sizeof(p)) && _fs.exists(p); }
bool SDClass::mkdir(const char* filepath) { char p[80]; return _ok && sdPath(filepath, p, sizeof(p)) && _fs.mkdir(p, true); }
bool SDClass::remove(const char* filepath) { char p[80]; return _ok && sdPath(filepath, p, sizeof(p)) && _fs.remove(p); }
bool SDClass::rmdir(const char* filepath) { char p[80]; return _ok && sdPath(filepath, p, sizeof(p)) && _fs.rmdir(p); }

File::File(File32* f, const char* name) : _f(f) {
  strncpy(_name, name, 12);
  _name[12] = 0;
}
size_t File::write(uint8_t b) { return write(&b, 1); }
size_t File::write(const uint8_t* buf, size_t size) {
  if (!_f) { setWriteError(); return 0; }
  _f->clearWriteError();
  size_t n = _f->write(buf, size);
  if (_f->getWriteError()) { setWriteError(); return 0; }
  return n;
}
int File::availableForWrite() { return _f ? _f->availableForWrite() : 0; }
int File::read() { return _f ? _f->read() : -1; }
int File::peek() { return _f ? _f->peek() : -1; }
int File::available() {
  if (!_f || _f->isDir()) return 0;
  uint32_t n = _f->fileSize() - _f->curPosition();
  return n > 0x7FFF ? 0x7FFF : (int)n;
}
void File::flush() { if (_f) _f->sync(); }
int File::read(void* buf, uint16_t nbyte) { return _f ? _f->read(buf, nbyte) : -1; }
bool File::seek(uint32_t pos) { return _f && _f->seekSet(pos); }
uint32_t File::position() { return _f ? _f->curPosition() : 0; }
uint32_t File::size() { return _f ? _f->fileSize() : 0; }
void File::close() {
  if (_f) { _f->close(); delete _f; _f = nullptr; }
}
File::operator bool() { return _f && _f->isOpen(); }
char* File::name() { return _name; }
bool File::isDirectory() { return _f && _f->isDir(); }
File File::openNextFile(oflag_t mode) {
  if (!_f || !_f->isDir()) return File();
  File32* f = new File32();
  if (!f) return File();
  // ข้ามรายการที่ซ่อน/ระบบ ไม่มี — ไลบรารี SD ต้นฉบับแสดงทุกรายการที่ไม่ใช่ . และ ..
  if (!f->openNext(_f, mode)) { delete f; return File(); }
  char n[13];
  if (!f->getSFN(n, sizeof(n))) n[0] = 0;
  return File(f, n);
}
void File::rewindDirectory() { if (_f && _f->isDir()) _f->rewind(); }

}  // namespace SDLib
