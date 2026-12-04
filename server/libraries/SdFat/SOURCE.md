# SdFat (Bill Greiman) — ไลบรารีต้นฉบับ ตัดโฟลเดอร์เดียวออก

- ที่มา: https://github.com/greiman/SdFat — เวอร์ชัน 2.3.1 (tag 2.3.1, commit cda057318bec196183d4cc92b01bc1dd64bbfb02)
- สัญญาอนุญาต: MIT (Copyright (c) 2011..2020 Bill Greiman) — ดู LICENSE.md
- **ตัดออก:** `src/SdCard/SdSpiCard/SpiDriver/DigitalIO/` (DigitalPin.h, SoftSPI.h, boards/*) — ไฟล์ในโฟลเดอร์นี้เป็น GNU GPL v3
  ใช้เฉพาะเมื่อตั้ง `SPI_DRIVER_SELECT 2` (SPI แบบสลับขาด้วยซอฟต์แวร์) ค่าเริ่มต้นคือ 0 จึงไม่ถูกคอมไพล์
  ผลคือในบริการคอมไพล์ของแอป ตั้ง `SPI_DRIVER_SELECT 2` ไม่ได้ (คอมไพล์ไม่ผ่าน) — ไฟล์อื่นไม่ได้แก้ไข
- ใช้เป็นชั้นล่างของ `server/libraries/SD/` (API แบบไลบรารี SD ของ Arduino ที่เขียนใหม่ในโปรเจกต์นี้)
