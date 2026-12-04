import { describe, expect, it } from 'vitest';
import hex from './fixtures/uno/ina3221.hex?raw';
import src from './fixtures/uno/ina3221.ino?raw';
import { Ina3221, INA3221_AVG, INA3221_CT } from '../src/mcu/ina3221';
import { SimEngine } from '../src/sim/engine';
import { buildNetlist } from '../src/sim/netlist';
import { analyze } from '../src/instruments/measure';
import { setPartParams } from '../src/editor/ops';
import { catalogEntry, pinDefs } from '../src/model/catalog';
import { validateCircuit } from '../src/model/schema';
import { parseProject, serializeProject } from '../src/storage/storage';
import { emptyWork } from '../src/model/types';
import { SUPPORT } from '../src/model/support';
import type { Builder } from './helpers';
import { picoInaRig, unoInaRig } from './ina3221-rig';

/**
 * อุปกรณ์ชุด 8 (รอบ 98): INA3221 — วัดแรงดัน shunt/บัส 3 ช่อง
 * 1) ระดับรีจิสเตอร์ตามดาต้าชีต TI SBOS576C (คลาสโดยตรง)
 * 2) วงจรโมดูล (shunt 0.05 Ω, ขาเตือน open-drain) และคำเตือน
 * 3) โค้ด: Adafruit_INA3221 1.0.3 ต้นฉบับบน Uno · MicroPython (machine.I2C) บน Pico
 */
let T = 0;
const now = () => T;
const V = { sh: [0, 0, 0], bus: [0, 0, 0] };
const dev = () => { T = 0; V.sh = [0, 0, 0]; V.bus = [0, 0, 0]; return new Ina3221((c) => ({ shunt: V.sh[c], bus: V.bus[c] }), now); };
function wr(d: Ina3221, r: number, v: number) { d.begin(false); d.write(r); d.write(v >> 8); d.write(v & 0xff); d.end(); }
function rd(d: Ina3221, r: number, n = 2) { d.begin(false); d.write(r); d.end(); d.begin(true); const b = Array.from({ length: n }, () => d.read()); d.end(); return b; }
const rd16 = (d: Ina3221, r: number) => { const [h, l] = rd(d, r); return (h << 8) | l; };
const s13 = (v: number) => ((v << 16) >> 16) >> 3;
const step = (d: Ina3221, dt: number) => { T += dt; d.poll(); };

describe('INA3221: ระดับรีจิสเตอร์', () => {
  it('ค่าเริ่มต้นตามตาราง 8-1 · ID 5449h/3220h · บิตที่เขียนได้ (ขีดเตือน บิต 2–0 เป็น 0, Mask/Enable เขียนได้เฉพาะบิต 14–10) · บิต RST คืนทุกรีจิสเตอร์', () => {
    const d = dev();
    const exp: Record<number, number> = { 0x00: 0x7127, 0x07: 0x7ff8, 0x08: 0x7ff8, 0x0b: 0x7ff8, 0x0d: 0, 0x0e: 0x7ffe, 0x0f: 0x0002, 0x10: 0x2710, 0x11: 0x2328, 0xfe: 0x5449, 0xff: 0x3220 };
    for (const [r, v] of Object.entries(exp)) expect(rd16(d, Number(r)), `reg ${r}`).toBe(v);
    wr(d, 0x07, 0x1237); expect(rd16(d, 0x07)).toBe(0x1230);
    wr(d, 0x0f, 0xffff); expect(rd16(d, 0x0f) & 0xfc00).toBe(0x7c00);
    wr(d, 0x10, 0xffff); expect(rd16(d, 0x10)).toBe(0x7ff8);
    wr(d, 0x00, 0x8000);
    expect([rd16(d, 0x00), rd16(d, 0x07), rd16(d, 0x0f) & 0x7c00, rd16(d, 0x10)]).toEqual([0x7127, 0x7ff8, 0, 0x2710]);
  });

  it('รอบแปลงต่อเนื่อง = ช่อง × (เวลาบัส + เวลา shunt) = 3 × 2.2 ms (สูตรไดรเวอร์ Linux) · CVRF ตั้งเมื่อครบทุกช่อง · ล้างเมื่ออ่าน Mask/Enable และเมื่อเขียน config', () => {
    const d = dev();
    expect(INA3221_CT).toEqual([140e-6, 204e-6, 332e-6, 588e-6, 1.1e-3, 2.116e-3, 4.156e-3, 8.244e-3]);
    expect(d.cycleTime()).toBeCloseTo(6.6e-3, 9);
    V.sh = [0.01, 0.02, -0.03]; V.bus = [5, 12, 3.3];
    step(d, 6.5e-3); expect(rd16(d, 0x0f) & 1).toBe(0);
    step(d, 0.2e-3); expect(rd16(d, 0x0f) & 1).toBe(1);
    expect(rd16(d, 0x0f) & 1).toBe(0);
    expect([1, 3, 5].map((r) => s13(rd16(d, r)))).toEqual([250, 500, -750]);
    expect([2, 4, 6].map((r) => s13(rd16(d, r)) * 8)).toEqual([5000, 12000, 3296]);
    step(d, 7e-3); expect(rd16(d, 0x0f) & 1).toBe(1);
    step(d, 7e-3); wr(d, 0x00, 0x7127); expect(rd16(d, 0x0f) & 1).toBe(0);
    wr(d, 0x00, 0x4127); // เปิดเฉพาะช่อง 1
    expect(d.cycleTime()).toBeCloseTo(2.2e-3, 9);
  });

  it('ค่าเฉลี่ยแบบเรียกซ้ำ (7.4.1): AVG = 4 — อินพุตขั้น 100 LSB ได้ 100 × (1 − 0.75ᵏ) หลังแปลง k ครั้ง · ช่วง shunt ตันที่ ±163.8 mV (7FF8h / 8000h)', () => {
    const d = dev();
    expect(INA3221_AVG).toEqual([1, 4, 16, 64, 128, 256, 512, 1024]);
    wr(d, 0x00, 0x4000 | (1 << 9) | (4 << 6) | (4 << 3) | 5); // ช่อง 1, AVG 4, shunt ต่อเนื่อง
    V.sh[0] = 100 * 40e-6;
    for (let k = 1; k <= 4; k++) { step(d, 1.1e-3); expect(s13(rd16(d, 1)), `k=${k}`).toBe(Math.round(100 * (1 - 0.75 ** k))); }
    const e = dev();
    V.sh = [0.5, -0.5, 0];
    step(e, 6.6e-3);
    expect([rd16(e, 1), rd16(e, 3)]).toEqual([0x7ff8, 0x8000]);
  });

  it('ครั้งเดียว (MODE 011): แปลงหนึ่งรอบแล้วหยุด ค่าเดิมค้าง · power-down คงรีจิสเตอร์ · ช่องที่ปิดไม่ถูกแปลง', () => {
    const d = dev();
    V.sh = [0.004, 0.004, 0.004]; V.bus = [5, 5, 5];
    wr(d, 0x00, 0x5123); // ช่อง 1 และ 3, ครั้งเดียว
    step(d, 4.4e-3);
    expect(rd16(d, 0x0f) & 1).toBe(1);
    expect([1, 3, 5].map((r) => s13(rd16(d, r)))).toEqual([100, 0, 100]);
    V.sh = [0.008, 0.008, 0.008];
    step(d, 20e-3);
    expect([s13(rd16(d, 1)), rd16(d, 0x0f) & 1]).toEqual([100, 0]);
    wr(d, 0x00, 0x7120); step(d, 20e-3);
    expect([s13(rd16(d, 1)), rd16(d, 0x0f) & 1]).toEqual([100, 0]);
  });

  it('Critical เทียบทุกการแปลง / Warning เทียบค่าเฉลี่ย (AVG 16): ขั้นเกินขีด → CRI ต่ำทันที WRN ยังไม่ · ผ่านไปหลายรอบ WRN ต่ำ · ธงล้างเมื่ออ่าน Mask/Enable · แบบโปร่งใสขาคืนเมื่อเงื่อนไขหาย', () => {
    const d = dev();
    wr(d, 0x00, 0x4000 | (2 << 9) | (4 << 6) | (4 << 3) | 5);
    wr(d, 0x07, 100 << 3); wr(d, 0x08, 100 << 3);
    V.sh[0] = 200 * 40e-6;
    step(d, 1.1e-3);
    expect([d.critPin, d.warnPin]).toEqual([true, false]);
    for (let k = 0; k < 12; k++) step(d, 1.1e-3);
    expect([d.critPin, d.warnPin]).toEqual([true, true]);
    const m = rd16(d, 0x0f);
    expect(m & (1 << 9)).toBeTruthy(); expect(m & (1 << 5)).toBeTruthy();
    V.sh[0] = 0;
    step(d, 1.1e-3);
    expect(d.critPin).toBe(false);
    for (let k = 0; k < 30; k++) step(d, 1.1e-3);
    expect(d.warnPin).toBe(false);
  });

  it('ผลรวม shunt (SCC) + ขีด 0Eh → SF และ CRI · แลตช์ CEN: ขาค้างต่ำหลังเงื่อนไขหาย จนกว่าจะอ่าน Mask/Enable', () => {
    const d = dev();
    V.sh = [0.004, 0.004, 0.004];
    wr(d, 0x0e, 150 << 1);
    wr(d, 0x0f, 0x5000 | 0x0400);
    step(d, 6.6e-3);
    expect(s13(rd16(d, 0x0d) << 2)).toBe(200); // 0Dh บิต 15–1 → ×2 เพื่อใช้ s13
    expect(d.critPin).toBe(true);
    wr(d, 0x0e, 0x7ffe);
    step(d, 6.6e-3);
    expect(d.critPin).toBe(true);
    expect(rd16(d, 0x0f) & 0x40).toBe(0x40);
    expect(d.critPin).toBe(false);
  });

  it('Power-Valid: ทุกช่องเกินขีดบน (10 V) → VALID สูง · ระหว่างขีดคงเดิม · ช่องใดต่ำกว่าขีดล่าง (9 V) → ต่ำ · PVF ตามขา', () => {
    const d = dev();
    V.bus = [12, 12, 12]; step(d, 6.6e-3);
    expect([d.pvValid, rd16(d, 0x0f) & 4]).toEqual([true, 4]);
    V.bus = [12, 9.5, 12]; step(d, 6.6e-3); expect(d.pvValid).toBe(true);
    V.bus = [12, 8.5, 12]; step(d, 6.6e-3); expect(d.pvValid).toBe(false);
    V.bus = [12, 9.5, 12]; step(d, 6.6e-3); expect(d.pvValid).toBe(false);
  });

  it('ตัวชี้ไม่เพิ่มอัตโนมัติ: อ่าน 4 ไบต์ได้รีจิสเตอร์เดิมซ้ำ', () => {
    const d = dev();
    expect(rd(d, 0xfe, 4)).toEqual([0x54, 0x49, 0x54, 0x49]);
  });
});

function run(b: Builder, id: string, seconds: number, ev?: (t: number) => Record<string, Record<string, unknown>> | void) {
  let built = buildNetlist(b.doc);
  const e = new SimEngine();
  let con = '';
  const marks: number[] = [];
  let last: ReturnType<SimEngine['handle']> | null = null;
  for (let k = 0; k < Math.round(seconds / 0.1); k++) {
    const t = +((k + 1) * 0.1).toFixed(6);
    const x = ev?.(t);
    if (x) {
      for (const [pid, prm] of Object.entries(x)) { const r = setPartParams(b.doc, pid, prm); if (!r.ok) throw new Error(r.errors.join()); b.doc = r.doc; }
      built = buildNetlist(b.doc);
      marks.push(con.length);
    }
    last = e.handle({ seq: k + 1, netlist: built.netlist, advance: 0.1, restart: k === 0, watch: [], budgetMs: 1e9 });
    con += last.mcu?.find((m) => m.id === id)?.console ?? '';
  }
  return { con, marks, an: analyze(b.doc, built, last!.result, last!.tones) };
}
const lines = (s: string, p: string) => s.split('\n').map((l) => l.trim().replace(/^>>> /, '')).filter((l) => l.startsWith(p));

describe('INA3221: วงจรโมดูล', () => {
  it('ข้อมูลขา/แคตตาล็อก/ไฟล์งาน · กระแสจริงในวงจรผ่าน shunt 0.05 Ω · แรงดัน VIN เกิน 26 V = อันตราย · shunt เกิน ±163.8 mV = เตือน', () => {
    expect(catalogEntry('ina3221')?.name).toContain('INA3221');
    expect(SUPPORT.ina3221?.tested).toBe('full');
    const b = unoInaRig('x', null);
    expect(pinDefs(b.doc.parts.find((p) => p.id === 'PM1')!).map((d) => d.name)).toEqual(['VIN1+', 'VIN1-', 'VIN2+', 'VIN2-', 'VIN3+', 'VIN3-', 'VCC', 'GND', 'SCL', 'SDA', 'VPU', 'VALID', 'WRN', 'CRI', 'TC']);
    const errs: string[] = [];
    expect(validateCircuit(JSON.parse(JSON.stringify(b.doc)), errs, []), errs.join()).not.toBeNull();
    expect(parseProject(serializeProject('ina', b.doc, emptyWork())).ok).toBe(true);
    const x = run(b, 'UNO1', 0.2).an;
    expect(x.parts.PM1.extra!.i1).toBeCloseTo(12 / 100.05, 3);
    expect(x.diagnostics.filter((d) => d.partId === 'PM1')).toEqual([]);
    const hv = unoInaRig('x', null);
    const hr = setPartParams(hv.doc, 'PS1', { voltage: 30 });
    expect(hr.ok, JSON.stringify(hr)).toBe(true);
    hv.doc = (hr as { doc: typeof hv.doc }).doc;
    expect(run(hv, 'UNO1', 0.2).an.diagnostics.some((d) => d.partId === 'PM1' && d.severity === 'danger' && d.message.includes('26 V'))).toBe(true);
    const oc = unoInaRig('x', null, 3.3);
    oc.doc = (setPartParams(oc.doc, 'PS1', { currentLimit: 5 }) as { doc: typeof oc.doc }).doc;
    expect(run(oc, 'UNO1', 0.2).an.diagnostics.some((d) => d.partId === 'PM1' && d.severity === 'warn' && d.message.includes('163.8 mV'))).toBe(true);
  });
});

describe('INA3221 ร่วมกับโค้ด', () => {
  it('Uno + Adafruit_INA3221 1.0.3 ต้นฉบับ: ID 5449/3220 · บัส/กระแส 3 ช่องตรงวงจร · WRN ต่ำเมื่อช่อง 1 (120 mA) เกินขีด 100 mA · R3 47 Ω → ช่อง 3 ≈ 255 mA เกินขีดวิกฤต 200 mA → CRI ต่ำ + INT0 · VALID สูงเมื่อทุกช่อง > 4.8 V', { timeout: 900000 }, () => {
    expect(src).toContain('#include <Adafruit_INA3221.h>');
    const { con, marks, an } = run(unoInaRig(src, hex), 'UNO1', 3, (t) => (t === 1.5 ? { R3: { resistance: 47 } } : undefined));
    expect(lines(con, 'ID ')[0], con.slice(0, 300)).toBe('ID 5449 3220');
    const before = lines(con.slice(0, marks[0]), 'C1 '), after = lines(con.slice(marks[0]), 'C1 ');
    const f = (l: string) => l.split(' ');
    // ค่าที่ทรงตัวแล้ว (บรรทัดแรกยังเฉลี่ยจาก 0)
    const b = f(before.at(-1)!);
    expect(Number(b[1])).toBeCloseTo(11.992, 2); expect(Number(b[2])).toBeCloseTo(120, 0);
    expect(Number(b[4])).toBeCloseTo(5, 2); expect(Number(b[5])).toBeCloseTo(4.8, 0);
    expect(Number(b[8])).toBeCloseTo(25.6, 0);
    expect(before.at(-1)!).toMatch(/ P 101 F 27 K 0$/);
    const a = f(after.at(-1)!);
    expect(Number(a[8])).toBeGreaterThan(250); expect(Number(a[8])).toBeLessThan(260);
    expect(after.at(-1)!).toMatch(/ P 001 F A7 K 1$/);
    expect(an.diagnostics.filter((d) => d.severity === 'danger' || d.severity === 'warn'), JSON.stringify(an.diagnostics)).toEqual([]);
  });

  it('Pico + MicroPython: scan 0x40 · ID · ครั้งเดียวรอ CVRF ได้ 6.6 ms · ค่าดิบตรงวงจร · ค่าค้างหลังรอบเดียว · ผลรวม shunt → CRI ต่ำ + แลตช์ค้างจนอ่าน Mask/Enable · power-down · RST', { timeout: 900000 }, () => {
    const { con, an } = run(picoInaRig(), 'PICO1', 2);
    expect(lines(con, 'SCAN ')[0], con.slice(-400)).toBe("SCAN ['0x40']");
    expect(lines(con, 'ID ')[0]).toBe('ID 0x5449 0x3220 0x7127 0x3'); // CVRF ตั้งแล้ว: แปลงครบรอบก่อนโค้ดอ่าน
    const ss = lines(con, 'SS ')[0];
    expect(ss).toMatch(/^SS 6[6-9] \[1499, 41[0-9], 1500\] \[150, 4, 32\]$/);
    expect(lines(con, 'HOLD ')[0]).toBe('HOLD 0 [150, 4, 32]');
    expect(lines(con, 'SUM ')[0]).toBe('SUM 182 CRI 0');
    expect(lines(con, 'LATCH ')[0]).toBe('LATCH CRI 0');
    expect(lines(con, 'MASK ')[0]).toBe('MASK 0x5443 CRI 1 0x5403');
    expect(lines(con, 'PD ')[0]).toBe('PD 0 1499');
    expect(lines(con, 'RST ')[0]).toBe('RST 0x7127 0x7ffe 0x2');
    expect(an.diagnostics.filter((d) => d.partId === 'PM1')).toEqual([]);
  });
});
