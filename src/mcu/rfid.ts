/**
 * เครื่องอ่าน RFID 13.56 MHz: ชิป MFRC522 (NXP) + บัตร MIFARE Classic 1K (บัตรขาว / พวงกุญแจ)
 *
 * MFRC522 จำลองระดับรีจิสเตอร์ตามเอกสาร NXP MFRC522 (rev. 3.9) ผ่านอินเทอร์เฟซ SPI:
 *   - ไบต์แรกหลัง NSS ลง = ที่อยู่: บิต 7 = 1 อ่าน / 0 เขียน, บิต 6–1 = รีจิสเตอร์ · เขียน: ไบต์ต่อ ๆ ไปเขียนรีจิสเตอร์เดิม (FIFO)
 *     อ่าน: MISO ของไบต์ k = ค่าของที่อยู่ที่ส่งในไบต์ k − 1 · ไบต์สุดท้ายส่ง 00h
 *   - FIFO 64 ไบต์ (FIFOLevelReg, FlushBuffer, BufferOvfl) · ComIrqReg/DivIrqReg เขียนด้วยบิต Set1/Set2
 *   - คำสั่ง: Idle, CalcCRC (ค่าเริ่มตาม ModeReg CRCPreset), Transmit, Receive, Transceive (เริ่มเมื่อ StartSend), MFAuthent, SoftReset
 *   - BitFramingReg: TxLastBits / RxAlign · ControlReg: RxLastBits · ErrorReg: BufferOvfl/CollErr/ProtocolErr
 *   - ตัวตั้งเวลา: TAuto เริ่มนับเมื่อส่งจบ ไม่มีคำตอบ = TimerIRq หลัง (2·TPrescaler + 1)(TReload + 1) / 13.56 MHz
 *   - TxControlReg Tx1RFEn/Tx2RFEn เปิดสนามแม่เหล็ก (บัตรได้ไฟเลี้ยงเมื่อเปิด · ปิดแล้วบัตรรีเซ็ต)
 *   - Status2Reg MFCrypto1On: ตั้งเมื่อ MFAuthent สำเร็จ ล้างได้ด้วยซอฟต์แวร์ · VersionReg = 92h (เวอร์ชัน 2.0)
 * เวลา: ส่ง/รับ 106 kbit/s (1 etu = 128/fc ≈ 9.44 µs, บิตพาริตีต่อไบต์) · เวลาตอบของบัตร ≈ 1236/fc (ค่าประมาณตาม ISO/IEC 14443-3)
 *
 * บัตร MIFARE Classic 1K (UID 4 ไบต์ ATQA 0004h SAK 08h) — สถานะตาม ISO/IEC 14443-3 (IDLE/READY/ACTIVE/HALT) + AUTHENTICATED:
 *   REQA/WUPA, ANTICOLLISION/SELECT ระดับ 1 (บิตต่อบิต), HLTA, READ (30h), WRITE (A0h สองขั้น) พร้อม CRC_A และ ACK/NAK 4 บิต
 *   สิทธิ์อ่าน/เขียนตามบิตควบคุมการเข้าถึง (C1 C2 C3) ของแต่ละเซกเตอร์ (ตารางในเอกสาร MF1S50yyX) · คีย์ A อ่านไม่ได้เสมอ
 *   คีย์ B ที่อ่านได้ใช้ยืนยันตัวตนไม่ได้ · บล็อก 0 (ข้อมูลผู้ผลิต) เขียนไม่ได้
 * การเข้ารหัส Crypto1 ระหว่างชิปกับบัตรไม่ได้จำลองเป็นบิต (MCU ไม่เห็นข้อมูลที่เข้ารหัส — ชิปถอดรหัสให้) แต่จำลองผลของมัน:
 *   คีย์ผิด = บัตรเงียบ (หมดเวลา) แล้วกลับ IDLE · ชิปเปิด Crypto1 ค้างแต่บัตรไม่ได้ยืนยันตัวตน (หรือกลับกัน) = บัตรรับข้อมูลเพี้ยน → กลับ IDLE
 * บัตร UID 7 ไบต์ (รอบ 94) — MIFARE Ultralight (MF0ICU1, 16 หน้า × 4 ไบต์) และ NTAG213 (45 หน้า, 144 ไบต์ผู้ใช้) ตามเอกสาร NXP:
 *   ATQA 0044h · cascade 2 ระดับ: CL1 (93h) = CT 88h + UID0–2 + BCC0 → SAK 04h, CL2 (95h) = UID3–6 + BCC1 → SAK 00h
 *   READ 30h (16 ไบต์ วนกลับหน้า 0), WRITE A2h, COMPATIBILITY WRITE A0h (เขียนเฉพาะไบต์ 0–3), HLTA · ไบต์ล็อกคงที่ (หน้า 02h) แบบ OR
 *   + บิตล็อกบล็อก · หน้า OTP/CC (03h) แบบ OR · การล็อกใหม่มีผลหลัง REQA/WUPA ครั้งถัดไป · ACK Ah, NAK 0h (ที่อยู่ผิด/หน้าถูกล็อก)
 *   NTAG213 เพิ่ม: GET_VERSION 60h, FAST_READ 3Ah, PWD_AUTH 1Bh + PACK, AUTH0/PROT/CFGLCK, ไบต์ล็อกแบบไดนามิก (หน้า 28h, 2 หน้าต่อบิต),
 *   READ_CNT 39h (NFC_CNT_EN), PWD/PACK อ่านได้ 00h · READ_SIG คืนศูนย์ 32 ไบต์ (ไม่ใช่ลายเซ็นของผู้ผลิต)
 *   เวลาเขียน 3.8 ms (tcy(W) ของ MF0ICU1 — ใช้กับ NTAG213 ด้วยโดยประมาณ)
 * ไม่จำลอง: บัตรหลายใบในสนามพร้อมกัน (การชนกันของ UID), Ultralight C/EV1, คำสั่ง Value block (เพิ่ม/ลด/โอน),
 *   คำสั่ง Mem/GenerateRandomID/การทดสอบตัวเอง (PCD_PerformSelfTest), ขา IRQ, I²C/UART ของชิป, ระยะอ่านตามจริง (บัตรอยู่ในสนามหรือไม่เท่านั้น)
 */

/** 1 etu ที่ 106 kbit/s */
export const ETU = 128 / 13.56e6;
/** เวลาตอบของบัตรหลังเฟรมจบ (1236/fc ≈ 91 µs) */
export const PICC_FDT = 1236 / 13.56e6;
/** เวลาเขียนบล็อกของบัตรก่อนตอบ ACK ขั้นที่สอง (ค่าประมาณ — เอกสารสาธารณะไม่ระบุตัวเลข) */
export const PICC_WRITE_T = 2.5e-3;
/** เวลาที่ MFAuthent ใช้ (3 รอบรับ–ส่ง — ค่าประมาณ) */
export const PCD_AUTH_T = 1.0e-3;
/** หลังขา NRSTPD ขึ้น: เวลาออสซิลเลเตอร์เริ่มทำงาน (เอกสาร: เวลาเริ่มของคริสตัล + 37.74 µs — แอปใช้ 1 ms โดยประมาณ) */
export const PCD_OSC_T = 1.0e-3;
export const PCD_VERSION = 0x92;

/** CRC_A ตาม ISO/IEC 14443-3 (พหุนาม x¹⁶ + x¹² + x⁵ + 1 แบบกลับบิต, ค่าเริ่ม 6363h) — คืนค่า 16 บิต ส่งไบต์ต่ำก่อน */
export function crcA(data: ArrayLike<number>, init = 0x6363, n = data.length): number {
  let crc = init;
  for (let i = 0; i < n; i++) {
    let ch = (data[i] ^ crc) & 0xff;
    ch = (ch ^ (ch << 4)) & 0xff;
    crc = ((crc >> 8) ^ (ch << 8) ^ (ch << 3) ^ (ch >> 4)) & 0xffff;
  }
  return crc;
}
const withCrc = (b: number[]) => { const c = crcA(b); return [...b, c & 0xff, c >> 8]; };
const crcOk = (b: number[]) => { if (b.length < 3) return false; const c = crcA(b, 0x6363, b.length - 2); return b[b.length - 2] === (c & 0xff) && b[b.length - 1] === c >> 8; };

/* ============================== บัตร MIFARE Classic 1K ============================== */

export const MF_KEY_DEFAULT = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
/** ส่วนท้ายเซกเตอร์ค่าโรงงาน: คีย์ A FFFFFFFFFFFF, บิตควบคุม FF 07 80 (+ ไบต์ผู้ใช้ 69), คีย์ B FFFFFFFFFFFF */
export const MF_TRAILER_DEFAULT = [...MF_KEY_DEFAULT, 0xff, 0x07, 0x80, 0x69, ...MF_KEY_DEFAULT];
export const MF_ACK = 0x0a, MF_NAK = 0x04;

/** หน่วยความจำของบัตรแต่ละใบ (ตาม UID) — อยู่ตลอดที่หน้าเว็บเปิด (ข้อมูลที่เขียนไม่หายเมื่อหยุด/รันใหม่ แต่ไม่บันทึกลงไฟล์) */
const MEM = new Map<string, Uint8Array>();
export const uidKey = (uid: number[]) => uid.map((b) => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
export function cardMemory(uid: number[]): Uint8Array {
  const k = uidKey(uid);
  let m = MEM.get(k);
  if (!m) {
    m = new Uint8Array(1024);
    // บล็อก 0: UID 4 ไบต์, BCC, SAK, ATQA (กลับไบต์), ข้อมูลผู้ผลิต (ค่าตัวอย่าง)
    const bcc = uid[0] ^ uid[1] ^ uid[2] ^ uid[3];
    m.set([...uid, bcc, 0x08, 0x04, 0x00, 0x62, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69], 0);
    for (let s = 0; s < 16; s++) m.set(MF_TRAILER_DEFAULT, s * 64 + 48);
    MEM.set(k, m);
  }
  return m;
}
export function resetCardMemory() { MEM.clear(); }

/** เงื่อนไขการเข้าถึง (C1 C2 C3 เป็นเลข 0–7, C1 = บิตสูง) ของบล็อก j (0–3) ในเซกเตอร์ · null = บิตควบคุมไม่สอดคล้องกัน (เซกเตอร์ถูกล็อก) */
export function accessCond(trailer: ArrayLike<number>, j: number): number | null {
  const b6 = trailer[6], b7 = trailer[7], b8 = trailer[8];
  const c1 = (b7 >> 4) & 0xf, c2 = b8 & 0xf, c3 = (b8 >> 4) & 0xf;
  if ((~c1 & 0xf) !== (b6 & 0xf) || (~c2 & 0xf) !== ((b6 >> 4) & 0xf) || (~c3 & 0xf) !== (b7 & 0xf)) return null;
  return (((c1 >> j) & 1) << 2) | (((c2 >> j) & 1) << 1) | ((c3 >> j) & 1);
}
/** บิตควบคุม 3 ไบต์ (6–8) จากเงื่อนไขของบล็อก 0–3 */
export function accessBytes(conds: [number, number, number, number]): [number, number, number] {
  let c1 = 0, c2 = 0, c3 = 0;
  conds.forEach((c, j) => { c1 |= ((c >> 2) & 1) << j; c2 |= ((c >> 1) & 1) << j; c3 |= (c & 1) << j; });
  return [((~c2 & 0xf) << 4) | (~c1 & 0xf), (c1 << 4) | (~c3 & 0xf), (c3 << 4) | c2];
}
type K = 'A' | 'B';
/** บล็อกข้อมูล: [อ่าน, เขียน] ด้วยคีย์ใด (ตาราง MF1S50 "Access conditions for data blocks") */
const DATA_ACC: Record<number, [string, string]> = { 0b000: ['AB', 'AB'], 0b010: ['AB', ''], 0b100: ['AB', 'B'], 0b110: ['AB', 'B'], 0b001: ['AB', ''], 0b011: ['B', 'B'], 0b101: ['B', ''], 0b111: ['', ''] };
/** ส่วนท้ายเซกเตอร์: [เขียนคีย์ A, อ่านบิตควบคุม, เขียนบิตควบคุม, อ่านคีย์ B, เขียนคีย์ B] */
const TRAILER_ACC: Record<number, [string, string, string, string, string]> = {
  0b000: ['A', 'A', '', 'A', 'A'], 0b010: ['', 'A', '', 'A', ''], 0b100: ['B', 'AB', '', '', 'B'], 0b110: ['', 'AB', '', '', ''],
  0b001: ['A', 'A', 'A', 'A', 'A'], 0b011: ['B', 'AB', 'B', '', 'B'], 0b101: ['', 'AB', 'B', '', ''], 0b111: ['', 'AB', '', '', ''],
};

export type PiccState = 'off' | 'idle' | 'ready' | 'active' | 'auth' | 'halt' | 'ready2';
export interface PiccResp { bytes: number[]; lastBits: number; delay: number }
/** บัตรที่ชิป MFRC522 คุยด้วย (MIFARE Classic หรือ Ultralight/NTAG) */
export interface Picc {
  readonly uid: number[];
  state: PiccState;
  selects: number; reads: number; writes: number; nacks: number; denied: number; halts: number; authSector: number;
  powerOn(): void;
  powerOff(): void;
  rx(bytes: number[], lastBits: number, crypto: boolean): PiccResp | null;
  authenticate(cmd: number, block: number, key: number[], uid: number[]): boolean;
}

export class MifareClassic implements Picc {
  state: PiccState = 'off';
  /** มาจาก HALT (WUPA) — ผิดพลาดแล้วกลับ HALT แทน IDLE */
  private fromHalt = false;
  authSector = -1;
  authKey: K = 'A';
  private pendingWrite = -1;
  selects = 0; reads = 0; writes = 0; auths = 0; authFails = 0; nacks = 0; halts = 0; denied = 0;
  readonly mem: Uint8Array;
  constructor(readonly uid: number[], readonly kind: 'card' | 'fob' = 'card') { this.mem = cardMemory(uid); }
  get bcc() { return this.uid[0] ^ this.uid[1] ^ this.uid[2] ^ this.uid[3]; }
  powerOn() { if (this.state === 'off') { this.state = 'idle'; this.fromHalt = false; this.authSector = -1; this.pendingWrite = -1; } }
  powerOff() { this.state = 'off'; this.authSector = -1; this.pendingWrite = -1; }
  private fail(): null { this.state = this.fromHalt ? 'halt' : 'idle'; this.authSector = -1; this.pendingWrite = -1; return null; }
  private nak(): PiccResp { this.nacks++; this.fail(); return { bytes: [MF_NAK], lastBits: 4, delay: PICC_FDT }; }
  private trailerOf(block: number) { const s = block >> 2; return this.mem.subarray(s * 64 + 48, s * 64 + 64); }

  /** เฟรมจากเครื่องอ่าน (bytes, บิตที่ใช้ของไบต์สุดท้าย 0 = ครบ 8) · crypto = ชิปเปิด Crypto1 อยู่ */
  rx(bytes: number[], lastBits: number, crypto: boolean): PiccResp | null {
    if (this.state === 'off' || bytes.length === 0) return null;
    const authed = this.state === 'auth';
    if (crypto !== authed) {
      // ฝั่งหนึ่งเข้ารหัสอีกฝั่งไม่ → ข้อมูลเพี้ยน: บัตรที่ทำงานอยู่กลับ IDLE/HALT · บัตรที่ IDLE/HALT ไม่ตอบ
      return this.state === 'idle' || this.state === 'halt' ? null : this.fail();
    }
    if (bytes.length === 1 && lastBits === 7) {
      const c = bytes[0] & 0x7f;
      if (c === 0x26 || c === 0x52) {
        if (this.state === 'idle' || (c === 0x52 && this.state === 'halt')) {
          this.fromHalt = this.state === 'halt';
          this.state = 'ready';
          return { bytes: [0x04, 0x00], lastBits: 0, delay: PICC_FDT };
        }
        return this.state === 'halt' ? null : this.fail();
      }
      return this.state === 'idle' || this.state === 'halt' ? null : this.fail();
    }
    if (this.state === 'idle' || this.state === 'halt') return null;
    if (this.state === 'ready') {
      if (bytes[0] !== 0x93 || bytes.length < 2) return this.fail();
      const nvb = bytes[1];
      if (nvb === 0x70) {
        if (bytes.length !== 9 || lastBits !== 0 || !crcOk(bytes)) return null;
        if (bytes[2] !== this.uid[0] || bytes[3] !== this.uid[1] || bytes[4] !== this.uid[2] || bytes[5] !== this.uid[3] || bytes[6] !== this.bcc) return null;
        this.state = 'active'; this.selects++;
        return { bytes: withCrc([0x08]), lastBits: 0, delay: PICC_FDT };
      }
      // ANTICOLLISION: NVB = จำนวนไบต์ (รวม SEL, NVB) ในนิบเบิลบน + บิตในนิบเบิลล่าง
      const known = ((nvb >> 4) - 2) * 8 + (nvb & 0x0f);
      if (known < 0 || known > 32) return this.fail();
      const cl = [...this.uid, this.bcc];
      for (let i = 0; i < known; i++) { const sent = (bytes[2 + (i >> 3)] >> (i & 7)) & 1, mine = (cl[i >> 3] >> (i & 7)) & 1; if (sent !== mine) return null; }
      const nb = 40 - known, out: number[] = [];
      for (let i = 0; i < nb; i++) { const bit = (cl[(known + i) >> 3] >> ((known + i) & 7)) & 1; if ((i & 7) === 0) out.push(0); out[i >> 3] |= bit << (i & 7); }
      return { bytes: out, lastBits: nb % 8, delay: PICC_FDT };
    }
    // ACTIVE / AUTHENTICATED: ทุกเฟรมมี CRC_A
    if (this.pendingWrite >= 0) {
      const blk = this.pendingWrite;
      this.pendingWrite = -1;
      if (bytes.length !== 18 || lastBits !== 0 || !crcOk(bytes)) return this.nak();
      this.store(blk, bytes.slice(0, 16));
      this.writes++;
      return { bytes: [MF_ACK], lastBits: 4, delay: PICC_WRITE_T };
    }
    if (lastBits !== 0 || !crcOk(bytes)) return this.fail();
    const cmd = bytes[0];
    if (cmd === 0x50 && bytes[1] === 0x00 && bytes.length === 4) { this.halts++; this.state = 'halt'; this.fromHalt = true; this.authSector = -1; return null; }
    if (!authed) return this.fail(); // ACTIVE: นอกจาก HLTA ต้องยืนยันตัวตนก่อน (คำสั่ง AUTH ส่งผ่าน MFAuthent ของชิป)
    if ((cmd === 0x30 || cmd === 0xa0) && bytes.length === 4) {
      const blk = bytes[1];
      if (blk >= 64 || blk >> 2 !== this.authSector) { this.denied++; return this.nak(); }
      if (cmd === 0x30) {
        const d = this.readBlock(blk);
        if (!d) { this.denied++; return this.nak(); }
        this.reads++;
        return { bytes: withCrc(d), lastBits: 0, delay: PICC_FDT };
      }
      if (!this.canWrite(blk)) { this.denied++; return this.nak(); }
      this.pendingWrite = blk;
      return { bytes: [MF_ACK], lastBits: 4, delay: PICC_FDT };
    }
    return this.nak(); // คำสั่งอื่น (เช่น Value block) ไม่ได้จำลอง
  }

  /** MFAuthent ของเครื่องอ่าน: คำสั่ง 60h (คีย์ A) / 61h (คีย์ B), บล็อก, คีย์ 6 ไบต์, UID 4 ไบต์ */
  authenticate(cmd: number, block: number, key: number[], uid: number[]): boolean {
    if ((this.state !== 'active' && this.state !== 'auth') || (cmd !== 0x60 && cmd !== 0x61) || block >= 64) { this.authFails++; this.fail(); return false; }
    if (uid.length < 4 || uid.slice(0, 4).some((b, i) => b !== this.uid[i])) { this.authFails++; this.fail(); return false; }
    const kt: K = cmd === 0x60 ? 'A' : 'B';
    const tr = this.trailerOf(block);
    const off = kt === 'A' ? 0 : 10;
    let ok = key.length >= 6 && key.slice(0, 6).every((b, i) => b === tr[off + i]);
    if (ok && kt === 'B') { const c = accessCond(tr, 3); if (c !== null && TRAILER_ACC[c][3] !== '') ok = false; } // คีย์ B ที่อ่านได้ใช้ยืนยันตัวตนไม่ได้
    if (!ok) { this.authFails++; this.fail(); return false; }
    this.auths++;
    this.state = 'auth'; this.authSector = block >> 2; this.authKey = kt; this.pendingWrite = -1;
    return true;
  }

  private canWrite(blk: number): boolean {
    if (blk === 0) return false;
    const c = accessCond(this.trailerOf(blk), blk & 3);
    if (c === null) return false;
    if ((blk & 3) === 3) { const t = TRAILER_ACC[c]; return t[0].includes(this.authKey) || t[2].includes(this.authKey) || t[4].includes(this.authKey); }
    return DATA_ACC[c][1].includes(this.authKey);
  }
  private readBlock(blk: number): number[] | null {
    const tr = this.trailerOf(blk), c = accessCond(tr, blk & 3);
    if (c === null) return null;
    const raw = [...this.mem.subarray(blk * 16, blk * 16 + 16)];
    if ((blk & 3) !== 3) return DATA_ACC[c][0].includes(this.authKey) ? raw : null;
    const t = TRAILER_ACC[c], out = new Array(16).fill(0);
    if (t[1].includes(this.authKey)) for (let i = 6; i < 10; i++) out[i] = raw[i];
    if (t[3].includes(this.authKey)) for (let i = 10; i < 16; i++) out[i] = raw[i];
    return out; // คีย์ A อ่านได้เป็น 0 เสมอ
  }
  /** เขียนบล็อก · ส่วนท้ายเซกเตอร์: เขียนเฉพาะส่วนที่คีย์นี้มีสิทธิ์ (คีย์ A / บิตควบคุม + ไบต์ผู้ใช้ / คีย์ B) */
  private store(blk: number, d: number[]) {
    if ((blk & 3) !== 3) { this.mem.set(d, blk * 16); return; }
    const c = accessCond(this.trailerOf(blk), 3);
    if (c === null) return;
    const t = TRAILER_ACC[c], k = this.authKey, base = blk * 16;
    if (t[0].includes(k)) this.mem.set(d.slice(0, 6), base);
    if (t[2].includes(k)) this.mem.set(d.slice(6, 10), base + 6);
    if (t[4].includes(k)) this.mem.set(d.slice(10, 16), base + 10);
  }
}

/* ============================== MIFARE Ultralight / NTAG213 (UID 7 ไบต์) ============================== */

export type UlKind = 'ul' | 'ntag213';
export const UL_PAGES: Record<UlKind, number> = { ul: 16, ntag213: 45 };
/** เวลาเขียนหนึ่งหน้า (tcy(W) ของ MF0ICU1 3.8 ms — NTAG213 ไม่ระบุแยก ใช้ค่าเดียวกันโดยประมาณ) */
export const UL_WRITE_T = 3.8e-3;
export const UL_NAK_ARG = 0x0, UL_ACK = 0x0a;
/** คำตอบ GET_VERSION ของ NTAG213 (เอกสาร NTAG213/215/216) */
export const NTAG213_VERSION = [0x00, 0x04, 0x04, 0x02, 0x01, 0x00, 0x0f, 0x03];
/** NTAG213: หน้าไบต์ล็อกไดนามิก / CFG0 / CFG1 / PWD / PACK */
const NT_DLOCK = 0x28, NT_CFG0 = 0x29, NT_CFG1 = 0x2a, NT_PWD = 0x2b, NT_PACK = 0x2c;

const UL_MEM = new Map<string, Uint8Array>();
/** หน่วยความจำของบัตร UID 7 ไบต์ (ตาม UID + ชนิด) — อยู่ตลอดที่หน้าเว็บเปิด */
export function ulMemory(uid: number[], kind: UlKind): Uint8Array {
  const k = `${kind}:${uidKey(uid)}`;
  let m = UL_MEM.get(k);
  if (!m) {
    m = new Uint8Array(UL_PAGES[kind] * 4);
    const bcc0 = 0x88 ^ uid[0] ^ uid[1] ^ uid[2], bcc1 = uid[3] ^ uid[4] ^ uid[5] ^ uid[6];
    // หน้า 0–2: UID + BCC + ไบต์ภายใน (ค่าตัวอย่าง 48h) + ไบต์ล็อก 00 00 · หน้า 3 (OTP/CC)
    m.set([uid[0], uid[1], uid[2], bcc0, uid[3], uid[4], uid[5], uid[6], bcc1, 0x48, 0x00, 0x00], 0);
    if (kind === 'ntag213') {
      m.set([0xe1, 0x10, 0x12, 0x00], 12); // CC: NDEF 1.0, 144 ไบต์, อ่าน/เขียนได้
      m.set([0x03, 0x00, 0xfe, 0x00], 16); // หน้า 4: ข้อความ NDEF ว่าง + terminator (ค่าที่พบในสติกเกอร์ที่ฟอร์แมตแล้ว — ประมาณ)
      m.set([0x00, 0x00, 0x00, 0xbd], NT_DLOCK * 4);
      m.set([0x04, 0x00, 0x00, 0xff], NT_CFG0 * 4); // AUTH0 = FFh (ปิดรหัสผ่าน)
      m.set([0x00, 0x05, 0x00, 0x00], NT_CFG1 * 4);
      m.set([0xff, 0xff, 0xff, 0xff], NT_PWD * 4);
      m.set([0x00, 0x00, 0x00, 0x00], NT_PACK * 4);
    }
    UL_MEM.set(k, m);
  }
  return m;
}
export function resetUlMemory() { UL_MEM.clear(); }

export class MifareUltralight implements Picc {
  state: PiccState = 'off';
  private fromHalt = false;
  authSector = -1;
  private pendingCompat = -1;
  /** สถานะล็อกที่มีผลอยู่ (โหลดตอน REQA/WUPA) */
  private locked = new Set<number>();
  private counted = false;
  nfcCnt = 0;
  selects = 0; reads = 0; writes = 0; nacks = 0; denied = 0; halts = 0; pwdOk = 0; pwdBad = 0;
  readonly mem: Uint8Array;
  readonly pages: number;
  constructor(readonly uid: number[], readonly kind: UlKind) { this.mem = ulMemory(uid, kind); this.pages = UL_PAGES[kind]; }
  get ntag() { return this.kind === 'ntag213'; }
  powerOn() { if (this.state === 'off') { this.state = 'idle'; this.fromHalt = false; this.pendingCompat = -1; this.authSector = -1; this.counted = false; } }
  powerOff() { this.state = 'off'; this.pendingCompat = -1; this.authSector = -1; }
  private fail(): null { this.state = this.fromHalt ? 'halt' : 'idle'; this.pendingCompat = -1; this.authSector = -1; return null; }
  private nak(code = UL_NAK_ARG): PiccResp { this.nacks++; this.fail(); return { bytes: [code], lastBits: 4, delay: PICC_FDT }; }
  private ack(delay = PICC_FDT): PiccResp { return { bytes: [UL_ACK], lastBits: 4, delay }; }
  private page(p: number) { return [...this.mem.subarray(p * 4, p * 4 + 4)]; }
  get auth0() { return this.ntag ? this.mem[NT_CFG0 * 4 + 3] : 0xff; }
  get access() { return this.ntag ? this.mem[NT_CFG1 * 4] : 0; }
  /** หน้าที่ถูกล็อกตามไบต์ล็อกคงที่ (+ ไดนามิกของ NTAG213) */
  private lockSet(): Set<number> {
    const out = new Set<number>();
    const l0 = this.mem[10], l1 = this.mem[11];
    if (l0 & 0x08) out.add(3);
    for (let p = 4; p <= 7; p++) if (l0 & (1 << (p))) out.add(p);
    for (let p = 8; p <= 15; p++) if (l1 & (1 << (p - 8))) out.add(p);
    if (this.ntag) {
      const d = this.mem.subarray(NT_DLOCK * 4, NT_DLOCK * 4 + 2);
      for (let k = 0; k < 12; k++) if (d[k >> 3] & (1 << (k & 7))) { out.add(16 + 2 * k); out.add(17 + 2 * k); }
      if (this.access & 0x40) for (const p of [NT_CFG0, NT_CFG1, NT_PWD, NT_PACK]) out.add(p); // CFGLCK
    }
    return out;
  }
  private readProtected(p: number) { return this.ntag && this.state !== 'auth' && (this.access & 0x80) !== 0 && p >= this.auth0; }
  private readPage(p: number) { return this.ntag && (p === NT_PWD || p === NT_PACK) ? [0, 0, 0, 0] : this.readProtected(p) ? [0, 0, 0, 0] : this.page(p); }
  private countRead() { if (this.ntag && !this.counted && (this.access & 0x10)) { this.counted = true; this.nfcCnt = Math.min(0xffffff, this.nfcCnt + 1); } }

  rx(bytes: number[], lastBits: number, crypto: boolean): PiccResp | null {
    if (this.state === 'off' || bytes.length === 0) return null;
    // บัตรนี้ไม่ใช้ Crypto1: ชิปเปิดเข้ารหัสค้าง = บัตรได้ข้อมูลเพี้ยน
    if (crypto) return this.state === 'idle' || this.state === 'halt' ? null : this.fail();
    if (bytes.length === 1 && lastBits === 7) {
      const c = bytes[0] & 0x7f;
      if ((c === 0x26 && this.state === 'idle') || (c === 0x52 && (this.state === 'idle' || this.state === 'halt'))) {
        this.fromHalt = this.state === 'halt';
        this.state = 'ready';
        this.locked = this.lockSet(); // การล็อกที่เขียนไว้มีผลตั้งแต่ REQA/WUPA ครั้งนี้
        return { bytes: [0x44, 0x00], lastBits: 0, delay: PICC_FDT };
      }
      return this.state === 'idle' || this.state === 'halt' ? null : this.fail();
    }
    if (this.state === 'idle' || this.state === 'halt') return null;
    if (this.state === 'ready' || this.state === 'ready2') {
      const lvl2 = this.state === 'ready2';
      if (bytes[0] !== (lvl2 ? 0x95 : 0x93) || bytes.length < 2) return this.fail();
      const cl = lvl2 ? [this.uid[3], this.uid[4], this.uid[5], this.uid[6], this.uid[3] ^ this.uid[4] ^ this.uid[5] ^ this.uid[6]] : [0x88, this.uid[0], this.uid[1], this.uid[2], 0x88 ^ this.uid[0] ^ this.uid[1] ^ this.uid[2]];
      const nvb = bytes[1];
      if (nvb === 0x70) {
        if (bytes.length !== 9 || lastBits !== 0 || !crcOk(bytes)) return null;
        if (cl.some((b, i) => bytes[2 + i] !== b)) return null;
        if (lvl2) { this.state = 'active'; this.selects++; return { bytes: withCrc([0x00]), lastBits: 0, delay: PICC_FDT }; }
        this.state = 'ready2';
        return { bytes: withCrc([0x04]), lastBits: 0, delay: PICC_FDT };
      }
      const known = ((nvb >> 4) - 2) * 8 + (nvb & 0x0f);
      if (known < 0 || known > 32) return this.fail();
      for (let i = 0; i < known; i++) { const sent = (bytes[2 + (i >> 3)] >> (i & 7)) & 1, mine = (cl[i >> 3] >> (i & 7)) & 1; if (sent !== mine) return null; }
      const nb = 40 - known, out: number[] = [];
      for (let i = 0; i < nb; i++) { const bit = (cl[(known + i) >> 3] >> ((known + i) & 7)) & 1; if ((i & 7) === 0) out.push(0); out[i >> 3] |= bit << (i & 7); }
      return { bytes: out, lastBits: nb % 8, delay: PICC_FDT };
    }
    // ACTIVE / AUTHENTICATED (NTAG หลัง PWD_AUTH): ทุกเฟรมมี CRC_A
    if (this.pendingCompat >= 0) {
      const p = this.pendingCompat;
      this.pendingCompat = -1;
      if (bytes.length !== 18 || lastBits !== 0 || !crcOk(bytes)) return this.nak(0x1);
      return this.writePage(p, bytes.slice(0, 4)) ? this.ack(UL_WRITE_T) : this.nak();
    }
    if (lastBits !== 0) return this.fail();
    if (!crcOk(bytes)) return this.nak(0x1);
    const cmd = bytes[0], n = bytes.length - 2;
    if (cmd === 0x50 && bytes[1] === 0x00 && n === 2) { this.halts++; this.state = 'halt'; this.fromHalt = true; return null; }
    if (cmd === 0x30 && n === 2) {
      const a = bytes[1];
      if (a >= this.pages || this.readProtected(a)) { this.denied++; return this.nak(); }
      const d: number[] = [];
      for (let k = 0; k < 4; k++) d.push(...this.readPage((a + k) % this.pages));
      this.reads++; this.countRead();
      return { bytes: withCrc(d), lastBits: 0, delay: PICC_FDT };
    }
    if (cmd === 0xa2 && n === 6) {
      if (!this.writePage(bytes[1], bytes.slice(2, 6))) return this.nak();
      return this.ack(UL_WRITE_T);
    }
    if (cmd === 0xa0 && n === 2) {
      if (!this.canWrite(bytes[1])) { this.denied++; return this.nak(); }
      this.pendingCompat = bytes[1];
      return this.ack();
    }
    if (!this.ntag) return this.fail(); // MF0ICU1: คำสั่งอื่นผิดพลาด กลับ IDLE/HALT โดยไม่ตอบ
    if (cmd === 0x60 && n === 1) return { bytes: withCrc(NTAG213_VERSION), lastBits: 0, delay: PICC_FDT };
    if (cmd === 0x3a && n === 3) {
      const a = bytes[1], b = bytes[2];
      if (a > b || b >= this.pages || this.readProtected(a)) { this.denied++; return this.nak(); }
      const d: number[] = [];
      for (let p = a; p <= b; p++) d.push(...this.readPage(p));
      this.reads++; this.countRead();
      return { bytes: withCrc(d), lastBits: 0, delay: PICC_FDT };
    }
    if (cmd === 0x1b && n === 5) {
      const pwd = this.page(NT_PWD);
      if (bytes.slice(1, 5).every((b, i) => b === pwd[i])) { this.pwdOk++; this.state = 'auth'; return { bytes: withCrc(this.page(NT_PACK).slice(0, 2)), lastBits: 0, delay: PICC_FDT }; }
      this.pwdBad++;
      return this.nak();
    }
    if (cmd === 0x39 && n === 2) {
      if (bytes[1] !== 0x02 || !(this.access & 0x10)) return this.nak();
      return { bytes: withCrc([this.nfcCnt & 0xff, (this.nfcCnt >> 8) & 0xff, (this.nfcCnt >> 16) & 0xff]), lastBits: 0, delay: PICC_FDT };
    }
    if (cmd === 0x3c && n === 2) return { bytes: withCrc(new Array(32).fill(0)), lastBits: 0, delay: PICC_FDT };
    return this.fail();
  }

  /** MFAuthent (คีย์ MIFARE Classic) ใช้กับบัตรนี้ไม่ได้: บัตรไม่ตอบ → ชิปหมดเวลา */
  authenticate(): boolean { this.fail(); return false; }

  private canWrite(p: number): boolean {
    if (p < 2 || p >= this.pages) return false;
    if (this.locked.has(p)) return false;
    if (this.ntag && this.state !== 'auth' && p >= this.auth0) return false;
    return true;
  }
  /** เขียนหน้า: หน้า 2 = OR ไบต์ล็อก (ตามบิตล็อกบล็อก) · หน้า 3 = OR (OTP/CC) · ไบต์ล็อกไดนามิก = OR */
  private writePage(p: number, d: number[]): boolean {
    if (!this.canWrite(p)) { this.denied++; return false; }
    this.writes++;
    const o = p * 4;
    if (p === 2) {
      const bl = this.mem[10] & 0x07;
      let l0 = d[2], l1 = d[3];
      if (bl & 0x01) l0 &= ~0x08;          // BL-OTP: ห้ามเปลี่ยนบิตล็อกหน้า 3
      if (bl & 0x02) { l0 &= ~0xf0; l1 &= ~0x03; } // BL 4–9
      if (bl & 0x04) l1 &= ~0xfc;           // BL 10–15
      this.mem[10] |= l0; this.mem[11] |= l1;
      return true;
    }
    if (p === 3) { for (let i = 0; i < 4; i++) this.mem[o + i] |= d[i]; return true; }
    if (this.ntag && p === NT_DLOCK) { for (let i = 0; i < 3; i++) this.mem[o + i] |= d[i]; return true; }
    this.mem.set(d, o);
    return true;
  }
}

/* ============================== ชิป MFRC522 ============================== */

/** ค่าหลังรีเซ็ตของรีจิสเตอร์ (เอกสาร MFRC522 ตาราง 20–… ) */
const RESET: Record<number, number> = {
  0x01: 0x20, 0x02: 0x80, 0x04: 0x14, 0x07: 0x21, 0x0b: 0x08, 0x0c: 0x10, 0x0e: 0xa0, 0x11: 0x3f, 0x14: 0x80, 0x16: 0x10, 0x17: 0x84, 0x18: 0x84,
  0x19: 0x4d, 0x1c: 0x62, 0x1f: 0xeb, 0x21: 0xff, 0x22: 0xff, 0x24: 0x26, 0x26: 0x48, 0x27: 0x88, 0x28: 0x20, 0x29: 0x20, 0x37: PCD_VERSION,
};
const CMD = { Idle: 0x0, Mem: 0x1, RandomID: 0x2, CalcCRC: 0x3, Transmit: 0x4, NoCmdChange: 0x7, Receive: 0x8, Transceive: 0xc, MFAuthent: 0xe, SoftReset: 0xf } as const;
const CRC_PRESET = [0x0000, 0x6363, 0xa671, 0xffff];

export class Mfrc522 {
  regs = new Uint8Array(64);
  fifo: number[] = [];
  card: Picc | null = null;
  private events: Array<{ at: number; fn: () => void }> = [];
  private spiIdx = 0;
  private spiRead = false;
  private spiAddr = 0;
  private nextOut = 0;
  frames = 0; timeouts = 0; crcs = 0; authOk = 0; authBad = 0; softResets = 0; overflows = 0; spiBytes = 0;
  /** ส่ง REQA/WUPA ขณะ Crypto1 ยังเปิด (ลืมปิดหลังใช้บัตรใบก่อน) */
  reqaCrypto = 0;
  /** UID ล่าสุดที่บัตรตอบในการเลือก (สำหรับแผงผล) */
  lastUid: number[] = [];
  constructor() { this.reset(); }

  reset() {
    this.regs.fill(0);
    for (const [a, v] of Object.entries(RESET)) this.regs[+a] = v;
    this.fifo = [];
    this.events = [];
    this.setField(false);
  }
  get command() { return this.regs[0x01] & 0x0f; }
  get crypto() { return (this.regs[0x08] & 0x08) !== 0; }
  get fieldOn() { return (this.regs[0x14] & 0x03) !== 0; }
  /** วางบัตรในสนาม / เอาออก */
  setCard(c: Picc | null) {
    if (this.card && this.card !== c) this.card.powerOff();
    this.card = c;
    if (c && this.fieldOn) c.powerOn();
  }
  private setField(on: boolean) { if (!this.card) return; if (on) this.card.powerOn(); else this.card.powerOff(); }

  /** เดินเหตุการณ์ (ส่งจบ, รับจบ, หมดเวลา) ถึงเวลา t */
  update(t: number) {
    for (;;) {
      let k = -1;
      for (let i = 0; i < this.events.length; i++) if (this.events[i].at <= t + 1e-12 && (k < 0 || this.events[i].at < this.events[k].at)) k = i;
      if (k < 0) break;
      const e = this.events.splice(k, 1)[0];
      e.fn();
    }
  }
  nextAt(): number { let n = Infinity; for (const e of this.events) n = Math.min(n, e.at); return n; }
  private at(t: number, fn: () => void) { this.events.push({ at: t, fn }); }
  private cancel() { this.events = []; }
  private irq(bits: number) { this.regs[0x04] |= bits; }

  /** NSS ลง: เริ่มเฟรม SPI ใหม่ */
  frameStart() { this.spiIdx = 0; this.spiRead = false; this.nextOut = 0; }
  /** MISO ของไบต์ถัดไป (ใช้ตอนสลับขาเอง) */
  peekOut() { return this.spiIdx > 0 && this.spiRead ? this.nextOut : 0; }
  /** หนึ่งไบต์ SPI: MOSI = b → คืน MISO */
  xfer(b: number, t: number): number {
    this.update(t);
    this.spiBytes++;
    let out = 0;
    if (this.spiIdx === 0) {
      this.spiRead = (b & 0x80) !== 0;
      this.spiAddr = (b >> 1) & 0x3f;
      if (this.spiRead) this.nextOut = this.readReg(this.spiAddr);
    } else if (this.spiRead) {
      out = this.nextOut;
      this.nextOut = b & 0x80 ? this.readReg((b >> 1) & 0x3f) : 0;
    } else this.writeReg(this.spiAddr, b, t);
    this.spiIdx++;
    return out;
  }

  readReg(a: number): number {
    switch (a) {
      case 0x09: return this.fifo.length ? this.fifo.shift()! : 0;
      case 0x0a: return this.fifo.length & 0x7f;
      case 0x07: { // Status1: CRCOk, CRCReady, IRq, TRunning, HiAlert, LoAlert
        const irq = (this.regs[0x04] & this.regs[0x02] & 0x7f) || (this.regs[0x05] & this.regs[0x03] & 0x14) ? 0x10 : 0;
        const wl = this.regs[0x0b], n = this.fifo.length;
        return (this.regs[0x07] & 0x60) | irq | (n >= 64 - wl ? 0x02 : 0) | (n <= wl ? 0x01 : 0);
      }
      default: return this.regs[a];
    }
  }

  writeReg(a: number, v: number, t: number) {
    switch (a) {
      case 0x01: {
        const cmd = v & 0x0f;
        if (cmd === CMD.SoftReset) { this.softResets++; this.reset(); return; }
        this.regs[0x01] = (v & 0x30) | (cmd === CMD.NoCmdChange ? this.command : cmd);
        if (cmd !== CMD.NoCmdChange) this.start(cmd, t);
        return;
      }
      case 0x04: if (v & 0x80) this.regs[0x04] |= v & 0x7f; else this.regs[0x04] &= ~v & 0x7f; return;
      case 0x05: if (v & 0x80) this.regs[0x05] |= v & 0x14; else this.regs[0x05] &= ~v & 0x7f; return; // บิต Set2 ไม่เก็บ
      case 0x06: case 0x07: case 0x0a: if (a === 0x0a && v & 0x80) { this.fifo = []; this.regs[0x06] &= ~0x10; } return;
      case 0x08: if (!(v & 0x08)) this.regs[0x08] &= ~0x08; return; // MFCrypto1On ล้างได้เท่านั้น
      case 0x09:
        if (this.fifo.length >= 64) { this.regs[0x06] |= 0x10; this.overflows++; } else this.fifo.push(v & 0xff);
        if (this.command === CMD.CalcCRC) this.calcCrc(t);
        return;
      case 0x0d:
        this.regs[0x0d] = v;
        if (v & 0x80 && this.command === CMD.Transceive) this.transmit(t, true);
        return;
      case 0x14: { const was = this.fieldOn; this.regs[0x14] = v; if (this.fieldOn !== was) this.setField(this.fieldOn); return; }
      case 0x37: return;
      default: this.regs[a] = v;
    }
  }

  private timerPeriod(): number | null {
    if (!(this.regs[0x2a] & 0x80)) return null; // TAuto = 0: ไม่เริ่มนับเอง
    const pre = ((this.regs[0x2a] & 0x0f) << 8) | this.regs[0x2b], reload = (this.regs[0x2c] << 8) | this.regs[0x2d];
    return ((2 * pre + 1) * (reload + 1)) / 13.56e6;
  }

  private start(cmd: number, t: number) {
    this.cancel();
    switch (cmd) {
      case CMD.Idle: return;
      case CMD.CalcCRC: this.calcCrc(t); return;
      case CMD.Transmit: this.transmit(t, false); return;
      case CMD.Transceive: if (this.regs[0x0d] & 0x80) this.transmit(t, true); return;
      case CMD.Receive: { const p = this.timerPeriod(); if (p !== null) this.at(t + p, () => { this.irq(0x01); this.timeouts++; }); return; }
      case CMD.MFAuthent: {
        const f = this.fifo.splice(0);
        this.regs[0x06] &= 0x40;
        const done = t + PCD_AUTH_T;
        const ok = f.length >= 12 && this.fieldOn && !!this.card && this.card.authenticate(f[0], f[1], f.slice(2, 8), f.slice(8, 12));
        if (ok) { this.authOk++; this.at(done, () => { this.regs[0x08] |= 0x08; this.regs[0x01] &= 0x30; this.irq(0x10); }); }
        else {
          this.authBad++;
          if (f.length < 12) this.at(done, () => { this.regs[0x06] |= 0x01; this.irq(0x02); });
          const p = this.timerPeriod();
          if (p !== null) this.at(done + p, () => { this.irq(0x01); this.timeouts++; });
        }
        return;
      }
      default: this.regs[0x01] &= 0x30; this.irq(0x10); // Mem / GenerateRandomID: ไม่ได้จำลอง — จบทันที
    }
  }

  private calcCrc(t: number) {
    const c = crcA(this.fifo, CRC_PRESET[this.regs[0x11] & 3]);
    this.fifo = [];
    this.regs[0x22] = c & 0xff; this.regs[0x21] = c >> 8;
    this.crcs++;
    this.at(t + 8 * 8 / 13.56e6, () => { this.regs[0x05] |= 0x04; this.regs[0x07] |= 0x20; });
  }

  private transmit(t: number, receive: boolean) {
    const bytes = this.fifo.splice(0);
    const lastBits = this.regs[0x0d] & 0x07, rxAlign = (this.regs[0x0d] >> 4) & 0x07;
    this.regs[0x06] &= 0x40;
    this.frames++;
    if (this.crypto && bytes.length === 1 && lastBits === 7) this.reqaCrypto++;
    const nbits = bytes.length === 0 ? 0 : lastBits ? (bytes.length - 1) * 9 + lastBits : bytes.length * 9; // 8 บิต + พาริตีต่อไบต์
    const txEnd = t + (nbits + 2) * ETU;
    this.at(txEnd, () => this.irq(0x40));
    const sel0 = this.card?.selects ?? 0;
    const resp = this.fieldOn && this.card ? this.card.rx(bytes, lastBits, this.crypto) : null;
    const selected = !!this.card && this.card.selects > sel0;
    if (!receive) { this.at(txEnd, () => { this.regs[0x01] &= 0x30; this.irq(0x10); }); return; }
    if (resp && !(this.regs[0x01] & 0x20)) {
      const n = resp.bytes.length === 0 ? 0 : (resp.bytes.length - 1) * 8 + (resp.lastBits || 8);
      const rxEnd = txEnd + resp.delay + (n + Math.floor(n / 8) + 2) * ETU;
      this.at(rxEnd, () => {
        const total = rxAlign + n, out = new Array(Math.ceil(total / 8)).fill(0);
        for (let i = 0; i < n; i++) { const bit = (resp.bytes[i >> 3] >> (i & 7)) & 1, p = rxAlign + i; out[p >> 3] |= bit << (p & 7); }
        for (const b of out) { if (this.fifo.length < 64) this.fifo.push(b); else { this.regs[0x06] |= 0x10; this.overflows++; } }
        this.regs[0x0c] = (this.regs[0x0c] & 0xf8) | (total % 8);
        if (selected && this.card) this.lastUid = [...this.card.uid];
        this.irq(0x20);
      });
      return;
    }
    const p = this.timerPeriod();
    if (p !== null) this.at(txEnd + p, () => { this.irq(0x01); this.timeouts++; });
  }
}
