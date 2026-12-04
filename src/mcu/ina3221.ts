/**
 * INA3221 — วัดแรงดัน shunt/บัส 3 ช่องทาง I²C (TI SBOS576C) ระดับรีจิสเตอร์
 * อ้างอิง: ตารางรีจิสเตอร์และค่าเริ่มต้น (8.1/8.2), Mask/Enable (8.2.16), เวลาแปลง/จำนวนเฉลี่ย (ตารางเดียวกับไดรเวอร์ Linux hwmon/ina3221.c),
 *   การเฉลี่ย (7.4.1: out += (ใหม่ − out) / N), ADC (7.3.1: shunt 40 µV, บัส 8 mV, CVRF ตั้งเมื่อแปลงครบทุกช่อง ล้างเมื่อเขียน config หรืออ่าน Mask/Enable)
 *
 * รีจิสเตอร์ 16 บิต ส่งไบต์สูงก่อน ผ่านตัวชี้ (ไม่เพิ่มอัตโนมัติ — แบบเดียวกับ INA219 ในแอป; ดาต้าชีตส่วนที่อ่านได้ไม่ระบุ)
 *   00h config 7127h · 01/03/05h shunt (บิต 15–3 ×40 µV มีเครื่องหมาย) · 02/04/06h บัส (บิต 15–3 ×8 mV) · 07/09/0Bh critical (เทียบทุกครั้งที่แปลง)
 *   08/0A/0Ch warning (เทียบค่าเฉลี่ย) · 0Dh ผลรวม shunt (บิต 15–1) · 0Eh ขีดผลรวม · 0Fh Mask/Enable 0002h · 10h/11h ขีด PV 2710h/2328h (10 V/9 V)
 *   FEh 5449h · FFh 3220h
 * ไม่จำลอง: ขา/ธง TC (timing control — TCF คงค่าเริ่ม 1, ขา TC ไม่ดึงลง), ความคลาดเคลื่อน/สัญญาณรบกวนของ ADC, เวลา 40 µs ฟื้นจาก power-down,
 *   timeout 28 ms ของ I²C, SMBus alert response, ความหมายของบิต PVF แอปตีความว่า 1 = ขา PV สูง (ไฟถูกต้อง)
 */
import type { I2cTarget } from './i2c-devices';

/** เวลาแปลงตามรหัส VBUSCT/VSHCT 0–7 (s) */
export const INA3221_CT = [140e-6, 204e-6, 332e-6, 588e-6, 1.1e-3, 2.116e-3, 4.156e-3, 8.244e-3] as const;
/** จำนวนตัวอย่างเฉลี่ยตามรหัส AVG 0–7 */
export const INA3221_AVG = [1, 4, 16, 64, 128, 256, 512, 1024] as const;
export const INA3221_DEFAULTS: Record<number, number> = { 0x00: 0x7127, 0x07: 0x7ff8, 0x08: 0x7ff8, 0x09: 0x7ff8, 0x0a: 0x7ff8, 0x0b: 0x7ff8, 0x0c: 0x7ff8, 0x0e: 0x7ffe, 0x0f: 0x0002, 0x10: 0x2710, 0x11: 0x2328 };
/** บิตที่เขียนได้ของแต่ละรีจิสเตอร์ */
const WMASK: Record<number, number> = { 0x07: 0xfff8, 0x08: 0xfff8, 0x09: 0xfff8, 0x0a: 0xfff8, 0x0b: 0xfff8, 0x0c: 0xfff8, 0x0e: 0xfffe, 0x0f: 0x7c00, 0x10: 0x7ff8, 0x11: 0x7ff8 };

const s13 = (r: number) => ((r << 16) >> 16) >> 3;
const s15 = (r: number) => ((r << 16) >> 16) >> 1;

export class Ina3221 implements I2cTarget {
  readonly name = 'INA3221';
  readonly regs = new Uint16Array(0x12);
  private ptr = 0;
  private first = true;
  private wbuf: number[] = [];
  private rhi = true;
  /** ค่าเฉลี่ยภายใน (หน่วย LSB ทศนิยม) ของ shunt/บัส แต่ละช่อง */
  private accS = [0, 0, 0];
  private accB = [0, 0, 0];
  /** การแปลงครั้งถัดไป: ลำดับขั้น (ช่อง × 2 + 0 shunt/1 บัส) และเวลาที่ขั้นนั้นเสร็จ */
  private step = 0;
  private tNext = 0;
  private oneShotDone = false;
  /** สถานะขาเตือน (open-drain: true = ดึงลง) */
  critPin = false; warnPin = false; pvValid = false;
  private critNow = [false, false, false]; private sumNow = false; private warnNow = [false, false, false];
  conversions = 0; cycles = 0; reads = 0;
  onChange?: () => void;

  constructor(private volts: (ch: number) => { shunt: number; bus: number } | null, private now: () => number) { this.reset(); }

  reset() {
    this.regs.fill(0);
    for (const [k, v] of Object.entries(INA3221_DEFAULTS)) this.regs[Number(k)] = v;
    this.accS = [0, 0, 0]; this.accB = [0, 0, 0];
    this.critNow = [false, false, false]; this.warnNow = [false, false, false]; this.sumNow = false;
    this.pvValid = false;
    this.restart();
    this.updatePins();
  }

  get config() { return this.regs[0]; }
  get mode() { return this.regs[0] & 7; }
  private enabled(ch: number) { return (this.regs[0] >> (14 - ch)) & 1; }
  private sequence(): number[] {
    const m = this.mode, out: number[] = [];
    if ((m & 3) === 0) return out;
    for (let ch = 0; ch < 3; ch++) if (this.enabled(ch)) { if (m & 1) out.push(ch * 2); if (m & 2) out.push(ch * 2 + 1); }
    return out;
  }
  private stepTime(kind: number) { const c = this.regs[0]; return INA3221_CT[kind ? (c >> 6) & 7 : (c >> 3) & 7]; }
  /** เวลาหนึ่งรอบ (ทุกช่องที่เปิด) — สูตรเดียวกับไดรเวอร์ Linux: ช่อง × (เวลาบัส + เวลา shunt) */
  cycleTime() { return this.sequence().reduce((a, k) => a + this.stepTime(k & 1), 0); }

  private restart() { this.step = 0; this.oneShotDone = false; const seq = this.sequence(); this.tNext = seq.length ? this.now() + this.stepTime(seq[0] & 1) : Infinity; }

  /** เดินการแปลงจนถึงเวลาปัจจุบัน */
  poll() {
    const t = this.now();
    let guard = 0;
    while (this.tNext <= t + 1e-12 && guard++ < 100000) {
      const seq = this.sequence();
      if (!seq.length || this.oneShotDone) { this.tNext = Infinity; break; }
      const k = seq[this.step % seq.length];
      this.convert(k >> 1, k & 1);
      this.step++;
      if (this.step % seq.length === 0) this.endCycle();
      if (this.oneShotDone) { this.tNext = Infinity; break; }
      this.tNext += this.stepTime(seq[this.step % seq.length] & 1);
    }
  }

  private convert(ch: number, bus: number) {
    this.conversions++;
    const v = this.volts(ch) ?? { shunt: 0, bus: 0 };
    const n = INA3221_AVG[(this.regs[0] >> 9) & 7];
    if (!bus) {
      const raw = Math.max(-4096, Math.min(4095, Math.round(v.shunt / 40e-6)));
      // critical: เทียบทุกครั้งที่แปลง (ไม่ใช่ค่าเฉลี่ย)
      this.critNow[ch] = raw > s13(this.regs[0x07 + ch * 2]);
      if (this.critNow[ch]) this.regs[0x0f] |= 1 << (9 - ch);
      this.accS[ch] += (raw - this.accS[ch]) / n;
      const avg = Math.max(-4096, Math.min(4095, Math.round(this.accS[ch])));
      this.regs[0x01 + ch * 2] = (avg << 3) & 0xffff;
      this.warnNow[ch] = avg > s13(this.regs[0x08 + ch * 2]);
      if (this.warnNow[ch]) this.regs[0x0f] |= 1 << (5 - ch);
      // ผลรวม shunt ของช่องที่เลือก (SCC1–3 = บิต 14–12) เทียบขีด 0Eh
      let sum = 0;
      for (let c = 0; c < 3; c++) if ((this.regs[0x0f] >> (14 - c)) & 1) sum += s13(this.regs[0x01 + c * 2]);
      sum = Math.max(-16384, Math.min(16383, sum));
      this.regs[0x0d] = (sum << 1) & 0xffff;
      this.sumNow = ((this.regs[0x0f] >> 12) & 7) !== 0 && sum > s15(this.regs[0x0e]);
      if (this.sumNow) this.regs[0x0f] |= 1 << 6;
    } else {
      const raw = Math.max(-4096, Math.min(4095, Math.round(v.bus / 8e-3)));
      this.accB[ch] += (raw - this.accB[ch]) / n;
      this.regs[0x02 + ch * 2] = (Math.max(-4096, Math.min(4095, Math.round(this.accB[ch]))) << 3) & 0xffff;
    }
    this.updatePins();
  }

  private endCycle() {
    this.cycles++;
    this.regs[0x0f] |= 1; // CVRF
    // Power-valid: ทุกช่องที่วัดบัสเกินขีดบน → ถูกต้อง · ช่องใดต่ำกว่าขีดล่าง → ไม่ถูกต้อง (ระหว่างขีดคงสถานะเดิม)
    if (this.mode & 2) {
      const bus = [0, 1, 2].filter((c) => this.enabled(c)).map((c) => s13(this.regs[0x02 + c * 2]));
      if (bus.length) {
        if (bus.every((b) => b > s13(this.regs[0x10]))) this.pvValid = true;
        else if (bus.some((b) => b < s13(this.regs[0x11]))) this.pvValid = false;
      }
    }
    if (!(this.mode & 4)) this.oneShotDone = true; // single-shot: แปลงหนึ่งรอบแล้วหยุด
    this.updatePins();
  }

  private updatePins() {
    const me = this.regs[0x0f];
    const cLatch = (me >> 10) & 1, wLatch = (me >> 11) & 1;
    const crit = cLatch ? (me & 0x03c0) !== 0 : this.critNow.some(Boolean) || this.sumNow;
    const warn = wLatch ? (me & 0x0038) !== 0 : this.warnNow.some(Boolean);
    this.regs[0x0f] = (this.regs[0x0f] & ~4) | (this.pvValid ? 4 : 0);
    if (crit !== this.critPin || warn !== this.warnPin || this.pvPinLow !== !this.pvValid) {
      this.critPin = crit; this.warnPin = warn; this.pvPinLow = !this.pvValid;
      this.onChange?.();
    }
  }
  pvPinLow = true;

  /** เวลาจำลองของการแปลงครั้งถัดไป (ใช้หยุด CPU เมื่อมีขาเตือนต่อใช้งาน) */
  nextEvent(used: boolean) { return used ? this.tNext : Infinity; }

  private didRead = false;
  begin(read: boolean) { this.poll(); this.first = !read; this.wbuf = []; this.rhi = true; this.didRead = false; if (read) this.reads++; }
  write(b: number): boolean {
    if (this.first) { this.ptr = b; this.first = false; return true; }
    this.wbuf.push(b);
    if (this.wbuf.length === 2) {
      const v = (this.wbuf[0] << 8) | this.wbuf[1];
      this.wbuf = [];
      const p = this.ptr;
      if (p === 0) {
        if (v & 0x8000) { this.reset(); return true; }
        this.regs[0] = v;
        if ((v & 3) !== 0) this.regs[0x0f] &= ~1; // เขียน config (ไม่ใช่ power-down) ล้าง CVRF
        this.restart();
      } else if (WMASK[p] !== undefined) {
        this.regs[p] = (this.regs[p] & ~WMASK[p]) | (v & WMASK[p]);
        this.updatePins();
      }
    }
    return true;
  }
  read(): number {
    const p = this.ptr;
    const v = p === 0xfe ? 0x5449 : p === 0xff ? 0x3220 : p < 0x12 ? this.regs[p] : 0;
    const b = this.rhi ? v >> 8 : v & 0xff;
    this.rhi = !this.rhi;
    this.didRead = true;
    return b;
  }
  end() {
    // อ่าน Mask/Enable: ล้าง CF1–3, SF, WF1–3, CVRF (PVF/TCF ไม่ล้าง)
    if (this.ptr === 0x0f && this.didRead) { this.regs[0x0f] &= ~0x03f9; this.updatePins(); }
  }

  /** ค่าที่แผงใช้ */
  shuntV(ch: number) { return s13(this.regs[0x01 + ch * 2]) * 40e-6; }
  busV(ch: number) { return s13(this.regs[0x02 + ch * 2]) * 8e-3; }
}
