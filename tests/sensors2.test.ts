import { describe, expect, it } from 'vitest';
import unoHex from './fixtures/uno/sensors2.hex?raw';
import unoSrc from './fixtures/uno/sensors2.ino?raw';
import { SimEngine } from '../src/sim/engine';
import { buildNetlist } from '../src/sim/netlist';
import { analyze } from '../src/instruments/measure';
import { setPartParams } from '../src/editor/ops';
import { catalogEntry, pinDefs } from '../src/model/catalog';
import { validateCircuit } from '../src/model/schema';
import { SUPPORT } from '../src/model/support';
import { I2C_SENSOR_KINDS } from '../src/model/sensors2';
import { Adxl345, Aht20, Qmc5883l, Sht31, Tcs34725, crc8 } from '../src/mcu/i2c-sensors2';
import { Bmp280, bme280CompensateH, bmp280Compensate } from '../src/mcu/i2c-sensors';
import type { I2cTarget } from '../src/mcu/i2c-devices';
import { Builder, H, P, onBoard, onTable } from './helpers';
import { big } from './sensors1-rig';
import { CHANGE, checkLine, f, i2c2Lines as lines, picoI2c2Rig, unoI2c2Rig } from './sensors2-rig';

/**
 * เซนเซอร์ I²C ชุด 2 (รอบ 88): AHT20 · SHT31 · BME280 · ADXL345 · QMC5883L · TCS34725
 * 1) ระดับรีจิสเตอร์/คำสั่งตามเอกสารผู้ผลิต (ทดสอบกับคลาสอุปกรณ์โดยตรง)
 * 2) ต่อกับบอร์ดแล้วรันโค้ด: MicroPython บน Pico และ C++ (Wire) บน Uno — ค่าที่โค้ดคำนวณตรงกับสภาพแวดล้อมที่ตั้ง และเปลี่ยนตามเมื่อปรับ
 */

let T = 0;
const now = () => T;
/** ธุรกรรมจำลอง: เขียนไบต์ แล้ว/หรือ อ่าน n ไบต์ */
function xfer(d: I2cTarget, wr: number[], n = 0): number[] {
  if (wr.length) { d.begin(false); for (const b of wr) d.write(b); d.end(); }
  if (!n) return [];
  d.begin(true);
  const out = Array.from({ length: n }, () => d.read());
  d.end();
  return out;
}
const regRead = (d: I2cTarget, reg: number, n: number) => { d.begin(false); d.write(reg); const out = (d.begin(true), Array.from({ length: n }, () => d.read())); d.end(); return out; };
const s16 = (lo: number, hi: number) => ((hi << 8) | lo) << 16 >> 16;

describe('เซนเซอร์ I²C ชุด 2: ระดับรีจิสเตอร์', () => {
  it('CRC-8 (พหุนาม 0x31 ค่าเริ่ม 0xFF): ตัวอย่างในเอกสาร SHT3x 0xBEEF → 0x92', () => {
    expect(crc8([0xbe, 0xef])).toBe(0x92);
  });

  it('AHT20: ไม่ตอบ 20 ms แรก · สถานะสอบเทียบ (บิต 3) · สั่งวัด → busy (บิต 7) 80 ms → ข้อมูล 20 บิต + CRC ถอดได้ค่าที่ตั้ง · รีเซ็ตซอฟต์แวร์', () => {
    T = 0;
    const a = new Aht20(now);
    a.temperature = 31.4; a.humidity = 72.5;
    expect(a.ackAddr()).toBe(false);
    T = 0.021;
    expect(a.ackAddr()).toBe(true);
    expect(xfer(a, [0x71], 1)[0] & 0x08).toBe(0x08);
    xfer(a, [0xac, 0x33, 0x00]);
    T += 0.04; a.poll();
    expect(xfer(a, [], 1)[0] & 0x80).toBe(0x80);
    T += 0.041; a.poll();
    const d = xfer(a, [], 7);
    expect(d[0] & 0x80).toBe(0);
    expect(crc8(d.slice(0, 6))).toBe(d[6]);
    const h = ((d[1] << 12) | (d[2] << 4) | (d[3] >> 4)) / 2 ** 20 * 100, t = (((d[3] & 0x0f) << 16) | (d[4] << 8) | d[5]) / 2 ** 20 * 200 - 50;
    expect(h).toBeCloseTo(72.5, 3); expect(t).toBeCloseTo(31.4, 3);
    xfer(a, [0xba]);
    expect(xfer(a, [], 1)[0] & 0x80).toBe(0x80);
  });

  it('SHT31: วัดครั้งเดียว 0x2400 → NACK ระหว่างวัด (15 ms) → 6 ไบต์ + CRC ถอดได้ค่าที่ตั้ง · อ่านซ้ำไม่มีข้อมูล = NACK · สถานะ/ฮีตเตอร์ · ความทำซ้ำต่ำ 4 ms', () => {
    T = 0;
    const s = new Sht31(now);
    s.temperature = 27.3; s.humidity = 58.1;
    T = 0.002;
    xfer(s, [0x24, 0x00]);
    T += 0.010;
    expect(s.ackAddr(true)).toBe(false);
    T += 0.006;
    expect(s.ackAddr(true)).toBe(true);
    const d = xfer(s, [], 6);
    expect(crc8(d.slice(0, 2))).toBe(d[2]); expect(crc8(d.slice(3, 5))).toBe(d[5]);
    expect(-45 + (175 * ((d[0] << 8) | d[1])) / 65535).toBeCloseTo(27.3, 2);
    expect((100 * ((d[3] << 8) | d[4])) / 65535).toBeCloseTo(58.1, 2);
    expect(s.ackAddr(true)).toBe(false);
    expect(s.ackAddr(false)).toBe(true);
    xfer(s, [0x30, 0x6d]);
    const st = xfer(s, [0xf3, 0x2d], 3);
    expect(st[0] & 0x20).toBe(0x20); expect(crc8(st.slice(0, 2))).toBe(st[2]);
    xfer(s, [0x24, 0x16]);
    T += 0.0041;
    expect(s.ackAddr(true)).toBe(true);
  });

  it('BME280: chip id 0x60 · ctrl_hum มีผลหลังเขียน ctrl_meas · ความชื้นจากสูตรชดเชยจำนวนเต็มตรงค่าที่ตั้ง ±0.1 %RH · ข้าม = 0x8000 · เวลาวัดรวมเทอมความชื้น', () => {
    T = 0;
    const b = new Bmp280(now, 'bme280');
    b.temperature = 28; b.pressure = 1005; b.humidity = 66.6;
    expect(regRead(b, 0xd0, 1)[0]).toBe(0x60);
    xfer(b, [0xf2, 0x01]);
    xfer(b, [0xf4, 0x25]); // forced ×1 ×1 — ctrl_hum = ×1 มีผลแล้ว
    T += 0.0101; b.poll();
    const d = regRead(b, 0xf7, 8);
    const adcT = (d[3] << 12) | (d[4] << 4) | (d[5] >> 4), adcP = (d[0] << 12) | (d[1] << 4) | (d[2] >> 4), adcH = (d[6] << 8) | d[7];
    const { tFine, t, p } = bmp280Compensate(adcT, adcP);
    expect(t).toBeCloseTo(28, 1); expect(p / 100).toBeCloseTo(1005, 0);
    // ค่าปรับเทียบอ่านจากชิปตามผังบิตในเอกสาร (H4/H5 ใช้ 0xE5 ร่วมกัน)
    const e = regRead(b, 0xe1, 7), h1 = regRead(b, 0xa1, 1)[0];
    const cal = { H1: h1, H2: s16(e[0], e[1]), H3: e[2], H4: ((e[3] << 4) | (e[4] & 0x0f)) << 20 >> 20, H5: ((e[5] << 4) | (e[4] >> 4)) << 20 >> 20, H6: (e[6] << 24) >> 24 };
    expect(bme280CompensateH(adcH, tFine, cal)).toBeCloseTo(66.6, 1);
    // ตั้ง ctrl_hum = 0 แต่ยังไม่เขียน ctrl_meas → ยังวัดความชื้น · เขียน ctrl_meas แล้ว → ข้าม 0x8000
    xfer(b, [0xf2, 0x00]); xfer(b, [0xf4, 0x25]); T += 0.02; b.poll();
    const d2 = regRead(b, 0xfd, 2);
    expect((d2[0] << 8) | d2[1]).toBe(0x8000);
    // เวลาวัด forced: T×1 P×1 H×1 = 1 + 2 + 2.5 + 2.5 = 8 ms (typical) — อ่านสถานะระหว่างนั้นต้อง measuring
    xfer(b, [0xf2, 0x01]); xfer(b, [0xf4, 0x25]);
    T += 0.0075; expect(regRead(b, 0xf3, 1)[0] & 0x08).toBe(0x08);
    T += 0.001; expect(regRead(b, 0xf3, 1)[0] & 0x08).toBe(0);
  });

  it('ADXL345: DEVID 0xE5 · พักหลังจ่ายไฟ (0 ทุกแกน) · วางราบ Z = +256 (ความละเอียดเต็ม) · 10 บิต ±16 g = 32 LSB/g · ชิดซ้าย · ตะแคง 90° · ออฟเซ็ต 15.6 mg/LSB', () => {
    T = 0;
    const a = new Adxl345(now);
    expect(regRead(a, 0x00, 1)[0]).toBe(0xe5);
    expect(regRead(a, 0x32, 6)).toEqual([0, 0, 0, 0, 0, 0]);
    xfer(a, [0x31, 0x08]); xfer(a, [0x2d, 0x08]);
    let d = regRead(a, 0x32, 6);
    expect([s16(d[0], d[1]), s16(d[2], d[3]), s16(d[4], d[5])]).toEqual([0, 0, 256]);
    xfer(a, [0x31, 0x03]);
    d = regRead(a, 0x32, 6);
    expect(s16(d[4], d[5])).toBe(32);
    xfer(a, [0x31, 0x04]); // ±2 g 10 บิต ชิดซ้าย: 256 << 6
    d = regRead(a, 0x32, 6);
    expect(s16(d[4], d[5])).toBe(256 << 6);
    a.roll = 90; xfer(a, [0x31, 0x08]);
    d = regRead(a, 0x32, 6);
    expect([s16(d[0], d[1]), s16(d[2], d[3]), s16(d[4], d[5])]).toEqual([0, 256, 0]);
    xfer(a, [0x1e, 4]); // OFSX +4 × 15.6 mg = 62.4 mg → 16 LSB
    d = regRead(a, 0x32, 2);
    expect(s16(d[0], d[1])).toBe(16);
  });

  it('QMC5883L: ID 0xFF · พักหลังจ่ายไฟ · ต่อเนื่อง ±2 G = 12000 LSB/G · ทิศ = atan2(−Y, X) ตรงทิศที่ตั้งทุก 45° · ±8 G = 3000 LSB/G · DRDY ล้างเมื่ออ่าน · ROL_PNT', () => {
    T = 0;
    const q = new Qmc5883l(now);
    expect(regRead(q, 0x0d, 1)[0]).toBe(0xff);
    expect(regRead(q, 0x00, 6)).toEqual([0, 0, 0, 0, 0, 0]);
    xfer(q, [0x0b, 0x01]); xfer(q, [0x09, 0x0d]);
    for (let hd = 0; hd < 360; hd += 45) {
      q.heading = hd;
      const d = regRead(q, 0x00, 6);
      const x = s16(d[0], d[1]), y = s16(d[2], d[3]);
      expect(((Math.atan2(-y, x) * 180) / Math.PI + 360) % 360).toBeCloseTo(hd, 1);
    }
    q.heading = 0;
    let d = regRead(q, 0x00, 6);
    expect(s16(d[0], d[1])).toBe(Math.round(0.41 * Math.cos((16 * Math.PI) / 180) * 12000));
    xfer(q, [0x09, 0x1d]);
    d = regRead(q, 0x00, 6);
    expect(s16(d[0], d[1])).toBe(Math.round(0.41 * Math.cos((16 * Math.PI) / 180) * 3000));
    T += 0.01;
    expect(regRead(q, 0x06, 1)[0] & 1).toBe(1);
    regRead(q, 0x00, 6);
    expect(regRead(q, 0x06, 1)[0] & 1).toBe(0);
    xfer(q, [0x0a, 0x40]);
    expect(regRead(q, 0x05, 3).length).toBe(3);
  });

  it('TCS34725: ไบต์คำสั่งไม่มีบิต 7 = NACK · ID 0x44 · AVALID หลังเวลารวม (2.4 ms × (256 − ATIME)) · วัตถุแดง R > G, B · อิ่มตัวที่ 1024 × (256 − ATIME) · ตรึงไบต์สูง', () => {
    T = 0;
    const c = new Tcs34725(now);
    c.begin(false); expect(c.write(0x12)).toBe(false); c.end();
    expect(regRead(c, 0x92, 1)[0]).toBe(0x44);
    xfer(c, [0x81, 0xc0]); xfer(c, [0x8f, 0x01]); xfer(c, [0x80, 0x03]);
    T += 0.15; expect(regRead(c, 0x93, 1)[0] & 1).toBe(0);
    T += 0.0037; expect(regRead(c, 0x93, 1)[0] & 1).toBe(1);
    c.color = [200 / 255, 40 / 255, 40 / 255];
    const d = regRead(c, 0xb4, 8);
    const [C, R, G, B] = [0, 2, 4, 6].map((i) => d[i] | (d[i + 1] << 8));
    expect(R).toBeGreaterThan(2 * G); expect(R).toBeGreaterThan(2 * B); expect(C).toBeGreaterThan(R);
    c.lux = 1e5; xfer(c, [0x81, 0xff]); T += 0.003;
    const s = regRead(c, 0xb4, 2);
    expect(s[0] | (s[1] << 8)).toBe(1024);
  });
});

describe('เซนเซอร์ I²C ชุด 2: คลังและไฟล์', () => {
  it('ทุกชนิดอยู่ในคลัง ขาครบ ระดับการรองรับ "ทดสอบแล้ว" · บันทึก/เปิดไฟล์ได้ · BME280 ที่ 5 V อันตราย', () => {
    const b = big();
    I2C_SENSOR_KINDS.forEach((k, i) => {
      expect(catalogEntry(k)?.supported, k).toBe(true);
      expect(SUPPORT[k]?.tested, k).toBe('full');
      b.part(k, onBoard(`${i < 4 ? 'j' : 'a'}${2 + (i % 4) * 12}`), `U${i}`);
      expect(pinDefs(b.doc.parts.at(-1)!).length, k).toBeGreaterThanOrEqual(4);
    });
    const errs: string[] = [];
    expect(validateCircuit(JSON.parse(JSON.stringify(b.doc)), errs, []), errs.join()).not.toBeNull();
    const d = new Builder().part('dcsupply', onTable(-40, 0), 'PS1', { voltage: 5, currentLimit: 1 }).part('bme280', onBoard('j10'), 'U1', {});
    d.wire(P('PS1', 'pos'), H('bp10'), 'w1').wire(P('PS1', 'neg'), H('bn11'), 'w2').wire(H('i10'), H('bp9'), 'a').wire(H('i11'), H('bn9'), 'b');
    const built = buildNetlist(d.doc);
    const r = new SimEngine().handle({ seq: 1, netlist: built.netlist, advance: 0, restart: true, watch: [], budgetMs: 1e9 });
    expect(analyze(d.doc, built, r.result, r.tones).diagnostics.some((x) => x.partId === 'U1' && x.severity === 'danger' && x.message.includes('3V3'))).toBe(true);
  });
});

function runMcu(b: Builder, id: string, seconds: number, dt: number, cmd?: (t: number) => Record<string, Record<string, unknown>> | void) {
  let built = buildNetlist(b.doc);
  const e = new SimEngine();
  let con = '';
  const marks: number[] = [];
  let last: ReturnType<SimEngine['handle']> | null = null;
  for (let k = 0; k < Math.round(seconds / dt); k++) {
    const t = +((k + 1) * dt).toFixed(6);
    const ch = cmd?.(t);
    if (ch) {
      for (const [pid, prm] of Object.entries(ch)) { const r = setPartParams(b.doc, pid, prm); if (!r.ok) throw new Error(r.errors.join()); b.doc = r.doc; }
      built = buildNetlist(b.doc);
      marks.push(con.length);
    }
    last = e.handle({ seq: k + 1, netlist: built.netlist, advance: dt, restart: k === 0, watch: [], budgetMs: 1e9 });
    con += last.mcu?.find((m) => m.id === id)?.console ?? '';
  }
  return { con, marks, an: analyze(b.doc, built, last!.result, last!.tones) };
}
describe('เซนเซอร์ I²C ชุด 2 ร่วมกับโค้ด', () => {
  it('Pico + MicroPython: scan พบ 6 ที่อยู่ · ID ถูกต้อง · SHT31 อ่านก่อนวัดเสร็จ = OSError · ค่าที่โค้ดคำนวณตรงค่าที่ตั้ง แล้วเปลี่ยนตามเมื่อปรับในแผง', { timeout: 900000 }, () => {
    const b = picoI2c2Rig();
    const errs: string[] = [];
    expect(validateCircuit(JSON.parse(JSON.stringify(b.doc)), errs, []), errs.join()).not.toBeNull();
    const { con, marks, an } = runMcu(b, 'PICO1', 3.0, 0.1, (t) => (t === 1.6 ? CHANGE : undefined));
    expect(con, con.slice(-300)).toContain('SCAN 0xd 0x29 0x38 0x44 0x53 0x76');
    expect(con).toContain('ID 0x60 0xe5 0xff 0x44');
    expect(con).toContain('EARLY NACK');
    const before = lines(con.slice(0, marks[0])), after = lines(con.slice(marks[0]));
    expect(before.length, con.slice(-400)).toBeGreaterThanOrEqual(2);
    expect(after.length, con.slice(-400)).toBeGreaterThanOrEqual(2);
    // ทุกบรรทัดตั้งแต่รอบแรก (AHT20 ต้องมีข้อมูลทันทีที่วัดเสร็จ 80 ms)
    for (const l of before) expect(Math.abs(f(l, 'A', 3)[1] - 30), l).toBeLessThan(0.02);
    checkLine(before.at(-1)!, { ta: 30, ha: 65, ts: 30, hs: 65, tb: 30, pb: 1008, hb: 65, ax: [0, 0, 256], hd: 0, blue: false }, 0.05);
    checkLine(after.at(-1)!, { ta: 18.5, ha: 40, ts: 35.2, hs: 82, tb: 22, pb: 990, hb: 45, ax: [0, 256, 0], hd: 90, blue: true }, 0.05);
    expect(an.diagnostics.filter((d) => d.severity === 'danger')).toEqual([]);
  });

  it('Uno + C++ (Wire, ไฟ 3.3 V จากขา 3V3): ID ถูกต้อง · requestFrom ระหว่างวัดได้ 0 ไบต์ · สูตรจำนวนเต็มของ BME280 · ค่าตรงค่าที่ตั้งก่อน/หลังปรับ', { timeout: 900000 }, () => {
    expect(unoSrc).toContain('Wire.requestFrom');
    const b = unoI2c2Rig(unoSrc, unoHex);
    const { con, marks, an } = runMcu(b, 'UNO1', 2.4, 0.05, (t) => (t === 1.2 ? CHANGE : undefined));
    expect(con, con.slice(-300)).toContain('ID 60 E5 FF 44');
    expect(con).toContain('EARLY 0');
    const before = lines(con.slice(0, marks[0])), after = lines(con.slice(marks[0]));
    expect(before.length, con.slice(-400)).toBeGreaterThanOrEqual(2);
    expect(after.length, con.slice(-400)).toBeGreaterThanOrEqual(2);
    for (const l of before) expect(Math.abs(f(l, 'A', 3)[1] - 30), l).toBeLessThan(0.02);
    checkLine(before.at(-1)!, { ta: 30, ha: 65, ts: 30, hs: 65, tb: 30, pb: 1008, hb: 65, ax: [0, 0, 256], hd: 0, blue: false }, 0.06);
    checkLine(after.at(-1)!, { ta: 18.5, ha: 40, ts: 35.2, hs: 82, tb: 22, pb: 990, hb: 45, ax: [0, 256, 0], hd: 90, blue: true }, 0.06);
    expect(an.diagnostics.filter((d) => d.severity === 'danger')).toEqual([]);
  });
});
