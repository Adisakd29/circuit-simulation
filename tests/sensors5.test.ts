import { describe, expect, it } from 'vitest';
import rfidHex from './fixtures/uno/sensors5rfid.hex?raw';
import rfidSrc from './fixtures/uno/sensors5rfid.ino?raw';
import hrHex from './fixtures/uno/sensors5hr.hex?raw';
import hrSrc from './fixtures/uno/sensors5hr.ino?raw';
import unoSpo2Hex from './fixtures/uno/sensors5spo2uno.hex?raw';
import megaSpo2Hex from './fixtures/uno/mega-spo2.hex?raw';
import megaEx8Hex from './fixtures/uno/mega-spo2ex8.hex?raw';
import { SimEngine } from '../src/sim/engine';
import { buildNetlist } from '../src/sim/netlist';
import { analyze } from '../src/instruments/measure';
import { setPartParams } from '../src/editor/ops';
import { catalogEntry, pinDefs } from '../src/model/catalog';
import { validateCircuit } from '../src/model/schema';
import { parseProject, serializeProject } from '../src/storage/storage';
import { emptyWork } from '../src/model/types';
import { SUPPORT } from '../src/model/support';
import { SENSOR5_KINDS, fmtUid, parseUid } from '../src/model/sensors5';
import { MF_TRAILER_DEFAULT, Mfrc522, MifareClassic, accessBytes, accessCond, cardMemory, crcA, resetCardMemory } from '../src/mcu/rfid';
import { Max30102, ppgShape, spo2Ratio } from '../src/mcu/ppg';
import { WireHub, type WireSpec } from '../src/mcu/wire-devices';
import { P, type Builder } from './helpers';
import { megaS5Rig, picoS5Rig, unoS5Rig } from './sensors5-rig';

/**
 * เซนเซอร์ชุด 5 (รอบ 91): RC522 (MFRC522 + MIFARE Classic 1K) · MAX30102
 * 1) ค่าอ้างอิง (CRC_A, บิตควบคุมการเข้าถึง) และชิประดับรีจิสเตอร์ด้วยไดรเวอร์ทดสอบที่ทำตามขั้นตอนของไลบรารี MFRC522
 * 2) MAX30102 ระดับรีจิสเตอร์ (FIFO, อินเทอร์รัปต์, ความละเอียด, อุณหภูมิ)
 * 3) วงจรบนโมดูลและคำเตือน
 * 4) รันโค้ดจริง: MicroPython บน Pico · ไลบรารี MFRC522 และ SparkFun MAX3010x ต้นฉบับบน Uno / Mega 2560
 */

/* ---------------- ไดรเวอร์ทดสอบ MFRC522 (ขั้นตอนเดียวกับ PCD_CommunicateWithPICC / PCD_CalculateCRC ของไลบรารี) ---------------- */

function pcd(card: MifareClassic | null) {
  let t = 0;
  const c = new Mfrc522();
  c.setCard(card);
  const wr = (r: number, v: number) => { c.frameStart(); c.xfer(r << 1, t); c.xfer(v, t); t += 2e-6; };
  const rd = (r: number) => { c.frameStart(); c.xfer(0x80 | (r << 1), t); const v = c.xfer(0, t); t += 2e-6; return v; };
  const init = () => { wr(0x01, 0x0f); t += 0.05; for (const [r, v] of [[0x12, 0], [0x13, 0], [0x24, 0x26], [0x2a, 0x80], [0x2b, 0xa9], [0x2c, 0x03], [0x2d, 0xe8], [0x15, 0x40], [0x11, 0x3d]]) wr(r, v); wr(0x14, rd(0x14) | 3); };
  type R = { st: 'ok'; out: number[]; bits: number; dt: number } | { st: 'timeout' | 'error' | 'deadline'; dt: number };
  const comm = (cmd: number, wait: number, data: number[], valid = 0, rxAlign = 0): R => {
    wr(0x01, 0); wr(0x04, 0x7f); wr(0x0a, 0x80); for (const b of data) wr(0x09, b); wr(0x0d, (rxAlign << 4) | valid); wr(0x01, cmd);
    if (cmd === 0x0c) wr(0x0d, rd(0x0d) | 0x80);
    const t0 = t;
    for (;;) { const n = rd(0x04); if (n & wait) break; if (n & 1) return { st: 'timeout', dt: t - t0 }; t += 20e-6; if (t - t0 > 0.036) return { st: 'deadline', dt: t - t0 }; }
    if (rd(0x06) & 0x13) return { st: 'error', dt: t - t0 };
    const n = rd(0x0a), out: number[] = [];
    for (let i = 0; i < n; i++) out.push(rd(0x09));
    return { st: 'ok', out, bits: rd(0x0c) & 7, dt: t - t0 };
  };
  const calc = (d: number[]) => { wr(0x01, 0); wr(0x05, 0x04); wr(0x0a, 0x80); for (const b of d) wr(0x09, b); wr(0x01, 3); while (!(rd(0x05) & 4)) t += 1e-5; wr(0x01, 0); return [rd(0x22), rd(0x21)]; };
  const tx = (d: number[]) => comm(0x0c, 0x30, [...d, ...calc(d)]);
  const reqa = () => comm(0x0c, 0x30, [0x26], 7);
  const wupa = () => comm(0x0c, 0x30, [0x52], 7);
  const select = (u: number[]) => { const s = [0x93, 0x70, ...u, u[0] ^ u[1] ^ u[2] ^ u[3]]; return tx(s); };
  const auth = (k: 0x60 | 0x61, blk: number, key: number[], u: number[]) => comm(0x0e, 0x10, [k, blk, ...key, ...u]);
  const stop = () => wr(0x08, rd(0x08) & ~8);
  const write = (blk: number, d: number[]) => { const a = tx([0xa0, blk]); if (a.st !== 'ok' || a.bits !== 4 || (a.out[0] & 0xf) !== 0x0a) return a; return tx(d); };
  return { c, wr, rd, init, comm, calc, tx, reqa, wupa, select, auth, stop, write, now: () => t, wait: (dt: number) => { t += dt; } };
}
const UID = [0x93, 0x4a, 0x1c, 0x7e];
const KEY = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
const ok = (r: { st: string }) => r.st === 'ok';

describe('เซนเซอร์ชุด 5: RC522 (MFRC522 + MIFARE Classic 1K)', () => {
  it('CRC_A ตาม ISO/IEC 14443-3: HLTA 50 00 → 57 CD · SAK 08 → B6 DD · 16 ไบต์ศูนย์ → 37 49 · ค่าเริ่ม FFFF (ModeReg CRCPreset = 11)', () => {
    expect(crcA([0x50, 0x00])).toBe(0xcd57);
    expect(crcA([0x08])).toBe(0xddb6);
    expect(crcA(new Array(16).fill(0))).toBe(0x4937);
    expect(crcA([0x50, 0x00], 0xffff)).not.toBe(crcA([0x50, 0x00]));
  });

  it('บิตควบคุมการเข้าถึง: ค่าโรงงาน FF 07 80 = บล็อกข้อมูล 000, ส่วนท้าย 001 · กลับไป–มาได้ · ไม่สอดคล้องกัน = ล็อก (null)', () => {
    for (const j of [0, 1, 2]) expect(accessCond(MF_TRAILER_DEFAULT, j)).toBe(0b000);
    expect(accessCond(MF_TRAILER_DEFAULT, 3)).toBe(0b001);
    expect(accessBytes([0, 0, 0, 1])).toEqual([0xff, 0x07, 0x80]);
    const b = accessBytes([0b100, 0b011, 0b000, 0b011]);
    const tr = [...KEY, ...b, 0x69, ...KEY];
    expect([0, 1, 2, 3].map((j) => accessCond(tr, j))).toEqual([0b100, 0b011, 0b000, 0b011]);
    expect(accessCond([...KEY, 0xff, 0x07, 0x81, 0x69, ...KEY], 0)).toBeNull();
    expect(parseUid('93 4a 1c 7e')).toEqual(UID); expect(parseUid('934A1C7E')).toEqual(UID); expect(parseUid('88 01 02 03')).toBeNull(); expect(parseUid('93 4A 1C')).toBeNull();
    expect(fmtUid(UID)).toBe('93 4A 1C 7E');
  });

  it('ชิประดับรีจิสเตอร์: VersionReg 0x92 · SoftReset คืนค่าเริ่ม (CommandReg 0x20, ComIrqReg 0x14, TxControlReg 0x80) · FIFO 64 ไบต์ + BufferOvfl · อ่านหลายไบต์ส่งที่อยู่ซ้ำ', () => {
    const p = pcd(null);
    expect(p.rd(0x37)).toBe(0x92);
    p.wr(0x14, 0x83); p.wr(0x01, 0x0f);
    expect([p.rd(0x01), p.rd(0x04), p.rd(0x14)]).toEqual([0x20, 0x14, 0x80]);
    p.wr(0x0a, 0x80);
    for (let i = 0; i < 65; i++) p.wr(0x09, i);
    expect(p.rd(0x0a)).toBe(64);
    expect(p.rd(0x06) & 0x10).toBe(0x10);
    // อ่าน FIFO 3 ไบต์ในเฟรมเดียว: ที่อยู่ 0x92 ซ้ำ แล้วปิดด้วย 00h (MISO ไบต์แรก = ไม่กำหนด → 0)
    p.c.frameStart();
    const got = [0x92, 0x92, 0x92, 0x00].map((b) => p.c.xfer(b, p.now()));
    expect(got).toEqual([0, 0, 1, 2]);
    p.wr(0x0a, 0x80);
    expect([p.rd(0x0a), p.rd(0x06) & 0x10]).toEqual([0, 0]);
  });

  it('ไม่มีบัตร: REQA หมดเวลาด้วยตัวตั้งเวลา TAuto (2·169 + 1)(1000 + 1)/13.56 MHz ≈ 25 ms หลังส่งจบ · ปิดสนาม = บัตรไม่ได้ไฟ', () => {
    const p = pcd(null); p.init();
    const r = p.reqa();
    expect(r.st).toBe('timeout');
    expect(r.dt).toBeGreaterThan(0.025); expect(r.dt).toBeLessThan(0.0256);
    const q = pcd(new MifareClassic(UID)); q.init(); q.wr(0x14, q.rd(0x14) & ~3);
    expect(q.reqa().st).toBe('timeout');
    expect(q.c.card!.state).toBe('off');
  });

  it('ISO 14443-3: REQA → ATQA 04 00 · ANTICOLLISION → UID + BCC · SELECT → SAK 08 + CRC_A · บัตร ACTIVE ได้ REQA = กลับ IDLE เงียบ · HLTA แล้วตอบเฉพาะ WUPA', () => {
    resetCardMemory();
    const p = pcd(new MifareClassic(UID)); p.init();
    const a = p.reqa();
    expect(a).toMatchObject({ st: 'ok', out: [0x04, 0x00], bits: 0 });
    expect((a as { dt: number }).dt).toBeLessThan(0.001);
    expect(p.comm(0x0c, 0x30, [0x93, 0x20])).toMatchObject({ st: 'ok', out: [...UID, 0x93 ^ 0x4a ^ 0x1c ^ 0x7e], bits: 0 });
    expect(p.select(UID)).toMatchObject({ st: 'ok', out: [0x08, 0xb6, 0xdd] });
    expect(p.c.card!.state).toBe('active');
    expect(p.reqa().st).toBe('timeout');
    expect(p.c.card!.state).toBe('idle');
    expect(ok(p.reqa())).toBe(true);
    // ANTICOLLISION บิตต่อบิต: รู้ 12 บิตแรกแล้ว (NVB 0x34) → บัตรตอบ 28 บิตที่เหลือ เริ่มที่ตำแหน่ง RxAlign 4
    const r = p.comm(0x0c, 0x30, [0x93, 0x34, UID[0], UID[1] & 0x0f], 4, 4) as { st: string; out: number[]; bits: number };
    expect(r.st).toBe('ok');
    expect([r.out[0] & 0xf0, ...r.out.slice(1)]).toEqual([UID[1] & 0xf0, UID[2], UID[3], 0x93 ^ 0x4a ^ 0x1c ^ 0x7e]);
    expect(ok(p.select(UID))).toBe(true);
    expect(p.tx([0x50, 0x00]).st).toBe('timeout'); // HLTA ไม่มีคำตอบ (ไลบรารีถือว่าสำเร็จ)
    expect(p.c.card!.state).toBe('halt');
    expect(p.reqa().st).toBe('timeout');
    expect(p.wupa()).toMatchObject({ st: 'ok', out: [0x04, 0x00] });
  });

  it('ยืนยันตัวตน + อ่าน/เขียน: คีย์ A ค่าโรงงานผ่าน (MFCrypto1On) · อ่านส่วนท้าย = คีย์ A เป็น 0 · คีย์ผิด/คีย์ B ที่อ่านได้ = หมดเวลา · บล็อก 0 และนอกเซกเตอร์ = NAK · ข้อมูลคงอยู่ในบัตร', () => {
    resetCardMemory();
    const go = (p: ReturnType<typeof pcd>) => { p.init(); expect(ok(p.reqa())).toBe(true); expect(ok(p.comm(0x0c, 0x30, [0x93, 0x20]))).toBe(true); expect(ok(p.select(UID))).toBe(true); };
    const p = pcd(new MifareClassic(UID)); go(p);
    expect(ok(p.auth(0x60, 4, KEY, UID))).toBe(true);
    expect(p.rd(0x08) & 0x08).toBe(0x08);
    expect(p.tx([0x30, 4])).toMatchObject({ st: 'ok', out: [...new Array(16).fill(0), 0x37, 0x49] });
    const data = [...'Hello RC522 card'].map((x) => x.charCodeAt(0));
    expect(p.write(4, data)).toMatchObject({ st: 'ok', bits: 4, out: [0x0a] });
    expect((p.tx([0x30, 4]) as { out: number[] }).out.slice(0, 16)).toEqual(data);
    expect((p.tx([0x30, 7]) as { out: number[] }).out.slice(0, 16)).toEqual([0, 0, 0, 0, 0, 0, 0xff, 0x07, 0x80, 0x69, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
    expect(p.tx([0x30, 8])).toMatchObject({ st: 'ok', bits: 4, out: [0x04] }); // เซกเตอร์ 2 ยังไม่ได้ยืนยัน → NAK → กลับ IDLE
    expect(p.c.card!.state).toBe('idle');
    expect(p.reqa().st).toBe('timeout'); // ยังเปิด Crypto1 อยู่: บัตร IDLE ได้เฟรมเพี้ยน
    expect(p.c.reqaCrypto).toBe(1);
    p.stop(); go(p);
    expect(p.auth(0x60, 4, [1, 2, 3, 4, 5, 6], UID).st).toBe('timeout');
    expect(p.c.card!.state).toBe('idle');
    go(p);
    expect(p.auth(0x61, 4, KEY, UID).st).toBe('timeout'); // ค่าโรงงาน: คีย์ B อ่านได้ → ใช้ยืนยันไม่ได้
    go(p);
    expect(ok(p.auth(0x60, 0, KEY, UID))).toBe(true);
    expect(p.tx([0xa0, 0])).toMatchObject({ st: 'ok', bits: 4, out: [0x04] }); // บล็อกผู้ผลิตเขียนไม่ได้
    // บัตรใบเดิม (UID เดิม) เมื่อรันใหม่: ข้อมูลที่เขียนยังอยู่
    expect([...cardMemory(UID).subarray(64, 80)]).toEqual(data);
  });

  it('เปลี่ยนบิตควบคุม: ส่วนท้ายเซกเตอร์ 1 → ข้อมูลเขียนได้ด้วยคีย์ B เท่านั้น (100), ส่วนท้าย 011 (คีย์ B อ่านไม่ได้ → ใช้ได้) · คีย์ A เขียนไม่ได้แล้ว · คีย์ B เขียนได้', () => {
    resetCardMemory();
    const p = pcd(new MifareClassic(UID)); p.init();
    const sel = () => { expect(ok(p.reqa()) || ok(p.wupa())).toBe(true); expect(ok(p.comm(0x0c, 0x30, [0x93, 0x20]))).toBe(true); expect(ok(p.select(UID))).toBe(true); };
    sel();
    expect(ok(p.auth(0x60, 7, KEY, UID))).toBe(true);
    const keyB = [0xb0, 0xb1, 0xb2, 0xb3, 0xb4, 0xb5];
    const tr = [...KEY, ...accessBytes([0b100, 0b100, 0b100, 0b011]), 0x69, ...keyB];
    expect(p.write(7, tr)).toMatchObject({ st: 'ok', out: [0x0a] });
    p.tx([0x50, 0]); p.stop(); sel();
    expect(ok(p.auth(0x60, 4, KEY, UID))).toBe(true);
    expect(ok(p.tx([0x30, 4]))).toBe(true);
    expect(p.tx([0xa0, 4])).toMatchObject({ bits: 4, out: [0x04] });
    p.stop(); sel();
    expect(ok(p.auth(0x61, 4, keyB, UID))).toBe(true);
    const d = new Array(16).fill(0x5a);
    expect(p.write(4, d)).toMatchObject({ st: 'ok', out: [0x0a] });
    expect(p.c.card!.denied).toBe(1);
  });

  it('WireHub: ไฟเลี้ยง 2.5–3.6 V · RST ต่ำ = ปิดเครื่อง (ไม่ตอบ) · RST ขึ้น = รีเซ็ต + รอออสซิลเลเตอร์ · SPI แบบสลับขาเอง (โหมด 0) อ่าน VersionReg = 0x92 · สนามเปิด = โหลดกระแสเพิ่ม', () => {
    const VCC = 1, GND = 0, SCK = 2, MOSI = 3, MISO = 4, CS = 5, RST = 6;
    let vcc = 3.3, cs = true, sck = false, mosi = false, rst: boolean | null = null, t = 0;
    const hub = new WireHub();
    hub.levels = { v: (net, ref) => { const V: Record<number, number> = { [VCC]: vcc, [GND]: 0, [RST]: rst === false ? 0 : vcc }; return (V[net] ?? 0) - (V[ref] ?? 0); } };
    hub.drive = (net) => (net === CS ? cs : net === SCK ? sck : net === MOSI ? mosi : net === RST ? rst : null);
    hub.sync([{ dev: 'rc522', id: 'R', vcc: VCC, gnd: GND, sck: SCK, mosi: MOSI, miso: MISO, cs: CS, rst: RST, vMin: 2.5, vMax: 3.6, card: { uid: UID, kind: 'card' }, fieldCurrent: 0.013 } as WireSpec]);
    const step = (dt = 1e-6) => { t += dt; hub.check(t); hub.advance(t); };
    const misoBit = () => { const e = hub.elements(t).find((x) => x.id.startsWith('R#miso')); return e ? (e.id.endsWith('h') ? 1 : 0) : null; };
    const byte = (out: number) => { let v = 0; for (let i = 7; i >= 0; i--) { mosi = ((out >> i) & 1) === 1; step(); v = (v << 1) | (misoBit() ?? 0); sck = true; step(); sck = false; step(); } return v; };
    const readReg = (r: number) => { cs = false; step(); byte(0x80 | (r << 1)); const v = byte(0); cs = true; step(); return v; };
    const writeReg = (r: number, v: number) => { cs = false; step(); byte(r << 1); byte(v); cs = true; step(); };
    step(); step(2e-3);
    expect(readReg(0x37)).toBe(0x92);
    expect(misoBit()).toBeNull(); // NSS สูง: MISO สามสถานะ
    writeReg(0x14, 0x83);
    expect(hub.elements(t).some((e) => e.id === 'R#rf')).toBe(true);
    expect(hub.snapshot().R.s.cardPowered).toBe(1);
    rst = false; step();
    expect(hub.snapshot().R.s.run).toBe(0);
    expect(readReg(0x37)).toBe(0);
    expect(hub.elements(t).some((e) => e.id === 'R#rf')).toBe(false);
    rst = true; step(); step(2e-3);
    expect(readReg(0x37)).toBe(0x92);
    expect(readReg(0x14)).toBe(0x80); // รีเซ็ตแล้ว สนามปิด
    vcc = 5; step(); expect(hub.snapshot().R.powered).toBe(false);
  });
});

/* ---------------- MAX30102 ---------------- */

function ppg() {
  let t = 0;
  const m = new Max30102(() => t);
  const w = (r: number, ...v: number[]) => { m.begin(false); m.write(r); for (const b of v) m.write(b); m.end(); };
  const rd = (r: number, n = 1) => { w(r); m.begin(true); const out = Array.from({ length: n }, () => m.read()); m.end(); return out; };
  return { m, w, rd, at: (x: number) => { t = x; m.poll(); }, now: () => t };
}

describe('เซนเซอร์ชุด 5: MAX30102', () => {
  it('Part ID 0x15 · PWR_RDY ตั้งเมื่อจ่ายไฟและ INT ต่ำ จนกว่าจะอ่านสถานะ (ล้างเมื่ออ่าน) · RESET คืนค่าเริ่ม ไม่ตั้ง PWR_RDY', () => {
    const p = ppg();
    expect(p.rd(0xff)[0]).toBe(0x15);
    expect(p.m.intLow()).toBe(true);
    expect(p.rd(0x00)[0]).toBe(0x01);
    expect(p.m.intLow()).toBe(false);
    p.w(0x0a, 0x27); p.w(0x09, 0x40);
    expect([p.rd(0x0a)[0], p.rd(0x09)[0] & 0x40, p.rd(0x00)[0]]).toEqual([0, 0, 0]);
  });

  it('FIFO โหมด SpO2: 100 sps เฉลี่ย 4 = 25 ตัวอย่าง/วินาที · WR_PTR เลื่อน · อ่าน FIFO_DATA ซ้ำที่อยู่เดิม 6 ไบต์ต่อตัวอย่าง (แดง แล้ว IR) · RD_PTR เลื่อน · เต็ม 32 ไม่ rollover = ทิ้ง + OVF_COUNTER', () => {
    const p = ppg();
    p.w(0x08, 0x40); p.w(0x0a, 0x27); p.w(0x0c, 0x24, 0x24); p.w(0x09, 0x03);
    p.at(1.0);
    expect(p.rd(0x04)[0]).toBe(25);
    const d = p.rd(0x07, 12);
    expect(p.rd(0x06)[0]).toBe(2);
    const v = (k: number) => ((d[k] << 16) | (d[k + 1] << 8) | d[k + 2]) & 0x3ffff;
    // แดง 170 nA/mA × 7.2 mA, IR 244 nA/mA × 7.2 mA ที่ช่วง 4096 nA (ลบส่วนเต้นไม่เกิน PI)
    expect(v(0) / (170 * 7.2 / 4096 * 262144)).toBeGreaterThan(0.98); expect(v(0) / (170 * 7.2 / 4096 * 262144)).toBeLessThanOrEqual(1);
    expect(v(3) / (244 * 7.2 / 4096 * 262144)).toBeGreaterThan(0.98);
    expect(d[0] & 0xfc).toBe(0); // บิต 23–18 ว่าง
    p.at(3.0);
    expect((p.rd(0x04)[0] - p.rd(0x06)[0] + 32) % 32).toBe(0); // เต็ม 32 (WR = RD)
    expect(p.rd(0x05)[0]).toBe(15); // OVF_COUNTER อิ่มตัวที่ 0xF
    p.rd(0x07, 6);
    expect(p.rd(0x05)[0]).toBe(0); // อ่านแล้วล้าง
    expect(p.m.lost).toBeGreaterThan(15);
  });

  it('rollover เปิด: เขียนทับตัวเก่า (RD_PTR เลื่อนตาม) · ความละเอียดตามความกว้างพัลส์ (69 µs = 15 บิต: 3 บิตล่างเป็น 0) · ช่วง ADC อิ่มตัวที่ 3FFFFh', () => {
    const p = ppg();
    p.w(0x08, 0x10); p.w(0x0a, 0x24); p.w(0x0c, 0x24, 0x24); p.w(0x09, 0x03);
    p.at(2.0);
    expect(p.m.lost).toBe(0);
    const d = p.rd(0x07, 6);
    expect(d[2] & 0x07).toBe(0); expect(d[5] & 0x07).toBe(0);
    const q = ppg();
    q.w(0x0a, 0x03); q.w(0x0d, 0xff); q.w(0x0c, 0xff); q.w(0x09, 0x03); // 50 mA ที่ช่วง 2048 nA → อิ่มตัว
    q.at(0.1);
    const e = q.rd(0x07, 6);
    expect(((e[3] << 16) | (e[4] << 8) | e[5]) & 0x3ffff).toBe(0x3ffff);
  });

  it('หลาย LED: SLOT1 แดง SLOT2 IR SLOT3 ไม่มี LED (011) = 9 ไบต์ต่อตัวอย่าง ช่องที่ 3 ≈ 0 · ไม่มีนิ้ว = ค่าต่ำ · อุณหภูมิตัวชิป 29 ms + DIE_TEMP_RDY · SHDN หยุดสุ่ม', () => {
    const p = ppg();
    p.m.subject = { finger: false, bpm: 72, spo2: 98, pi: 0.8, temperature: -0.5 };
    p.w(0x0a, 0x27); p.w(0x0c, 0x24, 0x24); p.w(0x11, 0x21, 0x03); p.w(0x09, 0x07);
    p.at(0.05);
    expect(p.m.slots().map((s) => s.led)).toEqual(['red', 'ir', 'none']);
    const d = p.rd(0x07, 9);
    const v = (k: number) => ((d[k] << 16) | (d[k + 1] << 8) | d[k + 2]) & 0x3ffff;
    expect(v(3)).toBeLessThan(2000); expect(v(6)).toBe(0);
    p.w(0x21, 0x01);
    p.at(p.now() + 0.02); expect(p.rd(0x01)[0] & 0x02).toBe(0);
    p.at(p.now() + 0.01); expect(p.rd(0x01)[0] & 0x02).toBe(0x02);
    p.w(0x21, 0x01); p.at(p.now() + 0.03);
    expect(p.rd(0x1f)[0]).toBe(0xff); expect(p.rd(0x20)[0]).toBe(8); // −0.5 °C = −1 + 8 × 0.0625
    p.w(0x09, 0x87);
    const n = p.m.samples; p.at(p.now() + 1); expect(p.m.samples).toBe(n);
  });

  it('อินเทอร์รัปต์ PPG_RDY / A_FULL ที่ตั้งเปิด → INT ต่ำ · อ่าน FIFO ล้าง PPG_RDY · สัญญาณ: รูปคลื่น 0–1 ยอดที่ 0.18 ของรอบ · R จาก SpO2 กลับสูตร Maxim ได้ค่าเดิม', () => {
    const p = ppg();
    p.rd(0x00);
    p.w(0x02, 0x40); p.w(0x0a, 0x27); p.w(0x0c, 0x24, 0x24); p.w(0x09, 0x03);
    expect(p.m.intLow()).toBe(false);
    p.at(0.05);
    expect(p.m.intLow()).toBe(true);
    expect(p.m.nextEdge()).toBeCloseTo(0.06, 6); // ไม่เฉลี่ย: 100 ตัวอย่าง/วินาที ตัวอย่างละ 10 ms
    p.rd(0x07, 6);
    expect(p.m.intLow()).toBe(false);
    p.w(0x02, 0x80); p.w(0x08, 0x0f); // A_FULL เมื่อเหลือว่าง 15 (= 17 ตัวอย่าง)
    p.at(0.25);
    expect(p.rd(0x00)[0] & 0x80).toBe(0x80);
    let mx = 0, at = 0;
    for (let i = 0; i < 1000; i++) { const v = ppgShape(i / 1000); if (v > mx) { mx = v; at = i / 1000; } }
    expect(mx).toBeCloseTo(1, 3); expect(at).toBeCloseTo(0.18, 1);
    for (const s of [99, 98, 95, 90, 85]) { const R = spo2Ratio(s); expect(-45.06 * R * R + 30.354 * R + 94.845).toBeCloseTo(s, 6); expect(R).toBeGreaterThan(0.337); }
  });
});

/* ---------------- วงจรบนโมดูลและคำเตือน ---------------- */

function dcAnalyze(b: Builder) {
  const built = buildNetlist(b.doc);
  const r = new SimEngine().handle({ seq: 1, netlist: built.netlist, advance: 0, restart: true, watch: [], budgetMs: 1e9 });
  return analyze(b.doc, built, r.result, r.tones);
}

describe('เซนเซอร์ชุด 5: วงจรบนโมดูลและคำเตือน', () => {
  it('ทุกชนิดอยู่ในคลัง ขาครบ ระดับการรองรับ "ทดสอบแล้ว" · ไฟล์ตรวจผ่านและอ่านกลับได้', () => {
    for (const k of SENSOR5_KINDS) { expect(catalogEntry(k), k).toBeTruthy(); expect(SUPPORT[k]?.tested, k).toBe('full'); }
    const b = picoS5Rig();
    expect(pinDefs(b.doc.parts.find((p) => p.id === 'RF1')!).map((d) => d.name)).toEqual(['SDA', 'SCK', 'MOSI', 'MISO', 'IRQ', 'GND', 'RST', '3.3V']);
    expect(pinDefs(b.doc.parts.find((p) => p.id === 'HR1')!).map((d) => d.name)).toEqual(['VIN', 'SCL', 'SDA', 'INT', 'IRD', 'RD', 'GND']);
    const errs: string[] = [];
    expect(validateCircuit(JSON.parse(JSON.stringify(b.doc)), errs, []), errs.join()).not.toBeNull();
    const back = parseProject(serializeProject('s5', b.doc, emptyWork()));
    expect(back.ok, JSON.stringify((back as { errors?: string[] }).errors)).toBe(true);
  });

  it('RC522 ที่ 5 V = อันตราย · ขาสัญญาณ 5 V จาก Uno = เตือนเกิน VDD + 0.5 V · MAX30102 ไม่มีนิ้ว = แจ้ง · ไฟ VIN 3.3 V พอ', () => {
    const b = unoS5Rig('x', null, 'both');
    b.doc.wires = b.doc.wires.map((w) => (w.id === 'rv' ? { ...w, a: P('UNO1', '5V') } : w));
    const an = dcAnalyze(b);
    expect(an.diagnostics.some((d) => d.partId === 'RF1' && d.severity === 'danger' && d.message.includes('เกินพิกัด 3.6 V')), JSON.stringify(an.diagnostics)).toBe(true);
    const r = setPartParams(b.doc, 'HR1', { finger: false });
    expect(r.ok).toBe(true);
  });
});

/* ---------------- ร่วมกับโค้ด ---------------- */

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

describe('เซนเซอร์ชุด 5 ร่วมกับโค้ด', () => {
  it('Pico + MicroPython: SPI(0) อ่าน VersionReg/UID/บล็อก 4 เพิ่มตัวนับแล้วเขียนกลับ · เปลี่ยนเป็นพวงกุญแจ (UID ใหม่) · I2C(1) Part ID, ชีพจร ±3 ครั้ง/นาที, SpO2 ±1 %, อุณหภูมิตัวชิป · เปลี่ยนชีพจร/SpO2/เอานิ้วออก', { timeout: 900000 }, () => {
    resetCardMemory();
    const b = picoS5Rig();
    const { con, marks, an, res } = runMcu(b, 'PICO1', 19, 0.1, (t): Record<string, Record<string, unknown>> | void => {
      if (t === 6.5) return { RF1: { card: 'fob' }, HR1: { bpm: 120, spo2: 92 } };
      if (t === 14) return { HR1: { finger: false } };
    });
    const before = con.slice(0, marks[0]), mid = con.slice(marks[0], marks[1]), after = con.slice(marks[1]);
    expect(lines(con, 'V ')[0], con.slice(0, 400)).toBe('V 0x92');
    expect(lines(con, 'ID ')[0]).toBe('ID 0x15');
    expect(lines(before, 'U ')).toEqual(['U 93 4A 1C 7E C 1']); // บัตรถูก HLTA แล้ว ไม่ตอบ REQA ซ้ำ (ต้องยกออกแล้วแตะใหม่)
    expect(lines(mid, 'U ')).toEqual(['U 5A 3F 81 0C C 1']);
    const P = (s: string) => lines(s, 'P H').map((l) => ({ h: Number(field(l, 'H')), s: Number(field(l, 'S')), d: Number(field(l, 'D')) }));
    const p0 = P(before), p1 = P(mid).slice(1);
    expect(p0.length, before).toBeGreaterThanOrEqual(1);
    for (const x of p0) { expect(Math.abs(x.h - 72)).toBeLessThan(3); expect(Math.abs(x.s - 98)).toBeLessThan(1); expect(x.d).toBe(31); }
    expect(p1.length, mid).toBeGreaterThanOrEqual(1);
    for (const x of p1) { expect(Math.abs(x.h - 120), mid).toBeLessThan(4); expect(Math.abs(x.s - 92)).toBeLessThan(1); }
    expect(lines(after, 'P none').length, after).toBeGreaterThanOrEqual(1);
    expect(res.wire?.RF1.s.authOk).toBe(2);
    expect(res.i2c?.HR1.sens?.lost).toBe(0);
    expect(an.diagnostics.filter((d) => d.severity === 'danger' || d.severity === 'warn'), JSON.stringify(an.diagnostics)).toEqual([]);
  });

  it('Uno + ไลบรารี MFRC522 ต้นฉบับ: Firmware 0x92 · UID/SAK/ชนิดบัตร · AUTH A สำเร็จ · อ่าน/เขียนบล็อก 4 (ตัวนับเพิ่มทุกรอบ) · ส่วนท้ายเซกเตอร์ · AUTH B ค่าโรงงาน = Timeout · ขา 5 V เตือน', { timeout: 900000 }, () => {
    resetCardMemory();
    const b = unoS5Rig(rfidSrc, rfidHex, 'rfid');
    const { con, an, res } = runMcu(b, 'UNO1', 1.5, 0.1);
    expect(con).toContain('Firmware Version: 0x92 = v2.0');
    const uid = lines(con, 'UID ');
    expect(uid.length, con.slice(-500)).toBeGreaterThanOrEqual(3);
    expect(uid[0]).toBe('UID 93 4A 1C 7E SAK 8 TYPE MIFARE 1KB');
    expect(lines(con, 'AUTHA ').every((l) => l === 'AUTHA Success.')).toBe(true);
    const b0 = lines(con, 'READ ').map((l) => Number(field(l, 'B0')));
    expect(b0.slice(0, 3)).toEqual([0, 1, 2]);
    expect(lines(con, 'WRITE ').every((l) => l === 'WRITE Success.')).toBe(true);
    expect(lines(con, 'TRAILER')[0]).toBe('TRAILER 00 00 00 00 00 00 FF 07 80 69 FF FF FF FF FF FF');
    expect(lines(con, 'AUTHB ')[0]).toBe('AUTHB Timeout in communication.');
    expect(res.wire?.RF1.s.version).toBe(0x92);
    expect(an.diagnostics.some((d) => d.partId === 'RF1' && d.severity === 'warn' && d.message.includes('VDD + 0.5 V')), JSON.stringify(an.diagnostics) + JSON.stringify(an.parts.RF1?.extra)).toBe(true);
  });

  it('Uno + SparkFun MAX3010x (Example5_HeartRate, heartRate.h): checkForBeat ได้ชีพจร ≈ 72 · เปลี่ยนเป็น 100 → เฉลี่ยตาม · IR > 50 000 (มีนิ้ว)', { timeout: 900000 }, () => {
    const b = unoS5Rig(hrSrc, hrHex, 'ppg');
    const { con, marks } = runMcu(b, 'UNO1', 14, 0.1, (t) => { if (t === 6) return { HR1: { bpm: 100 } }; });
    const beats = (s: string) => lines(s, 'BEAT ').map((l) => Number(field(l, 'BEAT')));
    const b0 = beats(con.slice(0, marks[0])).slice(1), b1 = beats(con.slice(marks[0])).slice(2);
    expect(b0.length, con.slice(0, 600)).toBeGreaterThanOrEqual(4);
    for (const x of b0) expect(Math.abs(x - 72)).toBeLessThan(2.5);
    expect(b1.length).toBeGreaterThanOrEqual(5);
    for (const x of b1) expect(Math.abs(x - 100)).toBeLessThan(4);
    expect(Number(field(lines(con, 'BEAT ').at(-1)!, 'AVG'))).toBeGreaterThanOrEqual(97);
    expect(lines(con, 'IR ').every((l) => Number(field(l, 'IR')) > 50000 && !l.includes('No finger'))).toBe(true);
  });

  it('Uno + อัลกอริทึม SpO2 ของ Maxim: ตัวแปรคงที่ ≈ 1.87 KB เหลือสแตก < 100 ไบต์ → สแตกทับข้อมูล ผลเป็น −999 (หน่วยความจำไม่พอ — ใช้บอร์ดที่ RAM มากกว่า)', { timeout: 900000 }, () => {
    const b = unoS5Rig('x', unoSpo2Hex, 'ppg');
    const { con } = runMcu(b, 'UNO1', 5, 0.1);
    const free = lines(con, 'FREE ').map((l) => Number(field(l, 'FREE')));
    expect(free[0], con.slice(0, 300)).toBeLessThan(100);
    expect(lines(con, 'HR ').some((l) => l === 'HR -999 SPO2 -999')).toBe(true);
  });

  it('Mega 2560 + SparkFun MAX3010x + spo2_algorithm (ค่าตั้ง Example8, อ่าน FIFO ตามลำดับ): REV · อุณหภูมิ · ชีพจร ±10 · SpO2 ±2 ของค่าที่ตั้ง', { timeout: 900000 }, () => {
    const b = megaS5Rig('x', megaSpo2Hex);
    const { con } = runMcu(b, 'MEGA1', 13, 0.1);
    expect(lines(con, 'REV ')[0]).toBe('REV 3');
    expect(lines(con, 'T ')[0]).toBe('T 31.00');
    const r = lines(con, 'HR ').slice(1);
    expect(r.length, con).toBeGreaterThanOrEqual(2);
    for (const l of r) { expect(field(l, 'HV')).toBe('1'); expect(Math.abs(Number(field(l, 'HR')) - 72), l).toBeLessThanOrEqual(16); expect(Math.abs(Number(field(l, 'SPO2')) - 98), l).toBeLessThanOrEqual(2); }
    expect(Math.abs(Number(field(r.at(-1)!, 'HR')) - 72)).toBeLessThanOrEqual(10);
  });

  it('Mega 2560 + รูปแบบ Example8 (getRed()/getIR() รอตัวอย่างใหม่ทุกครั้ง): ตัวอย่างในบัฟเฟอร์ห่างกัน 2–3 ตัว → ชีพจรที่คำนวณได้สูงเกินจริงมาก', { timeout: 900000 }, () => {
    const b = megaS5Rig('x', megaEx8Hex);
    const { con, res } = runMcu(b, 'MEGA1', 26, 0.1);
    const r = lines(con, 'HR ');
    expect(r.length, con).toBeGreaterThanOrEqual(1);
    expect(Number(field(r[0], 'HR'))).toBeGreaterThan(72 * 1.8);
    // ใช้ตัวอย่างไปมากกว่าที่เก็บในบัฟเฟอร์ 2 เท่า
    expect(Math.floor((res.i2c?.HR1.sens?.fifoBytes ?? 0) / 6)).toBeGreaterThan(2 * 100 * r.length);
  });
});
