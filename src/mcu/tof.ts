/**
 * VL6180X (STMicroelectronics) เซนเซอร์วัดระยะแบบเวลาบินของแสง (ToF) + วัดแสงแวดล้อม (ALS) — I²C ที่อยู่ 0x29 (เปลี่ยนได้ทาง 0x212)
 * ตามเอกสาร VL6180X (DocID026171) และ AN4545:
 *   - ดัชนีรีจิสเตอร์ 16 บิต (ไบต์สูงก่อน) ตามด้วยข้อมูล · เลื่อนดัชนีอัตโนมัติ · รีจิสเตอร์ 16 บิตเก็บไบต์สูงที่ดัชนีต่ำ
 *   - IDENTIFICATION__MODEL_ID = 0xB4 · SYSTEM__FRESH_OUT_OF_RESET = 1 หลังบูต (ไลบรารีเขียน 0 หลังโหลดค่าตั้ง)
 *   - SYSRANGE__START (0x018): บิต 0 เริ่ม/หยุด (ล้างเอง) บิต 1 ต่อเนื่อง · คาบต่อเนื่อง (0x01B + 1) × 10 ms
 *     เวลาวัด ≈ 3.2 ms (pre-calibration) + เวลาลู่เข้า + เวลาเฉลี่ยผลอ่าน (READOUT__AVERAGING_SAMPLE_PERIOD × 64.5 µs + 1.3 ms — ค่าแนะนำ 48 ≈ 4.3 ms)
 *     เวลาลู่เข้า: ≈ 10.73 ms ที่เป้าสะท้อน 3 % ระยะ 100 mm (ตามตารางในเอกสาร) แปรผันตาม ระยะ² / การสะท้อน ต่ำสุด 0.18 ms
 *     เกิน SYSRANGE__MAX_CONVERGENCE_TIME (0x01C, ms) = รหัสผิดพลาด 7 "max convergence" ค่าระยะ 255 (ไม่มีเป้า / เป้าไกลหรือดำเกินไป)
 *   - RANGE_SCALER (0x096, 16 บิต): 253 = ×1, 127 = ×2, 84 = ×3 (ค่าจาก API ของ ST ที่ไลบรารี Pololu ใช้) · ผล = ระยะ / สเกล + ชดเชย (0x024, two's complement)
 *     ผล < 0 = รหัส 14 (underflow) ค่า 0 · ผล > 255 = รหัส 15 (overflow) ค่า 255
 *   - RESULT__INTERRUPT_STATUS_GPIO (0x04F): บิต 2:0 ระยะ บิต 5:3 ALS (1 ระดับต่ำ, 2 ระดับสูง, 3 นอกหน้าต่าง, 4 ตัวอย่างใหม่) ตามโหมดใน 0x014
 *     ล้างด้วย SYSTEM__INTERRUPT_CLEAR (0x015) · ขา GPIO1 open-drain เมื่อ SYSTEM__MODE_GPIO1 ฟังก์ชัน = 1000 (ขั้วตามบิต 5)
 *   - ALS: SYSALS__START (0x038) · เวลาสะสม (0x040 บิต 8:0) + 1 ms · อัตราขยาย 0x03F (ตารางค่าจริง 1.01 … 40) · 0.32 lux/นับที่อัตราขยาย 1 สะสม 100 ms
 *     เกิน 65535 = รหัสผิดพลาด ALS 1 (overflow)
 *   - ขา GPIO0/CE: ต่ำ = hardware standby (รีเซ็ต ไม่ตอบ I²C) · ขึ้น = บูตใหม่ ≈ 1 ms
 * ไม่จำลอง: สัญญาณรบกวนของระยะ (เอกสาร: ≤ 2 mm ส่วนเบี่ยงเบนมาตรฐาน), ครอสทอล์คจากกระจกปิด, การตรวจ SNR/ECE/range ignore แยกรหัส,
 *   โหมด interleaved, บัฟเฟอร์ประวัติ, ผลของอุณหภูมิ (VHV), ข้อผิดพลาดเลเซอร์/PLL — รีจิสเตอร์ "private" ที่ไลบรารีเขียนตาม AN4545 เก็บค่าไว้เฉย ๆ
 */
import type { I2cTarget } from './i2c-devices';

export const VL6180X_ADDR = 0x29;
export const VL6180X_MODEL_ID = 0xb4;
export const TOF_BOOT_T = 1.0e-3;
export const TOF_PRECAL_T = 3.2e-3;
/** เวลาลู่เข้าอ้างอิง: เป้า 3 % ที่ 100 mm (ตารางเอกสาร) */
export const TOF_CONV_REF = 10.73e-3;
export const TOF_CONV_MIN = 0.18e-3;
/** อัตราขยาย ALS จริงตามรหัส (บิต 2:0 ของ 0x03F) */
export const ALS_GAIN: Record<number, number> = { 6: 1.01, 5: 1.28, 4: 1.72, 3: 2.6, 2: 5.21, 1: 10.32, 0: 20, 7: 40 };
export const ALS_LUX_PER_COUNT = 0.32;
export const SCALER: Record<number, number> = { 1: 253, 2: 127, 3: 84 };

/** สิ่งที่อยู่หน้าเซนเซอร์ */
export interface TofScene { target: boolean; distance: number; reflectance: number; lux: number }

export class Vl6180x implements I2cTarget {
  readonly name = 'VL6180X';
  regs = new Uint8Array(0x300);
  scene: TofScene = { target: true, distance: 50, reflectance: 17, lux: 300 };
  addr = VL6180X_ADDR;
  private idx = 0;
  private nIdx = 0;
  private rangeAt = Infinity;
  private rangeNext = Infinity;
  private alsAt = Infinity;
  private alsNext = Infinity;
  ranges = 0; alsReads = 0; errors = 0; lastRange = 0; lastStatus = 0; lastAls = 0; boots = 0;
  /** GPIO0/CE ต่ำ = hardware standby */
  standby = false;
  private bootAt = 0;
  /** ขาออก (GPIO1) อาจเปลี่ยนจากการเขียนรีจิสเตอร์ — ให้ co-simulation คำนวณวงจรใหม่ */
  onChange?: () => void;
  /**
   * ได้ไฟตั้งแต่เริ่มจำลอง = ถือว่าบูตเสร็จแล้ว (บอร์ดจริงเริ่มโปรแกรมช้ากว่า เช่น Uno รอคริสตัล ≈ 65 ms ตามฟิวส์มาตรฐาน — ตัวจำลอง MCU เริ่มที่เวลา 0)
   * ได้ไฟทีหลัง / SHDN ขึ้น = บูต 1 ms
   */
  constructor(private now: () => number) { this.reset(); const t = now(); this.bootAt = t <= 1e-6 ? 0 : t + TOF_BOOT_T; }
  /** ขา GPIO0/CE: ต่ำ = standby (รีเซ็ต) · ขึ้น = บูตใหม่ */
  setCe(high: boolean) {
    if (!high && !this.standby) { this.standby = true; this.reset(); }
    else if (high && this.standby) { this.standby = false; this.reset(); this.boots++; this.bootAt = this.now() + TOF_BOOT_T; }
  }
  /** ไม่ตอบที่อยู่ระหว่าง standby และระหว่างบูต */
  ackAddr(): boolean { return !this.standby && this.now() >= this.bootAt - 1e-12; }
  get booted() { return this.ackAddr(); }

  reset() {
    this.regs.fill(0);
    const set = (a: number, v: number) => { this.regs[a] = v; };
    set(0x000, VL6180X_MODEL_ID); set(0x001, 0x01); set(0x002, 0x03); set(0x003, 0x01); set(0x004, 0x02);
    set(0x010, 0x60); set(0x011, 0x20); set(0x016, 0x01); set(0x019, 0xff); set(0x01b, 0xff); set(0x01c, 0x31); set(0x021, 0x14);
    set(0x02c, 0xa0); set(0x02d, 0x11); set(0x031, 0xff); set(0x03a, 0xff); set(0x03b, 0xff); set(0x03e, 0xff); set(0x03f, 0x06);
    set(0x04d, 0x01); set(0x04e, 0x01); set(0x096, 0x00); set(0x097, 0xfd); set(0x10a, 0x30); set(0x119, 0x01); set(0x120, 0x01); set(0x212, VL6180X_ADDR);
    this.addr = VL6180X_ADDR;
    this.rangeAt = this.rangeNext = this.alsAt = this.alsNext = Infinity;
  }
  private r16(a: number) { return (this.regs[a] << 8) | this.regs[a + 1]; }
  get scaling() { const s = this.r16(0x096); return s === 127 ? 2 : s === 84 ? 3 : s === 253 ? 1 : Math.max(1, Math.min(3, Math.round(253 / Math.max(1, s)))); }
  get rangeContinuous() { return this.rangeNext !== Infinity; }
  get alsContinuous() { return this.alsNext !== Infinity; }
  /** ช่วงเวลาลู่เข้า (s) ของเป้าปัจจุบัน · Infinity = ไม่มีสัญญาณสะท้อน */
  convTime(): number {
    const s = this.scene;
    if (!s.target || s.reflectance <= 0) return Infinity;
    const d = Math.max(1, s.distance);
    return Math.max(TOF_CONV_MIN, TOF_CONV_REF * (3 / s.reflectance) * (d / 100) ** 2);
  }
  rangeTime(): number {
    const maxc = (this.regs[0x01c] & 0x3f) * 1e-3;
    const avg = 1.3e-3 + this.regs[0x10a] * 64.5e-6;
    return TOF_PRECAL_T + Math.min(this.convTime(), maxc) + avg;
  }
  alsTime(): number { return ((((this.regs[0x040] << 8) | this.regs[0x041]) & 0x1ff) + 1) * 1e-3 + 0.3e-3; }

  /** ผลการวัดระยะตอนนี้: [ค่า (0–255), รหัสผิดพลาด] */
  rangeResult(): [number, number] {
    const maxc = (this.regs[0x01c] & 0x3f) * 1e-3;
    if (this.convTime() > maxc) return [255, 7];
    const off = (this.regs[0x024] << 24) >> 24;
    const v = Math.round(this.scene.distance / this.scaling) + off;
    if (v < 0) return [0, 14];
    if (v > 255) return [255, 15];
    return [v, 0];
  }
  private irqCode(mode: number, v: number, lo: number, hi: number): number {
    switch (mode) {
      case 1: return v < lo ? 1 : 0;
      case 2: return v > hi ? 2 : 0;
      case 3: return v < lo || v > hi ? 3 : 0;
      case 4: return 4;
      default: return 0;
    }
  }
  private finishRange(at: number) {
    const [v, e] = this.rangeResult();
    this.ranges++; if (e) this.errors++;
    this.lastRange = v; this.lastStatus = e;
    this.regs[0x062] = v; this.regs[0x064] = v;
    this.regs[0x04d] = (e << 4) | (this.rangeContinuous ? 0 : 1);
    const ct = this.convTime(), rate = ct === Infinity ? 0 : Math.min(512, (TOF_CONV_REF / ct) * 1.2); // อัตราสัญญาณ (Mcps, ประมาณ) รูปแบบ 9.7
    const r97 = Math.min(0xffff, Math.round(rate * 128));
    this.regs[0x066] = r97 >> 8; this.regs[0x067] = r97 & 0xff;
    const code = this.irqCode(this.regs[0x014] & 7, v, this.regs[0x01a], this.regs[0x019]);
    if (code) this.regs[0x04f] = (this.regs[0x04f] & ~0x07) | code;
    this.rangeAt = Infinity;
    if (this.rangeContinuous) { const st = Math.max(this.rangeNext, at); this.rangeAt = st + this.rangeTime(); this.rangeNext = st + this.period(0x01b); }
  }
  private finishAls(at: number) {
    const T = (((this.regs[0x040] << 8) | this.regs[0x041]) & 0x1ff) + 1;
    const g = ALS_GAIN[this.regs[0x03f] & 7];
    const raw = (Math.max(0, this.scene.lux) / ALS_LUX_PER_COUNT) * g * (T / 100);
    const c = Math.min(0xffff, Math.round(raw));
    this.alsReads++; this.lastAls = c;
    this.regs[0x050] = c >> 8; this.regs[0x051] = c & 0xff;
    this.regs[0x04e] = (raw > 0xffff ? 1 << 4 : 0) | (this.alsContinuous ? 0 : 1);
    const code = this.irqCode((this.regs[0x014] >> 3) & 7, c, this.r16(0x03c), this.r16(0x03a));
    if (code) this.regs[0x04f] = (this.regs[0x04f] & ~0x38) | (code << 3);
    this.alsAt = Infinity;
    if (this.alsContinuous) { const st = Math.max(this.alsNext, at); this.alsAt = st + this.alsTime(); this.alsNext = st + this.period(0x03e); }
  }
  private period(a: number) { return (this.regs[a] + 1) * 10e-3; }

  /** เดินการวัดถึงเวลาปัจจุบัน */
  poll() {
    const t = this.now();
    for (let guard = 0; guard < 64; guard++) {
      const next = Math.min(this.rangeAt, this.alsAt);
      if (next > t + 1e-12) break;
      if (this.rangeAt <= this.alsAt) this.finishRange(this.rangeAt); else this.finishAls(this.alsAt);
    }
  }
  /** ขา GPIO1 ดึงต่ำ (open-drain) */
  gpio1Low(): boolean {
    this.poll();
    const m = this.regs[0x011];
    if (((m >> 1) & 0x0f) !== 0x08) return false; // ไม่ได้ตั้งเป็นขาอินเทอร์รัปต์ = ปล่อย
    const active = (this.regs[0x04f] & 0x3f) !== 0;
    const activeHigh = (m & 0x20) !== 0;
    const out = activeHigh ? !active : active;
    return out;
  }
  nextEdge(): number { this.poll(); return Math.min(this.rangeAt, this.alsAt); }

  begin(read: boolean) { this.poll(); if (!read) this.nIdx = 0; }
  write(b: number): boolean {
    if (this.nIdx < 2) { this.idx = this.nIdx === 0 ? (b << 8) : (this.idx | b); this.nIdx++; return true; }
    this.writeReg(this.idx, b);
    // ชิปทำตามคำสั่งเมื่อรับไบต์ข้อมูลครบ (ก่อน STOP) — เช่น ล้างอินเทอร์รัปต์แล้วขา GPIO1 ปล่อยทันที: ให้ co-simulation คำนวณวงจรใหม่ ณ ไบต์นี้
    if (this.idx === 0x011 || this.idx === 0x014 || this.idx === 0x015 || this.idx === 0x018 || this.idx === 0x038) this.onChange?.();
    this.idx = (this.idx + 1) & 0xffff;
    return true;
  }
  read(): number { const v = this.readReg(this.idx); this.idx = (this.idx + 1) & 0xffff; return v; }
  end() {}

  private readReg(a: number): number {
    this.poll();
    if (a === 0x04d) { const busy = this.rangeAt !== Infinity || this.rangeContinuous; return (this.regs[0x04d] & 0xf0) | (busy ? 0 : 1); }
    if (a === 0x04e) { const busy = this.alsAt !== Infinity || this.alsContinuous; return (this.regs[0x04e] & 0xf0) | (busy ? 0 : 1); }
    return a < this.regs.length ? this.regs[a] : 0;
  }
  private writeReg(a: number, v: number) {
    const t = this.now();
    if (a >= this.regs.length) return;
    switch (a) {
      case 0x000: case 0x001: case 0x002: case 0x003: case 0x004: case 0x04d: case 0x04e: case 0x04f: case 0x050: case 0x051: case 0x062: case 0x064: return;
      case 0x015:
        if (v & 1) this.regs[0x04f] &= ~0x07;
        if (v & 2) this.regs[0x04f] &= ~0x38;
        if (v & 4) this.regs[0x04f] &= ~0xc0;
        return;
      case 0x016: this.regs[0x016] = v & 1; return;
      case 0x018:
        if (!(v & 1)) { this.regs[0x018] = v & 2; return; }
        if (this.rangeContinuous || this.rangeAt !== Infinity) { this.rangeAt = Infinity; this.rangeNext = Infinity; return; } // เริ่มซ้ำขณะทำงาน = หยุด
        this.rangeAt = t + this.rangeTime();
        this.rangeNext = v & 2 ? t + this.period(0x01b) : Infinity;
        this.regs[0x018] = v & 2;
        return;
      case 0x038:
        if (!(v & 1)) { this.regs[0x038] = v & 2; return; }
        if (this.alsContinuous || this.alsAt !== Infinity) { this.alsAt = Infinity; this.alsNext = Infinity; return; }
        this.alsAt = t + this.alsTime();
        this.alsNext = v & 2 ? t + this.period(0x03e) : Infinity;
        this.regs[0x038] = v & 2;
        return;
      case 0x02e: this.regs[0x02e] = 0; return; // VHV recalibrate: เสร็จทันที (ล้างเอง)
      case 0x212: this.regs[0x212] = v & 0x7f; this.addr = v & 0x7f; return;
      default: this.regs[a] = v;
    }
  }
}
