/**
 * เซนเซอร์ I²C ชุด 2 (รอบ 88): AHT20, SHT31, ADXL345, QMC5883L, TCS34725 (BME280 อยู่ใน i2c-sensors.ts ร่วมกับ BMP280)
 * จำลองระดับรีจิสเตอร์/คำสั่งตามเอกสารผู้ผลิต — ค่าที่วัดมาจากสภาพแวดล้อมที่ตั้งในแผงคุณสมบัติ
 */
import type { I2cTarget } from './i2c-devices';

/** CRC-8 ของ Sensirion/Aosong: พหุนาม 0x31 (x⁸ + x⁵ + x⁴ + 1) ค่าเริ่ม 0xFF ไม่ XOR ท้าย — ตัวอย่างในเอกสาร SHT3x: 0xBEEF → 0x92 */
export function crc8(bytes: number[]): number {
  let c = 0xff;
  for (const b of bytes) { c ^= b; for (let i = 0; i < 8; i++) c = c & 0x80 ? ((c << 1) ^ 0x31) & 0xff : (c << 1) & 0xff; }
  return c;
}
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/* ===================== AHT20 (Aosong) ===================== */

/**
 * AHT20 ที่อยู่ 0x38 · หลังจ่ายไฟต้องรอ ≤ 20 ms ก่อนตอบ (เอกสารแนะนำรอ 40 ms) · สถานะ: บิต 7 busy, บิต 3 CAL (สอบเทียบแล้ว)
 * คำสั่ง: 0x71 อ่านสถานะ · 0xBE 0x08 0x00 เริ่มต้น (ตั้ง CAL) · 0xAC 0x33 0x00 สั่งวัด (เสร็จใน 80 ms) · 0xBA รีเซ็ตซอฟต์แวร์ (≤ 20 ms)
 * อ่าน 7 ไบต์: สถานะ, H[19:12], H[11:4], H[3:0]‖T[19:16], T[15:8], T[7:0], CRC-8 · RH = S/2²⁰ × 100 % · T = S/2²⁰ × 200 − 50 °C
 */
export class Aht20 implements I2cTarget {
  readonly name = 'AHT20';
  temperature = 25;
  humidity = 50;
  cal = true;
  private busyUntil = -1;
  private data = [0, 0, 0, 0, 0];
  private cmd: number[] = [];
  private rd = 0;
  private bootAt: number;
  measurements = 0; reads = 0;
  constructor(private now: () => number) { this.bootAt = now() + 0.02; }
  busy() { return this.now() < this.busyUntil; }
  /** ระหว่าง 20 ms แรกหลังจ่ายไฟ ชิปยังไม่ตอบที่อยู่ */
  ackAddr(): boolean { return this.now() >= this.bootAt; }
  status() { return (this.busy() ? 0x80 : 0) | (this.cal ? 0x08 : 0) | 0x10; }
  static encode(t: number, rh: number): number[] {
    const h = clamp(Math.round((rh / 100) * 2 ** 20), 0, 2 ** 20 - 1), tt = clamp(Math.round(((t + 50) / 200) * 2 ** 20), 0, 2 ** 20 - 1);
    return [(h >> 12) & 0xff, (h >> 4) & 0xff, ((h & 0x0f) << 4) | ((tt >> 16) & 0x0f), (tt >> 8) & 0xff, tt & 0xff];
  }
  begin(read: boolean) { this.poll(); if (read) { this.rd = 0; this.reads++; } else this.cmd = []; }
  write(b: number): boolean { this.cmd.push(b); return true; }
  read(): number {
    const st = this.status();
    const bytes = [st, ...this.data];
    const i = this.rd++;
    if (i < 6) return bytes[i];
    if (i === 6) return crc8(bytes);
    return 0xff;
  }
  end() {
    const c = this.cmd;
    this.cmd = [];
    if (c[0] === 0xac && c[1] === 0x33 && c[2] === 0x00) {
      if (this.busy()) return;
      // ค่าที่วัดได้เข้าสู่รีจิสเตอร์เมื่อการวัดเสร็จ (80 ms)
      const t = this.temperature, h = this.humidity;
      this.busyUntil = this.now() + 0.08;
      this.pending = Aht20.encode(t, h);
      this.measurements++;
    } else if (c[0] === 0xbe && c[1] === 0x08 && c[2] === 0x00) { this.cal = true; this.busyUntil = this.now() + 0.01; }
    else if (c[0] === 0xba) { this.busyUntil = this.now() + 0.02; this.pending = null; this.data = [0, 0, 0, 0, 0]; }
  }
  private pending: number[] | null = null;
  /** ย้ายผลการวัดเข้ารีจิสเตอร์เมื่อวัดเสร็จ */
  poll() { if (this.pending && !this.busy()) { this.data = this.pending; this.pending = null; } }
}

/* ===================== SHT31 (Sensirion SHT3x-DIS) ===================== */

/** คำสั่งวัดครั้งเดียว: [ความทำซ้ำ, ยืดสัญญาณนาฬิกา] · เวลาวัดสูงสุดตามเอกสาร: สูง 15 ms กลาง 6 ms ต่ำ 4 ms */
export const SHT3X_SINGLE: Record<number, { rep: 'high' | 'medium' | 'low'; stretch: boolean }> = {
  0x2400: { rep: 'high', stretch: false }, 0x240b: { rep: 'medium', stretch: false }, 0x2416: { rep: 'low', stretch: false },
  0x2c06: { rep: 'high', stretch: true }, 0x2c0d: { rep: 'medium', stretch: true }, 0x2c10: { rep: 'low', stretch: true },
};
export const SHT3X_TIME = { high: 0.015, medium: 0.006, low: 0.004 };

/**
 * SHT31 ที่อยู่ 0x44 (ADDR ต่ำ) / 0x45 · คำสั่ง 16 บิต (ไบต์สูงก่อน) · ระหว่างวัด ชิปไม่ตอบที่อยู่ (NACK) · อ่านเมื่อไม่มีผลวัด = NACK
 * ผล 6 ไบต์: T[15:8] T[7:0] CRC RH[15:8] RH[7:0] CRC · T = −45 + 175·S/65535 · RH = 100·S/65535
 * คำสั่งอื่น: 0x30A2 รีเซ็ต · 0xF32D อ่านสถานะ (2 ไบต์ + CRC) · 0x306D/0x3066 เปิด/ปิดฮีตเตอร์ · 0x3041 ล้างสถานะ
 * แบบจำลองไม่ยืดสัญญาณนาฬิกาจริง: คำสั่งแบบยืดนาฬิกาให้ผลพร้อมอ่านทันที (ของจริง master รอจนวัดเสร็จ)
 */
export class Sht31 implements I2cTarget {
  readonly name = 'SHT31';
  temperature = 25;
  humidity = 50;
  heater = false;
  private busyUntil = -1;
  private out: number[] | null = null;
  private cmd: number[] = [];
  private rd = 0;
  private bootAt: number;
  measurements = 0; reads = 0; nacks = 0;
  constructor(private now: () => number) { this.bootAt = now() + 0.001; }
  busy() { return this.now() < this.busyUntil; }
  ackAddr(read: boolean): boolean {
    const ok = this.now() >= this.bootAt && !this.busy() && (!read || this.out !== null);
    if (!ok) this.nacks++;
    return ok;
  }
  static words(t: number, rh: number): number[] {
    const st = clamp(Math.round(((t + 45) / 175) * 65535), 0, 65535), sr = clamp(Math.round((rh / 100) * 65535), 0, 65535);
    const a = [st >> 8, st & 0xff], b = [sr >> 8, sr & 0xff];
    return [...a, crc8(a), ...b, crc8(b)];
  }
  begin(read: boolean) { if (read) { this.rd = 0; this.reads++; } else this.cmd = []; }
  write(b: number): boolean { this.cmd.push(b); return true; }
  read(): number {
    const o = this.out ?? [];
    const v = this.rd < o.length ? o[this.rd] : 0xff;
    this.rd++;
    if (this.rd >= o.length) this.out = null;
    return v;
  }
  end() {
    if (this.cmd.length < 2) { this.cmd = []; return; }
    const c = (this.cmd[0] << 8) | this.cmd[1];
    this.cmd = [];
    const s = SHT3X_SINGLE[c];
    if (s) {
      this.measurements++;
      this.out = Sht31.words(this.temperature + (this.heater ? 1.5 : 0), this.humidity);
      this.busyUntil = s.stretch ? -1 : this.now() + SHT3X_TIME[s.rep];
    } else if (c === 0x30a2) { this.heater = false; this.out = null; this.busyUntil = this.now() + 0.0015; }
    else if (c === 0xf32d) { const w = [this.heater ? 0x20 : 0x00, 0x10]; this.out = [...w, crc8(w)]; }
    else if (c === 0x306d) this.heater = true;
    else if (c === 0x3066) this.heater = false;
  }
}

/* ===================== ADXL345 (Analog Devices) ===================== */

/**
 * ADXL345 ที่อยู่ 0x53 (SDO/ALT ต่ำ) / 0x1D · DEVID 0x00 = 0xE5 · หลังจ่ายไฟอยู่ในโหมดพัก ต้องตั้ง POWER_CTL (0x2D) บิต 3 Measure
 * DATA_FORMAT (0x31): บิต 3 FULL_RES, บิต 2 Justify, บิต 1:0 Range (±2/4/8/16 g) · ข้อมูล 0x32–0x37 X0 X1 Y0 Y1 Z0 Z1 (ไบต์ต่ำก่อน two's complement ชิดขวา)
 * ความไว: ความละเอียดเต็ม 256 LSB/g ทุกช่วง (3.9 mg/LSB) · 10 บิต: 256/128/64/32 LSB/g · BW_RATE (0x2C) ค่าเริ่ม 0x0A = 100 Hz · INT_SOURCE (0x30) บิต 7 DATA_READY
 * ความเร่งจากการเอียง: pitch หมุนรอบแกน Y, roll รอบแกน X — นิ่งบนโต๊ะ (0°, 0°) = Z +1 g
 */
export class Adxl345 implements I2cTarget {
  readonly name = 'ADXL345';
  regs = new Uint8Array(64);
  pitch = 0;
  roll = 0;
  private ptr = 0;
  private first = true;
  private latch: number[] | null = null;
  private lastRead = 0;
  reads = 0;
  constructor(private now: () => number) { this.reset(); }
  reset() { this.regs.fill(0); this.regs[0x00] = 0xe5; this.regs[0x2c] = 0x0a; this.regs[0x30] = 0x02; }
  get measuring() { return (this.regs[0x2d] & 0x08) !== 0; }
  /** ความเร่ง (g) ในแกนของชิป */
  accel(): [number, number, number] {
    const p = (this.pitch * Math.PI) / 180, r = (this.roll * Math.PI) / 180;
    return [-Math.sin(p), Math.cos(p) * Math.sin(r), Math.cos(p) * Math.cos(r)];
  }
  /** ค่าดิบตาม DATA_FORMAT */
  raw(): [number, number, number] {
    const f = this.regs[0x31], range = f & 3, full = (f & 0x08) !== 0;
    const lsb = full ? 256 : 256 >> range;
    const bits = full ? 10 + range : 10;
    const max = 2 ** (bits - 1) - 1, min = -(2 ** (bits - 1));
    const off = (i: number) => ((this.regs[0x1e + i] << 24) >> 24) * 15.6e-3;
    return this.accel().map((g, i) => clamp(Math.round((g + off(i)) * lsb), min, max)) as [number, number, number];
  }
  private dataBytes(): number[] {
    if (!this.measuring) return [0, 0, 0, 0, 0, 0];
    const f = this.regs[0x31], left = (f & 0x04) !== 0, range = f & 3, full = (f & 0x08) !== 0;
    const bits = full ? 10 + range : 10;
    return this.raw().flatMap((v) => { const u = (left ? v << (16 - bits) : v) & 0xffff; return [u & 0xff, u >> 8]; });
  }
  private reg(i: number): number {
    if (i >= 0x32 && i <= 0x37) { if (!this.latch) this.latch = this.dataBytes(); return this.latch[i - 0x32]; }
    if (i === 0x30) return (this.measuring && this.now() - this.lastRead >= this.odrPeriod() ? 0x80 : 0) | 0x02;
    return this.regs[i];
  }
  odrPeriod() { const code = this.regs[0x2c] & 0x0f; return 1 / (3200 / 2 ** (15 - code)); }
  begin(read: boolean) { this.first = !read; this.latch = null; if (read) this.reads++; }
  write(b: number): boolean {
    if (this.first) { this.ptr = b & 0x3f; this.first = false; return true; }
    const i = this.ptr;
    if (i === 0x1e || i === 0x1f || i === 0x20 || (i >= 0x1d && i <= 0x2a) || i === 0x2c || i === 0x2d || i === 0x2e || i === 0x2f || i === 0x31 || i === 0x38) this.regs[i] = b;
    this.ptr = (this.ptr + 1) & 0x3f;
    return true;
  }
  read(): number { const i = this.ptr, v = this.reg(i); if (i === 0x37) this.lastRead = this.now(); this.ptr = (this.ptr + 1) & 0x3f; return v; }
  end() { this.latch = null; }
}

/* ===================== QMC5883L (QST) ===================== */

/**
 * QMC5883L ที่อยู่ 0x0D · ID (0x0D) = 0xFF · ข้อมูล 0x00–0x05 X Y Z (ไบต์ต่ำก่อน 16 บิต two's complement) · สถานะ 0x06: บิต 0 DRDY (ล้างเมื่ออ่านข้อมูล), บิต 1 OVL, บิต 2 DOR
 * อุณหภูมิ 0x07–0x08 (≈ 100 LSB/°C ไม่ชดเชยออฟเซ็ต) · ควบคุม 1 (0x09): MODE[1:0] 00 พัก/01 ต่อเนื่อง, ODR[3:2] 10/50/100/200 Hz, RNG[5:4] 00 ±2 G (12000 LSB/G)/01 ±8 G (3000 LSB/G), OSR[7:6]
 * ควบคุม 2 (0x0A): บิต 7 SOFT_RST, บิต 6 ROL_PNT · 0x0B ช่วง SET/RESET (แนะนำ 0x01) · หลังจ่ายไฟอยู่ในโหมดพัก
 * สนามแม่เหล็กโลก: ทิศเหนือแม่เหล็ก = แกน +X ของชิปที่มุม 0° · หมุนตามเข็ม (heading เพิ่ม) → X = Bh·cos, Y = −Bh·sin · Z = −Bv (โลกซีกเหนือ สนามชี้ลง)
 */
export class Qmc5883l implements I2cTarget {
  readonly name = 'QMC5883L';
  regs = new Uint8Array(16);
  heading = 0;
  /** ความเข้มสนามรวม (µT) และมุมก้ม (inclination, องศา) */
  fieldUT = 41;
  incl = 16;
  temperature = 25;
  private ptr = 0;
  private first = true;
  private lastData = -1;
  private dataT0 = 0;
  reads = 0;
  constructor(private now: () => number) { this.reset(); }
  reset() { this.regs.fill(0); this.regs[0x0d] = 0xff; }
  get continuous() { return (this.regs[0x09] & 3) === 1; }
  odr() { return [10, 50, 100, 200][(this.regs[0x09] >> 2) & 3]; }
  /** สนาม (เกาส์) ในแกนชิป */
  field(): [number, number, number] {
    const b = this.fieldUT / 100, i = (this.incl * Math.PI) / 180, h = (this.heading * Math.PI) / 180;
    const bh = b * Math.cos(i), bv = b * Math.sin(i);
    return [bh * Math.cos(h), -bh * Math.sin(h), -bv];
  }
  raw(): { xyz: [number, number, number]; ovl: boolean } {
    const k = (this.regs[0x09] >> 4) & 3 ? 3000 : 12000;
    let ovl = false;
    const xyz = this.field().map((g) => { const v = Math.round(g * k); if (v > 32767 || v < -32768) ovl = true; return clamp(v, -32768, 32767); }) as [number, number, number];
    return { xyz, ovl };
  }
  /** มีข้อมูลใหม่ตั้งแต่อ่านครั้งก่อน */
  private drdy() { return this.continuous && Math.floor((this.now() - this.dataT0) * this.odr()) > this.lastData; }
  private reg(i: number): number {
    if (!this.continuous && i <= 0x05) return this.regs[i];
    if (i <= 0x05) {
      const { xyz } = this.raw();
      const u = xyz[i >> 1] & 0xffff;
      return i & 1 ? u >> 8 : u & 0xff;
    }
    if (i === 0x06) return (this.drdy() ? 1 : 0) | (this.continuous && this.raw().ovl ? 2 : 0);
    if (i === 0x07 || i === 0x08) { const t = Math.round((this.temperature - 25) * 100) & 0xffff; return i === 0x07 ? t & 0xff : t >> 8; }
    return this.regs[i];
  }
  begin(read: boolean) { this.first = !read; if (read) this.reads++; }
  write(b: number): boolean {
    if (this.first) { this.ptr = b & 0x0f; this.first = false; return true; }
    const i = this.ptr;
    if (i === 0x0a && b & 0x80) { this.reset(); }
    else if (i === 0x09) { const was = this.continuous; this.regs[0x09] = b; if (!was && this.continuous) { this.dataT0 = this.now(); this.lastData = -1; } }
    else if (i === 0x0a || i === 0x0b) this.regs[i] = b;
    this.ptr = (this.ptr + 1) & 0x0f;
    return true;
  }
  read(): number {
    const i = this.ptr, v = this.reg(i);
    if (i <= 0x05 && this.continuous) this.lastData = Math.floor((this.now() - this.dataT0) * this.odr());
    const rol = (this.regs[0x0a] & 0x40) !== 0;
    this.ptr = rol && i === 0x06 ? 0 : (this.ptr + 1) & 0x0f;
    return v;
  }
  end() {}
}

/* ===================== TCS34725 (ams) ===================== */

/** อัตราขยาย AGAIN[1:0] */
export const TCS_GAIN = [1, 4, 16, 60];
/**
 * แบบจำลองเพื่อการสอนของจำนวนนับ: ช่อง clear ≈ 0.00633 count ต่อ lx ต่อ (อัตราขยาย × ms) — จากค่า responsivity 16.6 count/(µW/cm²) ที่ 525 nm,
 * AGAIN 16×, ATIME 0xF6 (24 ms) ในเอกสาร และ 1 lx ≈ 0.146 µW/cm² ที่ 555 nm · R/G/B = 0.4 × clear × สัดส่วนสีของวัตถุ (สมมติ — ของจริงขึ้นกับสเปกตรัม)
 */
export const TCS_K = 16.6 / (16 * 24) * (1 / 683) * 100;

/**
 * TCS34725 ที่อยู่ 0x29 · ไบต์คำสั่ง: บิต 7 CMD = 1, TYPE[6:5] = 01 เพิ่มที่อยู่อัตโนมัติ, ADDR[4:0] · ID (0x12) = 0x44
 * ENABLE (0x00): PON บิต 0, AEN บิต 1 · ATIME (0x01) ค่าเริ่ม 0xFF: เวลารวม 2.4 ms × (256 − ATIME), นับสูงสุด min(65535, 1024 × (256 − ATIME))
 * CONTROL (0x0F) AGAIN · STATUS (0x13) บิต 0 AVALID (ครบรอบแรกหลัง AEN) · ข้อมูล C R G B ที่ 0x14–0x1B (ไบต์ต่ำก่อน, อ่านไบต์ต่ำแล้วไบต์สูงถูกตรึง)
 * หลัง PON ต้องรอ ≥ 2.4 ms ก่อนเริ่มวัด — แบบจำลองเริ่มนับรอบจากเวลาที่ตั้ง AEN
 */
export class Tcs34725 implements I2cTarget {
  readonly name = 'TCS34725';
  regs = new Uint8Array(32);
  /** แสงตกกระทบวัตถุ (lx) และสัดส่วนสะท้อน R G B ของวัตถุ (0–1) */
  lux = 300;
  color: [number, number, number] = [1, 1, 1];
  ledLux = 0;
  /** ขา LED ของโมดูลสูง (LED ขาวติด) */
  ledOn: () => boolean = () => true;
  private ptr = 0;
  private first = true;
  private auto = false;
  private aenAt = -1;
  private shadow = 0;
  reads = 0;
  constructor(private now: () => number) { this.reset(); }
  reset() { this.regs.fill(0); this.regs[0x01] = 0xff; this.regs[0x03] = 0xff; this.regs[0x12] = 0x44; }
  get on() { return (this.regs[0x00] & 3) === 3; }
  tint() { return 2.4e-3 * (256 - this.regs[0x01]); }
  counts(): [number, number, number, number] {
    const g = TCS_GAIN[this.regs[0x0f] & 3], ms = this.tint() * 1000, max = Math.min(65535, 1024 * (256 - this.regs[0x01]));
    const L = this.lux + (this.ledOn() ? this.ledLux : 0), [r, gg, b] = this.color;
    const k = TCS_K * L * g * ms;
    const c = k * (r + gg + b) / 3;
    return [c, 0.4 * k * r, 0.4 * k * gg, 0.4 * k * b].map((v) => clamp(Math.round(v), 0, max)) as [number, number, number, number];
  }
  valid() { return this.on && this.aenAt >= 0 && this.now() - this.aenAt >= this.tint(); }
  private reg(i: number): number {
    if (i === 0x13) return this.valid() ? 0x01 : 0;
    if (i >= 0x14 && i <= 0x1b) {
      if (!this.valid()) return 0;
      const v = this.counts()[(i - 0x14) >> 1];
      if (!(i & 1)) { this.shadow = v >> 8; return v & 0xff; }
      return this.shadow;
    }
    return this.regs[i];
  }
  begin(read: boolean) { this.first = !read; if (read) this.reads++; }
  write(b: number): boolean {
    if (this.first) {
      this.first = false;
      if (!(b & 0x80)) return false;
      this.ptr = b & 0x1f; this.auto = ((b >> 5) & 3) === 1;
      return true;
    }
    const i = this.ptr;
    if (i === 0x00) { const was = this.on; this.regs[0] = b & 0x1b; if (this.on && !was) this.aenAt = this.now(); if (!this.on) this.aenAt = -1; }
    else if (i === 0x01 || i === 0x03 || i === 0x0d || i === 0x0f || (i >= 0x04 && i <= 0x07) || i === 0x0c) this.regs[i] = b;
    if (this.auto) this.ptr = (this.ptr + 1) & 0x1f;
    return true;
  }
  read(): number { const v = this.reg(this.ptr); if (this.auto) this.ptr = (this.ptr + 1) & 0x1f; return v; }
  end() {}
}
