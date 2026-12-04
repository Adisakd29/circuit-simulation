import { describe, expect, it } from 'vitest';
import hex from './fixtures/uno/rtc1307.hex?raw';
import src from './fixtures/uno/rtc1307.ino?raw';
import { Ds1307, DS1307_SQW } from '../src/mcu/rtc1307';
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
import { picoRtcRig, unoRtcRig } from './rtc1307-rig';

/**
 * อุปกรณ์ชุด 8 (รอบ 97): Tiny RTC — DS1307 + AT24C32
 * 1) ระดับรีจิสเตอร์ตามดาต้าชีต DS1307 (ทดสอบกับคลาสโดยตรง)
 * 2) วงจรโมดูล (ไฟ/แบต/ไดโอดชาร์จ) และคำเตือน
 * 3) โค้ด: RTClib 2.1.4 ต้นฉบับบน Uno · MicroPython บน Pico (3.3 V — ทั้งกรณีไม่มีแบต และกรณีมีแบตซึ่งชิปไม่ตอบ)
 */

let T = 0;
const now = () => T;
const bcd = (v: number) => ((Math.floor(v / 10)) << 4) | (v % 10);
function wr(d: Ds1307, reg: number, bytes: number[]) { d.begin(false); d.write(reg); for (const b of bytes) d.write(b); d.end(); }
function rd(d: Ds1307, reg: number, n: number) { d.begin(false); d.write(reg); d.end(); d.begin(true); const out = Array.from({ length: n }, () => d.read()); d.end(); return out; }
const fresh = () => { T = 0; const d = new Ds1307(now, Date.UTC(2026, 0, 1, 8, 0, 0) / 1000, true); d.setSupply(5, 3); return d; };

describe('DS1307: ระดับรีจิสเตอร์', () => {
  it('ตั้งเวลา BCD 00h–06h แล้วอ่านกลับ · เวลาเดินตามเวลาจำลอง · ข้ามวัน/เดือน/ปี และปีอธิกสุรทิน (2028-02-28 → 02-29)', () => {
    const d = fresh();
    wr(d, 0, [bcd(58), bcd(59), bcd(23), 1, bcd(28), bcd(2), bcd(28)]);
    expect(rd(d, 0, 7)).toEqual([0x58, 0x59, 0x23, 1, 0x28, 0x02, 0x28]);
    T = 2.5;
    expect(rd(d, 0, 7)).toEqual([0x00, 0x00, 0x00, 2, 0x29, 0x02, 0x28]);
    wr(d, 0, [bcd(59), bcd(59), bcd(23), 7, bcd(31), bcd(12), bcd(99)]);
    T = 3.5;
    // 2099-12-31 → 2100-01-01: ชิปเก็บปี 2 หลัก (วนเป็น 00) · วันในสัปดาห์ 7 → 1
    expect(rd(d, 0, 7)).toEqual([0x00, 0x00, 0x00, 1, 0x01, 0x01, 0x00]);
  });

  it('บิต CH: 1 = ออสซิลเลเตอร์หยุด เวลาค้าง (อ่านวินาทีได้บิต 7 = 1) · 0 = เดินต่อ', () => {
    const d = fresh();
    wr(d, 0, [0x80 | bcd(10)]);
    T = 5;
    expect(rd(d, 0, 1)[0]).toBe(0x80 | 0x10);
    expect(d.running).toBe(false);
    wr(d, 0, [bcd(10)]);
    T = 7;
    expect(rd(d, 0, 1)[0]).toBe(0x12);
  });

  it('เขียนวินาที = รีเซ็ตตัวหาร (วินาทีถัดไปครบ 1 s หลังเขียนพอดี) · เขียนเฉพาะนาที = คงส่วนย่อยของวินาทีเดิม', () => {
    const d = fresh();
    T = 0.7;
    wr(d, 0, [bcd(0)]);
    T = 0.7 + 0.999; expect(rd(d, 0, 1)[0]).toBe(0x00);
    T = 0.7 + 1.001; expect(rd(d, 0, 1)[0]).toBe(0x01);
    const d2 = fresh();
    T = 0.7;
    wr(d2, 1, [bcd(30)]);
    T = 1.001; expect(rd(d2, 0, 2)).toEqual([0x01, 0x30]);
  });

  it('โหมด 12 ชั่วโมง: บิต 6 = 12 ชม. บิต 5 = PM · 13:00 อ่านได้ 0x61 · 12:00 PM = 0x72 · ข้ามเที่ยงคืน 11 PM → 12 AM (0x52)', () => {
    const d = fresh();
    wr(d, 0, [0, 0, 0x40 | 0x20 | 0x01]);
    expect(rd(d, 2, 1)[0]).toBe(0x61);
    wr(d, 0, [0, 0, 0x40 | 0x20 | 0x12]);
    expect(rd(d, 2, 1)[0]).toBe(0x72);
    wr(d, 0, [bcd(59), bcd(59), 0x40 | 0x20 | 0x11]);
    T += 1.5;
    expect(rd(d, 2, 1)[0]).toBe(0x52);
  });

  it('RAM 56 ไบต์ 08h–3Fh · ตัวชี้เพิ่มอัตโนมัติ เลย 3Fh วนกลับ 00h (เขียนต่อเนื่องจาก 3Fh ไบต์ที่สองตกที่วินาที)', () => {
    const d = fresh();
    wr(d, 0x08, Array.from({ length: 56 }, (_, i) => i + 1));
    expect(rd(d, 0x08, 56)).toEqual(Array.from({ length: 56 }, (_, i) => i + 1));
    wr(d, 0x3f, [0xaa, 0x80 | bcd(42)]);
    expect(rd(d, 0x3f, 2)).toEqual([0xaa, 0x80 | 0x42]);
    expect(d.halted).toBe(true);
  });

  it('บัฟเฟอร์ผู้ใช้ซิงก์ตอน START: อ่าน 7 ไบต์ในธุรกรรมเดียวได้ค่าที่สอดคล้องกัน แม้วินาทีเปลี่ยนระหว่างอ่าน', () => {
    const d = fresh();
    wr(d, 0, [bcd(59), bcd(59), bcd(10)]);
    T += 0.9995;
    d.begin(false); d.write(0); d.end();
    d.begin(true);
    const a = d.read();
    T += 0.01; // วินาทีภายในเปลี่ยนแล้ว
    const b = d.read(), c = d.read();
    d.end();
    expect([a, b, c]).toEqual([0x59, 0x59, 0x10]);
    expect(rd(d, 0, 3)).toEqual([0x00, 0x00, 0x11]);
  });

  it('ควบคุม 07h: เก็บเฉพาะ OUT/SQWE/RS1/RS0 (เขียน FFh อ่านได้ 93h) · SQW 1 Hz / 4.096 / 8.192 / 32.768 kHz · SQWE = 0 → ระดับตามบิต OUT · CH = 1 → คลื่นหยุด', () => {
    const d = fresh();
    wr(d, 7, [0xff]);
    expect(rd(d, 7, 1)[0]).toBe(0x93);
    expect(DS1307_SQW).toEqual([1, 4096, 8192, 32768]);
    for (const rs of [0, 1, 2, 3]) {
      wr(d, 7, [0x10 | rs]);
      const f = DS1307_SQW[rs];
      // นับขอบลงใน 1 s ด้วย nextEdge
      let n = 0, prev = d.sqwLow();
      const t0 = T;
      while (T < t0 + 1 - 1e-9) { const e = d.nextEdge(true); T = Math.min(e, t0 + 1); const l = d.sqwLow(); if (l && !prev) n++; prev = l; }
      expect(Math.abs(n - f), `RS ${rs}`).toBeLessThanOrEqual(1);
    }
    wr(d, 7, [0x80]); expect(d.sqwLow()).toBe(false);
    wr(d, 7, [0x00]); expect(d.sqwLow()).toBe(true);
    wr(d, 7, [0x10]); wr(d, 0, [0x80]);
    expect(d.nextEdge(true)).toBe(Infinity);
  });

  it('ไฟ: VCC 3.3 V + แบต 3.0 V → VCC < VPF (3.75 V) ไม่ตอบ I²C แต่นาฬิกาเดิน · VCC 0 → ใช้แบต เวลาเดินต่อ · VCC กลับ 5 V → ตอบ และเวลาถูกต้อง · ไม่มีทั้งสองแหล่ง → ข้อมูลหาย (CH = 1, 2000-01-01)', () => {
    const d = fresh();
    wr(d, 0, [bcd(0), bcd(0), bcd(12), 1, bcd(1), bcd(6), bcd(26), 0, 0x77]);
    d.setSupply(3.3, 3.0);
    expect(d.ackAddr()).toBe(false);
    expect(d.running).toBe(true);
    d.setSupply(0, 3.0);
    expect(d.onBattery).toBe(true);
    T = 100;
    d.setSupply(5, 3.0);
    expect(d.ackAddr()).toBe(true);
    expect(rd(d, 0, 3)).toEqual([0x40, 0x01, 0x12]);
    expect(rd(d, 8, 1)[0]).toBe(0x77);
    d.setSupply(0, 0);
    T = 200;
    d.setSupply(5, 0);
    expect(d.lostPower).toBe(1);
    expect(rd(d, 0, 7)).toEqual([0x80, 0, 0, 0x06, 0x01, 0x01, 0x00]); // วันในสัปดาห์หลังข้อมูลหาย: แอปนับ 1 = จันทร์ → 2000-01-01 (เสาร์) = 6
    expect(rd(d, 8, 1)[0]).toBe(0);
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

describe('Tiny RTC: วงจรโมดูล', () => {
  it('ข้อมูลขา/แคตตาล็อก/ไฟล์งาน · 5 V + LIR2032 → ชาร์จผ่าน 1N4148 + 200 Ω ≈ (5 − Vf − 3.6)/215 · CR2032 + ไดโอด = อันตราย · ถอดไดโอด = ไม่ชาร์จ', () => {
    expect(catalogEntry('ds1307')?.name).toContain('DS1307');
    expect(SUPPORT.ds1307?.tested).toBe('full');
    const b = unoRtcRig('x', null);
    expect(pinDefs(b.doc.parts.find((p) => p.id === 'RTC1')!).map((d) => d.name)).toEqual(['SQ', 'DS', 'SCL', 'SDA', 'VCC', 'GND', 'BAT']);
    const errs: string[] = [];
    expect(validateCircuit(JSON.parse(JSON.stringify(b.doc)), errs, []), errs.join()).not.toBeNull();
    const back = parseProject(serializeProject('rtc', b.doc, emptyWork()));
    expect(back.ok, JSON.stringify((back as { errors?: string[] }).errors)).toBe(true);
    const x = run(b, 'UNO1', 0.2).an.parts.RTC1.extra!;
    expect(x.icell * 1e3).toBeGreaterThan(2.5); expect(x.icell * 1e3).toBeLessThan(4.5);
    const cr = run(unoRtcRig('x', null, { battery: 'cr2032', vbat: 3.0 }), 'UNO1', 0.2).an;
    expect(cr.diagnostics.some((d) => d.partId === 'RTC1' && d.severity === 'danger' && d.message.includes('CR2032')), JSON.stringify(cr.diagnostics)).toBe(true);
    const nd = run(unoRtcRig('x', null, { battery: 'cr2032', vbat: 3.0, chargeDiode: false }), 'UNO1', 0.2).an;
    expect(Math.abs(nd.parts.RTC1.extra!.icell)).toBeLessThan(1e-6);
    expect(nd.diagnostics.filter((d) => d.partId === 'RTC1' && d.severity !== 'info')).toEqual([]);
  });
});

describe('Tiny RTC ร่วมกับโค้ด', () => {
  it('Uno + RTClib 2.1.4 ต้นฉบับ: ชิปใหม่ isrunning() = 0 → adjust(2026-12-31 23:59:58) · ข้ามปีเป็น 2027-01-01 วันในสัปดาห์ 4 → 5 · writeSqwPinMode 1 Hz (10h) นับขอบด้วย INT0 ได้ 1 ครั้ง/วินาที · writenvram/readnvram', { timeout: 900000 }, () => {
    expect(src).toContain('#include <RTClib.h>');
    const { con, an } = run(unoRtcRig(src, hex, { running: false }), 'UNO1', 4);
    expect(lines(con, 'RUN ')[0], con.slice(0, 300)).toBe('RUN 0');
    expect(lines(con, 'SQW ')[0]).toBe('SQW 10');
    expect(lines(con, 'NV ')[0]).toBe('NV 5A 11 22 33');
    const T2 = lines(con, 'T ');
    expect(T2[0]).toBe('T 2026-12-31 23:59:58 W 4 K 0');
    expect(T2).toContain('T 2027-01-01 00:00:00 W 5 K 2');
    // ทุกบรรทัด: จำนวนขอบลงของ SQ = จำนวนวินาทีที่ผ่าน (ขอบลงตรงการเปลี่ยนวินาที)
    for (const l of T2) { const s = Number(l.slice(19, 21)), k = Number(l.split(' K ')[1]); expect((s + 2) % 60, l).toBe(k % 60); }
    expect(an.diagnostics.filter((d) => d.severity === 'danger' || d.severity === 'warn'), JSON.stringify(an.diagnostics)).toEqual([]);
  });

  it('Pico (3.3 V) ไม่ใส่แบต: scan พบ 0x50 0x68 · ตั้งเวลา/RAM/SQ 1 Hz ทำงาน · แผงเตือนว่า VCC ต่ำกว่า 4.5 V ที่รับรอง', { timeout: 900000 }, () => {
    const { con, an } = run(picoRtcRig(undefined, { battery: 'none', vbat: 0 }), 'PICO1', 3);
    expect(lines(con, 'SCAN ')[0], con.slice(-300)).toBe('SCAN 0x50 0x68');
    expect(lines(con, 'RAM ')[0]).toBe("RAM b'pico-rtc'");
    const t = lines(con, 'T ');
    expect(t[0]).toBe('T 2025-12-31 23:59:55 W 3 K 0');
    expect(t.at(-1)).toMatch(/^T 2025-12-31 23:59:5[78] W 3 K [23]$/);
    expect(an.diagnostics.some((d) => d.partId === 'RTC1' && d.severity === 'warn' && d.message.includes('4.5 V'))).toBe(true);
  });

  it('Pico (3.3 V) + แบต CR2032: VCC < VPF ≈ 3.75 V → DS1307 ไม่ตอบ (scan พบแค่ EEPROM 0x50, readfrom_mem = OSError) · แผงอธิบายสาเหตุ', { timeout: 900000 }, () => {
    const { con, an } = run(picoRtcRig(undefined, { battery: 'cr2032', vbat: 3.0, chargeDiode: false }), 'PICO1', 1.5);
    expect(lines(con, 'SCAN ')[0], con.slice(-300)).toBe('SCAN 0x50');
    expect(lines(con, 'ERR ').length, con.slice(-300)).toBe(1);
    expect(an.diagnostics.some((d) => d.partId === 'RTC1' && d.message.includes('VPF'))).toBe(true);
  });
});
