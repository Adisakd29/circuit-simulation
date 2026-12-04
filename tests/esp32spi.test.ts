import { describe, expect, it, afterAll, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { setEsp32LinkFactory } from '../src/mcu/esp32-emu';
import { esp32PathsFromEnv, openEsp32Link } from '../server/esp32/link.mjs';
import { sdStoreClear } from '../src/mcu/wire-devices';
import { resetUlMemory } from '../src/mcu/rfid';
import { runSensor } from './sensor-rig';
import { espRfCode, espSdCode, espSpiRig, type EspSpiBus } from './esp32spi-rig';

/**
 * รอบ 95: SPI ของ ESP32 (QEMU) → อุปกรณ์ในวงจร
 * esp32-bridge รับเหตุการณ์ SPI ทีละไบต์จาก QEMU (picsimlab_spi_event) แล้วถามแอปแบบรอคำตอบ → แอปหาขา SCK/MOSI/MISO
 * จาก GPIO matrix (สัญญาณออก) / gpio_in_sel (MISO) / IO_MUX FUN_SEL (ขาประจำ) แล้วส่งไบต์ให้อุปกรณ์บนเน็ตนั้น
 * ข้อจำกัด: QEMU ไม่จำลองเวลาระดับบิตของ SPI — ไบต์ทั้งธุรกรรมเกิดที่เวลาเสมือนเดียว จึงประมาณความเร็วนาฬิกาไม่ได้
 * ข้อที่ต้องใช้ QEMU จะข้ามเมื่อไม่ได้ตั้ง ESP32_BRIDGE / ESP32_QEMU_LIB / ESP32_QEMU_BIOS / ESP32_FLASH
 */
const paths = esp32PathsFromEnv();
if (paths) setEsp32LinkFactory(() => openEsp32Link(paths));
afterAll(() => setEsp32LinkFactory(null));
const lines = (s: string, p: string) => s.split('\n').map((l) => l.trim().replace(/^>>> /, '')).filter((l) => l.startsWith(p));
const BUSES: [EspSpiBus, string][] = [['vspi', 'VSPI ขาประจำ IO_MUX (IO18/23/19)'], ['hspi-matrix', 'HSPI ผ่าน GPIO matrix (IO25/26/27)']];

describe('รอบ 95: ESP32-DevKitC (QEMU) + RC522 ทาง SPI', () => {
  beforeEach(() => resetUlMemory());
  for (const [bus, label] of BUSES) {
    it.skipIf(!paths)(`${label}: VersionReg 0x92 · บัตร MIFARE Classic UID 93 4A 1C 7E ATQA 04 SAK 08 · ยืนยันตัวตน/อ่าน/เขียนบล็อกสำเร็จ`, { timeout: 600000 }, () => {
      const { con, st } = runSensor(espSpiRig(espRfCode(bus), bus), 4, 0.1);
      expect(lines(con, 'V ')[0], con.slice(-600)).toBe('V 0x92');
      const u = lines(con, 'U ');
      expect(u.length).toBeGreaterThanOrEqual(1);
      expect(u[0]).toMatch(/^U 93 4A 1C 7E Q 04 S 08 C \d+ W 1$/);
      expect(st.at(-1)!.an.diagnostics.filter((d: { partId?: string; severity: string }) => d.partId === 'RF1' && d.severity !== 'info')).toEqual([]);
    });
  }
  it.skipIf(!paths)('HSPI ผ่าน GPIO matrix: บัตร NTAG213 UID 7 ไบต์ (เลือก 2 ระดับ) · GET_VERSION ตรงเอกสาร', { timeout: 600000 }, () => {
    const { con } = runSensor(espSpiRig(espRfCode('hspi-matrix'), 'hspi-matrix', { rc522: { card: 'ntag' } }), 4, 0.1);
    expect(lines(con, 'U ')[0], con.slice(-600)).toBe('U 04 7F 2D 9A 61 3B 80 Q 44 S 00 C 4 W 1 P0 04 7F 2D DE 9A 61 3B 80 40 48 00 00 V 00 04 04 02 01 00 0F 03');
  });
});

describe('รอบ 95: ESP32-DevKitC (QEMU) + microSD ทาง SPI (sdcard.py ของ micropython-lib)', () => {
  beforeEach(() => sdStoreClear());
  const drv = new TextDecoder().decode(readFileSync('firmware/fs/sdcard.py'));
  for (const [bus, label] of BUSES) {
    it.skipIf(!paths)(`${label}: เริ่มบัตร SDHC · mount FAT32 · อ่าน README · เขียน log.csv · โฟลเดอร์ + ชื่อยาว · ไม่มีคำเตือน · นาฬิกาช่วงเริ่มต้น "วัดไม่ได้"`, { timeout: 900000 }, () => {
      const { con, st } = runSensor(espSpiRig(espSdCode(bus, drv), bus, { rc522: false, sd: {} }), 6, 0.1);
      expect(lines(con, 'SECT ')[0], con.slice(-600)).toMatch(/^SECT 15523840 T \d+$/);
      expect(lines(con, 'LS ')[0]).toBe("LS ['README.TXT']");
      expect(lines(con, 'README ')[0]).toBe('README Circuit Lab 3D microSD');
      expect(lines(con, 'LOG ')[0]).toBe('LOG 0,0;1,1;2,4;3,9;4,16;');
      expect(lines(con, 'STAT ')[0]).toBe('STAT 21 1500');
      expect(lines(con, 'LS2 ')[0]).toBe("LS2 ['long_file_name.txt']");
      expect(con).toContain('DONE');
      const an = st.at(-1)!.an;
      expect(an.diagnostics.filter((d: { partId?: string }) => d.partId === 'SD1')).toEqual([]);
      expect(an.parts.SD1?.extra).toMatchObject({ fat: 32, crcErrors: 0, illegal: 0, paramErrors: 0, inits: 1, initHz: -1 });
    });
  }
});
