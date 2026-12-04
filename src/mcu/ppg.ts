/**
 * MAX30102 (Analog Devices/Maxim) เซนเซอร์วัดชีพจรและออกซิเจนในเลือดแบบแสงสะท้อน — I²C ที่อยู่ 0x57
 * ตามเอกสาร MAX30102 rev. 1:
 *   - รีจิสเตอร์: สถานะ/เปิดอินเทอร์รัปต์ (00h–03h), FIFO_WR_PTR / OVF_COUNTER / FIFO_RD_PTR / FIFO_DATA (04h–07h), FIFO config (08h),
 *     mode (09h: SHDN, RESET, MODE 010 = แดง, 011 = SpO2 แดง+IR, 111 = หลาย LED ตามช่อง SLOT1–4), SpO2 config (0Ah: ช่วง ADC, อัตราสุ่ม, ความกว้างพัลส์),
 *     กระแส LED (0Ch, 0Dh, PILOT 10h: 0.2 mA ต่อ LSB), ช่อง LED (11h–12h), อุณหภูมิตัวชิป (1Fh–21h: 29 ms), Rev ID (FEh), Part ID (FFh = 15h)
 *   - FIFO 32 ตัวอย่าง × 3 ไบต์ต่อช่อง (18 บิต ชิดซ้าย — ความกว้างพัลส์สั้นได้บิตน้อยลง บิตล่างเป็น 0)
 *     อ่าน FIFO_DATA ซ้ำที่อยู่เดิม (ไม่เลื่อนที่อยู่) และ RD_PTR เลื่อนเมื่ออ่านครบหนึ่งตัวอย่าง · เต็มแล้วไม่ rollover = ทิ้งตัวอย่างใหม่ + OVF_COUNTER
 *   - เฉลี่ยตัวอย่าง (SMP_AVE 1–32) · อินเทอร์รัปต์ A_FULL / PPG_RDY / DIE_TEMP_RDY / PWR_RDY ล้างเมื่ออ่านสถานะ · ขา INT open-drain ต่ำเมื่อมีบิตที่เปิด
 * สัญญาณแสง (แบบจำลองของแอป ไม่ใช่ค่าที่วัดจากคนจริง):
 *   มีนิ้ว: กระแสโฟโตไดโอด DC = อัตราขยาย × กระแส LED (IR 244 nA/mA, แดง 170 nA/mA — ค่าประมาณให้ IR ≈ 100 000 นับที่ 6.4 mA ช่วง 4096 nA)
 *     ส่วนเต้นตามชีพจร: DC × (1 − m × รูปคลื่น(φ)) · m_IR = ดัชนีการไหลเวียน (PI %) · m_แดง = R × m_IR
 *     R จากสูตรประมาณที่อัลกอริทึมตัวอย่างของ Maxim ใช้: SpO2 = −45.060 R² + 30.354 R + 94.845 (เลือกรากที่ R > 0.337)
 *     รูปคลื่น: ขาขึ้นเร็ว ขาลงช้า มีไหล่ diastolic (ผลรวมเกาส์เซียน — ประมาณ) · ชีพจรคงที่ ไม่มีความแปรปรวนและสัญญาณรบกวนจากการขยับ
 *   ไม่มีนิ้ว: แสงสะท้อนจากฝาครอบ ≈ 2 nA/mA
 * ช่องที่ตั้งเป็น 011/100 (ไม่มี LED บน MAX30102) ยังกินที่ 3 ไบต์ใน FIFO และอ่านได้ ≈ 0 (สมมติฐาน — ทำให้ไลบรารีที่ตั้งสามช่องอ่านตรงแนว)
 * ไม่จำลอง: การตัดแสงแวดล้อม (ALC) และ ALC_OVF, โหมด proximity (PROX_INT), ข้อจำกัดอัตราสุ่ม × ความกว้างพัลส์ (นับเป็นคำเตือน), สัญญาณรบกวน
 */
import type { I2cTarget } from './i2c-devices';

export const MAX30102_ADDR = 0x57;
export const MAX30102_PART_ID = 0x15;
/** Rev ID — เอกสารระบุว่าขึ้นกับรุ่นการผลิต (ค่าตัวอย่าง) */
export const MAX30102_REV_ID = 0x03;
export const SR_TABLE = [50, 100, 200, 400, 800, 1000, 1600, 3200];
export const PW_TABLE = [69, 118, 215, 411];
export const ADC_RANGE_NA = [2048, 4096, 8192, 16384];
export const AVE_TABLE = [1, 2, 4, 8, 16, 32, 32, 32];
/** อัตราสุ่มสูงสุดต่อความกว้างพัลส์ในโหมด SpO2 (ตารางในเอกสาร) */
export const SPO2_MAX_SR: Record<number, number> = { 69: 1600, 118: 1000, 215: 800, 411: 400 };
export const GAIN_IR = 244, GAIN_RED = 170, GAIN_NOFINGER = 2;
export const DIE_TEMP_T = 0.029;

export interface PpgSubject { finger: boolean; bpm: number; spo2: number; pi: number; temperature: number }

/**
 * รูปคลื่นปริมาตรเลือด 0–1 ตามเฟสของการเต้น (0 = เริ่ม systole): ขาขึ้นเร็ว (ยอดที่ 0.18 ของรอบ) ขาลงช้า
 * + คลื่น diastolic เป็นไหล่ (0.18 เท่า ที่ 0.45 ของรอบ) — ไม่มียอดที่สองแยกชัด (รูปทั่วไปของ PPG ปลายนิ้วขณะพัก — ประมาณ)
 */
export function ppgShape(phase: number): number {
  const p = phase - Math.floor(phase);
  const one = (q: number) => {
    const d = q - 0.18;
    const sys = Math.exp(-(d * d) / (2 * (d < 0 ? 0.06 : 0.16) ** 2));
    return sys + 0.18 * Math.exp(-((q - 0.45) ** 2) / (2 * 0.08 ** 2));
  };
  return (one(p) + one(p + 1) + one(p - 1)) / PPG_PEAK;
}
const PPG_PEAK = (() => { let m = 0; for (let i = 0; i < 1000; i++) { const p = i / 1000, f = (q: number) => { const d = q - 0.18; return Math.exp(-(d * d) / (2 * (d < 0 ? 0.06 : 0.16) ** 2)) + 0.18 * Math.exp(-((q - 0.45) ** 2) / (2 * 0.08 ** 2)); }; m = Math.max(m, f(p) + f(p + 1) + f(p - 1)); } return m; })();
/** อัตราส่วน R จาก SpO2 ที่ต้องการ (กลับสูตรของอัลกอริทึม Maxim) */
export function spo2Ratio(spo2: number): number {
  const s = Math.min(99.9, Math.max(60, spo2));
  const a = -45.06, b = 30.354, c = 94.845 - s;
  return (-b - Math.sqrt(b * b - 4 * a * c)) / (2 * a);
}

type Led = 'red' | 'ir' | 'none';

export class Max30102 implements I2cTarget {
  readonly name = 'MAX30102';
  regs = new Uint8Array(256);
  subject: PpgSubject = { finger: true, bpm: 72, spo2: 98, pi: 0.8, temperature: 30 };
  /** FIFO: แต่ละช่อง 32 ตัวอย่าง (ค่ารหัส 18 บิตต่อช่อง LED) */
  private fifo: number[][] = Array.from({ length: 32 }, () => []);
  private count = 0;
  private nextAt = Infinity;
  private ptr = 0;
  private first = true;
  private byteInSample = 0;
  private tempAt = Infinity;
  private beat0 = 0;
  samples = 0; lost = 0; reads = 0; fifoBytes = 0; tempReads = 0; resets = 0;
  lastRed = 0; lastIr = 0;
  constructor(private now: () => number) { this.por(true); }

  /** ค่าเริ่มต้นหลังจ่ายไฟ / RESET (PWR_RDY ตั้งเฉพาะตอนจ่ายไฟ) */
  private por(power: boolean) {
    this.regs.fill(0);
    for (let a = 0x13; a <= 0x17; a++) this.regs[a] = 0xff;
    this.regs[0xfe] = MAX30102_REV_ID; this.regs[0xff] = MAX30102_PART_ID;
    if (power) this.regs[0x00] = 0x01;
    this.fifo = Array.from({ length: 32 }, () => []);
    this.count = 0; this.byteInSample = 0; this.nextAt = Infinity; this.tempAt = Infinity;
  }
  reset() { this.por(true); }

  get mode() { return this.regs[0x09] & 0x07; }
  get shdn() { return (this.regs[0x09] & 0x80) !== 0; }
  get sr() { return SR_TABLE[(this.regs[0x0a] >> 2) & 7]; }
  get pw() { return PW_TABLE[this.regs[0x0a] & 3]; }
  get range() { return ADC_RANGE_NA[(this.regs[0x0a] >> 5) & 3]; }
  get ave() { return AVE_TABLE[(this.regs[0x08] >> 5) & 7]; }
  get rollover() { return (this.regs[0x08] & 0x10) !== 0; }
  /** LED ของแต่ละช่องข้อมูลในหนึ่งตัวอย่าง พร้อมกระแส (mA) */
  slots(): Array<{ led: Led; mA: number }> {
    const pa = (r: number) => this.regs[r] * 0.2;
    if (this.mode === 2) return [{ led: 'red', mA: pa(0x0c) }];
    if (this.mode === 3) return [{ led: 'red', mA: pa(0x0c) }, { led: 'ir', mA: pa(0x0d) }];
    if (this.mode !== 7) return [];
    const out: Array<{ led: Led; mA: number }> = [];
    const sl = [this.regs[0x11] & 7, (this.regs[0x11] >> 4) & 7, this.regs[0x12] & 7, (this.regs[0x12] >> 4) & 7];
    for (const s of sl) {
      if (s === 0) break; // ต้องเปิดช่องเรียงกัน
      out.push(s === 1 ? { led: 'red', mA: pa(0x0c) } : s === 2 ? { led: 'ir', mA: pa(0x0d) } : s === 5 ? { led: 'red', mA: pa(0x10) } : s === 6 ? { led: 'ir', mA: pa(0x10) } : { led: 'none', mA: 0 });
    }
    return out;
  }
  sampling() { return !this.shdn && this.slots().length > 0; }
  /** ความกว้างพัลส์เกินที่อัตราสุ่มนี้ทำได้ตามตารางในเอกสาร (โหมด SpO2/หลาย LED) */
  badCombo() { return this.mode !== 2 && this.sampling() && this.sr > (SPO2_MAX_SR[this.pw] ?? 0); }

  /** กระแสโฟโตไดโอด (nA) ของ LED ที่เวลา t */
  photo(led: Led, mA: number, t: number): number {
    if (led === 'none' || mA <= 0) return 0;
    const s = this.subject;
    if (!s.finger) return GAIN_NOFINGER * mA;
    const dc = (led === 'ir' ? GAIN_IR : GAIN_RED) * mA;
    const mIr = Math.max(0, s.pi) / 100;
    const m = led === 'ir' ? mIr : spo2Ratio(s.spo2) * mIr;
    const phase = ((t - this.beat0) * Math.max(20, s.bpm)) / 60;
    return dc * (1 - m * ppgShape(phase));
  }
  code(nA: number): number {
    const res = 15 + (this.regs[0x0a] & 3);
    const c = Math.max(0, Math.min(0x3ffff, Math.round((nA / this.range) * 262144)));
    return c & ~((1 << (18 - res)) - 1) & 0x3ffff;
  }

  /** สร้างตัวอย่างที่ถึงเวลาแล้ว (ตามอัตราสุ่ม/เฉลี่ย) */
  poll() {
    const t = this.now();
    if (t >= this.tempAt) {
      const T = this.subject.temperature, ti = Math.floor(T);
      this.regs[0x1f] = ti & 0xff;
      this.regs[0x20] = Math.min(15, Math.round((T - ti) / 0.0625));
      this.regs[0x21] &= ~0x01;
      this.regs[0x01] |= 0x02;
      this.tempAt = Infinity;
    }
    if (!this.sampling()) { this.nextAt = Infinity; return; }
    const T = this.ave / this.sr;
    if (this.nextAt === Infinity) this.nextAt = t + T;
    // ห่างนานมาก: ข้ามไปเหลือเท่าที่ FIFO รับได้ (ตัวอย่างที่ข้ามนับว่าหาย)
    const behind = Math.floor((t - this.nextAt) / T);
    if (behind > 64) { const skip = behind - 64; this.nextAt += skip * T; this.drop(skip); }
    const slots = this.slots();
    while (this.nextAt <= t + 1e-12) {
      const at = this.nextAt, sub = 1 / this.sr;
      const vals = slots.map((s) => { let a = 0; for (let k = 0; k < this.ave; k++) a += this.photo(s.led, s.mA, at - (this.ave - 1 - k) * sub); return this.code(a / this.ave); });
      this.push(vals, slots);
      this.nextAt += T;
    }
  }
  private drop(n: number) {
    if (this.rollover) return;
    this.lost += n;
    this.regs[0x05] = Math.min(0x0f, this.regs[0x05] + n);
  }
  private push(vals: number[], slots: Array<{ led: Led }>) {
    this.samples++;
    const ri = slots.findIndex((s) => s.led === 'red'), ii = slots.findIndex((s) => s.led === 'ir');
    if (ri >= 0) this.lastRed = vals[ri];
    if (ii >= 0) this.lastIr = vals[ii];
    if (this.count >= 32) {
      if (!this.rollover) { this.drop(1); return; }
      this.regs[0x06] = (this.regs[0x06] + 1) & 0x1f; this.count--; this.byteInSample = 0;
    }
    const wr = this.regs[0x04] & 0x1f;
    this.fifo[wr] = vals;
    this.regs[0x04] = (wr + 1) & 0x1f;
    this.count++;
    this.regs[0x00] |= 0x40; // PPG_RDY
    const afull = 32 - (this.regs[0x08] & 0x0f);
    if (this.count >= afull) this.regs[0x00] |= 0x80;
  }

  /** ขา INT ต่ำ (open-drain) */
  intLow(): boolean {
    this.poll();
    return ((this.regs[0x00] & (this.regs[0x02] | 0x01)) & 0xf1) !== 0 || ((this.regs[0x01] & this.regs[0x03]) & 0x02) !== 0;
  }
  /** เวลาที่ขา INT อาจเปลี่ยน (ตัวอย่างใหม่ / วัดอุณหภูมิเสร็จ) */
  nextEdge(): number { this.poll(); return Math.min(this.tempAt, this.sampling() && (this.regs[0x02] & 0xc0) ? this.nextAt : Infinity); }

  begin(read: boolean) { this.poll(); this.first = !read; if (read) this.reads++; }
  write(b: number): boolean {
    if (this.first) { this.ptr = b; this.first = false; return true; }
    this.writeReg(this.ptr, b);
    if (this.ptr !== 0x07) this.ptr = (this.ptr + 1) & 0xff;
    return true;
  }
  read(): number {
    const a = this.ptr;
    const v = this.readReg(a);
    if (a !== 0x07) this.ptr = (a + 1) & 0xff;
    return v;
  }
  end() { this.first = false; }

  private readReg(a: number): number {
    switch (a) {
      case 0x00: { const v = this.regs[0x00]; this.regs[0x00] = 0; return v; }
      case 0x01: { const v = this.regs[0x01]; this.regs[0x01] = 0; return v; }
      case 0x07: {
        this.regs[0x00] &= ~0x40;
        const rd = this.regs[0x06] & 0x1f, s = this.fifo[rd], i = this.byteInSample, nSl = Math.max(1, s.length);
        const v = s.length ? s[(i / 3) | 0] ?? 0 : 0;
        const byte = [(v >> 16) & 0x03, (v >> 8) & 0xff, v & 0xff][i % 3];
        this.fifoBytes++;
        this.byteInSample++;
        if (this.byteInSample >= nSl * 3) {
          this.byteInSample = 0;
          if (this.count > 0) { this.regs[0x06] = (rd + 1) & 0x1f; this.count--; this.regs[0x05] = 0; }
        }
        return byte;
      }
      case 0x20: this.regs[0x01] &= ~0x02; this.tempReads++; return this.regs[0x20];
      default: return this.regs[a];
    }
  }
  private writeReg(a: number, v: number) {
    this.writeRaw(a, v);
    // เริ่ม/หยุดสุ่มตามค่าตั้งใหม่: ตัวอย่างแรกออกหลังหนึ่งคาบนับจากตอนตั้ง
    if (!this.sampling()) this.nextAt = Infinity;
    else if (this.nextAt === Infinity) this.nextAt = this.now() + this.ave / this.sr;
  }
  private writeRaw(a: number, v: number) {
    const t = this.now();
    switch (a) {
      case 0x00: case 0x01: case 0x07: case 0x1f: case 0x20: case 0xfe: case 0xff: return;
      case 0x04: case 0x06: {
        this.regs[a] = v & 0x1f;
        this.count = ((this.regs[0x04] - this.regs[0x06]) + 32) % 32;
        this.byteInSample = 0;
        return;
      }
      case 0x05: this.regs[0x05] = v & 0x1f; return;
      case 0x09: {
        if (v & 0x40) { this.resets++; this.por(false); this.regs[0x09] = v & 0x87; this.nextAt = Infinity; return; } // RESET ล้างเอง
        this.regs[0x09] = v & 0x87;
        if (v & 0x80) { this.regs[0x00] = 0; this.regs[0x01] = 0; } // SHDN: ล้างอินเทอร์รัปต์
        return;
      }
      case 0x21: this.regs[0x21] = v & 0x01; if (v & 0x01) this.tempAt = t + DIE_TEMP_T; return;
      default: this.regs[a] = v;
    }
  }
}
