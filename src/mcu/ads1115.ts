/**
 * ADS1115 — ADC แบบเดลตา-ซิกมา 16 บิต 4 ขาเข้า I²C (TI SBAS444E) ระดับรีจิสเตอร์
 * อ้างอิง: 8.1.3 Config (8583h), ตัวชี้ P[1:0] (00 ผลแปลง 0000h / 01 config / 10 Lo_thresh 8000h / 11 Hi_thresh 7FFFh),
 *   7.3.7 ตัวเปรียบเทียบดิจิทัล (แบบดั้งเดิม/หน้าต่าง, คิว 1/2/4, แลตช์ล้างเมื่ออ่านผลแปลง, COMP_QUE 11 = ขา ALERT/RDY ลอย),
 *   7.3.8 conversion-ready (Hi_thresh MSB = 1, Lo_thresh MSB = 0: ต่อเนื่อง = พัลส์ ≈ 8 µs ทุกครั้งที่แปลงเสร็จ, ครั้งเดียว = ขาแอกทีฟเมื่อแปลงเสร็จ)
 *   7.5.1.1 ที่อยู่ 0x48–0x4B ตามขา ADDR (GND/VDD/SDA/SCL)
 * ผลแปลง = round(Vin / FSR × 32768) จำกัด −32768…32767 (ค่าเชิงซ้อนสองแบบ)
 * ไม่จำลอง: ความคลาดเคลื่อน ±10 % ของอัตราข้อมูล, สัญญาณรบกวน/ออฟเซ็ต/ความคลาดเคลื่อนของ PGA, อิมพีแดนซ์ขาเข้า (ถือว่าสูงมาก),
 *   การเฉลี่ยของเดลตา-ซิกมาระหว่างช่วงแปลง (แอปสุ่มค่าตอนแปลงเสร็จ), เวลาตื่นจาก power-down, SMBus alert response, เวลา hold ของที่อยู่แบบ SDA
 */
import type { I2cTarget } from './i2c-devices';

export const ADS_FSR = [6.144, 4.096, 2.048, 1.024, 0.512, 0.256, 0.256, 0.256] as const;
export const ADS_DR = [8, 16, 32, 64, 128, 250, 475, 860] as const;
/** คู่ขาเข้าตาม MUX: [บวก, ลบ] (−1 = GND) */
export const ADS_MUX: ReadonlyArray<readonly [number, number]> = [[0, 1], [0, 3], [1, 3], [2, 3], [0, -1], [1, -1], [2, -1], [3, -1]];
const RDY_PULSE = 8e-6;

export class Ads1115 implements I2cTarget {
  readonly name = 'ADS1115';
  regs = [0x0000, 0x8583, 0x8000, 0x7fff];
  private ptr = 0;
  private first = true;
  private wbuf: number[] = [];
  private rhi = true;
  private didReadConv = false;
  /** เวลาที่การแปลงปัจจุบันเสร็จ (Infinity = ว่าง/power-down) */
  private tDone = Infinity;
  private pulseEnd = -1;
  private over = 0;
  private alert = false;
  conversions = 0; reads = 0;
  onChange?: () => void;

  constructor(private volts: (pos: number, neg: number) => number | null, private now: () => number) {}

  get config() { return this.regs[1]; }
  get continuous() { return (this.regs[1] & 0x100) === 0; }
  get busy() { return this.tDone !== Infinity; }
  fsr() { return ADS_FSR[(this.regs[1] >> 9) & 7]; }
  rate() { return ADS_DR[(this.regs[1] >> 5) & 7]; }
  private rdyMode() { return (this.regs[3] & 0x8000) !== 0 && (this.regs[2] & 0x8000) === 0; }
  private s16(v: number) { return (v << 16) >> 16; }

  reset() { this.regs = [0, 0x8583, 0x8000, 0x7fff]; this.tDone = Infinity; this.over = 0; this.alert = false; this.pulseEnd = -1; }

  /** เวลาแปลงเสร็จเปลี่ยน: ให้ตัวจำลอง MCU หยุดรอบปัจจุบันเพื่อคำนวณเวลาเหตุการณ์ถัดไปใหม่ (I²C ฮาร์ดแวร์ไม่มีขอบขาให้หยุด) */
  onSchedule?: () => void;
  private start() { this.tDone = this.now() + 1 / this.rate(); this.regs[1] &= ~0x8000; this.onSchedule?.(); }

  /** เดินการแปลงถึงเวลาปัจจุบัน */
  poll() {
    const t = this.now();
    let guard = 0, done = false;
    while (this.tDone <= t + 1e-12 && guard++ < 100000) {
      done = true;
      const at = this.tDone;
      this.convert();
      this.pulseEnd = at + RDY_PULSE;
      if (this.continuous) this.tDone = at + 1 / this.rate();
      else { this.tDone = Infinity; this.regs[1] |= 0x8000; }
    }
    // ถูกเรียกช้ากว่าเวลาแปลงเสร็จจนพัลส์ RDY จบไปแล้ว: ให้พัลส์เริ่มตอนนี้แทน (ขาเห็นพัลส์ได้ — ไม่ทำพัลส์หาย)
    if (done && this.pulseEnd <= t) this.pulseEnd = t + RDY_PULSE;
    this.notify();
  }
  private lastPin = false;
  /** แจ้งเมื่อระดับขา ALERT/RDY เปลี่ยน */
  private notify() { const p = this.pinLow(); if (p !== this.lastPin) { this.lastPin = p; this.onChange?.(); } }

  private convert() {
    this.conversions++;
    const [p, n] = ADS_MUX[(this.regs[1] >> 12) & 7];
    const v = this.volts(p, n) ?? 0;
    const code = Math.max(-32768, Math.min(32767, Math.round((v / this.fsr()) * 32768)));
    this.regs[0] = code & 0xffff;
    // ตัวเปรียบเทียบดิจิทัล
    const q = this.regs[1] & 3;
    if (q === 3 || this.rdyMode()) return;
    const hi = this.s16(this.regs[3]), lo = this.s16(this.regs[2]);
    const window = (this.regs[1] & 0x10) !== 0, latch = (this.regs[1] & 0x4) !== 0;
    const out = code > hi || (window && code < lo);
    this.over = out ? this.over + 1 : 0;
    const need = [1, 2, 4][q];
    if (this.over >= need) this.alert = true;
    else if (!latch) {
      // ดั้งเดิม: คืนเมื่อต่ำกว่า Lo_thresh · หน้าต่าง: คืนเมื่ออยู่ในหน้าต่าง
      if (window ? !out : code < lo) this.alert = false;
    }
  }

  /** ขา ALERT/RDY (open-drain) ถูกดึงลงอยู่ไหม */
  pinLow(): boolean {
    const c = this.regs[1], q = c & 3;
    if (q === 3) return false;
    const pol = (c & 0x8) !== 0;
    let asserted: boolean;
    if (this.rdyMode()) asserted = this.continuous ? this.now() < this.pulseEnd : !this.busy && this.conversions > 0;
    else asserted = this.alert;
    return pol ? !asserted : asserted;
  }

  /** เวลาของเหตุการณ์ถัดไป (แปลงเสร็จ/พัลส์จบ) — ใช้เมื่อขา ALERT/RDY ต่ออยู่ */
  nextEvent(used: boolean) {
    if (!used) return Infinity;
    const t = this.now();
    return Math.min(this.tDone, this.pulseEnd > t ? this.pulseEnd : Infinity);
  }

  begin(read: boolean) { this.poll(); this.first = !read; this.wbuf = []; this.rhi = true; this.didReadConv = false; if (read) this.reads++; }
  write(b: number): boolean {
    if (this.first) { this.ptr = b & 3; this.first = false; return true; }
    this.wbuf.push(b);
    if (this.wbuf.length === 2) {
      const v = (this.wbuf[0] << 8) | this.wbuf[1];
      this.wbuf = [];
      if (this.ptr === 1) {
        const idle = !this.busy, wasCont = this.continuous;
        this.regs[1] = (this.regs[1] & 0x8000) | (v & 0x7fff);
        if (this.continuous) this.start(); // โหมดต่อเนื่อง: เริ่มรอบแปลงใหม่ด้วยค่าที่ตั้ง
        // OS = 1 เริ่มแปลงครั้งเดียวเมื่ออยู่ใน power-down · จากโหมดต่อเนื่อง + OS = 1: ถือว่าเริ่มแปลงครั้งเดียวใหม่
        //   (ข้อสมมติ — ดาต้าชีตเขียนเฉพาะกรณี power-down; ไลบรารีที่สลับจากต่อเนื่องมาอ่านครั้งเดียวต้องได้ค่าใหม่)
        else if (v & 0x8000 && (idle || wasCont)) this.start();
        else if (wasCont) this.tDone = Infinity; // ต่อเนื่อง → ครั้งเดียว (ไม่สั่ง OS): เข้า power-down
        if (!this.busy) this.regs[1] |= 0x8000;
        this.over = 0;
      } else if (this.ptr >= 2) this.regs[this.ptr] = v;
      this.notify();
    }
    return true;
  }
  read(): number {
    const v = this.regs[this.ptr];
    const b = this.rhi ? v >> 8 : v & 0xff;
    this.rhi = !this.rhi;
    if (this.ptr === 0) this.didReadConv = true;
    return b;
  }
  end() {
    // แลตช์: ล้างเมื่ออ่านผลแปลง (เงื่อนไขยังเกินอยู่ = แอกทีฟอีกครั้งเมื่อแปลงครั้งถัดไป)
    if (this.didReadConv && (this.regs[1] & 0x4)) { this.alert = false; this.over = 0; this.notify(); }
  }

  /** แรงดันจากรีจิสเตอร์ผลแปลง */
  volts16() { return (this.s16(this.regs[0]) / 32768) * this.fsr(); }
}
