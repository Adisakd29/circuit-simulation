# บริการจำลอง ESP32 (QEMU) — server/esp32

ESP32-DevKitC V4 ในแอปจำลองด้วย QEMU **บนเซิร์ฟเวอร์** (ทำในเบราว์เซอร์ไม่ได้: QEMU เป็นโปรแกรม C และใบอนุญาต GPL-2.0)

## ส่วนประกอบและใบอนุญาต

| ส่วน | ที่มา | ใบอนุญาต | หมายเหตุ |
|---|---|---|---|
| QEMU สาขา `picsimlab-esp32` | github.com/lcgamboa/qemu commit `fac9a4689ba3e0aff149e2788dfdcba7ef6c7d3d` | GPL-2.0 | build เป็น `libqemu-xtensa.so` ด้วย `build-qemu.sh` · แก้ซอร์สใน `qemu-gpio-pin.patch` (GPL-2.0 ตาม QEMU, build-qemu.sh ใส่ให้): รอบ 96 อ่านรีจิสเตอร์ GPIO_PINn (internal 10) · รอบ 99 เก็บค่ารีจิสเตอร์ RTC_IO (MMIO `cl3d.rtcio` ที่ DR_REG_RTCIO_BASE ขนาด 0x400 ทับอุปกรณ์ unimp เดิม — เดิม QEMU ทิ้งค่าที่เขียน) และให้อ่านได้ทาง internal 11 |
| `bridge.c` → `esp32-bridge` | ไฟล์ในโฟลเดอร์นี้ | **GPL-2.0-or-later** | โปรแกรมแยกที่โหลด libqemu แล้วคุยกับแอปผ่าน FIFO — ไม่ได้ลิงก์กับโค้ดของแอป |
| ROM ของ ESP32 (`esp32-v3-rom.bin`, `esp32-v3-rom-app.bin` ใน pc-bios ของ QEMU fork) | Espressif (แจกมากับ QEMU fork) | **ใน fork ไม่มีข้อความใบอนุญาตของไฟล์นี้** · Espressif เผยแพร่ไฟล์ ELF ของ ROM ชุดเดียวกันที่ github.com/espressif/esp-rom-elfs ภายใต้ Apache-2.0 (ตัวโค้ด ROM ไม่ใช่โอเพนซอร์ส) | **ความเสี่ยงที่ยังเหลือ:** ยังไม่ได้ตรวจว่า .bin ใน fork ตรงกับ ELF ที่ประกาศ Apache-2.0 — ผู้ deploy ควรยืนยันกับ Espressif ก่อนเปิดให้บริการสาธารณะ |
| MicroPython v1.24.1 `ESP32_GENERIC-20241129-v1.24.1.bin` | micropython.org (ไม่ได้ดัดแปลง) | MIT | sha256 `21d61b5241b2e00f9a774a797079fc287b66beb071dfaf4b6b340bf84d15f048` · วางที่ 0x1000 ในอิมเมจแฟลช 4 MB (`make-flash.mjs`) |

ผู้ที่ได้รับ image ของเซิร์ฟเวอร์มีสิทธิ์ขอซอร์สของ QEMU (commit ข้างบน + `qemu-gpio-pin.patch`) และ `bridge.c` ตาม GPL — ซอร์สทั้งหมดอยู่ในที่เปิดเผยแล้ว

## การทำงาน

```
เบราว์เซอร์ ──POST /api/sim/esp32 {sid, req}──▶ server.mjs ──▶ worker_thread (server/engine/esp32-worker.mjs = SimEngine ชุดเดียวกับหน้าเว็บ)
                                                                   │  ต่อบอร์ด ESP32 หนึ่งตัว: Esp32Emulator ──FIFO──▶ esp32-bridge (โปรเซสแยก) ──▶ libqemu-xtensa
```

- เวลา: QEMU ใช้ `-icount shift=2,sleep=off` (4 ns ต่อคำสั่ง — เวลาเสมือนกำหนดได้แน่นอน) · bridge ตั้ง timer บนนาฬิกาเสมือนให้หยุดตรงเวลาที่แอปขอ หรือหยุดเมื่อขาออกเปลี่ยน
- โปรโตคอล (บรรทัดข้อความ) อธิบายไว้ต้น `bridge.c`
- PWM: QEMU เก็บรีจิสเตอร์ LEDC แต่ไม่สลับขา → `src/mcu/esp32-emu.ts` สร้างรูปคลื่นจากรีจิสเตอร์ (duty, ความถี่ของ timer, สัญญาณที่ GPIO matrix ส่งออก)
- I²C: QEMU ส่งธุรกรรมผ่าน callback → แอปตอบจากแบบจำลองอุปกรณ์ชุดเดียวกับบอร์ดอื่น (I2cHub)
- รอบ 96 (ความถูกต้องของเวลา/ขา):
  - เวลาของธุรกรรม I²C/SPI และขอบขาใช้เวลาจริงของเหตุการณ์ (เดิมใช้เวลาต้นช่วง — คลาดได้ถึง 2 ms ทำให้ AHT20 ถูกอ่านขณะยังวัด)
  - ธุรกรรมที่ทำให้ขาออกของอุปกรณ์เปลี่ยน (เช่น ล้างอินเทอร์รัปต์ของ VL6180X) → แอปตอบ `i <v> 1` / `x <v> 1` → bridge หยุด CPU ทันทีหลังธุรกรรม ให้แอปคำนวณวงจรและป้อนระดับขาเข้าใหม่
  - QEMU เรียก write_pin ก่อน dir_pin เมื่อการเขียนรีจิสเตอร์ครั้งเดียวเปิดขาออกและเปลี่ยนระดับ → bridge แจ้ง `D` ก่อน `G` เอง
  - รอบ 99: `pu`/`pd` ในบรรทัด `S` รวมบิต RUE/RDE ของแพด RTC (ตาราง `rtcpad` ใน bridge.c จาก ESP-IDF v5.2.2 `rtc_io_periph.c`/`rtc_io_reg.h`: ขา 0, 2, 4, 12–15, 25–27, 32, 33 — ขา 34–39 ไม่มีตัวดึง) ทำให้ `Pin.PULL_UP/PULL_DOWN` ใช้ได้กับขา RTC · **ต้อง build QEMU และ bridge ใหม่ (redeploy)**
  - บรรทัด `S` เพิ่ม `<ie>` (FUN_IE) และ `<od>` (PAD_DRIVER open-drain จาก GPIO_PINn) — `od` ต้องใช้ `qemu-gpio-pin.patch` (เพิ่ม internal 10 ใน `esp32_picsimlab.c`; build-qemu.sh ใส่ให้)
- SPI (รอบ 95): QEMU (สาขา picsimlab) เรียก `picsimlab_spi_event(id, ev)` ทุกไบต์ของ HSPI (id 0) / VSPI (id 1) → bridge ส่งบรรทัด `X <id> <ev> <ns>` แล้ว**รอ**คำตอบ `x <byte>` จากแอป · แอปหาขาจากรีจิสเตอร์ (`L` ส่ง `insel` = gpio_in_sel ของ HSPIQ/VSPIQ และ `mux` = FUN_SEL ของ IO_MUX 40 ขา): SCK/MOSI จากสัญญาณออกของ GPIO matrix (HSPI 8/10, VSPI 63/65) หรือ FUN_SEL = 1 ที่ขาประจำ (HSPI 14/13/12, VSPI 18/23/19) · MISO จาก gpio_in_sel (บิต 7 = ผ่าน matrix) · ไบต์ส่งให้อุปกรณ์ SPI ชุดเดียวกับบอร์ดอื่น (WireHub) · ข้อจำกัด: ไบต์ทั้งธุรกรรมเกิดที่เวลาเสมือนเดียว (ไม่มีเวลาระดับบิต) และไม่สร้างรูปคลื่น SCK/MOSI บนขา

## ตัวแปรสภาพแวดล้อม

| ชื่อ | ความหมาย |
|---|---|
| `ESP32_BRIDGE` | ไฟล์ `esp32-bridge` |
| `ESP32_QEMU_LIB` | `libqemu-xtensa.so` |
| `ESP32_QEMU_BIOS` | โฟลเดอร์ที่มี `esp32-v3-rom.bin`, `esp32-v3-rom-app.bin` |
| `ESP32_FLASH` | อิมเมจแฟลช 4 MB ที่มี MicroPython (แต่ละเซสชันได้สำเนาของตัวเอง) |
| `ESP32_MAX_SESSIONS` | จำนวนเซสชันพร้อมกัน (ค่าเริ่ม 2 — แต่ละบอร์ดใช้ ≈ 1 คอร์ + RAM ≈ 170 MB ขณะรัน) |
| `ESP32_IDLE_S` | ปิดเซสชันที่ไม่มีคำขอเกินกี่วินาที (ค่าเริ่ม 120) |

ถ้าไม่ได้ตั้ง `GET /api/health` จะรายงาน `esp32.available = false` และ `/api/sim/esp32` ตอบ 503 พร้อมข้อความ

## build ด้วยมือ (Linux)

```sh
sudo apt-get install git gcc ninja-build python3-venv pkg-config libglib2.0-dev libpixman-1-dev libgcrypt20-dev libslirp-dev flex bison
sh server/esp32/build-qemu.sh /tmp/qemu-work /opt/esp32
curl -fsSLO https://micropython.org/resources/firmware/ESP32_GENERIC-20241129-v1.24.1.bin
node server/esp32/make-flash.mjs ESP32_GENERIC-20241129-v1.24.1.bin /opt/esp32/flash-mp.bin
npm run build:engine     # → server/engine/esp32-worker.mjs
ESP32_BRIDGE=/opt/esp32/esp32-bridge ESP32_QEMU_LIB=/opt/esp32/libqemu-xtensa.so ESP32_QEMU_BIOS=/opt/esp32/pc-bios ESP32_FLASH=/opt/esp32/flash-mp.bin node server/server.mjs
```

ชุดทดสอบ `tests/esp32.test.ts` ใช้ตัวแปรชุดเดียวกัน (ไม่ได้ตั้ง = ข้ามข้อที่ต้องใช้ QEMU)
