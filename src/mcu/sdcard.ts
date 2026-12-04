/**
 * บัตร microSD ในโหมด SPI (รอบ 93) — ตาม SD Association "Physical Layer Simplified Specification" บทที่ 7 (SPI Mode)
 *
 * - เปิดไฟแล้วอยู่ในโหมด SD: ต้องได้สัญญาณนาฬิกา ≥ 74 รอบขณะ CS สูง แล้ว CMD0 (CRC ถูก) ขณะ CS ต่ำ = เข้าโหมด SPI (ตอบ R1 = 01h)
 * - เฟรมคำสั่ง 6 ไบต์: 01 + ดัชนี 6 บิต, อาร์กิวเมนต์ 32 บิต, CRC7 + บิตปิด 1 · ตอบหลัง NCR = 1 ไบต์ (ช่วงที่เอกสารอนุญาต 1–8)
 * - ตรวจ CRC เสมอสำหรับ CMD0 (ขณะยังอยู่ในโหมด SD) และ CMD8 · คำสั่งอื่นตรวจเมื่อเปิดด้วย CMD59 · CRC ผิด = R1 บิต 3 และไม่ทำคำสั่ง
 * - สถานะว่าง (idle): รับเฉพาะ CMD0 CMD1 CMD8 CMD55 ACMD41 CMD58 CMD59 · อื่น ๆ = คำสั่งไม่ถูกต้อง (R1 = 05h)
 * - CMD8 (แรงดัน 2.7–3.6 V + รูปแบบตรวจ) → R7 · ACMD41: HCS = 1 รองรับ SDHC · บัตร SDHC ที่ไม่ได้รับ HCS ค้างสถานะว่างตลอด (ตามเอกสาร)
 *   เวลาเริ่มต้นบัตร SD_INIT_T นับจาก ACMD41 ครั้งแรก (เอกสารให้ไม่เกิน 1 s — ค่าที่ใช้เป็นค่าตัวอย่าง ประมาณ)
 * - CMD58 → R3 (OCR: บิต 31 เริ่มเสร็จ, บิต 30 CCS = SDHC) · CMD9/CMD10 → CSD/CID เป็นบล็อกข้อมูล 16 ไบต์ (CRC7 ภายใน + CRC16)
 * - อ่าน: CMD17/CMD18 → R1 → รอ NAC → โทเคน FEh + ข้อมูล + CRC16 (CCITT) · CMD18 ส่งต่อไปจนได้ CMD12 (ตอบไบต์คั่น + R1b)
 * - เขียน: CMD24 (โทเคน FEh) / CMD25 (FCh ต่อบล็อก, FDh จบ) → ตอบรับข้อมูล xxx00101 (CRC ผิด = 0Bh) แล้วไม่ว่าง (MISO = 00h) SD_WRITE_T
 * - ที่อยู่: SDHC เป็นหมายเลขบล็อก 512 ไบต์ · SDSC เป็นไบต์ (CMD16 ตั้งความยาวบล็อกอ่าน 1–512 ได้, เขียนต้อง 512 และตรงขอบ)
 *   เกินความจุ = R1 บิต 6 (parameter) · ไม่ตรงขอบ = บิต 5 (address)
 * - CMD13 → R2 · CMD16 · CMD32/33/38 ลบ (ข้อมูลหลังลบ = 00h) · CMD6 (สถานะฟังก์ชัน 64 ไบต์ — มีเฉพาะฟังก์ชันพื้นฐาน)
 *   ACMD13 (สถานะ SD 64 ไบต์) · ACMD22 · ACMD23 · ACMD42 · ACMD51 (SCR 8 ไบต์)
 * - CS สูง: บัตรปล่อย MISO, ไบต์คำตอบที่ยังไม่ถูกเลื่อนออกหาย, เฟรมคำสั่งที่รับไม่ครบถูกทิ้ง — สถานะการโอนข้อมูล (รอโทเคน/อ่านต่อเนื่อง/ไม่ว่าง) คงอยู่
 * - ไม่จำลอง: การล็อกบัตร (CMD42), ป้องกันการเขียน (CMD28–30), โหมด SD 4 บิต, ความเร็วนาฬิกาสูงสุดของบัตร, การสึกหรอของแฟลช
 */
import { SECTOR, type BlockDev } from './fat';

export type SdKind = 'sdhc' | 'sdsc';
/** เวลาเริ่มต้นบัตร (ACMD41 ตอบ 00h เมื่อพ้นเวลานี้) */
export const SD_INIT_T = 0.06;
/** NAC: เวลาก่อนโทเคนข้อมูลของการอ่าน */
export const SD_NAC_T = 0.0002;
/** เวลาเขียนบล็อก (บัตรไม่ว่าง) */
export const SD_WRITE_T = 0.001;
export const SD_ERASE_T = 0.002;
/** จำนวนเซกเตอร์: SDHC "8 GB" (C_SIZE 15159) และ SDSC "1 GB" (C_SIZE 3863, C_SIZE_MULT 7, READ_BL_LEN 9) */
export const SD_SECTORS: Record<SdKind, number> = { sdhc: (15159 + 1) * 1024, sdsc: ((3863 + 1) * 512 * 512) / SECTOR };

export function crc7(b: ArrayLike<number>, n = b.length): number {
  let c = 0;
  for (let i = 0; i < n; i++) {
    let d = b[i];
    for (let k = 0; k < 8; k++) {
      c <<= 1;
      if ((d ^ c) & 0x80) c ^= 0x09;
      d <<= 1;
    }
    c &= 0x7f;
  }
  return c;
}
export function crc16(b: ArrayLike<number>, o = 0, n = b.length - o): number {
  let c = 0;
  for (let i = o; i < o + n; i++) {
    c ^= b[i] << 8;
    for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
  }
  return c;
}

/** ใส่ค่าบิตแบบ big-endian ลงในอาร์เรย์ 16 ไบต์ (บิต 127 = บิตสูงของไบต์ 0) */
function setBits(r: Uint8Array, hi: number, lo: number, v: number) {
  for (let b = lo; b <= hi; b++) {
    const bit = Math.floor(v / 2 ** (b - lo)) % 2;
    const byte = r.length - 1 - (b >> 3), m = 1 << (b & 7);
    if (bit) r[byte] |= m; else r[byte] &= ~m;
  }
}

export function makeCsd(kind: SdKind): Uint8Array {
  const r = new Uint8Array(16);
  if (kind === 'sdhc') {
    setBits(r, 127, 126, 1); setBits(r, 119, 112, 0x0e); setBits(r, 111, 104, 0); setBits(r, 103, 96, 0x32);
    setBits(r, 95, 84, 0x5b5); setBits(r, 83, 80, 9); setBits(r, 69, 48, 15159);
    setBits(r, 46, 46, 1); setBits(r, 45, 39, 0x7f); setBits(r, 28, 26, 2); setBits(r, 25, 22, 9);
  } else {
    setBits(r, 127, 126, 0); setBits(r, 119, 112, 0x26); setBits(r, 111, 104, 0); setBits(r, 103, 96, 0x32);
    setBits(r, 95, 84, 0x5f5); setBits(r, 83, 80, 9); setBits(r, 79, 79, 1); setBits(r, 73, 62, 3863);
    setBits(r, 61, 59, 6); setBits(r, 58, 56, 6); setBits(r, 55, 53, 6); setBits(r, 52, 50, 6); setBits(r, 49, 47, 7);
    setBits(r, 46, 46, 1); setBits(r, 45, 39, 0x7f); setBits(r, 28, 26, 4); setBits(r, 25, 22, 9);
  }
  r[15] = (crc7(r, 15) << 1) | 1;
  return r;
}
/** CID: ผู้ผลิต/OEM สมมติของตัวจำลอง (ไม่ใช่รหัสผู้ผลิตจริง) */
export function makeCid(kind: SdKind): Uint8Array {
  const r = new Uint8Array(16);
  r[0] = 0x00; r[1] = 0x43; r[2] = 0x4c; // 'CL'
  const pnm = kind === 'sdhc' ? 'SIM8G' : 'SIM1G';
  for (let i = 0; i < 5; i++) r[3 + i] = pnm.charCodeAt(i);
  r[8] = 0x10; r[9] = 0x3d; r[10] = 0x0c; r[11] = 0x1a; r[12] = 0xb0;
  r[13] = ((2026 - 2000) >> 4) & 0x0f; r[14] = (((2026 - 2000) & 0x0f) << 4) | 11;
  r[15] = (crc7(r, 15) << 1) | 1;
  return r;
}

/** ที่เก็บข้อมูลแบบกระจาย: เก็บเฉพาะเซกเตอร์ที่ไม่เป็นศูนย์ทั้งหมด */
export class SparseDisk implements BlockDev {
  blocks = new Map<number, Uint8Array>();
  version = 0;
  constructor(public sectors: number) {}
  read(lba: number) { const b = this.blocks.get(lba); return b ? b.slice() : new Uint8Array(SECTOR); }
  write(lba: number, data: Uint8Array) {
    if (lba < 0 || lba >= this.sectors) return;
    this.version++;
    if (data.every((x) => x === 0)) { this.blocks.delete(lba); return; }
    this.blocks.set(lba, data.slice(0, SECTOR));
  }
  readBytes(off: number, n: number): Uint8Array {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; ) {
      const lba = Math.floor((off + i) / SECTOR), o = (off + i) % SECTOR, k = Math.min(n - i, SECTOR - o);
      const b = this.blocks.get(lba);
      if (b) out.set(b.subarray(o, o + k), i);
      i += k;
    }
    return out;
  }
}

interface ReadOp { off: number; len: number; multi: boolean; at: number }
interface WriteOp { off: number; multi: boolean; phase: 'token' | 'data'; buf: number[] }

export class SdCard {
  disk: SparseDisk;
  /** อยู่ในโหมด SPI แล้ว */
  spi = false;
  idle = true;
  initAt = Infinity;
  hcs = false;
  v2 = false;
  crcOn = false;
  blockLen = SECTOR;
  app = false;
  /** นาฬิกาขณะ CS สูงตั้งแต่จ่ายไฟ (ต้อง ≥ 74 ก่อน CMD0) */
  wake = 0;
  private cmd: number[] = [];
  private out: number[] = [];
  private rd: ReadOp | null = null;
  private wr: WriteOp | null = null;
  private data: { at: number; payload: number[] } | null = null;
  busyUntil = 0;
  eraseStart = -1; eraseEnd = -1;
  // สถิติสำหรับแผงผล
  cmds = 0; blocksRead = 0; blocksWritten = 0; crcErrors = 0; illegal = 0; paramErrors = 0; lastCmd = -1; lastR1 = 0xff; inits = 0; ignoredCmd0 = 0; dataCrcErrors = 0;
  initSckMax = 0;

  constructor(public kind: SdKind, sectors = SD_SECTORS[kind]) { this.disk = new SparseDisk(sectors); }

  get ready() { return this.spi && !this.idle; }
  get sdhc() { return this.kind === 'sdhc'; }

  /** ตัดไฟ: กลับโหมด SD (ข้อมูลในแฟลชคงอยู่) */
  powerOff() {
    this.spi = false; this.idle = true; this.initAt = Infinity; this.hcs = false; this.v2 = false; this.crcOn = false; this.blockLen = SECTOR; this.app = false;
    this.wake = 0; this.cmd = []; this.out = []; this.rd = null; this.wr = null; this.data = null; this.busyUntil = 0;
  }
  /**
   * CS ขึ้น: บัตรปล่อย MISO · ไบต์คำตอบที่ยังไม่ถูกเลื่อนออกหาย · เฟรมคำสั่งที่รับไม่ครบถูกทิ้ง
   * สถานะการโอนข้อมูลคงอยู่ (เช่น หลัง CMD24 บัตรยังรอโทเคนข้อมูล — ไดรเวอร์ sdcard.py ของ MicroPython ยก CS ระหว่างคำสั่งกับข้อมูล)
   */
  deselect() { this.out = []; this.cmd = []; if (this.wr?.phase === 'data') this.wr.buf = []; }
  /** นาฬิกาขณะ CS สูง */
  clocks(n: number) { if (!this.spi) this.wake += n; }

  /** ไบต์ที่บัตรจะส่งในช่องถัดไป (ไม่นำออก) */
  peek(t: number): number {
    if (!this.out.length) this.fill(t);
    if (this.out.length) return this.out[0];
    return t < this.busyUntil - 1e-12 ? 0x00 : 0xff;
  }
  /** โอนหนึ่งไบต์แบบสองทิศ: คืนไบต์ที่บัตรส่ง แล้วรับไบต์จากโฮสต์ */
  xfer(v: number, t: number): number {
    const o = this.peek(t);
    if (this.out.length) this.out.shift();
    this.input(v & 0xff, t);
    return o;
  }

  /** เตรียมข้อมูลที่ถึงเวลาส่ง (บล็อกอ่าน / CSD / CID) */
  private fill(t: number) {
    if (this.data && t >= this.data.at - 1e-12) { this.out.push(...this.data.payload); this.data = null; return; }
    const r = this.rd;
    if (!r || t < r.at - 1e-12) return;
    if (r.off + r.len > this.disk.sectors * SECTOR) { this.out.push(0x08); this.rd = null; return; } // โทเคนผิดพลาด: เกินช่วง
    const d = this.disk.readBytes(r.off, r.len), c = crc16(d);
    this.out.push(0xfe, ...d, c >> 8, c & 0xff);
    this.blocksRead++;
    if (r.multi) { r.off += r.len; r.at = t + SD_NAC_T / 4; } else this.rd = null;
  }

  private input(v: number, t: number) {
    const w = this.wr;
    if (w) {
      if (w.phase === 'token') {
        if (t < this.busyUntil - 1e-12) return; // ยังไม่ว่าง: ไม่รับโทเคน
        if (w.multi && v === 0xfd) { this.wr = null; this.busyUntil = t + SD_WRITE_T / 4; return; }
        if (v === (w.multi ? 0xfc : 0xfe)) { w.phase = 'data'; w.buf = []; }
        else if (v !== 0xff && !w.multi && (v & 0xc0) === 0x40) { this.wr = null; this.cmd = [v]; }
        return;
      }
      w.buf.push(v);
      if (w.buf.length < SECTOR + 2) return;
      const d = Uint8Array.from(w.buf.slice(0, SECTOR)), crc = (w.buf[SECTOR] << 8) | w.buf[SECTOR + 1];
      if (this.crcOn && crc !== crc16(d)) { this.out.push(0x0b); this.dataCrcErrors++; this.wr = null; return; }
      if (w.off + SECTOR > this.disk.sectors * SECTOR) { this.out.push(0x0d); this.wr = null; return; }
      this.disk.write(w.off / SECTOR, d);
      this.blocksWritten++;
      this.out.push(0x05);
      this.busyUntil = t + SD_WRITE_T;
      if (w.multi) { w.off += SECTOR; w.phase = 'token'; } else this.wr = null;
      return;
    }
    if (!this.cmd.length) { if ((v & 0xc0) !== 0x40) return; }
    this.cmd.push(v);
    if (this.cmd.length < 6) return;
    const f = this.cmd; this.cmd = [];
    this.exec(f, t);
  }

  private exec(f: number[], t: number) {
    const idx = f[0] & 0x3f, arg = ((f[1] << 24) | (f[2] << 16) | (f[3] << 8) | f[4]) >>> 0;
    const crcOk = f[5] === ((crc7(f, 5) << 1) | 1);
    const app = this.app; this.app = false;
    if (!this.spi) {
      // โหมด SD: รับเฉพาะ CMD0 พร้อม CRC ถูก (คำสั่งอื่นบัตรตอบทางสาย CMD = MOSI ไม่ใช่ MISO)
      if (idx !== 0 || !crcOk) return;
      if (this.wake < 74) { this.ignoredCmd0++; return; }
      this.spi = true; this.inits++;
    }
    this.cmds++; this.lastCmd = app ? 100 + idx : idx;
    const checked = idx === 0 || idx === 8 || this.crcOn;
    const idleBit = () => (this.idle ? 0x01 : 0x00);
    const r1 = (flags = 0) => { const x = idleBit() | flags; this.lastR1 = x; return x; };
    const resp = (...b: number[]) => { this.out.push(0xff, ...b); };
    if (checked && !crcOk) { this.crcErrors++; resp(r1(0x08)); return; }
    if (idx === 12 && this.rd) {
      // หยุดการอ่านหลายบล็อก: ไบต์คั่น + R1b
      this.rd = null; this.out = [];
      this.out.push(0xff, 0xff, r1());
      this.busyUntil = t + 0.00005;
      return;
    }
    const legalIdle = app ? idx === 41 : [0, 1, 8, 55, 58, 59].includes(idx);
    if (this.idle && !legalIdle) { this.illegal++; resp(r1(0x04)); return; }
    if (app) return this.execApp(idx, arg, t, r1, resp);
    const bytesOf = (x: number) => [(x >>> 24) & 0xff, (x >>> 16) & 0xff, (x >>> 8) & 0xff, x & 0xff];
    switch (idx) {
      case 0:
        this.idle = true; this.initAt = Infinity; this.crcOn = false; this.blockLen = SECTOR; this.rd = null; this.wr = null; this.data = null;
        resp(r1()); return;
      case 1:
        if (this.sdhc) { this.illegal++; resp(r1(0x04)); return; }
        this.startInit(false, t); resp(r1()); return;
      case 8: {
        if (((arg >> 8) & 0x0f) !== 1) return; // แรงดันที่ขอไม่รองรับ: ไม่ตอบ
        this.v2 = true;
        resp(r1(), 0x00, 0x00, 0x01, arg & 0xff); return;
      }
      case 9: case 10: {
        const p = idx === 9 ? makeCsd(this.kind) : makeCid(this.kind), c = crc16(p);
        resp(r1()); this.data = { at: t + SD_NAC_T, payload: [0xfe, ...p, c >> 8, c & 0xff] }; return;
      }
      case 6: {
        // สถานะฟังก์ชัน: กระแสสูงสุด 100 mA, รองรับเฉพาะฟังก์ชัน 0 ทุกกลุ่ม, เลือกฟังก์ชัน 0, โครงสร้างรุ่น 0
        const p = new Array(64).fill(0);
        p[0] = 0x00; p[1] = 0x64;
        for (let g = 0; g < 6; g++) p[2 + g * 2 + 1] = 0x01;
        const c = crc16(p);
        resp(r1()); this.data = { at: t + SD_NAC_T, payload: [0xfe, ...p, c >> 8, c & 0xff] }; return;
      }
      case 12: resp(r1()); return;
      case 13: resp(r1(), 0x00); return;
      case 16:
        if (!this.sdhc) { if (arg < 1 || arg > SECTOR) { this.paramErrors++; resp(r1(0x40)); return; } this.blockLen = arg; }
        resp(r1()); return;
      case 17: case 18: {
        const len = this.sdhc ? SECTOR : this.blockLen, off = this.sdhc ? arg * SECTOR : arg;
        if (off + len > this.disk.sectors * SECTOR) { this.paramErrors++; resp(r1(0x40)); return; }
        if (!this.sdhc && (off % SECTOR) + len > SECTOR) { this.paramErrors++; resp(r1(0x20)); return; }
        resp(r1()); this.rd = { off, len, multi: idx === 18, at: t + SD_NAC_T }; return;
      }
      case 24: case 25: {
        const off = this.sdhc ? arg * SECTOR : arg;
        if (!this.sdhc && this.blockLen !== SECTOR) { this.paramErrors++; resp(r1(0x40)); return; }
        if (off + SECTOR > this.disk.sectors * SECTOR) { this.paramErrors++; resp(r1(0x40)); return; }
        if (off % SECTOR) { this.paramErrors++; resp(r1(0x20)); return; }
        resp(r1()); this.wr = { off, multi: idx === 25, phase: 'token', buf: [] }; return;
      }
      case 32: this.eraseStart = this.sdhc ? arg : Math.floor(arg / SECTOR); resp(r1()); return;
      case 33: this.eraseEnd = this.sdhc ? arg : Math.floor(arg / SECTOR); resp(r1()); return;
      case 38: {
        if (this.eraseStart < 0 || this.eraseEnd < this.eraseStart) { resp(r1(0x10)); return; }
        for (let s = this.eraseStart; s <= Math.min(this.eraseEnd, this.disk.sectors - 1); s++) if (this.disk.blocks.has(s)) this.disk.write(s, new Uint8Array(SECTOR));
        this.eraseStart = this.eraseEnd = -1;
        resp(r1()); this.busyUntil = t + SD_ERASE_T; return;
      }
      case 55: this.app = true; resp(r1()); return;
      case 58: {
        const ocr = (this.idle ? 0 : 0x80000000) | (!this.idle && this.sdhc ? 0x40000000 : 0) | 0x00ff8000;
        resp(r1(), ...bytesOf(ocr >>> 0)); return;
      }
      case 59: this.crcOn = (arg & 1) === 1; resp(r1()); return;
      default: this.illegal++; resp(r1(0x04));
    }
  }

  private execApp(idx: number, arg: number, t: number, r1: (f?: number) => number, resp: (...b: number[]) => void) {
    switch (idx) {
      case 41: this.startInit((arg & 0x40000000) !== 0, t); resp(r1()); return;
      case 13: {
        const p = new Array(64).fill(0);
        p[8] = this.sdhc ? 0x02 : 0x01; // SPEED_CLASS 4 / 2 (ค่าตัวอย่าง)
        const c = crc16(p);
        resp(r1(), 0x00); this.data = { at: t + SD_NAC_T, payload: [0xfe, ...p, c >> 8, c & 0xff] }; return;
      }
      case 22: {
        const p = [0, 0, 0, 0], c = crc16(p);
        resp(r1()); this.data = { at: t + SD_NAC_T, payload: [0xfe, ...p, c >> 8, c & 0xff] }; return;
      }
      case 23: case 42: resp(r1()); return;
      case 51: {
        const p = [0x02, this.sdhc ? 0x35 : 0x25, 0x80, 0x00, 0, 0, 0, 0], c = crc16(p);
        resp(r1()); this.data = { at: t + SD_NAC_T, payload: [0xfe, ...p, c >> 8, c & 0xff] }; return;
      }
      default: this.illegal++; resp(r1(0x04));
    }
  }

  /** ACMD41/CMD1: เริ่มต้นบัตร — SDHC ต้องได้ HCS (และ CMD8 ก่อน) ไม่อย่างนั้นค้างสถานะว่าง */
  private startInit(hcs: boolean, t: number) {
    this.hcs = hcs;
    if (this.sdhc && (!hcs || !this.v2)) return;
    if (this.initAt === Infinity) this.initAt = t + SD_INIT_T;
    if (t >= this.initAt - 1e-12) this.idle = false;
  }
}
