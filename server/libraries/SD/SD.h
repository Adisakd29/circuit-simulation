/*
 * SD.h — API แบบไลบรารี SD ของ Arduino (SD.begin/open/exists/mkdir/remove/rmdir, File อ่าน/เขียน/ไดเรกทอรี)
 * เขียนใหม่ใน Circuit Lab 3D (MIT) จากเอกสารอ้างอิง API บน arduino.cc — ไม่ได้ใช้โค้ดของไลบรารี SD ต้นฉบับ (GPL-3.0)
 * ชั้นล่างใช้ SdFat 2.3.1 (MIT) แบบ FAT16/FAT32 (SdFat32 / File32)
 * พฤติกรรมที่ทำให้เหมือนไลบรารีต้นฉบับ: ชื่อไฟล์แบบ 8.3 เท่านั้น (ยาวกว่านั้นเปิดไม่ได้), ชื่อถูกแปลงเป็นตัวพิมพ์ใหญ่,
 *   File::name() คืนชื่อสั้น 8.3, FILE_WRITE = อ่าน/เขียน/สร้าง/ต่อท้าย, File คัดลอกได้ (ชี้ไฟล์เดียวกัน — close() แล้วสำเนาอื่นใช้ไม่ได้)
 * ไม่มี: คลาสรุ่นเก่า Sd2Card / SdVolume / SdFile (ตัวอย่าง CardInfo)
 */
#ifndef CIRCUITLAB_SD_H
#define CIRCUITLAB_SD_H
#include <Arduino.h>
#include <SPI.h>
// SdFat ประกาศชนิดชื่อ File ไว้เอง — เปลี่ยนชื่อชั่วคราวเพื่อให้ File ของ SD.h ใช้ชื่อนี้ได้
#define File SdFatFile_
#include <SdFat.h>
#undef File
#undef FILE_READ
#undef FILE_WRITE
#define FILE_READ O_RDONLY
#define FILE_WRITE (O_RDWR | O_CREAT | O_APPEND)

namespace SDLib {

class File : public Stream {
 public:
  File() : _f(nullptr) { _name[0] = 0; }
  File(File32* f, const char* name);
  virtual size_t write(uint8_t b);
  virtual size_t write(const uint8_t* buf, size_t size);
  virtual int availableForWrite();
  virtual int read();
  virtual int peek();
  virtual int available();
  virtual void flush();
  int read(void* buf, uint16_t nbyte);
  bool seek(uint32_t pos);
  uint32_t position();
  uint32_t size();
  void close();
  operator bool();
  char* name();
  bool isDirectory(void);
  File openNextFile(oflag_t mode = O_RDONLY);
  void rewindDirectory(void);
  using Print::write;

 private:
  File32* _f;
  char _name[13];
};

class SDClass {
 public:
  bool begin(uint8_t csPin = SS);
  bool begin(uint32_t clock, uint8_t csPin);
  void end();
  File open(const char* filename, oflag_t mode = FILE_READ);
  File open(const String& filename, oflag_t mode = FILE_READ) { return open(filename.c_str(), mode); }
  bool exists(const char* filepath);
  bool exists(const String& filepath) { return exists(filepath.c_str()); }
  bool mkdir(const char* filepath);
  bool mkdir(const String& filepath) { return mkdir(filepath.c_str()); }
  bool remove(const char* filepath);
  bool remove(const String& filepath) { return remove(filepath.c_str()); }
  bool rmdir(const char* filepath);
  bool rmdir(const String& filepath) { return rmdir(filepath.c_str()); }

 private:
  SdFat32 _fs;
  bool _ok = false;
};

extern SDClass SD;

}  // namespace SDLib

using namespace SDLib;

#endif
