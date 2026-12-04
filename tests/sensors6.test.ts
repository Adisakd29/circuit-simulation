import { describe, expect, it } from 'vitest';
import adaHex from './fixtures/uno/sensors6ada.hex?raw';
import adaSrc from './fixtures/uno/sensors6ada.ino?raw';
import polHex from './fixtures/uno/sensors6pololu.hex?raw';
import polSrc from './fixtures/uno/sensors6pololu.ino?raw';
import { SimEngine } from '../src/sim/engine';
import { buildNetlist } from '../src/sim/netlist';
import { analyze } from '../src/instruments/measure';
import { setPartParams } from '../src/editor/ops';
import { catalogEntry, pinDefs } from '../src/model/catalog';
import { validateCircuit } from '../src/model/schema';
import { parseProject, serializeProject } from '../src/storage/storage';
import { emptyWork } from '../src/model/types';
import { SUPPORT } from '../src/model/support';
import { SENSOR6_KINDS } from '../src/model/sensors6';
import { ALS_GAIN, TOF_CONV_REF, TOF_PRECAL_T, Vl6180x } from '../src/mcu/tof';
import type { Builder } from './helpers';
import { picoS6Rig, unoS6Rig } from './sensors6-rig';

/**
 * เซนเซอร์ชุด 6 (รอบ 92): VL6180X
 * 1) ระดับรีจิสเตอร์ตามเอกสาร ST: ดัชนี 16 บิต, MODEL_ID, เวลาวัด, max convergence, สเกล, ชดเชย, underflow/overflow, ALS, อินเทอร์รัปต์, ต่อเนื่อง, ขา GPIO1/CE
 * 2) วงจรบนโมดูลและคำเตือน
 * 3) รันโค้ดจริง: MicroPython บน Pico · ไลบรารีต้นฉบับ Adafruit_VL6180X และ Pololu VL6180X บน Uno
 */

function dev(t0 = 0) {
  let t = t0;
  const d = new Vl6180x(() => t);
  const w = (r: number, ...v: number[]) => { d.begin(false); d.write(r >> 8); d.write(r & 0xff); for (const b of v) d.write(b); d.end(); };
  const rd = (r: number, n = 1) => { d.begin(false); d.write(r >> 8); d.write(r & 0xff); d.end(); d.begin(true); const o = Array.from({ length: n }, () => d.read()); d.end(); return o; };
  const at = (x: number) => { t = x; d.poll(); };
  /** วัดครั้งเดียวแล้วรอจนเสร็จ: คืน [ค่า, รหัส, เวลาที่ใช้] */
  const single = () => { const s = t; w(0x014, (rd(0x014)[0] & ~7) | 4); w(0x018, 1); let k = 0; while (!(rd(0x04f)[0] & 4) && k++ < 1e5) at(t + 1e-5); const r: [number, number, number] = [rd(0x062)[0], rd(0x04d)[0] >> 4, t - s]; w(0x015, 7); return r; };
  return { d, w, rd, at, single, now: () => t };
}

describe('เซนเซอร์ชุด 6: VL6180X ระดับรีจิสเตอร์', () => {
  it('MODEL_ID 0xB4 · FRESH_OUT_OF_RESET = 1 (เขียน 0 ได้) · ดัชนี 16 บิตเลื่อนอัตโนมัติ · รีจิสเตอร์ 16 บิตไบต์สูงก่อน · เปลี่ยนที่อยู่ 0x212', () => {
    const x = dev();
    expect(x.rd(0x000)[0]).toBe(0xb4);
    expect(x.rd(0x016)[0]).toBe(1);
    x.w(0x016, 0); expect(x.rd(0x016)[0]).toBe(0);
    x.w(0x03a, 0x12, 0x34);
    expect(x.rd(0x03a, 2)).toEqual([0x12, 0x34]);
    expect(x.rd(0x096, 2)).toEqual([0x00, 0xfd]);
    x.w(0x212, 0x30);
    expect(x.d.addr).toBe(0x30);
  });

  it('วัดครั้งเดียว: ค่า = ระยะ (mm) · เวลา = 3.2 ms + ลู่เข้า + เฉลี่ยผลอ่าน (48 × 64.5 µs + 1.3 ms) · เป้าเทา 17 % ที่ 50 mm ≈ 8.1 ms', () => {
    const x = dev();
    x.d.scene = { target: true, distance: 50, reflectance: 17, lux: 300 };
    const [v, e, dt] = x.single();
    expect([v, e]).toEqual([50, 0]);
    const conv = TOF_CONV_REF * (3 / 17) * 0.25;
    expect(dt).toBeCloseTo(TOF_PRECAL_T + conv + 1.3e-3 + 48 * 64.5e-6, 4);
    expect(x.rd(0x04d)[0] & 1).toBe(1);
  });

  it('ไม่มีเป้า / เป้าดำไกล: รหัส 7 (max convergence) ค่า 255 ใช้เวลาเต็ม MAX_CONVERGENCE_TIME (49 ms) · เป้าดำ 3 % ที่ 200 mm ยังวัดได้ (ลู่เข้า 42.9 ms) แต่ 220 mm ไม่ได้', () => {
    const x = dev();
    x.d.scene = { target: false, distance: 50, reflectance: 17, lux: 0 };
    const [v, e, dt] = x.single();
    expect([v, e]).toEqual([255, 7]);
    expect(dt).toBeGreaterThan(0.049 + 3.2e-3);
    x.d.scene = { target: true, distance: 200, reflectance: 3, lux: 0 };
    expect(x.single().slice(0, 2)).toEqual([200, 0]);
    x.d.scene = { target: true, distance: 220, reflectance: 3, lux: 0 };
    expect(x.single().slice(0, 2)).toEqual([255, 7]);
    x.w(0x01c, 63); // เพิ่มเวลาลู่เข้าสูงสุดเป็น 63 ms → วัดได้
    expect(x.single().slice(0, 2)).toEqual([220, 0]);
  });

  it('สเกล ×1/×2/×3 (RANGE_SCALER 253/127/84) · ชดเชย two\'s complement · ผล > 255 = รหัส 15 ค่า 255 · ผล < 0 = รหัส 14 ค่า 0', () => {
    const x = dev();
    x.d.scene = { target: true, distance: 300, reflectance: 88, lux: 0 };
    expect(x.single().slice(0, 2)).toEqual([255, 15]);
    x.w(0x096, 0, 127); expect(x.single().slice(0, 2)).toEqual([150, 0]);
    x.w(0x096, 0, 84); expect(x.single().slice(0, 2)).toEqual([100, 0]);
    x.w(0x096, 0, 253);
    x.d.scene = { target: true, distance: 5, reflectance: 88, lux: 0 };
    x.w(0x024, 0xf6); // −10
    expect(x.single().slice(0, 2)).toEqual([0, 14]);
    x.w(0x024, 0x03);
    expect(x.single().slice(0, 2)).toEqual([8, 0]);
  });

  it('ALS: นับ = lux / 0.32 × อัตราขยายจริง × (เวลาสะสม/100 ms) · อัตราขยาย 0x46 = 1.01 · 300 lx 100 ms → 947 · เกิน 65535 = รหัสผิดพลาด ALS 1', () => {
    const x = dev();
    x.d.scene = { target: true, distance: 50, reflectance: 17, lux: 300 };
    x.w(0x014, 0x20); x.w(0x03f, 0x46); x.w(0x040, 0x00, 0x63);
    x.w(0x038, 1);
    x.at(0.0995); expect((x.rd(0x04f)[0] >> 3) & 7).toBe(0);
    x.at(0.101); expect((x.rd(0x04f)[0] >> 3) & 7).toBe(4);
    const b = x.rd(0x050, 2);
    expect((b[0] << 8) | b[1]).toBe(Math.round((300 / 0.32) * ALS_GAIN[6]));
    x.w(0x015, 2); expect(x.rd(0x04f)[0]).toBe(0);
    x.d.scene = { target: true, distance: 50, reflectance: 17, lux: 20000 };
    x.w(0x03f, 0x47); x.w(0x038, 1); x.at(0.25);
    expect(x.rd(0x050, 2)).toEqual([0xff, 0xff]);
    expect(x.rd(0x04e)[0] >> 4).toBe(1);
  });

  it('โหมดอินเทอร์รัปต์ระยะ: ระดับต่ำ / ระดับสูง / นอกหน้าต่างตาม THRESH_LOW/HIGH · ต่อเนื่องทุก (คาบ + 1) × 10 ms · เริ่มซ้ำ = หยุด', () => {
    const x = dev();
    x.d.scene = { target: true, distance: 40, reflectance: 88, lux: 0 };
    x.w(0x019, 60); x.w(0x01a, 30);
    for (const [mode, dist, want] of [[1, 20, 1], [1, 40, 0], [2, 80, 2], [2, 40, 0], [3, 20, 3], [3, 80, 3], [3, 40, 0]] as const) {
      x.w(0x014, mode); x.d.scene = { ...x.d.scene, distance: dist };
      x.w(0x018, 1); x.at(x.now() + 0.02);
      expect(x.rd(0x04f)[0] & 7, `mode ${mode} d ${dist}`).toBe(want);
      x.w(0x015, 7);
    }
    x.w(0x014, 4); x.w(0x01b, 4); // 50 ms
    const t0 = x.now(); x.w(0x018, 3);
    const times: number[] = [];
    for (let k = 0; k < 4000 && times.length < 4; k++) { x.at(x.now() + 1e-4); if (x.rd(0x04f)[0] & 4) { times.push(x.now() - t0); x.w(0x015, 1); } }
    expect(times.map((v) => Math.round(v * 1e3))).toEqual([8, 58, 108, 158]); // วัดใช้ 7.8 ms (ลู่เข้าต่ำสุด 0.18 ms) เริ่มทุก 50 ms
    expect(x.rd(0x04d)[0] & 1).toBe(0); // ต่อเนื่อง = ไม่พร้อมรับคำสั่งใหม่
    x.w(0x018, 1);
    const n = x.d.ranges; x.at(x.now() + 0.2); expect(x.d.ranges).toBe(n);
  });

  it('ขา GPIO1: ฟังก์ชัน 1000 (0x10) ขั้วต่ำ = ต่ำเมื่อมีอินเทอร์รัปต์ · ขั้วสูง (0x30) กลับกัน · ฟังก์ชันปิด = ปล่อย · ขา CE ต่ำ = standby ไม่ตอบ · ขึ้น = บูต 1 ms แล้วค่าเริ่มต้น', () => {
    const x = dev();
    x.d.scene = { target: true, distance: 40, reflectance: 88, lux: 0 };
    x.w(0x014, 4); x.w(0x011, 0x10);
    expect(x.d.gpio1Low()).toBe(false);
    x.w(0x018, 1); x.at(x.now() + 0.01);
    expect(x.d.gpio1Low()).toBe(true);
    x.w(0x011, 0x30); expect(x.d.gpio1Low()).toBe(false);
    x.w(0x015, 7); expect(x.d.gpio1Low()).toBe(true);
    x.w(0x011, 0x20); expect(x.d.gpio1Low()).toBe(false);
    x.w(0x016, 0); x.w(0x212, 0x31);
    x.d.setCe(false);
    expect(x.d.ackAddr()).toBe(false);
    x.at(x.now() + 0.01); x.d.setCe(true);
    expect(x.d.ackAddr()).toBe(false);
    x.at(x.now() + 1.1e-3);
    expect(x.d.ackAddr()).toBe(true);
    expect([x.rd(0x016)[0], x.d.addr]).toEqual([1, 0x29]);
  });
});

function dcAnalyze(b: Builder) {
  const built = buildNetlist(b.doc);
  const r = new SimEngine().handle({ seq: 1, netlist: built.netlist, advance: 0, restart: true, watch: [], budgetMs: 1e9 });
  return analyze(b.doc, built, r.result, r.tones);
}

describe('เซนเซอร์ชุด 6: วงจรบนโมดูลและคำเตือน', () => {
  it('อยู่ในคลัง ขาครบ ระดับการรองรับ "ทดสอบแล้ว" · ไฟล์ตรวจผ่านและอ่านกลับได้ · เรกูเลเตอร์ 2.8 V จาก VIN 3.3 V · เป้าเกิน 100 mm = แจ้ง', () => {
    for (const k of SENSOR6_KINDS) { expect(catalogEntry(k), k).toBeTruthy(); expect(SUPPORT[k]?.tested, k).toBe('full'); }
    const b = picoS6Rig();
    expect(pinDefs(b.doc.parts.find((p) => p.id === 'TOF1')!).map((d) => d.name)).toEqual(['VIN', 'GND', 'SCL', 'SDA', 'GPIO1', 'SHDN']);
    const errs: string[] = [];
    expect(validateCircuit(JSON.parse(JSON.stringify(b.doc)), errs, []), errs.join()).not.toBeNull();
    const back = parseProject(serializeProject('s6', b.doc, emptyWork()));
    expect(back.ok, JSON.stringify((back as { errors?: string[] }).errors)).toBe(true);
    const r = setPartParams(b.doc, 'TOF1', { distance: 150 });
    expect(r.ok).toBe(true);
    b.doc = (r as { doc: typeof b.doc }).doc;
    const an = dcAnalyze(b);
    expect(an.parts.TOF1.voltage).toBeCloseTo(3.3, 1);
    expect(an.diagnostics.some((d) => d.partId === 'TOF1' && d.message.includes('0–100 mm'))).toBe(true);
  });
});

function runMcu(b: Builder, id: string, seconds: number, dt: number, ev?: (t: number) => Record<string, Record<string, unknown>> | void) {
  let built = buildNetlist(b.doc);
  const e = new SimEngine();
  let con = '';
  const marks: number[] = [];
  let last: ReturnType<SimEngine['handle']> | null = null;
  for (let k = 0; k < Math.round(seconds / dt); k++) {
    const t = +((k + 1) * dt).toFixed(6);
    const x = ev?.(t);
    if (x) {
      for (const [pid, prm] of Object.entries(x)) { const r = setPartParams(b.doc, pid, prm); if (!r.ok) throw new Error(r.errors.join()); b.doc = r.doc; }
      built = buildNetlist(b.doc);
      marks.push(con.length);
    }
    last = e.handle({ seq: k + 1, netlist: built.netlist, advance: dt, restart: k === 0, watch: [], budgetMs: 1e9 });
    con += last.mcu?.find((m) => m.id === id)?.console ?? '';
  }
  return { con, marks, an: analyze(b.doc, built, last!.result, last!.tones), res: last!.result };
}
const lines = (s: string, p: string) => s.split('\n').map((l) => l.trim().replace(/^>>> /, '')).filter((l) => l.startsWith(p));
const field = (l: string, k: string) => { const t = l.split(/\s+/); return t[t.indexOf(k) + 1]; };

describe('เซนเซอร์ชุด 6 ร่วมกับโค้ด', () => {
  it('Pico + MicroPython (addrsize=16): ID 0xb4 · ตั้งค่าแล้ว FRESH = 0 · วัดต่อเนื่องรอขา GPIO1 คาบ 100 ms · ระยะ/สถานะ/เวลาวัด/แสง · เปลี่ยนเป้า (ขาว 150 mm, ดำ 220 mm = รหัส 7, ไม่มีเป้า) · แสง 1000 lx', { timeout: 900000 }, () => {
    const b = picoS6Rig();
    const { con, marks, an } = runMcu(b, 'PICO1', 4.5, 0.1, (t): Record<string, Record<string, unknown>> | void => {
      if (t === 1.5) return { TOF1: { distance: 150, reflectance: 88 } };
      if (t === 2.5) return { TOF1: { distance: 220, reflectance: 3, lux: 1000 } };
      if (t === 3.5) return { TOF1: { target: false } };
    });
    expect(lines(con, 'ID ')[0], con.slice(0, 300)).toBe('ID 0xb4 F 1');
    expect(lines(con, 'F ')[0]).toBe('F 0 G 1');
    expect(lines(con, 'C ')[0]).toBe('C 50 P 100 100');
    const R = (s: string) => lines(s, 'R ').map((l) => ({ r: Number(field(l, 'R')), s: Number(field(l, 'S')), t: Number(field(l, 'T')) / 10, l: Number(field(l, 'L')) }));
    const seg = [con.slice(0, marks[0]), con.slice(marks[0], marks[1]), con.slice(marks[1], marks[2]), con.slice(marks[2])].map((s) => R(s).slice(1));
    for (const x of seg[0]) expect(x).toEqual({ r: 50, s: 0, t: 8.1, l: 300 });
    expect(seg[1].length).toBeGreaterThan(2);
    for (const x of seg[1]) { expect([x.r, x.s]).toEqual([150, 0]); expect(x.t).toBeLessThan(10); }
    for (const x of seg[2]) { expect([x.r, x.s]).toEqual([255, 7]); expect(x.t).toBeGreaterThan(55); expect(x.l).toBeCloseTo(1000, 0); }
    for (const x of seg[3]) expect([x.r, x.s]).toEqual([255, 7]);
    expect(an.diagnostics.filter((d) => d.severity !== 'info'), JSON.stringify(an.diagnostics)).toEqual([]);
    expect(an.diagnostics.some((d) => d.partId === 'TOF1' && d.message.includes('max convergence'))).toBe(true);
  });

  it('Uno + Adafruit_VL6180X ต้นฉบับ (+ Adafruit_BusIO): "Sensor found!" · Range 50 · Lux ≈ 315.7 (ไลบรารีหารด้วยอัตราขยายตามชื่อ 5 แต่ค่าจริง 5.21 และเวลาสะสม 101 ms) · ไม่มีเป้า = "No convergence"', { timeout: 900000 }, () => {
    const b = unoS6Rig(adaSrc, adaHex);
    const { con } = runMcu(b, 'UNO1', 1.6, 0.1, (t) => { if (t === 0.9) return { TOF1: { target: false } }; });
    expect(con).toContain('Sensor found!');
    const lux = lines(con, 'Lux: ').map((l) => Number(l.slice(5)));
    expect(lux.length).toBeGreaterThanOrEqual(4);
    const want = Math.round((300 / 0.32) * 5.21 * 1.01) * 0.32 / 5;
    for (const v of lux) expect(v).toBeCloseTo(want, 1);
    expect(lines(con, 'Range: ').length).toBeGreaterThanOrEqual(2);
    expect(lines(con, 'Range: ').every((l) => l === 'Range: 50')).toBe(true);
    expect(lines(con, 'No convergence').length).toBeGreaterThanOrEqual(1);
  });

  it('Uno + Pololu VL6180X ต้นฉบับ: init/configureDefault · setScaling 1/2/3 → readRangeSingleMillimeters 150/150/150 (×3 ปัดเป็นทีละ 3 mm) · 300 mm: ×1 = 255 (เกินสเกล) ×2 ×3 = 300 · readAmbientSingle 947 · ไม่ TIMEOUT', { timeout: 900000 }, () => {
    const b = unoS6Rig(polSrc, polHex);
    const { con, marks } = runMcu(b, 'UNO1', 2.0, 0.1, (t): Record<string, Record<string, unknown>> | void => {
      if (t === 0.1) return { TOF1: { distance: 150, reflectance: 88 } };
      if (t === 1.0) return { TOF1: { distance: 300 } };
    });
    expect(con).toContain('READY');
    // บรรทัดที่ถูกตัดตรงจังหวะเปลี่ยนค่า (พิมพ์ไม่ครบ) ไม่นับ
    const P = (s: string) => lines(s, 'SC ').map((l) => [Number(field(l, 'SC')), Number(field(l, 'R')), Number(field(l, 'A'))]).filter((x) => x.every(Number.isFinite));
    const a = P(con.slice(marks[0], marks[1])).slice(1), c = P(con.slice(marks[1])).slice(1);
    expect(a.length).toBeGreaterThanOrEqual(3);
    for (const [sc, r, amb] of a) { expect(r, `sc ${sc} ` + con.slice(marks[0], marks[0] + 400)).toBe(150); expect(amb, con.slice(marks[0], marks[0] + 400)).toBe(947); }
    expect(c.length).toBeGreaterThanOrEqual(3);
    for (const [sc, r] of c) expect(r, `sc ${sc}`).toBe(sc === 1 ? 255 : 300);
    expect(con, con.slice(0, 1500)).not.toContain('TIMEOUT');
  });
});
