/**
 * PCA9685 — ตัวควบคุม PWM 16 ช่อง 12 บิต I²C (NXP PCA9685 Rev. 4) ระดับรีจิสเตอร์
 * อ้างอิง (หัวข้อในดาต้าชีต):
 *   7.3 ตาราง 4 แผนที่รีจิสเตอร์: MODE1 00h (ค่าเริ่ม 11h) · MODE2 01h (04h) · SUBADR1–3 02h–04h (E2h/E4h/E8h) · ALLCALLADR 05h (E0h)
 *     LEDn_ON_L/H, LEDn_OFF_L/H 06h + 4n (ค่าเริ่ม: OFF_H บิต 4 = 1 → ปิดเต็ม, ขาออก LOW) · ALL_LED FAh–FDh (เขียนอย่างเดียว อ่านได้ 0)
 *     PRE_SCALE FEh (1Eh) · ที่อยู่สงวน 46h–F9h ไม่ตอบ ACK · เพิ่มตัวชี้อัตโนมัติ (AI): 45h → 00h, FEh → 00h
 *   7.3.1 MODE1: RESTART (เขียน 1 เพื่อล้าง; ตั้งเมื่อเข้า SLEEP ขณะ PWM ทำงาน) · EXTCLK (ติดค้างจนรีเซ็ต) · AI · SLEEP (ออสซิลเลเตอร์ปิด)
 *     SUB1–3 · ALLCALL · ออกจาก SLEEP ต้องรอออสซิลเลเตอร์ ≤ 500 µs
 *   7.3.2 MODE2: INVRT · OCH (0 = ขาออกเปลี่ยนเมื่อ STOP, 1 = เมื่อ ACK) · OUTDRV (1 = totem pole, 0 = open-drain) · OUTNE[1:0] (ขาเมื่อ OE = 1)
 *   7.3.3 ตัวนับ 12 บิตวิ่ง 0–4095 · ขาออกขึ้นที่ค่า ON ลงที่ค่า OFF (ON > OFF = ลงในเฟรมถัดไป) · บิต 4 ของ ON_H = เปิดเต็ม,
 *     บิต 4 ของ OFF_H = ปิดเต็ม (ปิดเต็มมีลำดับก่อน)
 *   7.3.5 PRE_SCALE = round(25 MHz / (4096 × f)) − 1 ต่ำสุด 3 เขียนได้เฉพาะเมื่อ SLEEP = 1
 *   7.6 Software reset: General Call (00h) + ข้อมูล 06h
 * การตีความ (ดาต้าชีตไม่ระบุตรง ๆ): ระหว่าง SLEEP ขาออกค้างที่ระดับปลายรอบ (ตัวนับ = 4095) · ออกจาก SLEEP แล้ว PWM เดินต่อเมื่อออสซิลเลเตอร์พร้อม
 *   โดยไม่ต้องเขียน RESTART (การเขียน RESTART เริ่มตัวนับใหม่) · บิตเปิดเต็มไม่หน่วงตามค่า ON · ON = OFF ถือว่าปิด
 * ไม่จำลอง: ขา EXTCLK (ตั้งบิต EXTCLK = ไม่มีสัญญาณนาฬิกา PWM หยุด), ความคลาดเคลื่อนของออสซิลเลเตอร์ภายใน, การรอให้ค่าใหม่มีผล "ปลายช่วง LOW" (7.3.4)
 */
import type { I2cTarget } from './i2c-devices';

export const PCA_OSC = 25e6;
export const PCA_WAKE = 500e-6;
export type PcaOut = 'H' | 'L' | 'Z';

const RESERVED = (r: number) => r >= 0x46 && r <= 0xf9;

export class Pca9685 implements I2cTarget {
  readonly name = 'PCA9685';
  regs = new Uint8Array(256);
  private ptr = 0;
  private first = true;
  private pending: Array<[number, number]> = [];
  /** ตัวชี้ชี้ที่อยู่สงวน: ไบต์ที่เหลือของธุรกรรมนี้ไม่ตอบ ACK และไม่ถูกเก็บ */
  private bad = false;
  /** เวลาที่ออสซิลเลเตอร์พร้อม = จุดเริ่มตัวนับ (Infinity = หลับ/ไม่มีสัญญาณนาฬิกา) */
  private t0 = Infinity;
  /** ระดับ PWM ที่ค้างไว้ระหว่างไม่มีสัญญาณนาฬิกา */
  private held = new Array<boolean>(16).fill(false);
  writes = 0; reads = 0; restarts = 0; resets = 0;
  onChange?: () => void;

  constructor(private now: () => number) { this.reset(); }

  reset() {
    this.regs.fill(0);
    this.regs[0x00] = 0x11; this.regs[0x01] = 0x04;
    this.regs[0x02] = 0xe2; this.regs[0x03] = 0xe4; this.regs[0x04] = 0xe8; this.regs[0x05] = 0xe0;
    for (let c = 0; c < 16; c++) this.regs[0x09 + 4 * c] = 0x10;
    this.regs[0xfe] = 0x1e;
    this.t0 = Infinity; this.held.fill(false); this.pending = []; this.ptr = 0;
  }

  get mode1() { return this.regs[0]; }
  get mode2() { return this.regs[1]; }
  get sleeping() { return (this.regs[0] & 0x10) !== 0; }
  get prescale() { return this.regs[0xfe]; }
  /** ช่วงหนึ่งขั้นของตัวนับ (s) */
  tick() { return (this.prescale + 1) / PCA_OSC; }
  /** ความถี่ PWM (Hz) */
  freq() { return PCA_OSC / (4096 * (this.prescale + 1)); }
  running(t = this.now()) { return Number.isFinite(this.t0) && t >= this.t0 - 1e-12; }
  /** ที่อยู่ All Call / Sub Call (7 บิต) — −1 = ปิด */
  allCall() { return this.regs[0] & 0x01 ? this.regs[0x05] >> 1 : -1; }
  subAddr(k: 1 | 2 | 3) { return this.regs[0] & (0x10 >> k) ? this.regs[0x01 + k] >> 1 : -1; }

  on(c: number) { return this.regs[0x06 + 4 * c] | ((this.regs[0x07 + 4 * c] & 0x0f) << 8); }
  off(c: number) { return this.regs[0x08 + 4 * c] | ((this.regs[0x09 + 4 * c] & 0x0f) << 8); }
  fullOn(c: number) { return (this.regs[0x07 + 4 * c] & 0x10) !== 0; }
  fullOff(c: number) { return (this.regs[0x09 + 4 * c] & 0x10) !== 0; }

  /** ตำแหน่งตัวนับ (หน่วยขั้น ทศนิยม) */
  private count(t: number) { return (t - this.t0) / this.tick(); }

  /** ระดับ PWM ของช่องที่ตำแหน่งตัวนับ x (0–4095) — ก่อน INVRT/OE */
  private levelAt(c: number, x: number) {
    if (this.fullOff(c)) return false;
    if (this.fullOn(c)) return true;
    const a = this.on(c), b = this.off(c);
    if (a === b) return false;
    return a < b ? x >= a && x < b : x >= a || x < b;
  }

  /** ระดับ PWM ของช่อง ณ เวลา t */
  pwm(c: number, t = this.now()): boolean {
    if (this.fullOff(c)) return false;
    if (this.fullOn(c)) return true;
    if (!this.running(t)) return this.held[c];
    const x = Math.floor(this.count(t) + 1e-3) % 4096;
    return this.levelAt(c, x);
  }

  /** ขาออกของช่อง: H ขับสูง · L ขับต่ำ · Z ลอย (ตาราง 11/12 ของดาต้าชีต) */
  output(c: number, oeHigh: boolean, t = this.now()): PcaOut {
    const m2 = this.regs[1], totem = (m2 & 0x04) !== 0;
    if (oeHigh) {
      const ne = m2 & 3;
      if (ne === 0) return 'L';
      if (ne === 1) return totem ? 'H' : 'Z';
      return 'Z';
    }
    const lv = this.pwm(c, t) !== ((m2 & 0x10) !== 0);
    return totem ? (lv ? 'H' : 'L') : lv ? 'Z' : 'L';
  }

  /** สัดส่วนเวลาที่ช่องสูง (ก่อน INVRT) และความกว้างพัลส์ (s) */
  duty(c: number) {
    if (this.fullOff(c)) return 0;
    if (this.fullOn(c)) return 1;
    const a = this.on(c), b = this.off(c);
    if (a === b) return 0;
    return (((b - a) % 4096) + 4096) % 4096 / 4096;
  }

  /** เวลาขอบถัดไปของช่องที่ใช้งาน (หรือเวลาที่ออสซิลเลเตอร์พร้อม) */
  nextEvent(used: (c: number) => boolean): number {
    const t = this.now();
    if (!Number.isFinite(this.t0)) return Infinity;
    if (t < this.t0) return this.t0;
    const tk = this.tick(), x = this.count(t) + 1e-3, base = Math.floor(x / 4096) * 4096;
    let best = Infinity;
    for (let c = 0; c < 16; c++) {
      if (!used(c) || this.fullOff(c) || this.fullOn(c)) continue;
      const a = this.on(c), b = this.off(c);
      if (a === b) continue;
      for (const e of [a, b]) {
        let k = base + e;
        if (k <= x) k += 4096;
        best = Math.min(best, k);
      }
    }
    return Number.isFinite(best) ? this.t0 + best * tk : Infinity;
  }

  private nextPtr(r: number) {
    if (!(this.regs[0] & 0x20)) return r;
    if (r === 0x45) return 0x00;
    if (r >= 0xfe) return 0x00;
    return r + 1;
  }

  begin(read: boolean) { this.first = !read; this.bad = false; if (read) this.reads++; }

  write(b: number): boolean {
    if (this.first) {
      this.first = false;
      if (RESERVED(b)) { this.bad = true; return false; }
      this.ptr = b;
      return true;
    }
    if (this.bad) return false;
    this.writes++;
    const r = this.ptr;
    // OCH = 0: ค่า LED มีผลเมื่อ STOP · OCH = 1: มีผลทันทีเมื่อ ACK
    if (r >= 0x06 && r <= 0x45 || r >= 0xfa && r <= 0xfd) {
      if (this.regs[1] & 0x08) this.store(r, b); else this.pending.push([r, b]);
    } else this.store(r, b);
    this.ptr = this.nextPtr(r);
    return true;
  }

  private store(r: number, b: number) {
    const t = this.now();
    if (r === 0x00) return this.writeMode1(b, t);
    if (r === 0x01) { this.regs[1] = b & 0x1f; this.onChange?.(); return; }
    if (r >= 0x02 && r <= 0x05) { this.regs[r] = b & 0xfe; return; }
    if (r >= 0x06 && r <= 0x45) { this.regs[r] = (r - 0x06) % 2 === 1 ? b & 0x1f : b; return; }
    if (r >= 0xfa && r <= 0xfd) { for (let c = 0; c < 16; c++) this.regs[0x06 + 4 * c + (r - 0xfa)] = r % 2 === 1 ? b & 0x1f : b; return; }
    if (r === 0xfe) { if (this.sleeping) this.regs[0xfe] = Math.max(3, b); return; }
    // FFh TestMode: ดาต้าชีตห้ามใช้ — รับไว้แต่ไม่มีผล
  }

  private writeMode1(b: number, t: number) {
    const old = this.regs[0], wasRunning = this.running(t), hadClock = Number.isFinite(this.t0);
    let v = (b & 0x7f) | (old & 0x40) | (old & 0x80);
    const restart = (b & 0x80) !== 0 && (old & 0x80) !== 0;
    if (restart) { v &= ~0x80; this.restarts++; }
    this.regs[0] = v;
    const stop = (v & 0x50) !== 0;
    if (stop) {
      if (hadClock) {
        // เข้า SLEEP ขณะ PWM ทำงาน: RESTART = 1 · ขาออกค้างที่ระดับปลายรอบ (ตัวนับ = 4095)
        if (wasRunning) { for (let c = 0; c < 16; c++) this.held[c] = this.levelAt(c, 4095); if (v & 0x10) this.regs[0] |= 0x80; }
        this.t0 = Infinity;
      }
    } else if (!hadClock) this.t0 = t + PCA_WAKE; // ออสซิลเลเตอร์เริ่ม ≤ 500 µs
    else if (restart && wasRunning) this.t0 = t; // RESTART: ตัวนับเริ่มใหม่
    this.onChange?.();
  }

  read(): number {
    const r = this.ptr;
    const v = r >= 0xfa && r <= 0xfd ? 0 : this.regs[r];
    this.ptr = this.nextPtr(r);
    return v;
  }

  end() {
    if (this.pending.length) {
      for (const [r, b] of this.pending) this.store(r, b);
      this.pending = [];
      this.onChange?.();
    }
  }
}

/** Software reset ที่ General Call 00h: รับเฉพาะข้อมูล 06h (7.6) */
export class PcaSwReset implements I2cTarget {
  readonly name = 'PCA9685 SWRST';
  private ok = false;
  private n = 0;
  constructor(private chip: Pca9685) {}
  ackAddr(read: boolean) { return !read; }
  begin() { this.ok = false; this.n = 0; }
  write(b: number) { this.n++; this.ok = this.n === 1 && b === 0x06; return this.ok; }
  read() { return 0xff; }
  end() { if (this.ok) { this.chip.reset(); this.chip.resets++; this.chip.onChange?.(); } this.ok = false; }
}
