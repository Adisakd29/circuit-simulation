/**
 * PCF8574 / PCF8574A — ตัวขยาย I/O 8 บิตแบบ quasi-bidirectional I²C (TI SCPS068 / SCPS069)
 * อ้างอิง: ที่อยู่ 0100 A2 A1 A0 (PCF8574, 0x20–0x27) · 0111 A2 A1 A0 (PCF8574A, 0x38–0x3F) — 7.3.2
 *   จ่ายไฟแล้วขา I/O สูง (มีเฉพาะแหล่งกระแสไป VCC) — ส่วนที่ 3 · เขียน 0 = ขับต่ำ, 1 = แหล่งกระแสอ่อนไป VCC (รูป 7-2: 100 µA)
 *   เขียน: ไบต์ข้อมูลไบต์แรกออกขา ไบต์ถัดไปในธุรกรรมเดียวกันถูกละเลย (7.3.1 ของ TI — ผู้ผลิตอื่นอาจต่างกัน)
 *   อ่าน: ได้ระดับที่ขา · INT open-drain ต่ำเมื่อขาที่เป็นขาเข้าเปลี่ยน และหายเมื่อขากลับค่าเดิม หรือเมื่ออ่าน/เขียนพอร์ต (7.1)
 * การตีความ: "ค่าเดิม" ของขาเข้า = ค่าที่อ่านครั้งล่าสุด หรือค่าที่เขียน (1) ครั้งล่าสุด — เปลี่ยนขาออกเป็นขาเข้าขณะขาถูกดึงต่ำจึงเกิด interrupt
 *   (ตรงกับหมายเหตุ "false interrupt" ในดาต้าชีตของผู้ผลิตอื่น) · ไม่จำลองพัลส์ดึงขึ้นแรง (IOHT ≈ 1 mA) ช่วง ACK หลังเขียน 1
 */
import type { I2cTarget } from './i2c-devices';

export class Pcf8574 implements I2cTarget {
  readonly name = 'PCF8574';
  latch = 0xff;
  /** ค่าอ้างอิงของ interrupt (ขาเข้า) */
  private ref = 0xff;
  private n = 0;
  writes = 0; reads = 0; ignored = 0;
  onChange?: () => void;

  constructor(private pins: () => number) {}

  reset() { this.latch = 0xff; this.ref = 0xff; this.onChange?.(); }

  begin(read: boolean) { this.n = 0; if (read) this.reads++; }
  write(b: number): boolean {
    if (this.n++ > 0) { this.ignored++; return true; }
    this.latch = b & 0xff;
    this.ref = this.latch;
    this.writes++;
    this.onChange?.();
    return true;
  }
  read(): number {
    const p = this.pins();
    this.ref = p;
    this.onChange?.();
    return p;
  }
  end() {}

  /** INT ต่ำอยู่ไหม */
  intActive(): boolean { return ((this.pins() ^ this.ref) & this.latch) !== 0; }
}
