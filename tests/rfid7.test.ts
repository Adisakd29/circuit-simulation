import { beforeEach, describe, expect, it } from 'vitest';
import ulHex from './fixtures/uno/rfid7ul.hex?raw';
import ulSrc from './fixtures/uno/rfid7ul.ino?raw';
import { SimEngine } from '../src/sim/engine';
import { buildNetlist } from '../src/sim/netlist';
import { analyze } from '../src/instruments/measure';
import { MifareUltralight, NTAG213_VERSION, UL_WRITE_T, crcA, resetUlMemory, type UlKind } from '../src/mcu/rfid';
import { parseProject } from '../src/storage/storage';
import { RC522_UID7, parseUid } from '../src/model/sensors5';
import type { Builder } from './helpers';
import { picoRf7Rig } from './rfid7-rig';
import { unoS5Rig } from './sensors5-rig';

/**
 * รอบ 94: บัตร UID 7 ไบต์สำหรับ RC522 — MIFARE Ultralight (MF0ICU1) และ NTAG213 ตามเอกสาร NXP
 * 1) ระดับบัตร: cascade 2 ระดับ, READ วนกลับ, WRITE/COMPATIBILITY WRITE, ไบต์ล็อก/OTP, NTAG213 GET_VERSION/FAST_READ/PWD_AUTH/READ_CNT
 * 2) รันโค้ดจริง: ไดรเวอร์ MicroPython (เขียนเอง) บน Pico · ไลบรารี MFRC522 ต้นฉบับบน Uno (PICC_DumpToSerial, MIFARE_Ultralight_Write)
 */

const UL_UID = parseUid(RC522_UID7.uidUl, 7)!, NT_UID = parseUid(RC522_UID7.uidNtag, 7)!;
const crc = (b: number[]) => { const c = crcA(b); return [...b, c & 0xff, c >> 8]; };
const hasCrc = (b: number[]) => { const c = crcA(b, 0x6363, b.length - 2); return b[b.length - 2] === (c & 0xff) && b[b.length - 1] === c >> 8; };

/** เครื่องอ่านจำลองระดับเฟรม: REQA/WUPA + เลือกบัตร 2 ระดับ แล้วส่งคำสั่ง */
function reader(kind: UlKind) {
  const c = new MifareUltralight(kind === 'ul' ? UL_UID : NT_UID, kind);
  c.powerOn();
  const send = (b: number[], lastBits = 0) => c.rx(b, lastBits, false);
  const cmd = (b: number[]) => send(crc(b));
  const data = (b: number[]) => { const r = cmd(b); return r && r.bytes.length > 2 && hasCrc(r.bytes) ? r.bytes.slice(0, -2) : r ? r.bytes : null; };
  const select = (wupa = false) => {
    const a = send([wupa ? 0x52 : 0x26], 7);
    if (!a) return false;
    const c1 = send([0x93, 0x20])!.bytes;
    if (cmd([0x93, 0x70, ...c1])!.bytes[0] !== 0x04) return false;
    const c2 = send([0x95, 0x20])!.bytes;
    return cmd([0x95, 0x70, ...c2])!.bytes[0] === 0x00;
  };
  const ack = (r: ReturnType<typeof send>) => (r && r.bytes.length === 1 && r.lastBits === 4 ? r.bytes[0] : -1);
  return { c, send, cmd, data, select, ack };
}

describe('รอบ 94: บัตร Ultralight / NTAG213 ระดับบัตร', () => {
  beforeEach(() => resetUlMemory());

  it('ATQA 44 00 · CL1 (93h) = CT 88h + UID0–2 + BCC0 → SAK 04h (+CRC_A) · CL2 (95h) = UID3–6 + BCC1 → SAK 00h · ANTICOLLISION บางบิต · SEL ผิดระดับ = เงียบ/กลับ IDLE', () => {
    const r = reader('ul');
    expect(r.send([0x26], 7)!.bytes).toEqual([0x44, 0x00]);
    const c1 = r.send([0x93, 0x20])!;
    const bcc0 = 0x88 ^ UL_UID[0] ^ UL_UID[1] ^ UL_UID[2];
    expect(c1.bytes).toEqual([0x88, UL_UID[0], UL_UID[1], UL_UID[2], bcc0]);
    // ANTICOLLISION ที่รู้แล้ว 12 บิต (NVB 21h + 4 บิต = 24h): บัตรส่งบิตที่เหลือ 28 บิต
    const part = r.send([0x93, 0x24, 0x88, UL_UID[0] & 0x0f])!;
    expect(part.lastBits).toBe(4);
    const s1 = r.cmd([0x93, 0x70, ...c1.bytes])!;
    expect(s1.bytes.slice(0, 1)).toEqual([0x04]);
    expect(hasCrc(s1.bytes)).toBe(true);
    expect(r.c.state).toBe('ready2');
    const c2 = r.send([0x95, 0x20])!.bytes;
    expect(c2).toEqual([...UL_UID.slice(3), UL_UID[3] ^ UL_UID[4] ^ UL_UID[5] ^ UL_UID[6]]);
    expect(r.cmd([0x95, 0x70, ...c2])!.bytes[0]).toBe(0x00);
    expect(r.c.state).toBe('active');
    expect(r.c.selects).toBe(1);
    const w = reader('ul');
    w.send([0x26], 7); w.send([0x93, 0x20]);
    expect(w.send([0x95, 0x20])).toBeNull();
    expect(w.c.state).toBe('idle');
  });

  it('READ 30h: 16 ไบต์ วนกลับหน้า 0 (Ultralight 0Eh → 0E 0F 00 01 · NTAG213 2Ah → 2A 2B 2C 00) · PWD/PACK อ่านได้ 00 · ที่อยู่เกิน = NAK 0h แล้วกลับ IDLE · หน้า 0–2 = UID + BCC + ไบต์ภายใน', () => {
    const u = reader('ul');
    expect(u.select()).toBe(true);
    const p0 = u.data([0x30, 0x00])!;
    expect(p0.slice(0, 12)).toEqual([UL_UID[0], UL_UID[1], UL_UID[2], 0x88 ^ UL_UID[0] ^ UL_UID[1] ^ UL_UID[2], UL_UID[3], UL_UID[4], UL_UID[5], UL_UID[6], UL_UID[3] ^ UL_UID[4] ^ UL_UID[5] ^ UL_UID[6], 0x48, 0, 0]);
    expect(u.data([0x30, 0x0e])!).toEqual([...new Array(8).fill(0), ...p0.slice(0, 8)]);
    expect(u.ack(u.cmd([0x30, 0x10]))).toBe(0x0);
    expect(u.c.state).toBe('idle');
    const n = reader('ntag213');
    expect(n.select()).toBe(true);
    const d = n.data([0x30, 0x2a])!;
    expect(d.slice(0, 4)).toEqual([0x00, 0x05, 0x00, 0x00]);
    expect(d.slice(4, 12)).toEqual(new Array(8).fill(0));
    expect(d.slice(12, 16)).toEqual([NT_UID[0], NT_UID[1], NT_UID[2], 0x88 ^ NT_UID[0] ^ NT_UID[1] ^ NT_UID[2]]);
    expect(n.data([0x30, 0x03])!.slice(0, 4)).toEqual([0xe1, 0x10, 0x12, 0x00]);
    expect(n.ack(n.cmd([0x30, 0x2d]))).toBe(0x0);
  });

  it(`WRITE A2h หน้า 4 → ACK หลัง ${UL_WRITE_T * 1000} ms · หน้า 0–1 = NAK · COMPATIBILITY WRITE A0h เขียนเฉพาะไบต์ 0–3 · หน้า 3 OTP เขียนแบบ OR (ย้อนไม่ได้)`, () => {
    const u = reader('ul');
    u.select();
    const w = u.cmd([0xa2, 4, 1, 2, 3, 4])!;
    expect([w.bytes[0], w.lastBits, w.delay]).toEqual([0x0a, 4, UL_WRITE_T]);
    expect(u.data([0x30, 4])!.slice(0, 4)).toEqual([1, 2, 3, 4]);
    expect(u.ack(u.cmd([0xa2, 1, 9, 9, 9, 9]))).toBe(0x0);
    u.select();
    expect(u.ack(u.cmd([0xa0, 5]))).toBe(0x0a);
    expect(u.ack(u.cmd([9, 8, 7, 6, ...new Array(12).fill(0x55)]))).toBe(0x0a);
    expect(u.data([0x30, 5])!.slice(0, 8)).toEqual([9, 8, 7, 6, 0, 0, 0, 0]);
    u.cmd([0xa2, 3, 0x0f, 0, 0, 0]);
    u.cmd([0xa2, 3, 0xf0, 0, 0, 0]);
    u.cmd([0xa2, 3, 0x00, 0, 0, 0]);
    expect(u.data([0x30, 3])!.slice(0, 4)).toEqual([0xff, 0, 0, 0]);
  });

  it('ไบต์ล็อกคงที่ (หน้า 2 ไบต์ 2–3) เขียนแบบ OR · มีผลหลัง REQA/WUPA ครั้งถัดไป · บิตล็อกบล็อก (BL) ห้ามเปลี่ยนบิตล็อกในช่วงนั้น · หน้าที่ล็อก = NAK', () => {
    const u = reader('ul');
    u.select();
    expect(u.ack(u.cmd([0xa2, 2, 0xff, 0xff, 0x10, 0x00]))).toBe(0x0a); // L4 (ไบต์ 0–1 ของหน้า 2 ไม่เปลี่ยน)
    expect(u.data([0x30, 2])!.slice(0, 4)).toEqual([UL_UID[3] ^ UL_UID[4] ^ UL_UID[5] ^ UL_UID[6], 0x48, 0x10, 0x00]);
    expect(u.ack(u.cmd([0xa2, 4, 7, 7, 7, 7]))).toBe(0x0a); // ยังไม่มีผลจนกว่าจะเลือกบัตรใหม่
    u.send(crc([0x50, 0x00]));
    expect(u.select(true)).toBe(true);
    expect(u.ack(u.cmd([0xa2, 4, 1, 1, 1, 1]))).toBe(0x0);
    // ปลุกจาก HALT ด้วย WUPA → ผิดพลาดแล้วกลับ HALT (ไม่ตอบ REQA) ตามเอกสาร
    expect(u.c.state).toBe('halt');
    expect(u.select()).toBe(false);
    expect(u.select(true)).toBe(true);
    expect(u.data([0x30, 4])!.slice(0, 4)).toEqual([7, 7, 7, 7]);
    // BL 10–15 (ไบต์ล็อก 0 บิต 2) แล้วพยายามล็อกหน้า 12 → ไม่มีผล
    u.cmd([0xa2, 2, 0, 0, 0x04, 0x00]);
    u.cmd([0xa2, 2, 0, 0, 0x00, 0x10]);
    expect(u.data([0x30, 2])!.slice(2, 4)).toEqual([0x14, 0x00]);
    u.send([0x26], 7); u.c.powerOff(); u.c.powerOn();
    expect(u.select()).toBe(true);
    expect(u.ack(u.cmd([0xa2, 12, 1, 2, 3, 4]))).toBe(0x0a);
  });

  it('NTAG213: GET_VERSION 00 04 04 02 01 00 0F 03 (Ultralight ไม่ตอบ กลับ IDLE) · FAST_READ 4–7 · ไบต์ล็อกไดนามิก 2 หน้าต่อบิต · READ_SIG 32 ไบต์', () => {
    const n = reader('ntag213');
    n.select();
    expect(n.data([0x60])).toEqual(NTAG213_VERSION);
    n.cmd([0xa2, 4, 1, 2, 3, 4]); n.cmd([0xa2, 7, 9, 9, 9, 9]);
    expect(n.data([0x3a, 4, 7])).toEqual([1, 2, 3, 4, ...new Array(8).fill(0), 9, 9, 9, 9]);
    expect(n.ack(n.cmd([0x3a, 7, 4]))).toBe(0x0);
    n.select();
    expect(n.data([0x3c, 0x00])!.length).toBe(32);
    expect(n.ack(n.cmd([0xa2, 0x28, 0x01, 0, 0, 0]))).toBe(0x0a);
    expect(n.data([0x30, 0x28])!.slice(0, 4)).toEqual([0x01, 0, 0, 0xbd]);
    n.send(crc([0x50, 0x00]));
    n.select(true);
    expect(n.ack(n.cmd([0xa2, 16, 1, 1, 1, 1]))).toBe(0x0);
    n.select(true);
    expect(n.ack(n.cmd([0xa2, 17, 1, 1, 1, 1]))).toBe(0x0);
    n.select(true);
    expect(n.ack(n.cmd([0xa2, 18, 1, 1, 1, 1]))).toBe(0x0a);
    const u = reader('ul');
    u.select();
    expect(u.cmd([0x60])).toBeNull();
    expect(u.c.state).toBe('idle');
  });

  it('NTAG213 รหัสผ่าน: ตั้ง PWD/PACK แล้ว AUTH0 = 4 → เขียนหน้า ≥ 4 = NAK · PWD_AUTH ผิด = NAK · ถูก = คืน PACK แล้วเขียนได้ · PROT = 1 → อ่านหน้า ≥ AUTH0 ก็ต้องใช้รหัส · READ_CNT เมื่อเปิด NFC_CNT_EN', () => {
    const n = reader('ntag213');
    n.select();
    n.cmd([0xa2, 0x2b, 0x12, 0x34, 0x56, 0x78]);
    n.cmd([0xa2, 0x2c, 0xab, 0xcd, 0, 0]);
    expect(n.data([0x30, 0x2b])!.slice(0, 8)).toEqual(new Array(8).fill(0));
    n.cmd([0xa2, 0x2a, 0x90, 0x05, 0, 0]); // PROT + NFC_CNT_EN
    n.cmd([0xa2, 0x29, 0x04, 0, 0, 0x04]); // AUTH0 = 4
    expect(n.ack(n.cmd([0xa2, 4, 1, 1, 1, 1]))).toBe(0x0);
    n.select();
    expect(n.ack(n.cmd([0x30, 4]))).toBe(0x0);
    n.select();
    expect(n.ack(n.cmd([0x1b, 0, 0, 0, 0]))).toBe(0x0);
    expect(n.c.pwdBad).toBe(1);
    n.select();
    expect(n.data([0x30, 0])).not.toBeNull();
    expect(n.data([0x1b, 0x12, 0x34, 0x56, 0x78])).toEqual([0xab, 0xcd]);
    expect(n.c.state).toBe('auth');
    expect(n.ack(n.cmd([0xa2, 4, 5, 6, 7, 8]))).toBe(0x0a);
    expect(n.data([0x30, 4])!.slice(0, 4)).toEqual([5, 6, 7, 8]);
    expect(n.data([0x39, 0x02])).toEqual([1, 0, 0]);
  });

  it('ชิปเปิด Crypto1 ค้าง (เช่น หลังยืนยันคีย์ MIFARE Classic) = บัตรได้ข้อมูลเพี้ยน กลับ IDLE · MFAuthent กับบัตรนี้ = ไม่ผ่าน', () => {
    const u = reader('ul');
    u.select();
    expect(u.c.rx(crc([0x30, 4]), 0, true)).toBeNull();
    expect(u.c.state).toBe('idle');
    u.select();
    expect(u.c.authenticate()).toBe(false);
    expect(u.c.state).toBe('idle');
  });
});

/* ======================= ร่วมกับโค้ด ======================= */

function runMcu(b: Builder, id: string, seconds: number) {
  const built = buildNetlist(b.doc);
  const e = new SimEngine();
  let con = '';
  let last: ReturnType<SimEngine['handle']> | null = null;
  for (let k = 0; k < Math.round(seconds / 0.1); k++) {
    last = e.handle({ seq: k + 1, netlist: built.netlist, advance: 0.1, restart: k === 0, watch: [], budgetMs: 1e9 });
    con += last.mcu?.find((m) => m.id === id)?.console ?? '';
  }
  return { con, an: analyze(b.doc, built, last!.result, last!.tones) };
}
const lines = (s: string, p: string) => s.split('\n').map((l) => l.trim().replace(/^>>> /, '')).filter((l) => l.startsWith(p));

describe('รอบ 94: บัตร UID 7 ไบต์ร่วมกับโค้ด', () => {
  beforeEach(() => resetUlMemory());

  it('Pico + MicroPython (ไดรเวอร์เขียนเอง, เลือกบัตร 2 ระดับ): Ultralight อ่าน/เขียนหน้า 4 ทุกรอบ ตัวนับเพิ่ม · GET_VERSION ไม่ตอบ · NTAG213 ตอบ GET_VERSION ตรงเอกสาร · บัตร MIFARE Classic เดิมยังใช้ได้', { timeout: 900000 }, () => {
    const ul = lines(runMcu(picoRf7Rig('ul'), 'PICO1', 1.5).con, 'U ');
    expect(ul.length).toBeGreaterThanOrEqual(3);
    ul.forEach((l, i) => expect(l).toBe(`U 04 A2 3C 1A 5B 6E 80 Q 44 S 00 C ${i + 1} W 1 P0 04 A2 3C 12 1A 5B 6E 80 AF 48 00 00 V none`));
    // NTAG213: HLTA แล้วบัตรอยู่ใน HALT ไม่ตอบ REQA ของรอบถัดไป (ตามมาตรฐาน) — จึงมีบรรทัดเดียว
    const nt = lines(runMcu(picoRf7Rig('ntag'), 'PICO1', 1.0).con, 'U ');
    expect(nt).toEqual(['U 04 7F 2D 9A 61 3B 80 Q 44 S 00 C 4 W 1 P0 04 7F 2D DE 9A 61 3B 80 40 48 00 00 V 00 04 04 02 01 00 0F 03']);
    const cl = lines(runMcu(picoRf7Rig('card'), 'PICO1', 1.0).con, 'U ');
    expect(cl[0]).toMatch(/^U 93 4A 1C 7E Q 04 S 08 C \d+ W 1$/);
  });

  for (const card of ['ul', 'ntag'] as const) {
    it(`Uno + ไลบรารี MFRC522 ต้นฉบับ (${card === 'ul' ? 'Ultralight' : 'NTAG213'}): PICC_DumpToSerial แสดงหน้า 0–15 · UID 7 ไบต์ SAK 0 "MIFARE Ultralight or Ultralight C" · MIFARE_Read/MIFARE_Ultralight_Write หน้า 4 สำเร็จ · เขียนหน้า 1 = NAK · PCD_Authenticate หมดเวลา + คำแนะนำในแผง`, { timeout: 900000 }, () => {
      const b = unoS5Rig(ulSrc, ulHex, 'rfid');
      (b.doc.parts.find((p) => p.id === 'RF1')!.params as { card: string }).card = card;
      const { con, an } = runMcu(b, 'UNO1', 1.5);
      const uid = card === 'ul' ? '04 A2 3C 1A 5B 6E 80' : '04 7F 2D 9A 61 3B 80';
      expect(con, con.slice(0, 300)).toContain(`Card UID: ${uid}`);
      expect(con).toContain('PICC type: MIFARE Ultralight or Ultralight C');
      expect(con).toContain('Page  0  1  2  3');
      expect(con).toContain(card === 'ul' ? '  3   00 00 00 00' : '  3   E1 10 12 00');
      const u = lines(con, 'UID ');
      expect(u.length).toBeGreaterThanOrEqual(2);
      for (const l of u) expect(l).toBe(`UID ${uid} N 7 SAK 0 TYPE MIFARE Ultralight or Ultralight C`);
      const rd = lines(con, 'READ ').map((l) => Number(l.split(' P4 ')[1])), ag = lines(con, 'AGAIN ').map((l) => Number(l.split(' P4 ')[1]));
      expect(lines(con, 'READ ').every((l) => l.startsWith('READ Success.'))).toBe(true);
      expect(lines(con, 'WRITE ').every((l) => l === 'WRITE Success.')).toBe(true);
      for (let i = 0; i < ag.length; i++) expect(ag[i]).toBe(rd[i] + 1);
      expect(lines(con, 'WRITE1 ')[0]).toBe('WRITE1 A MIFARE PICC responded with NAK.');
      expect(lines(con, 'AUTH ')[0]).toBe('AUTH Timeout in communication.');
      expect(an.diagnostics.some((d) => d.partId === 'RF1' && d.message.includes('ไม่มีคีย์ A/B'))).toBe(true);
    });
  }

  it('ไฟล์โปรเจกต์รุ่น 67 (RC522 ยังไม่มี uidUl/uidNtag) โหลดได้ — เติม UID เริ่มต้น', () => {
    const b = unoS5Rig(ulSrc, null, 'rfid');
    const rf = b.doc.parts.find((p) => p.id === 'RF1')!;
    const params = { ...(rf.params as unknown as Record<string, unknown>) };
    delete params.uidUl; delete params.uidNtag;
    const doc = { ...b.doc, parts: b.doc.parts.map((p) => (p.id === 'RF1' ? { ...p, params } : p)) };
    const r = parseProject(JSON.stringify({ format: 'circuitlab3d', schemaVersion: 67, name: 'old', circuit: doc, work: { notes: '', measurements: [] } }));
    expect(r.ok, JSON.stringify((r as { errors?: string[] }).errors)).toBe(true);
    const p = (r.file!.circuit as typeof b.doc).parts.find((q) => q.id === 'RF1')!.params as unknown as Record<string, string>;
    expect([p.uidUl, p.uidNtag]).toEqual([RC522_UID7.uidUl, RC522_UID7.uidNtag]);
  });
});
