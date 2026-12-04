import { describe, expect, it, afterAll } from 'vitest';
import { setEsp32LinkFactory } from '../src/mcu/esp32-emu';
import { esp32PathsFromEnv, openEsp32Link } from '../server/esp32/link.mjs';
import { resetCardMemory } from '../src/mcu/rfid';
import { cellRatio } from '../src/model/sensors3';
import { CHANGE, checkLine, f, i2c2Lines } from './sensors2-rig';
import { ESP_HXIR_CODE, ESP_INA_CODE, ESP_S6_CODE, ESP_WIRE_CODE, espI2c2Rig, espInaRig, espRtcRig, espS4Rig, espS5Rig, espS6Rig, espWireRig, field, lines, runEsp } from './esp32i2c-rig';

/**
 * รอบ 96: เซนเซอร์ชุด 2–6 บน ESP32-DevKitC (QEMU) — โค้ด MicroPython และวงจรโมดูลชุดเดียวกับที่ทดสอบบน Pico (เปลี่ยนเฉพาะขา)
 * พร้อมแก้ตัวเชื่อม ESP32 ที่พบระหว่างทดสอบ: เวลาของธุรกรรม I²C/SPI, หยุด CPU เมื่อขาออกของอุปกรณ์เปลี่ยนจากธุรกรรม,
 * ทิศทางขาก่อนระดับ, ขา open-drain, เตือน "ขาเข้าลอย" เฉพาะขา GPIO ที่โปรแกรมเปิดรับสัญญาณ
 * ข้อที่ต้องใช้ QEMU จะข้ามเมื่อไม่ได้ตั้ง ESP32_BRIDGE / ESP32_QEMU_LIB / ESP32_QEMU_BIOS / ESP32_FLASH
 */
const paths = esp32PathsFromEnv();
if (paths) setEsp32LinkFactory(() => openEsp32Link(paths));
afterAll(() => setEsp32LinkFactory(null));
type Dg = { severity: string; partId?: string; message: string };
const notInfo = (ds: Dg[]) => ds.filter((d) => d.severity !== 'info');

describe('รอบ 96: เซนเซอร์ชุด 2–6 บน ESP32 (QEMU)', () => {
  it.skipIf(!paths)('ชุด 2 (I2C(0) IO21/IO22): scan พบ 6 ที่อยู่ · ID ถูกต้อง · SHT31 อ่านก่อนวัดเสร็จ = OSError · ทุกบรรทัด AHT20 สถานะพร้อม + CRC ถูก (ก่อนแก้เวลาธุรกรรม: บางบรรทัดอ่านได้ขณะยังวัด) · ค่าตรงค่าที่ตั้งก่อน/หลังปรับ · ไม่มีคำเตือนขาลอย', { timeout: 900000 }, () => {
    const { con, marks, an } = runEsp(espI2c2Rig(), 5, 0.1, (t) => (t === 3 ? CHANGE : undefined));
    expect(con, con.slice(-300)).toContain('SCAN 0xd 0x29 0x38 0x44 0x53 0x76');
    expect(con).toContain('ID 0x60 0xe5 0xff 0x44');
    expect(con).toContain('EARLY NACK');
    const before = i2c2Lines(con.slice(0, marks[0])), after = i2c2Lines(con.slice(marks[0]));
    expect(before.length, con.slice(-400)).toBeGreaterThanOrEqual(3);
    expect(after.length, con.slice(-400)).toBeGreaterThanOrEqual(3);
    for (const l of [...before, ...after.slice(1)]) { expect(f(l, 'A', 1)[0], l).toBe(1); expect(f(l, 'S', 1)[0], l).toBe(1); }
    checkLine(before.at(-1)!, { ta: 30, ha: 65, ts: 30, hs: 65, tb: 30, pb: 1008, hb: 65, ax: [0, 0, 256], hd: 0, blue: false }, 0.05);
    checkLine(after.at(-1)!, { ta: 18.5, ha: 40, ts: 35.2, hs: 82, tb: 22, pb: 990, hb: 45, ax: [0, 256, 0], hd: 90, blue: true }, 0.05);
    expect(notInfo(an.diagnostics), JSON.stringify(an.diagnostics)).toEqual([]);
  });

  it.skipIf(!paths)('ชุด 5: RC522 (VSPI) + MAX30102 (I2C(0)) ในโปรแกรมเดียว · UID/บล็อก · ชีพจร ±3 ครั้ง/นาที SpO2 ±1 % · เปลี่ยนเป็นพวงกุญแจ + ชีพจร 120/SpO2 92 · เอานิ้วออก', { timeout: 1800000 }, () => {
    resetCardMemory();
    const { con, marks, an } = runEsp(espS5Rig(), 21, 0.1, (t): Record<string, Record<string, unknown>> | void => {
      if (t === 8.5) return { RF1: { card: 'fob' }, HR1: { bpm: 120, spo2: 92 } };
      if (t === 16) return { HR1: { finger: false } };
    });
    const before = con.slice(0, marks[0]), mid = con.slice(marks[0], marks[1]), after = con.slice(marks[1]);
    expect(lines(con, 'V ')[0], con.slice(-600)).toBe('V 0x92');
    expect(lines(con, 'ID ')[0]).toBe('ID 0x15');
    expect(lines(before, 'U ')).toEqual(['U 93 4A 1C 7E C 1']);
    expect(lines(mid, 'U ')).toEqual(['U 5A 3F 81 0C C 1']);
    const P = (s: string) => lines(s, 'P H').map((l) => ({ h: Number(field(l, 'H')), s: Number(field(l, 'S')), d: Number(field(l, 'D')) }));
    // บรรทัดผลที่เก็บตัวอย่างคร่อมเวลาที่เปลี่ยนค่า (100 ตัวอย่าง ≈ 4 s) ไม่ตรวจ — ตัดบรรทัดแรกหลังเปลี่ยน
    const p0 = P(before), p1 = P(mid).slice(1);
    expect(p0.length, before.slice(-400)).toBeGreaterThanOrEqual(1);
    for (const x of p0) { expect(Math.abs(x.h - 72), JSON.stringify(x)).toBeLessThan(3); expect(Math.abs(x.s - 98)).toBeLessThan(1); expect(x.d).toBe(31); }
    expect(p1.length, mid.slice(-400)).toBeGreaterThanOrEqual(1);
    for (const x of p1) { expect(Math.abs(x.h - 120), JSON.stringify(x)).toBeLessThan(3); expect(Math.abs(x.s - 92)).toBeLessThan(1); }
    expect(lines(after, 'P none').length, after).toBeGreaterThanOrEqual(1);
    expect(notInfo(an.diagnostics), JSON.stringify(an.diagnostics)).toEqual([]);
  });

  it.skipIf(!paths)('ชุด 6: VL6180X ดัชนี 16 บิต · คาบอินเทอร์รัปต์ GPIO1 ในโหมดต่อเนื่อง 100 ms (ก่อนแก้: 0–1 ms เพราะ CPU ไม่เห็นขาขึ้นหลังล้างอินเทอร์รัปต์) · ระยะ 50 → 150 → 220 mm/สะท้อนน้อย → ไม่มีเป้า', { timeout: 900000 }, () => {
    expect(ESP_S6_CODE).toContain('gp1 = Pin(5, Pin.IN)');
    const { con, marks, an } = runEsp(espS6Rig(), 6, 0.1, (t): Record<string, Record<string, unknown>> | void => {
      if (t === 3) return { TOF1: { distance: 150, reflectance: 88 } };
      if (t === 4) return { TOF1: { distance: 220, reflectance: 3, lux: 1000 } };
      if (t === 5) return { TOF1: { target: false } };
    });
    expect(lines(con, 'ID ')[0], con.slice(-300)).toBe('ID 0xb4 F 1');
    expect(lines(con, 'F ')[0]).toBe('F 0 G 1');
    expect(lines(con, 'C ')[0]).toBe('C 50 P 100 100');
    const R = (s: string) => lines(s, 'R ').map((l) => ({ r: Number(field(l, 'R')), s: Number(field(l, 'S')), t: Number(field(l, 'T')) / 10, l: Number(field(l, 'L')) }));
    const seg = [con.slice(0, marks[0]), con.slice(marks[0], marks[1]), con.slice(marks[1], marks[2]), con.slice(marks[2])].map((s) => R(s).slice(1));
    for (const x of seg[0]) expect(x).toEqual({ r: 50, s: 0, t: 8.1, l: 300 });
    expect(seg[1].length).toBeGreaterThan(2);
    for (const x of seg[1]) { expect([x.r, x.s]).toEqual([150, 0]); expect(x.t).toBeLessThan(10); }
    for (const x of seg[2]) { expect([x.r, x.s]).toEqual([255, 7]); expect(x.t).toBeGreaterThan(55); expect(x.l).toBeCloseTo(1000, 0); }
    for (const x of seg[3]) expect([x.r, x.s]).toEqual([255, 7]);
    expect(notInfo(an.diagnostics), JSON.stringify(an.diagnostics)).toEqual([]);
  });

  it.skipIf(!paths)('ชุด 4: MAX6675 (VSPI อ่านอย่างเดียว) 200 → 450 °C · ADC1 IO34 อ่าน ACS712 ผ่านตัวแบ่งตรงแรงดันในวงจร (±5 mV) · ขา MOSI ที่ไม่ได้ต่อ/MISO ไม่ถูกเตือนว่าลอย', { timeout: 900000 }, () => {
    const { con, marks, an } = runEsp(espS4Rig(), 4.5, 0.1, (t) => (t === 3 ? { TC1: { temperature: 450 } } : undefined));
    const tl = (s: string) => lines(s, 'T ');
    const before = tl(con.slice(0, marks[0])), after = tl(con.slice(marks[0]));
    expect(before.length, con.slice(-300)).toBeGreaterThanOrEqual(3);
    expect(before.every((l) => field(l, 'T') === '200.00'), before.join('\n')).toBe(true);
    expect(field(after.at(-1)!, 'T')).toBe('450.00');
    const x = an.parts.ACS1.extra!;
    expect(x.ip).toBeGreaterThan(1.45); expect(x.ip).toBeLessThan(1.55);
    const adc = Number(field(after.at(-1)!, 'A'));
    expect(Math.abs(adc / 65535 * 3.3 * 1.5 - x.vout), String(adc)).toBeLessThan(0.005);
    expect(notInfo(an.diagnostics), JSON.stringify(an.diagnostics)).toEqual([]);
  });

  it.skipIf(!paths)('ชุด 3: HX711 (บิตแบงก์ IO16/IO17) ค่าดิบตามน้ำหนัก ±0.1 % · ตัวรับ IR + Pin.irq (soft — พอร์ต ESP32 ไม่รับ hard=) ถอดรหัส NEC 00:18 + รหัสซ้ำ แล้ว 00:5E', { timeout: 900000 }, () => {
    expect(ESP_HXIR_CODE).not.toContain('hard=True');
    const exp = (load: number) => cellRatio({ capacity: 5, ratedOutput: 1, zeroBalance: 0.05, load }) * 128 * 2 ** 24;
    const { con, marks, an } = runEsp(espWireRig(ESP_HXIR_CODE), 5, 0.1, (t) => {
      if (t === 1.5) return { ir: { IR1: [{ addr: 0x00, cmd: 0x18, repeats: 2 }] } };
      if (t === 3) return { params: { LC1: { load: 1000 } }, ir: { IR1: [{ addr: 0x00, cmd: 0x5e }] } };
    });
    const tl = (s: string) => lines(s, 'T - W');
    const before = tl(con.slice(0, marks[0])), after = tl(con.slice(marks[0]));
    expect(before.length, con.slice(-300)).toBeGreaterThanOrEqual(1);
    for (const l of before) expect(Math.abs(Number(field(l, 'W')) - exp(0)) / exp(0), l).toBeLessThan(1e-3);
    expect(field(before.at(-1)!, 'IR')).toBe('00:18:1,R,R');
    const la = after.at(-1)!;
    expect(Math.abs(Number(field(la, 'W')) - exp(1000)) / exp(1000), la).toBeLessThan(1e-3);
    expect(field(la, 'IR')).toBe('00:18:1,R,R,00:5E:1');
    expect(notInfo(an.diagnostics), JSON.stringify(an.diagnostics)).toEqual([]);
  });

  it.skipIf(!paths)('ข้อจำกัดที่บันทึกไว้: DS18B20 บน ESP32 ใน QEMU — onewire ของ MicroPython ส่งพัลส์รีเซ็ต < 480 µs (ไม่ถึงค่าต่ำสุดในดาต้าชีต) → ชิปไม่ตอบ presence และแผงแจ้ง "ช่วงต่ำ 120–480 µs"', { timeout: 900000 }, () => {
    const { con, an } = runEsp(espWireRig(ESP_WIRE_CODE), 2.5, 0.1);
    expect(lines(con, 'ROMS ')[0], con.slice(-300)).toBe('ROMS 0');
    expect(an.diagnostics.some((d: Dg) => d.partId === 'DS1' && d.message.includes('120–480 µs'))).toBe(true);
  });

  it.skipIf(!paths)('เตือน "ขาเข้าลอย" เฉพาะขาที่โปรแกรมตั้งเป็นขาเข้า GPIO: Pin(13, Pin.IN) ไม่ได้ต่อ = เตือน IO13 · Pin(16, PULL_UP) ไม่เตือน · ขาที่ไม่ได้ใช้ไม่เตือน (ก่อนแก้: เตือนทุกขา)', { timeout: 900000 }, () => {
    const b = espS6Rig();
    (b.doc.parts.find((p) => p.id === 'PICO1')!.params as { code: string }).code = 'from machine import Pin\nimport time\na = Pin(13, Pin.IN)\nb = Pin(16, Pin.IN, Pin.PULL_UP)\nwhile True:\n    print("V", a.value(), b.value())\n    time.sleep_ms(100)\n';
    const { con, an } = runEsp(b, 2, 0.1);
    expect(lines(con, 'V ').at(-1), con.slice(-200)).toMatch(/^V [01] 1$/);
    const fl = an.diagnostics.filter((d: Dg) => d.partId === 'PICO1' && d.message.includes('ลอย'));
    expect(fl.length, JSON.stringify(an.diagnostics)).toBe(1);
    expect(fl[0].message).toContain('ขาเข้า IO13 (GPIO13) ลอย');
  });
});

describe('รอบ 99: อุปกรณ์ชุด 8 และตัวดึงของขา RTC บน ESP32 (QEMU)', () => {
  it.skipIf(!paths)('Tiny RTC (3.3 V ไม่ใส่แบต): scan 0x50 0x68 · ตั้งเวลา/RAM · SQ 1 Hz นับด้วย Pin.irq ที่ IO25 (ขา RTC) · เตือนว่า VCC ต่ำกว่า 4.5 V', { timeout: 900000 }, () => {
    const { con, an } = runEsp(espRtcRig({ battery: 'none', vbat: 0 }), 4.5, 0.1);
    expect(lines(con, 'SCAN ')[0], con.slice(-300)).toBe('SCAN 0x50 0x68');
    expect(lines(con, 'RAM ')[0]).toBe("RAM b'pico-rtc'");
    const t = lines(con, 'T ');
    expect(t[0]).toBe('T 2025-12-31 23:59:55 W 3 K 0');
    for (const l of t) { const s = Number(l.slice(19, 21)), k = Number(l.split(' K ')[1]); expect(s - 55, l).toBe(k); }
    expect(t.at(-1)).toMatch(/^T 2025-12-31 23:59:5[78] W 3 K [23]$/);
    expect(an.diagnostics.some((d: Dg) => d.partId === 'RTC1' && d.message.includes('4.5 V'))).toBe(true);
    expect(an.diagnostics.filter((d: Dg) => d.partId === 'PICO1')).toEqual([]);
  });

  it.skipIf(!paths)('Tiny RTC (3.3 V + CR2032): VCC < VPF → scan พบแค่ 0x50 · readfrom_mem = OSError 19 (ENODEV ของพอร์ต ESP32 — Pico ได้ 5)', { timeout: 900000 }, () => {
    const { con } = runEsp(espRtcRig({ battery: 'cr2032', vbat: 3, chargeDiode: false }), 2.5, 0.1);
    expect(lines(con, 'SCAN ')[0], con.slice(-300)).toBe('SCAN 0x50');
    expect(lines(con, 'ERR ')[0]).toBe('ERR 19');
  });

  it.skipIf(!paths)('INA3221: ผลเหมือน Pico ทุกบรรทัด — ครั้งเดียว 6.6 ms · ค่าดิบ [150, 4, 32] · ผลรวม → CRI ต่ำ แลตช์ค้างจนอ่าน Mask/Enable (CRI ที่ IO26 ใช้ตัวดึงขึ้นของขา RTC) · power-down · RST', { timeout: 900000 }, () => {
    expect(ESP_INA_CODE).toContain('Pin(26, Pin.IN, Pin.PULL_UP)');
    const { con, an } = runEsp(espInaRig(), 3, 0.1);
    expect(lines(con, 'ID ')[0], con.slice(-400)).toBe('ID 0x5449 0x3220 0x7127 0x3');
    expect(lines(con, 'SS ')[0]).toMatch(/^SS 6[6-9] \[1499, 41[0-9], 1500\] \[150, 4, 32\]$/);
    expect(lines(con, 'HOLD ')[0]).toBe('HOLD 0 [150, 4, 32]');
    expect(lines(con, 'SUM ')[0]).toBe('SUM 182 CRI 0');
    expect(lines(con, 'LATCH ')[0]).toBe('LATCH CRI 0');
    expect(lines(con, 'MASK ')[0]).toBe('MASK 0x5443 CRI 1 0x5403');
    expect(lines(con, 'PD ')[0]).toBe('PD 0 1499');
    expect(lines(con, 'RST ')[0]).toBe('RST 0x7127 0x7ffe 0x2');
    expect(notInfo(an.diagnostics), JSON.stringify(an.diagnostics)).toEqual([]);
  });

  it.skipIf(!paths)('ตัวดึงขึ้น/ลงของขา RTC (รีจิสเตอร์ RTC_IO: PAD_DAC1/2, XTAL_32K, TOUCH_PAD0–7): IO25/27/32/14/2 PULL_UP = 1 · IO26/33 PULL_DOWN = 0 · ไม่มีคำเตือนขาลอย ยกเว้น IO13 ที่ไม่ได้ดึง (ก่อนแก้: Pin.PULL_UP ที่ขา RTC ไม่มีผล)', { timeout: 900000 }, () => {
    const b = espS6Rig();
    (b.doc.parts.find((p) => p.id === 'PICO1')!.params as { code: string }).code = 'from machine import Pin\nimport time\nps = [Pin(25, Pin.IN, Pin.PULL_UP), Pin(26, Pin.IN, Pin.PULL_DOWN), Pin(27, Pin.IN, Pin.PULL_UP), Pin(32, Pin.IN, Pin.PULL_UP), Pin(33, Pin.IN, Pin.PULL_DOWN), Pin(14, Pin.IN, Pin.PULL_UP), Pin(2, Pin.IN, Pin.PULL_UP), Pin(13, Pin.IN)]\nwhile True:\n    print("V", " ".join(str(p.value()) for p in ps))\n    time.sleep_ms(100)\n';
    const { con, an } = runEsp(b, 2, 0.1);
    expect(lines(con, 'V ').at(-1), con.slice(-200)).toMatch(/^V 1 0 1 1 0 1 1 [01]$/);
    const fl = an.diagnostics.filter((d: Dg) => d.partId === 'PICO1' && d.message.includes('ลอย'));
    expect(fl.length, JSON.stringify(an.diagnostics)).toBe(1);
    expect(fl[0].message).toContain('IO13 (GPIO13)');
  });
});
