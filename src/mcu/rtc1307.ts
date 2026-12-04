/**
 * DS1307 (นาฬิกาเวลาจริง I²C 0x68 + RAM 56 ไบต์) — ระดับรีจิสเตอร์ตามดาต้าชีต DS1307 (Maxim/Analog Devices, 19-5215)
 * - 00h–06h เวลา/วันที่แบบ BCD · บิต 7 ของ 00h = CH (Clock Halt: 1 = ออสซิลเลเตอร์หยุด) · บิต 6 ของ 02h = โหมด 12 ชั่วโมง (บิต 5 = PM)
 * - 07h ควบคุม: OUT (บิต 7), SQWE (บิต 4), RS1:RS0 (1 Hz / 4.096 kHz / 8.192 kHz / 32.768 kHz)
 * - 08h–3Fh RAM 56 ไบต์ · ตัวชี้ที่อยู่เพิ่มอัตโนมัติ เลย 3Fh วนกลับ 00h
 * - อ่าน: บัฟเฟอร์ผู้ใช้ซิงก์กับรีจิสเตอร์ภายในทุก START (อ่านทั้งชุดในธุรกรรมเดียวได้ค่าที่สอดคล้องกัน)
 * - เขียนวินาที = รีเซ็ตตัวหารความถี่ (ส่วนย่อยของวินาทีเริ่มใหม่)
 * - ไฟ: VCC < VPF (1.25 × VBAT ค่าทั่วไป) = ห้ามเข้าถึง (ไม่ตอบ I²C) · VCC < VBAT = ใช้แบต (นาฬิกาเดินต่อถ้า CH = 0)
 *   ค่าเริ่มต้นเมื่อจ่ายไฟครั้งแรก "ไม่ได้กำหนด" ในดาต้าชีต — แอปใช้ CH = 1, 2000-01-01 00:00:00, RAM = 0, ควบคุม = 00h (ระบุในแผง)
 */
import type { I2cTarget } from './i2c-devices';
import { At24c32, DAY_MS, civil } from './i2c-devices';

const bcd = (v: number) => ((Math.floor(v / 10) % 10) << 4) | (v % 10);
const unbcd = (b: number) => ((b >> 4) & 0x0f) * 10 + (b & 0x0f);

/** ความถี่ SQW ตาม RS1:RS0 (ตาราง Squarewave Output Frequency) */
export const DS1307_SQW = [1, 4096, 8192, 32768] as const;
/** VPF = 1.25 × VBAT (ค่าทั่วไป; ช่วง 1.216–1.284 × VBAT) */
export const DS1307_VPF = 1.25;
/** VBAT ต่ำสุดที่ดาต้าชีตรับรอง (2.0 V) — ต่ำกว่านี้แอปถือว่าแบตเลี้ยงนาฬิกาไม่ได้ */
export const DS1307_VBAT_MIN = 2.0;
/**
 * แรงดัน VCC ต่ำสุดที่แอปให้ลอจิกของชิปทำงาน — ดาต้าชีตรับรองเฉพาะ 4.5–5.5 V (ต่ำกว่า 4.5 V เตือนในแผง)
 * ค่า 2.0 V เป็นค่าสมมติของแอป (ไม่มีในดาต้าชีต)
 */
export const DS1307_VCC_LOGIC = 2.0;

export class Ds1307 implements I2cTarget {
  readonly name = 'DS1307';
  /** เวลา (วินาทีแบบปฏิทิน มีส่วนย่อย) ณ เวลาจำลอง ref */
  private base: number;
  private ref: number;
  /** RAM 64 ไบต์: 00h–07h ใช้เฉพาะ 07h (ควบคุม) และบิต CH/12h — เวลาเก็บเป็น base/ref · 08h–3Fh = RAM ผู้ใช้ */
  readonly mem = new Uint8Array(64);
  private ch = false;
  private h12 = false;
  private dayBase = 0;
  private ptr = 0;
  private first = true;
  /** บัฟเฟอร์ผู้ใช้ (00h–06h) ที่ซิงก์ตอน START */
  private buf = new Uint8Array(7);
  private wrote = new Map<number, number>();
  /** มีไฟเลี้ยงออสซิลเลเตอร์ (VCC หรือแบต) */
  private oscPower = true;
  /** เข้าถึงทาง I²C ได้ (VCC ≥ VPF) */
  access = true;
  onBattery = false;
  /** ไฟหายทั้ง VCC และแบต → ข้อมูลหาย (ค่าเริ่มต้นใหม่เมื่อกลับมา) */
  lostPower = 0;
  timeReads = 0; timeWrites = 0; ramWrites = 0; ramReads = 0; nacks = 0;
  onChange?: () => void;

  constructor(private now: () => number, start: number, running = true) {
    this.base = start;
    this.ref = now();
    this.ch = !running;
    if (!running) this.coldStart();
  }

  /** ค่าเมื่อจ่ายไฟครั้งแรก/ข้อมูลหาย (ดาต้าชีต: ไม่ได้กำหนด — ค่าที่แอปเลือก) */
  private coldStart() {
    this.base = Date.UTC(2000, 0, 1) / 1000; this.ref = this.now();
    this.ch = true; this.h12 = false; this.dayBase = 0; this.mem.fill(0);
  }

  get running() { return !this.ch && this.oscPower; }
  get halted() { return this.ch; }
  get control() { return this.mem[7]; }
  get mode12() { return this.h12; }

  /** เวลาปฏิทินปัจจุบัน (วินาที, มีส่วนย่อย) */
  clock(): number { return this.running ? this.base + (this.now() - this.ref) : this.base; }

  /** ตั้งเวลา (แผง) — ไม่เปลี่ยน CH */
  setClock(sec: number) { this.base = sec; this.ref = this.now(); }

  /** แรงดัน VCC และ VBAT (เทียบกราวด์ของชิป) — เรียกทุกครั้งที่วงจรเปลี่ยน */
  setSupply(vcc: number, vbat: number) {
    const onVcc = vcc >= DS1307_VCC_LOGIC && (this.onBattery ? vcc > vbat + 0.2 : vcc >= vbat);
    const osc = onVcc || vbat >= DS1307_VBAT_MIN;
    const wasRunning = this.running;
    if (wasRunning) { this.base = this.clock(); this.ref = this.now(); }
    if (!osc && this.oscPower) this.lostPower++;
    if (osc && !this.oscPower) this.coldStart();
    this.oscPower = osc;
    this.onBattery = !onVcc;
    this.ref = this.now();
    const acc = onVcc && vcc >= DS1307_VPF * vbat;
    if (acc !== this.access || wasRunning !== this.running) { this.access = acc; this.onChange?.(); }
    this.access = acc;
  }

  ackAddr(): boolean { if (!this.access) this.nacks++; return this.access; }

  private dow(days: number) { return ((((days - Date.UTC(2000, 0, 3) / DAY_MS) % 7) + 7 + this.dayBase) % 7) + 1; }

  private timeReg(i: number, c = civil(this.clock())): number {
    switch (i) {
      case 0: return (this.ch ? 0x80 : 0) | bcd(c.s);
      case 1: return bcd(c.mi);
      case 2: {
        if (!this.h12) return bcd(c.h);
        const pm = c.h >= 12, h = c.h % 12 || 12;
        return 0x40 | (pm ? 0x20 : 0) | bcd(h);
      }
      case 3: return this.dow(c.days);
      case 4: return bcd(c.d);
      case 5: return bcd(c.mo);
      default: return bcd(c.y % 100);
    }
  }

  begin(read: boolean) {
    // บัฟเฟอร์ผู้ใช้ซิงก์กับรีจิสเตอร์ภายในทุก START
    const c = civil(this.clock());
    for (let i = 0; i < 7; i++) this.buf[i] = this.timeReg(i, c);
    this.first = !read;
    if (read && this.ptr <= 6) this.timeReads++;
    if (read && this.ptr >= 8) this.ramReads++;
  }

  write(b: number): boolean {
    if (this.first) { this.ptr = b & 0x3f; this.first = false; return true; }
    const i = this.ptr;
    if (i <= 6) this.wrote.set(i, b);
    else if (i === 7) { this.mem[7] = b & 0x93; this.onChange?.(); }
    else { this.mem[i] = b; this.ramWrites++; }
    this.ptr = (i + 1) & 0x3f;
    return true;
  }

  read(): number {
    const i = this.ptr;
    const v = i <= 6 ? this.buf[i] : this.mem[i];
    this.ptr = (i + 1) & 0x3f;
    return v;
  }

  end() {
    if (!this.wrote.size) return;
    const before = this.running;
    const frac = (() => { const c = this.clock(); return c - Math.floor(c); })();
    const cur = [0, 1, 2, 3, 4, 5, 6].map((i) => this.wrote.get(i) ?? this.timeReg(i));
    const s = unbcd(cur[0] & 0x7f), mi = unbcd(cur[1] & 0x7f);
    let h: number;
    if (cur[2] & 0x40) { const hh = unbcd(cur[2] & 0x1f) % 12; h = hh + (cur[2] & 0x20 ? 12 : 0); } else h = unbcd(cur[2] & 0x3f);
    if (this.wrote.has(2)) this.h12 = (cur[2] & 0x40) !== 0;
    // ค่านอกช่วง (เช่น เดือน 13) — ชิปจริงไม่ตรวจ ผลไม่ได้กำหนด: แอปจำกัดให้อยู่ในช่วง
    const d = Math.min(31, Math.max(1, unbcd(cur[4] & 0x3f))), mo = Math.min(12, Math.max(1, unbcd(cur[5] & 0x1f))), y = 2000 + unbcd(cur[6]);
    // เขียนวินาที = รีเซ็ตตัวหารความถี่ · ไม่ได้เขียนวินาที = คงส่วนย่อยเดิม
    const sec = Date.UTC(y, mo - 1, d, h % 24, mi % 60, s % 60) / 1000 + (this.wrote.has(0) ? 0 : frac);
    if (this.wrote.has(0)) this.ch = (cur[0] & 0x80) !== 0;
    this.base = sec; this.ref = this.now();
    if (this.wrote.has(3)) {
      const auto = ((((Math.floor(sec * 1000 / DAY_MS) - Date.UTC(2000, 0, 3) / DAY_MS) % 7) + 7) % 7);
      this.dayBase = (((cur[3] & 7) - 1 - auto) % 7 + 7) % 7;
    }
    this.timeWrites++;
    this.wrote.clear();
    if (before !== this.running) this.onChange?.();
  }

  /* ----- ขา SQW/OUT (open-drain ต้องมีตัวดึงขึ้น) ----- */
  sqwFreq() { return DS1307_SQW[this.mem[7] & 3]; }
  get sqwe() { return (this.mem[7] & 0x10) !== 0; }

  /** ขา SQW/OUT ถูกดึงลงอยู่ไหม — SQWE = 1: คลื่นสี่เหลี่ยม (หยุดเมื่อออสซิลเลเตอร์หยุด) · SQWE = 0: ระดับตามบิต OUT */
  sqwLow(): boolean {
    if (!this.oscPower) return false;
    if (!this.sqwe) return (this.mem[7] & 0x80) === 0;
    if (!this.running) return false;
    const ph = this.clock() * this.sqwFreq();
    return ph - Math.floor(ph) < 0.5;
  }

  /** เวลาจำลองของการเปลี่ยนระดับขา SQW ครั้งถัดไป */
  nextEdge(used: boolean): number {
    if (!used || !this.sqwe || !this.running) return Infinity;
    const f = this.sqwFreq(), ph = this.clock() * f * 2;
    return this.now() + (Math.floor(ph + 1e-9) + 1 - ph) / (f * 2);
  }
}

/** EEPROM AT24C32 บนโมดูล Tiny RTC — ตอบที่อยู่เมื่อ VCC ≥ 2.7 V (ช่วงไฟของรุ่น 2.7–5.5 V) */
export class At24c32Gated extends At24c32 {
  ok = true;
  ackAddr(): boolean { return this.ok; }
}
