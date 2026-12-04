import { describe, expect, it } from 'vitest';
import unoHex from './fixtures/uno/sensors3.hex?raw';
import unoSrc from './fixtures/uno/sensors3.ino?raw';
import { SimEngine } from '../src/sim/engine';
import { buildNetlist } from '../src/sim/netlist';
import { analyze } from '../src/instruments/measure';
import { setPartParams } from '../src/editor/ops';
import { catalogEntry, pinDefs } from '../src/model/catalog';
import { validateCircuit } from '../src/model/schema';
import { SUPPORT } from '../src/model/support';
import { WIRE_SENSOR_KINDS, cellRatio, hxAvddSet } from '../src/model/sensors3';
import { DS_CONV, NEC, OW, WireHub, dsRaw, dsRomFor, hxCode, necMarks, owCrc8, type WireSpec } from '../src/mcu/wire-devices';
import { pinHolesFor } from '../src/model/geometry';
import { Builder, H, P, onBoard, onTable } from './helpers';
import { big } from './sensors1-rig';
import { picoWireRig, unoWireRig } from './sensors3-rig';

/**
 * เซนเซอร์ชุด 3 (รอบ 89): DS18B20 (1-Wire) · HX711 + โหลดเซลล์ · ตัวรับ IR + รีโมต NEC
 * 1) โปรโตคอลระดับขาตามเอกสาร (ขับ WireHub ด้วยโฮสต์จำลองที่กำหนดเวลาขอบเอง)
 * 2) วงจรบนโมดูล (เรกูเลเตอร์ AVDD, บริดจ์วีตสโตน) และคำเตือน
 * 3) ต่อกับบอร์ดแล้วรันโค้ด: MicroPython บน Pico (ไดรเวอร์ onewire/ds18x20 ในเฟิร์มแวร์) และ C++ บน Uno (ไลบรารีที่เขียนใหม่ในบริการคอมไพล์)
 */

/* ---------------- โฮสต์จำลอง: สายเดียว 1-Wire (wired-AND) ---------------- */

const VDD = 1, GND = 0, DQ = 2;
function owBus(specs: WireSpec[], vdd = 3.3) {
  const hub = new WireHub();
  let t = 0, masterLow = false;
  hub.levels = { v: (net) => (net === VDD ? vdd : net === GND ? 0 : 3.3) };
  hub.drive = (net) => (net === DQ && masterLow ? false : null);
  hub.sync(specs);
  const step = (dt: number) => { t += dt; hub.check(t); hub.advance(t); };
  /** ระดับสาย ณ เวลานี้: โฮสต์ดึงต่ำ หรืออุปกรณ์ตัวใดดึงต่ำ (ตัวต้านทาน #ow ในวงจร) */
  const line = () => !masterLow && !hub.elements(t).some((e) => e.id.endsWith('#ow'));
  step(1e-3);
  const reset = () => {
    masterLow = true; step(0); step(480e-6);
    masterLow = false; step(0); step(70e-6);
    const p = !line(); step(410e-6);
    return p;
  };
  const writeBit = (b: number) => { masterLow = true; step(0); step(b ? 6e-6 : 60e-6); masterLow = false; step(0); step(b ? 64e-6 : 10e-6); };
  const readBit = () => { masterLow = true; step(0); step(3e-6); masterLow = false; step(0); step(9e-6); const v = line() ? 1 : 0; step(53e-6); return v; };
  const write = (v: number) => { for (let k = 0; k < 8; k++) writeBit((v >> k) & 1); };
  const read = () => { let v = 0; for (let k = 0; k < 8; k++) v |= readBit() << k; return v; };
  return { hub, step, reset, writeBit, readBit, write, read, line, get t() { return t; } };
}
const ds = (id: string, temperature: number): WireSpec => ({ dev: 'ds18b20', id, vdd: VDD, gnd: GND, dq: DQ, vMin: 3, vMax: 5.5, temperature, rom: dsRomFor(id) });

/** ค้นหา ROM ทุกตัวบนบัส (AN187) */
function searchAll(b: ReturnType<typeof owBus>, cmd = 0xf0): number[][] {
  const found: number[][] = [];
  let last = 0, done = false, rom = new Array(8).fill(0);
  while (!done) {
    if (!b.reset()) break;
    b.write(cmd);
    let lastZero = 0;
    for (let i = 1; i <= 64; i++) {
      const x = b.readBit(), cx = b.readBit();
      if (x && cx) return found;
      let dir: number;
      if (x !== cx) dir = x;
      else { dir = i < last ? (rom[(i - 1) >> 3] >> ((i - 1) & 7)) & 1 : i === last ? 1 : 0; if (!dir) lastZero = i; }
      rom[(i - 1) >> 3] = dir ? rom[(i - 1) >> 3] | (1 << ((i - 1) & 7)) : rom[(i - 1) >> 3] & ~(1 << ((i - 1) & 7));
      b.writeBit(dir);
    }
    found.push([...rom]);
    last = lastZero;
    if (!last) done = true;
    rom = [...rom];
  }
  return found;
}

describe('DS18B20: บัส 1-Wire ระดับขา (เอกสาร DS18B20)', () => {
  it('CRC-8 แบบ Dallas: ตัวอย่างใน AN27 (ROM 02 1C B8 01 00 00 00 → A2) · ROM ที่สร้างมี family 28h และ CRC ถูก', () => {
    expect(owCrc8([0x02, 0x1c, 0xb8, 0x01, 0x00, 0x00, 0x00])).toBe(0xa2);
    const r = dsRomFor('DS9');
    expect(r[0]).toBe(0x28);
    expect(owCrc8(r)).toBe(0);
  });

  it('รีจิสเตอร์อุณหภูมิตามตัวอย่างในเอกสาร: +85 → 0550h, +25.0625 → 0191h, −10.125 → FF5Eh, −55 → FC90h · 9 บิตตัดบิต 2–0', () => {
    expect(dsRaw(85, 12)).toBe(0x0550); expect(dsRaw(25.0625, 12)).toBe(0x0191); expect(dsRaw(-10.125, 12)).toBe(0xff5e); expect(dsRaw(-55, 12)).toBe(0xfc90);
    expect(dsRaw(25.0625, 9)).toBe(0x0190);
  });

  it('รีเซ็ต: presence หลังปล่อยสาย 30 µs นาน 120 µs (ในช่วง 15–60 / 60–240 µs) · ไม่มีไฟเลี้ยง = ไม่ตอบ · ต่ำสั้นกว่า 480 µs ไม่ใช่รีเซ็ต', () => {
    const b = owBus([ds('D1', 25)]);
    expect(b.reset()).toBe(true);
    // วัดช่วง presence ละเอียด
    const b2 = owBus([ds('D1', 25)]);
    const m = b2 as unknown as { step: (d: number) => void; line: () => boolean };
    const hub = b2.hub;
    let lowAt = -1, highAt = -1;
    hub.drive = (net) => (net === DQ && b2.t < 1e-3 + 480e-6 ? false : null);
    for (let k = 0; k < 900; k++) { m.step(1e-6); const l = m.line(); if (b2.t > 1.5e-3 && !l && lowAt < 0) lowAt = b2.t; if (lowAt > 0 && l && highAt < 0) highAt = b2.t; }
    // ก้าวเวลา 1 µs: ขอบที่เห็นคลาดได้ ±1 µs
    expect(Math.abs((lowAt - (1e-3 + 480e-6)) * 1e6 - OW.pdHigh * 1e6)).toBeLessThanOrEqual(1.5);
    expect(Math.abs((highAt - lowAt) * 1e6 - OW.pdLow * 1e6)).toBeLessThanOrEqual(1.5);
    expect(owBus([ds('D1', 25)], 0).reset()).toBe(false);
    const b3 = owBus([ds('D1', 25)]);
    b3.writeBit(0);
    expect(b3.hub.snapshot().D1.s.resets).toBe(0);
  });

  it('หลังจ่ายไฟ scratchpad = 85 °C + CRC ถูก · Convert T: ช่องอ่านได้ 0 ระหว่างแปลง (750 ms ที่ 12 บิต) แล้วได้ 1 · อ่านค่าใหม่', () => {
    const b = owBus([ds('D1', 23.5)]);
    b.reset(); b.write(0xcc); b.write(0xbe);
    const sp = Array.from({ length: 9 }, () => b.read());
    expect(sp.slice(0, 2)).toEqual([0x50, 0x05]);
    expect(sp.slice(4, 8)).toEqual([0x7f, 0xff, 0x0c, 0x10]);
    expect(owCrc8(sp)).toBe(0);
    b.reset(); b.write(0xcc); b.write(0x44);
    const t0 = b.t;
    expect(b.readBit()).toBe(0);
    b.step(DS_CONV[3] - (b.t - t0) - 2e-3);
    expect(b.readBit()).toBe(0);
    b.step(3e-3);
    expect(b.readBit()).toBe(1);
    b.reset(); b.write(0xcc); b.write(0xbe);
    const sp2 = Array.from({ length: 9 }, () => b.read());
    expect(((sp2[1] << 8) | sp2[0]) / 16).toBe(23.5);
    expect(owCrc8(sp2)).toBe(0);
  });

  it('Write Scratchpad: ความละเอียด 9 บิต → แปลงค่า 93.75 ms และตัดบิตต่ำ · Copy (48h) แล้วจ่ายไฟใหม่ค่าคงอยู่ · Recall (B8h)', () => {
    const b = owBus([ds('D1', 25.0625)]);
    b.reset(); b.write(0xcc); b.write(0x4e); b.write(30); b.write(0xf6); b.write(0x1f);
    b.reset(); b.write(0xcc); b.write(0x44);
    b.step(0.09);
    expect(b.readBit()).toBe(0);
    b.step(0.005);
    expect(b.readBit()).toBe(1);
    b.reset(); b.write(0xcc); b.write(0xbe);
    const sp = Array.from({ length: 9 }, () => b.read());
    expect(((sp[1] << 8) | sp[0])).toBe(0x0190);
    expect([sp[2], sp[3], sp[4]]).toEqual([30, 0xf6, 0x1f]);
    b.reset(); b.write(0xcc); b.write(0x48);
    b.step(0.02);
    // ตัดไฟแล้วจ่ายใหม่: ค่าใน EEPROM กลับมาใน scratchpad
    b.hub.levels = { v: (net) => (net === VDD ? 0 : 0) }; b.step(1e-3);
    b.hub.levels = { v: (net) => (net === VDD ? 3.3 : net === GND ? 0 : 3.3) }; b.step(1e-3);
    b.reset(); b.write(0xcc); b.write(0xbe);
    const sp3 = Array.from({ length: 9 }, () => b.read());
    expect([sp3[0], sp3[1], sp3[2], sp3[3], sp3[4]]).toEqual([0x50, 0x05, 30, 0xf6, 0x1f]);
    b.reset(); b.write(0xcc); b.write(0x4e); b.write(1); b.write(2); b.write(0x7f);
    b.reset(); b.write(0xcc); b.write(0xb8);
    expect(b.readBit()).toBe(1);
    b.reset(); b.write(0xcc); b.write(0xbe);
    expect(Array.from({ length: 5 }, () => b.read()).slice(2)).toEqual([30, 0xf6, 0x1f]);
  });

  it('สามตัวบนสายเดียว: Search ROM พบครบและตรง · Match ROM อ่านเฉพาะตัว · Read Power Supply = 1 (ไฟภายนอก) · Alarm Search พบเฉพาะตัวที่ T > TH', () => {
    const specs = [ds('A', 20), ds('B', 31.5), ds('C', -5)];
    const b = owBus(specs);
    const roms = searchAll(b);
    expect(roms.map((r) => r.map((x) => x.toString(16)).join()).sort()).toEqual(specs.map((s) => (s as { rom: number[] }).rom.map((x) => x.toString(16)).join()).sort());
    b.reset(); b.write(0xcc); b.write(0x44); b.step(0.8);
    const romB = (specs[1] as { rom: number[] }).rom;
    b.reset(); b.write(0x55); for (const x of romB) b.write(x); b.write(0xbe);
    const sp = Array.from({ length: 9 }, () => b.read());
    expect(((sp[1] << 8) | sp[0]) / 16).toBe(31.5);
    b.reset(); b.write(0xcc); b.write(0xb4);
    expect(b.readBit()).toBe(1);
    // TH = 30, TL = −10 ทุกตัว → เตือนเฉพาะ B (31 > 30) · C (−5) ไม่เตือน
    b.reset(); b.write(0xcc); b.write(0x4e); b.write(30); b.write(0xf6); b.write(0x7f);
    b.reset(); b.write(0xcc); b.write(0x44); b.step(0.8);
    const al = searchAll(b, 0xec);
    expect(al.map((r) => r.join())).toEqual([romB.join()]);
  });
});

/* ---------------- HX711 ---------------- */

function hxBus(vd: number, avdd = 4.3, rate: 10 | 80 = 10) {
  const hub = new WireHub();
  let t = 0, sck = false;
  // เน็ต: 0 GND, 1 VCC, 2 DOUT, 3 SCK, 4 A+, 5 A−, 6 B+, 7 B−, 8 AVDD
  let va = vd, vb = 0;
  const V = (n: number) => ({ 0: 0, 1: 5, 4: 2 + va / 2, 5: 2 - va / 2, 6: 2 + vb / 2, 7: 2 - vb / 2, 8: avdd } as Record<number, number>)[n] ?? 0;
  hub.levels = { v: (net, ref) => V(net) - V(ref) };
  hub.drive = (net) => (net === 3 ? sck : null);
  hub.sync([{ dev: 'hx711', id: 'HX', vcc: 1, gnd: 0, dout: 2, sck: 3, ap: 4, an: 5, bp: 6, bn: 7, avdd: 8, rate, vMin: 2.7, vMax: 5.5 }]);
  const step = (dt: number) => { t += dt; hub.check(t); hub.advance(t); };
  const dout = () => hub.elements(t).some((e) => e.id === 'HX#doh');
  const pulse = (hi = 1e-6, lo = 1e-6) => { sck = true; step(0); step(hi); const v = dout(); sck = false; step(0); step(lo); return v; };
  const read = (extra = 1) => { let v = 0; for (let k = 0; k < 24; k++) v = (v << 1) | (pulse() ? 1 : 0); for (let k = 0; k < extra; k++) pulse(); return v & 0x800000 ? v - 0x1000000 : v; };
  const waitReady = (max = 2) => { const t0 = t; while (dout()) { step(1e-3); if (t - t0 > max) return -1; } return t - t0; };
  step(1e-6);
  return { hub, step, dout, pulse, read, waitReady, setA: (x: number) => { va = x; }, setB: (x: number) => { vb = x; }, setSck: (x: boolean) => { sck = x; step(0); }, get t() { return t; } };
}

describe('HX711: DOUT/PD_SCK ตามเอกสาร AVIA', () => {
  it('จ่ายไฟแล้ว DOUT สูงจนครบเวลาตั้งตัว 400 ms (10 SPS) · 25 พัลส์อ่าน 24 บิต = ผลต่าง × 128 / AVDD × 2²⁴ · พัลส์ที่ 25 ดึง DOUT สูง · ข้อมูลใหม่ทุก 100 ms', () => {
    const b = hxBus(0.001);
    expect(b.dout()).toBe(true);
    const w = b.waitReady();
    expect(w).toBeGreaterThan(0.39); expect(w).toBeLessThan(0.402);
    expect(b.read()).toBe(hxCode(0.001, 128, 4.3));
    expect(b.dout()).toBe(true);
    const w2 = b.waitReady();
    expect(w2).toBeGreaterThan(0.095); expect(w2).toBeLessThan(0.101);
  });

  it('26 พัลส์ = ช่อง B ×32 (เวลาตั้งตัวใหม่) · 27 พัลส์ = ช่อง A ×64 · ค่าอิ่มตัวที่ 7FFFFFh / 800000h', () => {
    const b = hxBus(0.004);
    b.setB(-0.02);
    b.waitReady(); b.read(2);
    const w = b.waitReady();
    expect(w).toBeGreaterThan(0.39);
    expect(b.read(3)).toBe(hxCode(-0.02, 32, 4.3));
    b.waitReady();
    expect(b.read(1)).toBe(hxCode(0.004, 64, 4.3));
    expect(hxCode(0.05, 128, 4.3)).toBe(8388607); expect(hxCode(-0.05, 128, 4.3)).toBe(-8388608);
  });

  it('PD_SCK สูงค้าง > 60 µs = ปิดเครื่อง (DOUT สูง) · กลับต่ำ = ทำงานต่อด้วยค่าตั้งเดิมหลังเวลาตั้งตัว · สูงค้างกลางการอ่าน = ข้อมูลขาด (นับในสถานะ)', () => {
    const b = hxBus(0.002);
    b.waitReady(); b.read(3); // เลือก A ×64
    b.waitReady();
    b.setSck(true); b.step(70e-6);
    expect(b.hub.snapshot().HX.s.pd).toBe(1);
    b.step(0.5);
    expect(b.dout()).toBe(true);
    b.setSck(false);
    const w = b.waitReady();
    expect(w).toBeGreaterThan(0.39);
    expect(b.read(3)).toBe(hxCode(0.002, 64, 4.3));
    b.waitReady();
    for (let k = 0; k < 5; k++) b.pulse();
    b.setSck(true); b.step(80e-6); b.setSck(false);
    expect(b.hub.snapshot().HX.s.partial).toBe(1);
  });
});

describe('ตัวรับ IR + รีโมต NEC', () => {
  it('รหัส NEC: ต่ำ 9 ms, สูง 4.5 ms, 32 บิตบิตต่ำก่อน (ที่อยู่, ~ที่อยู่, คำสั่ง, ~คำสั่ง), พัลส์ปิดท้าย · รหัสซ้ำทุก 108 ms', () => {
    const { marks, end } = necMarks({ addr: 0x00, cmd: 0x18, repeats: 2 }, 0);
    expect(marks[0]).toEqual([0, NEC.lead]);
    expect(marks.length).toBe(1 + 32 + 1 + 4);
    const spaces = marks.slice(1, 34).map((m, i) => (i ? m[0] - marks[i][1] : m[0] - marks[0][1]));
    expect(spaces[0]).toBeCloseTo(NEC.space, 9);
    const bits = spaces.slice(1).map((s) => (s > 1e-3 ? 1 : 0));
    let v = 0; bits.forEach((x, k) => { v |= x << k; });
    expect(v >>> 0).toBe(0xe718ff00);
    expect(marks[34][0]).toBeCloseTo(NEC.period, 9);
    expect(marks[35][0] - marks[34][1]).toBeCloseTo(NEC.rspace, 9);
    expect(end).toBeCloseTo(2 * NEC.period + NEC.lead + NEC.rspace + NEC.bit, 9);
  });
});

/* ---------------- วงจรบนโมดูลและคำเตือน ---------------- */

function dcAnalyze(b: Builder) {
  const built = buildNetlist(b.doc);
  const r = new SimEngine().handle({ seq: 1, netlist: built.netlist, advance: 0, restart: true, watch: [], budgetMs: 1e9 });
  return analyze(b.doc, built, r.result, r.tones);
}

describe('เซนเซอร์ชุด 3: วงจรบนโมดูลและคำเตือน', () => {
  it('ทุกชนิดอยู่ในคลัง ขาครบ ระดับการรองรับ "ทดสอบแล้ว" · ไฟล์ตรวจผ่าน', () => {
    for (const k of WIRE_SENSOR_KINDS) {
      expect(catalogEntry(k), k).toBeTruthy();
      expect(SUPPORT[k]?.tested, k).toBe('full');
    }
    const b = picoWireRig();
    expect(pinDefs(b.doc.parts.find((p) => p.kind === 'hx711')!).map((d) => d.name)).toEqual(['GND', 'DT', 'SCK', 'VCC', 'E+', 'E-', 'A-', 'A+', 'B-', 'B+']);
    const errs: string[] = [];
    expect(validateCircuit(JSON.parse(JSON.stringify(b.doc)), errs, []), errs.join()).not.toBeNull();
  });

  it('HX711: E+ จากเรกูเลเตอร์บนโมดูล = 1.25 × (R1+R2)/R2 = 4.30 V ที่ไฟ 5 V · ไฟ 3.3 V → ทรานซิสเตอร์อิ่มตัว ≈ 3.15 V · โหลดเซลล์ให้ผลต่าง = VE × (mV/V × น้ำหนัก/พิกัด + ค่าศูนย์)', () => {
    const mk = (v: number, load: number) => big().part('dcsupply', onTable(-60, 20), 'PS1', { voltage: v, currentLimit: 0.5 })
      .part('hx711', onBoard('j20'), 'HX1', {}).part('loadcell', onTable(30, 30), 'LC1', { load })
      .wire(P('PS1', 'pos'), H('i23'), 'wp').wire(P('PS1', 'neg'), H('i20'), 'wn')
      .wire(P('LC1', 'E+'), P('HX1', 'E+'), 'e1').wire(P('LC1', 'E-'), P('HX1', 'E-'), 'e2').wire(P('LC1', 'A+'), P('HX1', 'A+'), 'e3').wire(P('LC1', 'A-'), P('HX1', 'A-'), 'e4');
    const a = dcAnalyze(mk(5, 2000));
    expect(hxAvddSet({ r1: 20000, r2: 8200 })).toBeCloseTo(4.299, 2);
    expect(a.parts.HX1.extra!.avdd).toBeCloseTo(4.30, 2);
    const ve = a.parts.LC1.extra!.ve, vo = a.parts.LC1.extra!.vo;
    expect(vo / ve).toBeCloseTo(cellRatio({ capacity: 5, ratedOutput: 1, zeroBalance: 0.05, load: 2000 }), 6);
    expect(vo * 1000).toBeCloseTo(4.3 * 0.45, 1);
    const a3 = dcAnalyze(mk(3.3, 0));
    expect(a3.parts.HX1.extra!.avdd).toBeGreaterThan(3.1); expect(a3.parts.HX1.extra!.avdd).toBeLessThan(3.2);
    const ov = dcAnalyze(mk(5, 8000));
    expect(ov.diagnostics.some((d) => d.partId === 'LC1' && d.severity === 'danger')).toBe(true);
  });

  it('DS18B20: ไม่มีตัวต้านทานดึงขึ้นที่ DQ = เตือน · มี 4.7 kΩ = ไม่เตือน · ไฟ 5 V + ดึงขึ้น 5 V เข้าขา Pico = อันตราย · ต่อกลับขั้ว = อันตราย', () => {
    const rig = (withR: boolean, v5: boolean, swap = false) => {
      const b = big().part('pico', onBoard('h1'), 'PICO1', {}).part('ds18b20', onBoard('j30'), 'DS1', {});
      const col = (pin: string) => Number(pinHolesFor(b.doc.parts[0]).find((x) => x.pin === pin)!.hole!.slice(1));
      const pv = v5 ? 'VBUS' : '3V3';
      b.wire(H(`b${col(pv)}`), H(swap ? 'i30' : 'i32'), 'v').wire(H(`b${col('GND.23')}`), H(swap ? 'i32' : 'i30'), 'g').wire(H(`j${col('GP15')}`), H('i31'), 'd');
      if (withR) b.part('resistor', onBoard('g31'), 'R1', { resistance: 4700, span: 4 }).wire(H('h35'), H('h32'), 'rv');
      return b;
    };
    const noR = dcAnalyze(rig(false, false));
    expect(noR.diagnostics.some((d) => d.partId === 'DS1' && d.severity === 'warn' && d.message.includes('4.7 kΩ'))).toBe(true);
    const ok = dcAnalyze(rig(true, false));
    expect(ok.diagnostics.filter((d) => d.partId === 'DS1')).toEqual([]);
    expect(ok.parts.DS1.extra!.pull).toBe(4700);
    const five = dcAnalyze(rig(true, true));
    expect(five.diagnostics.some((d) => d.partId === 'DS1' && d.severity === 'danger' && d.message.includes('GP15'))).toBe(true);
    const rev = dcAnalyze(rig(true, false, true));
    expect(rev.diagnostics.some((d) => d.partId === 'DS1' && d.severity === 'danger' && d.message.includes('กลับขั้ว'))).toBe(true);
  });
});

/* ---------------- ร่วมกับโค้ด ---------------- */

function runMcu(b: Builder, id: string, seconds: number, dt: number, ev?: (t: number) => { params?: Record<string, Record<string, unknown>>; ir?: Record<string, Array<{ addr: number; cmd: number; repeats?: number }>> } | void) {
  let built = buildNetlist(b.doc);
  const e = new SimEngine();
  let con = '';
  const marks: number[] = [];
  let last: ReturnType<SimEngine['handle']> | null = null;
  for (let k = 0; k < Math.round(seconds / dt); k++) {
    const t = +((k + 1) * dt).toFixed(6);
    const x = ev?.(t);
    if (x?.params) {
      for (const [pid, prm] of Object.entries(x.params)) { const r = setPartParams(b.doc, pid, prm); if (!r.ok) throw new Error(r.errors.join()); b.doc = r.doc; }
      built = buildNetlist(b.doc);
      marks.push(con.length);
    }
    last = e.handle({ seq: k + 1, netlist: built.netlist, advance: dt, restart: k === 0, watch: [], budgetMs: 1e9, ...(x?.ir ? { ir: x.ir } : {}) });
    con += last.mcu?.find((m) => m.id === id)?.console ?? '';
  }
  return { con, marks, an: analyze(b.doc, built, last!.result, last!.tones), res: last!.result };
}
const lines = (s: string) => s.split('\n').map((l) => l.trim()).filter((l) => /^T -?\d/.test(l));
const field = (l: string, k: string) => { const t = l.split(/\s+/); return t[t.indexOf(k) + 1]; };
const romStr = (id: string) => dsRomFor(id).map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join('');
/** ค่าดิบที่ HX711 ควรได้จากน้ำหนัก (สัดส่วนบริดจ์ × 128 × 2²⁴) — ยอมคลาด 0.1 % จากแรงดันตกที่สาย E− */
const expCode = (load: number) => cellRatio({ capacity: 5, ratedOutput: 1, zeroBalance: 0.05, load }) * 128 * 2 ** 24;

describe('เซนเซอร์ชุด 3 ร่วมกับโค้ด', () => {
  it('Pico + MicroPython: ds18x20.scan() พบ 2 ROM · อ่าน 28 / −10.125 °C · HX711 ค่าดิบตามน้ำหนัก · Pin.irq ถอดรหัส NEC 00:18 + รหัสซ้ำ · ค่าเปลี่ยนตามเมื่อปรับในแผง', { timeout: 900000 }, () => {
    const b = picoWireRig();
    const { con, marks, an, res } = runMcu(b, 'PICO1', 4.2, 0.1, (t) => {
      if (t === 1.2) return { ir: { IR1: [{ addr: 0x00, cmd: 0x18, repeats: 2 }] } };
      if (t === 2.4) return { params: { DS1: { temperature: 100 }, DS2: { temperature: -55 }, LC1: { load: 1000 } }, ir: { IR1: [{ addr: 0x00, cmd: 0x5e }] } };
    });
    const roms = con.match(/ROMS (\d) ([0-9A-F ]+)/);
    expect(roms, con.slice(-400)).toBeTruthy();
    expect(roms![1]).toBe('2');
    expect(roms![2].trim().split(' ').sort()).toEqual([romStr('DS1'), romStr('DS2')].sort());
    const before = lines(con.slice(0, marks[0])), after = lines(con.slice(marks[0]));
    expect(before.length, con.slice(-500)).toBeGreaterThanOrEqual(2);
    expect(after.length, con.slice(-500)).toBeGreaterThanOrEqual(1);
    for (const l of before) {
      const ts = l.split(/\s+/).slice(1, 3).map(Number).sort((x, y) => x - y);
      expect(ts, l).toEqual([-10.125, 28]);
      expect(Math.abs(Number(field(l, 'W')) - expCode(0)) / expCode(0), l).toBeLessThan(1e-3);
    }
    expect(field(before.at(-1)!, 'IR')).toBe('00:18:1,R,R');
    const la = after.at(-1)!;
    expect(la.split(/\s+/).slice(1, 3).map(Number).sort((x, y) => x - y), la).toEqual([-55, 100]);
    expect(Math.abs(Number(field(la, 'W')) - expCode(1000)) / expCode(1000), la).toBeLessThan(1e-3);
    expect(field(la, 'IR')).toBe('00:18:1,R,R,00:5E:1');
    expect(res.wire?.IR1.s.frames).toBe(2);
    expect(an.diagnostics.filter((d) => d.severity === 'danger' || d.severity === 'warn')).toEqual([]);
  });

  it('Uno + C++ (OneWire, DallasTemperature, HX711, IRremote ที่เขียนใหม่ในบริการคอมไพล์): begin() พบ 2 ตัว 12 บิต ไม่ใช่ parasite · getTempC · scale.read() · IrReceiver ถอดรหัส NEC', { timeout: 900000 }, () => {
    expect(unoSrc).toContain('#include <DallasTemperature.h>');
    const b = unoWireRig(unoSrc, unoHex);
    const { con, marks, an } = runMcu(b, 'UNO1', 4.4, 0.1, (t) => {
      if (t === 1.3) return { ir: { IR1: [{ addr: 0x00, cmd: 0x18 }] } };
      if (t === 2.5) return { params: { DS1: { temperature: 36.6875 }, LC1: { load: 2500 } }, ir: { IR1: [{ addr: 0x00, cmd: 0x45 }] } };
    });
    const roms = con.match(/ROMS (\d) ([0-9A-F]+) ([0-9A-F]+) RES (\d+) PAR (\d)/);
    expect(roms, con.slice(-400)).toBeTruthy();
    expect(roms![1]).toBe('2');
    expect([roms![2], roms![3]].sort()).toEqual([romStr('DS1'), romStr('DS2')].sort());
    expect(roms![4]).toBe('12'); expect(roms![5]).toBe('0');
    const before = lines(con.slice(0, marks[0])), after = lines(con.slice(marks[0]));
    expect(before.length, con.slice(-500)).toBeGreaterThanOrEqual(2);
    expect(after.length, con.slice(-500)).toBeGreaterThanOrEqual(1);
    for (const l of before) {
      expect(l.split(/\s+/).slice(1, 3).map(Number).sort((x, y) => x - y), l).toEqual([-10.125, 28]);
      expect(Math.abs(Number(field(l, 'W')) - expCode(0)) / expCode(0), l).toBeLessThan(1e-3);
    }
    expect(field(before.at(-1)!, 'IR')).toBe('00:18:1');
    const la = after.at(-1)!;
    expect(la.split(/\s+/).slice(1, 3).map(Number).sort((x, y) => x - y), la).toEqual([-10.125, 36.6875]);
    expect(Math.abs(Number(field(la, 'W')) - expCode(2500)) / expCode(2500), la).toBeLessThan(1e-3);
    expect(field(la, 'IR')).toBe('00:18:1,00:45:1');
    expect(an.diagnostics.filter((d) => d.severity === 'danger')).toEqual([]);
  });
});
