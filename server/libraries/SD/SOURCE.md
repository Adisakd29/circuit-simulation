# SD (API แบบไลบรารี SD ของ Arduino) — เขียนใหม่ใน Circuit Lab 3D

- สัญญาอนุญาต: MIT (ดู LICENSE) — ไม่ได้ใช้โค้ดของ arduino-libraries/SD (ต้นฉบับเป็น GNU GPL v3)
- เขียนจากเอกสารอ้างอิง API ของไลบรารี SD บน arduino.cc (ชื่อฟังก์ชันและพฤติกรรมที่ระบุในเอกสาร) ทำงานบน SdFat 2.3.1 (MIT, `server/libraries/SdFat/`)
- ส่วนที่มี: SD.begin(cs) / begin(clock, cs) / end / open / exists / mkdir / remove / rmdir · File: read, peek, available, write, print/println (Print),
  flush, seek, position, size, close, operator bool, name (ชื่อ 8.3), isDirectory, openNextFile, rewindDirectory, availableForWrite
- ส่วนที่ไม่มี: คลาสรุ่นเก่า Sd2Card / SdVolume / SdFile ที่ตัวอย่าง CardInfo ใช้
