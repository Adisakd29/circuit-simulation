/**
 * MCP4725 — DAC 12 บิต + EEPROM I²C (Microchip DS22039D) ระดับคำสั่ง
 * อ้างอิง: ที่อยู่ 1100 A2 A1 A0 (A2/A1 ตั้งจากโรงงานตามรุ่น A0–A3, A0 = ขา) ·
 *   Fast Mode (รูป 6-1): ไบต์ 0 0 PD1 PD0 D11–D8 แล้ว D7–D0 · Write DAC Register / + EEPROM (รูป 6-2): C2 C1 C0 = 010 / 011, ไบต์ C2 C1 C0 X X PD1 PD0 X แล้ว D11–D4, D3–D0 xxxx
 *   คำสั่ง 1xx สงวน (ไม่ทำอะไร) · ส่งชุดซ้ำในธุรกรรมเดียวได้ · ชุดที่ไม่ครบเมื่อ STOP ถูกทิ้ง
 *   อ่าน (รูป 6-3): สถานะ RDY/BSY POR X X X PD1 PD0 X · DAC D11–D4, D3–D0 xxxx · EEPROM X PD1 PD0 X D11–D8, D7–D0 (วนซ้ำ)
 *   PD1:PD0 = 01/10/11 → VOUT ต่อกราวด์ผ่าน 1 kΩ / 100 kΩ / 500 kΩ · เขียน EEPROM 25 ms (typ) ระหว่างนั้น RDY/BSY = 0 และคำสั่งเขียนถูกละเลย
 *   General Call: 06h = รีเซ็ตแบบ POR (โหลด EEPROM เข้า DAC) · 09h = ปลุก (บิต PD ของ DAC = 00) · ค่าโรงงาน EEPROM = 800h, PD 00
 * การตีความ: บิต POR อ่านได้ 1 เมื่อชิปมีไฟ (ดาต้าชีตไม่นิยามความหมายในส่วนที่อ่านได้) · ค่าใหม่มีผลทันทีที่ไบต์สุดท้ายของชุด (ไม่จำลอง settling 6 µs / slew 0.55 V/µs)
 */
import type { I2cTarget } from './i2c-devices';

export const MCP_EE_WRITE = 25e-3;
export const MCP_PD_R = [0, 1e3, 100e3, 500e3] as const;

export class Mcp4725 implements I2cTarget {
  readonly name = 'MCP4725';
  code = 0x800; pd = 0;
  ee = 0x800; eePd = 0;
  private eeBusyUntil = -Infinity;
  private eePending: [number, number] | null = null;
  private grp: number[] = [];
  private rIdx = 0;
  writes = 0; eeWrites = 0; reads = 0; ignored = 0; resets = 0;
  onChange?: () => void;

  constructor(private now: () => number, eeprom: number, eepromPd: number) {
    this.ee = eeprom & 0xfff; this.eePd = eepromPd & 3;
    this.por();
  }

  /** รีเซ็ตเมื่อจ่ายไฟ / General Call reset: โหลด EEPROM เข้า DAC */
  por() { this.poll(); this.code = this.ee; this.pd = this.eePd; this.grp = []; this.onChange?.(); }

  get busy() { return this.now() < this.eeBusyUntil; }
  /** เขียน EEPROM ที่ค้างอยู่เมื่อครบเวลา */
  poll() { if (this.eePending && !this.busy) { [this.ee, this.eePd] = this.eePending; this.eePending = null; } }

  status() { return (this.busy ? 0 : 0x80) | 0x40 | (this.pd << 1); }

  begin(read: boolean) { this.poll(); this.grp = []; this.rIdx = 0; if (read) this.reads++; }

  write(b: number): boolean {
    this.grp.push(b);
    const c = this.grp[0];
    const fast = (c & 0xc0) === 0;
    if (fast && this.grp.length === 2) this.apply(() => { this.pd = (c >> 4) & 3; this.code = ((c & 0x0f) << 8) | b; });
    else if (!fast && this.grp.length === 3) {
      const cmd = (c >> 5) & 7, pd = (c >> 1) & 3, v = (this.grp[1] << 4) | (b >> 4);
      if (cmd === 2 || cmd === 3) this.apply(() => {
        this.pd = pd; this.code = v;
        if (cmd === 3) { this.eePending = [v, pd]; this.eeBusyUntil = this.now() + MCP_EE_WRITE; this.eeWrites++; }
      });
      else this.grp = []; // 1xx สงวน
    }
    return true;
  }
  private apply(f: () => void) {
    this.grp = [];
    if (this.busy) { this.ignored++; return; } // ระหว่างเขียน EEPROM คำสั่งเขียนถูกละเลย
    this.writes++;
    f();
    this.onChange?.();
  }

  read(): number {
    this.poll();
    const k = this.rIdx++ % 5;
    if (k === 0) return this.status();
    if (k === 1) return this.code >> 4;
    if (k === 2) return (this.code & 0xf) << 4;
    if (k === 3) return (this.eePd << 5) | (this.ee >> 8);
    return this.ee & 0xff;
  }
  end() { this.grp = []; }

  /** General Call: 06h รีเซ็ต · 09h ปลุก */
  generalCall(b: number): boolean {
    if (b === 0x06) { this.resets++; this.por(); return true; }
    if (b === 0x09) { this.pd = 0; this.onChange?.(); return true; }
    return false;
  }
}

/** ผู้รับ General Call 00h ของ MCP4725 */
export class McpGeneralCall implements I2cTarget {
  readonly name = 'MCP4725 GC';
  private n = 0;
  constructor(private chip: Mcp4725) {}
  ackAddr(read: boolean) { return !read; }
  begin() { this.n = 0; }
  write(b: number) { this.n++; return this.n === 1 ? this.chip.generalCall(b) : false; }
  read() { return 0xff; }
  end() { this.n = 0; }
}
