/**
 * MCP23017 — ตัวขยาย GPIO 16 บิต I²C (Microchip DS20001952E) ระดับรีจิสเตอร์
 * อ้างอิง: ตาราง 3-4/3-5 แผนที่รีจิสเตอร์ BANK = 0 (คู่ A/B สลับกัน 00h–15h) และ BANK = 1 (A 00h–0Ah, B 10h–1Ah) · ค่า POR: IODIR = FFh อื่น ๆ 00h
 *   3.2.1 ตัวชี้: SEQOP = 0 เพิ่มอัตโนมัติวนกลับ 00h · SEQOP = 1 (byte mode) BANK = 0 สลับระหว่างคู่ A/B, BANK = 1 คงที่
 *   Register 3-5 IOCON: BANK MIRROR SEQOP DISSLW HAEN ODR INTPOL (IOCON ที่ 0Ah และ 0Bh เป็นรีจิสเตอร์เดียวกัน)
 *   3.4 เขียน GPIO = เขียน OLAT · อ่าน GPIO = ระดับที่ขา (IPOL กลับบิตขาเข้า) · อ่าน OLAT = ค่าในแลตช์
 *   3.5.7 GPPU ตัวดึงขึ้น 100 kΩ · 3.6 interrupt-on-change: GPINTEN, INTCON (0 = เทียบค่าก่อนหน้า, 1 = เทียบ DEFVAL), INTF, INTCAP (จับค่าพอร์ตตอนเกิด
 *   interrupt ค้างจนอ่าน INTCAP หรือ GPIO) · อ่าน GPIO/INTCAP ของพอร์ตล้าง interrupt · แบบ DEFVAL: ถ้าเงื่อนไขยังอยู่ จะเกิดใหม่ (ตามหมายเหตุของไลบรารี Adafruit อ้างรูป 1-7)
 *   ขา INT: ค่าเริ่ม push-pull active-low · INTPOL · ODR (open-drain ทับ INTPOL) · MIRROR (INTA/INTB OR กัน)
 *   ขา GPA7/GPB7 ของ MCP23017 เป็นขาออกเท่านั้น (Features, ตาราง 2-1, 3.5.1)
 * การตีความ: ระหว่างมี interrupt ค้างในพอร์ต การเปลี่ยนครั้งถัดไปของพอร์ตนั้นไม่จับ INTCAP ซ้ำ (INTF/INTCAP ค้างตามครั้งแรก)
 */
import type { I2cTarget } from './i2c-devices';

/** ชื่อรีจิสเตอร์ตามลำดับ BANK = 1 (ดัชนี 0–10) */
const NAMES = ['IODIR', 'IPOL', 'GPINTEN', 'DEFVAL', 'INTCON', 'IOCON', 'GPPU', 'INTF', 'INTCAP', 'GPIO', 'OLAT'] as const;
export type GpxReg = (typeof NAMES)[number];
const IDX: Record<GpxReg, number> = Object.fromEntries(NAMES.map((n, i) => [n, i])) as Record<GpxReg, number>;

export class Mcp23017 implements I2cTarget {
  readonly name = 'MCP23017';
  /** r[port][reg] */
  r = [new Array<number>(11).fill(0), new Array<number>(11).fill(0)];
  iocon = 0;
  private ptr = 0;
  private first = true;
  /** ระดับขาที่สุ่มอ่านล่าสุด (ค่าก่อนหน้าสำหรับ INTCON = 0) */
  private prev: [number, number] = [0, 0];
  private sampled = false;
  dirWritten: [boolean, boolean] = [false, false];
  writes = 0; reads = 0; ints = 0;
  onChange?: () => void;

  /** pins(port) = ระดับจริงที่ขา 8 บิต */
  constructor(private pins: (port: 0 | 1) => number) { this.reset(); }

  reset() {
    this.r = [new Array<number>(11).fill(0), new Array<number>(11).fill(0)];
    this.r[0][0] = 0xff; this.r[1][0] = 0xff;
    this.iocon = 0; this.ptr = 0; this.sampled = false; this.dirWritten = [false, false];
  }

  get bank() { return (this.iocon & 0x80) !== 0; }
  get mirror() { return (this.iocon & 0x40) !== 0; }
  get seqop() { return (this.iocon & 0x20) !== 0; }
  get odr() { return (this.iocon & 0x04) !== 0; }
  get intpol() { return (this.iocon & 0x02) !== 0; }

  /** ที่อยู่ → [พอร์ต, รีจิสเตอร์] (null = ไม่มีรีจิสเตอร์) */
  decode(a: number): [0 | 1, number] | null {
    if (this.bank) {
      const port = (a & 0x10) ? 1 : 0, i = a & 0x0f;
      return a < 0x20 && i <= 10 ? [port, i] : null;
    }
    return a <= 0x15 ? [(a & 1) as 0 | 1, a >> 1] : null;
  }
  private last() { return this.bank ? 0x1a : 0x15; }
  private next(a: number) {
    if (this.seqop) return this.bank ? a : a ^ 1;
    return a >= this.last() ? 0 : a + 1;
  }

  /** ค่าที่อ่านได้ */
  private get(port: 0 | 1, i: number): number {
    const R = this.r[port];
    if (i === IDX.IOCON) return this.iocon;
    if (i === IDX.GPIO) { const p = this.pins(port); return (p ^ (R[IDX.IPOL] & R[IDX.IODIR])) & 0xff; }
    return R[i];
  }
  private set(port: 0 | 1, i: number, v: number) {
    const R = this.r[port];
    if (i === IDX.IOCON) { this.iocon = v & 0xfe; this.onChange?.(); return; }
    if (i === IDX.INTF || i === IDX.INTCAP) return; // อ่านอย่างเดียว
    if (i === IDX.GPIO) i = IDX.OLAT;
    R[i] = v & 0xff;
    if (i === IDX.IODIR) this.dirWritten[port] = true;
    // ทุกการเขียนอาจเปลี่ยนขาออกหรือเงื่อนไข interrupt (GPINTEN/INTCON/DEFVAL/IPOL) — ให้ตัวจำลอง MCU หยุดตรวจขาใหม่ (I²C ฮาร์ดแวร์ไม่มีขอบขาให้หยุด)
    this.onChange?.();
  }

  begin(read: boolean) { this.first = !read; if (read) this.reads++; }
  write(b: number): boolean {
    if (this.first) { this.first = false; this.ptr = b; return true; }
    const d = this.decode(this.ptr);
    if (d) { this.set(d[0], d[1], b); this.writes++; }
    this.ptr = this.next(this.ptr);
    return true;
  }
  read(): number {
    const d = this.decode(this.ptr);
    let v = 0;
    if (d) {
      v = this.get(d[0], d[1]);
      if (d[1] === IDX.GPIO || d[1] === IDX.INTCAP) this.clear(d[0]);
    }
    this.ptr = this.next(this.ptr);
    return v;
  }
  end() {}

  private clear(port: 0 | 1) {
    if (this.r[port][IDX.INTF]) { this.r[port][IDX.INTF] = 0; this.onChange?.(); }
  }

  /** สุ่มอ่านขา: ตรวจ interrupt-on-change (เรียกทุกครั้งที่วงจรเปลี่ยน/เวลาเดิน) */
  sample() {
    for (const port of [0, 1] as const) {
      const R = this.r[port], p = this.pins(port);
      const was = this.sampled ? this.prev[port] : p;
      this.prev[port] = p;
      const en = R[IDX.GPINTEN] & R[IDX.IODIR];
      if (!en || R[IDX.INTF]) continue;
      const cond = ((R[IDX.INTCON] & (p ^ R[IDX.DEFVAL])) | (~R[IDX.INTCON] & (p ^ was))) & en & 0xff;
      if (cond) { R[IDX.INTF] = cond; R[IDX.INTCAP] = p; this.ints++; this.onChange?.(); }
    }
    this.sampled = true;
  }

  /** สถานะ interrupt ของขา INTA/INTB (ก่อนขั้ว) */
  intActive(): [boolean, boolean] {
    const a = this.r[0][IDX.INTF] !== 0, b = this.r[1][IDX.INTF] !== 0;
    return this.mirror ? [a || b, a || b] : [a, b];
  }
  /** ขา INT: H/L/Z */
  intOut(k: 0 | 1): 'H' | 'L' | 'Z' {
    const on = this.intActive()[k];
    if (this.odr) return on ? 'L' : 'Z';
    return on === this.intpol ? 'H' : 'L';
  }
  reg(port: 0 | 1, name: GpxReg) { return name === 'IOCON' ? this.iocon : this.r[port][IDX[name]]; }
}
