/**
 * TCA9548A — สวิตช์ I²C 1 → 8 ช่องพร้อม RESET (TI SCPS207H)
 * อ้างอิง: 7.5.2 ที่อยู่ 1110 A2 A1 A0 (0x70–0x77) · 7.5.4 รีจิสเตอร์ควบคุม 1 ไบต์ บิต n = เปิดช่อง n (เปิดหลายช่องพร้อมกันได้) อ่านกลับได้
 *   ค่าเริ่ม/รีเซ็ต 00h (ปิดทุกช่อง) · ช่องที่เลือกใหม่มีผลหลัง STOP · ส่งหลายไบต์ ไบต์สุดท้ายเป็นค่าในรีจิสเตอร์ (7.5.3)
 *   7.5.5 RESET active low (ต้องมีตัวดึงขึ้นไป VCC) รีเซ็ตรีจิสเตอร์และปิดทุกช่อง
 */
import type { I2cTarget } from './i2c-devices';

export class Tca9548a implements I2cTarget {
  readonly name = 'TCA9548A';
  /** ช่องที่เปิดอยู่ (มีผลกับธุรกรรมถัดไป) */
  reg = 0;
  private pending: number | null = null;
  writes = 0; reads = 0;
  onChange?: () => void;

  reset() { this.reg = 0; this.pending = null; this.onChange?.(); }
  begin(_read: boolean) { this.pending = null; if (_read) this.reads++; }
  write(b: number): boolean { this.pending = b & 0xff; this.writes++; return true; }
  read(): number { return this.reg; }
  /** STOP (หรือ START ซ้ำ): ใช้ไบต์สุดท้ายที่ได้รับ */
  end() {
    if (this.pending !== null) { const ch = this.pending !== this.reg; this.reg = this.pending; this.pending = null; if (ch) this.onChange?.(); }
  }
}
