/**
 * อุปกรณ์ชุด 8 (รอบ 102): ไอซีขยาย GPIO 16 ขา MCP23017 (PDIP-28, I²C 0x20–0x27) — ชิป: src/mcu/mcp23017.ts
 *
 * ไอซีตัวเปล่า (ไม่ใช่โมดูล): วางคร่อมร่องกลางเบรดบอร์ด · ไม่มีตัวดึงขึ้น SDA/SCL ในตัว · ขา A0–A2 และ RESET ต้องต่อไฟ/กราวด์เอง (ตาราง 2-1)
 * การจัดขา PDIP-28 (ตาราง 2-1): 1–8 GPB0–GPB7 · 9 VDD · 10 VSS · 11 NC · 12 SCL · 13 SDA · 14 NC · 15–17 A0–A2 · 18 RESET · 19 INTB · 20 INTA · 21–28 GPA0–GPA7
 */
import type { Placement } from './types';
import type { NetlistElement } from '../sim/netlist';
import type { I2cDevState, I2cSpec } from '../mcu/i2c-bus';

export interface Mcp23017Part {
  id: string; label: string; kind: 'mcp23017'; placement: Placement;
  params: {
    /** ข้อความบนตัวถัง (รุ่นตัวถัง PDIP: -E/SP) */
    marking: 'MCP23017-E/SP';
  };
}
/** IDDS (standby) ≤ 1 µA · IDD ≤ 1 mA ที่ SCL 1 MHz — ใช้ 1 µA เป็นโหลดคงที่ (กระแสขาออกคิดจากวงจร) */
const I_CHIP = 1e-6;
export const GPX_PINOUT = ['GPB0', 'GPB1', 'GPB2', 'GPB3', 'GPB4', 'GPB5', 'GPB6', 'GPB7', 'VDD', 'VSS', 'NC.11', 'SCL', 'SDA', 'NC.14', 'A0', 'A1', 'A2', 'RESET', 'INTB', 'INTA', 'GPA0', 'GPA1', 'GPA2', 'GPA3', 'GPA4', 'GPA5', 'GPA6', 'GPA7'];
const LBL: Record<string, string> = {
  VDD: 'VDD ไฟเลี้ยง 1.8–5.5 V', VSS: 'VSS กราวด์', 'NC.11': 'NC (ไม่ต่อ — ขา CS ของรุ่น SPI)', 'NC.14': 'NC (ไม่ต่อ — ขา SO ของรุ่น SPI)',
  SCL: 'SCL I²C (ต้องมีตัวดึงขึ้นภายนอก)', SDA: 'SDA I²C (ต้องมีตัวดึงขึ้นภายนอก)', A0: 'A0 บิตที่อยู่ — ต้องต่อ VDD หรือ VSS', A1: 'A1 บิตที่อยู่ — ต้องต่อ VDD หรือ VSS', A2: 'A2 บิตที่อยู่ — ต้องต่อ VDD หรือ VSS',
  RESET: 'RESET (active low) — ต้องต่อ VDD ผ่านตัวต้านทาน/ตรง หรือขา MCU', INTB: 'INTB ขา interrupt พอร์ต B (ค่าเริ่ม push-pull active low)', INTA: 'INTA ขา interrupt พอร์ต A',
};
const lbl = (n: string) => LBL[n] ?? (/GP[AB]7/.test(n) ? `${n} ขาออกเท่านั้น (ดาต้าชีต MCP23017)` : `${n} ขา I/O (ขาออก 25 mA, ดึงขึ้น 100 kΩ ได้)`);
export function mcp23017PinDefs(_p: Mcp23017Part) {
  return GPX_PINOUT.map((name, k) => { const pin = k + 1; return { name, label: `ขา ${pin} ${lbl(name)}`, dx: pin <= 14 ? pin - 1 : 28 - pin, dy: pin <= 14 ? 0 : -3 }; });
}
export function mcp23017Defaults(): Mcp23017Part['params'] { return { marking: 'MCP23017-E/SP' }; }

export const mcp23017Catalog = {
  kind: 'mcp23017', name: 'ไอซีขยาย GPIO 16 ขา MCP23017 (I²C, DIP-28)', nameEn: 'MCP23017 16-bit I/O expander, PDIP-28 (I²C)', labelPrefix: 'U', mount: 'board',
  keywords: ['mcp23017', 'io expander', 'gpio expander', 'port expander', 'ขยายขา', 'ขาไม่พอ', 'i2c gpio', 'adafruit_mcp23x17', 'dip-28', 'interrupt'],
  description: 'ไอซี DIP-28 วางคร่อมร่องกลาง · ขา I/O 16 ขา (พอร์ต A/B) ขาออก/ขาเข้า ดึงขึ้น 100 kΩ กลับขั้ว interrupt-on-change (INTA/INTB) · ที่อยู่ 0x20 + A2 A1 A0 (ต้องต่อขาเอง) · RESET ต้องต่อไฟ · ไม่มีตัวดึงขึ้น I²C ในตัว · GPA7/GPB7 ขาออกเท่านั้น · ไฟ 1.8–5.5 V · Arduino: Adafruit MCP23017 · MicroPython: machine.I2C',
} as const;

type NumFn = (errors: string[], where: string, v: unknown, min: number, max: number) => number;
export function validateMcp23017(p: Record<string, unknown>, where: string, errors: string[], _num: NumFn): void {
  if (p.marking !== 'MCP23017-E/SP') errors.push(`${where}.marking ต้องเป็น "MCP23017-E/SP"`);
}

export interface GpxNetCtx { n: (pin: string) => number; newNode: () => number; el: (e: NetlistElement) => void; i2c: (s: I2cSpec) => void }
export function buildMcp23017Net(part: Mcp23017Part, x: GpxNetCtx): void {
  const id = part.id, G = x.n('VSS'), V = x.n('VDD');
  x.el({ type: 'MOS', id: `${id}#iq`, d: V, g: G, s: G, pol: 1, vth: -1, kp: 2 * I_CHIP, lambda: 0.003 });
  const ports = (p: 'A' | 'B') => Array.from({ length: 8 }, (_, k) => x.n(`GP${p}${k}`));
  x.i2c({ id, dev: 'mcp23017', vcc: V, gnd: G, sda: x.n('SDA'), scl: x.n('SCL'), ad0: -1, addr: 0x20, vMin: 1.8, vMax: 6, rst: x.n('RESET'), gpa: ports('A'), gpb: ports('B'), inta: x.n('INTA'), intb: x.n('INTB'), addrPins: [x.n('A0'), x.n('A1'), x.n('A2')] });
}

export interface GpxMeasureCtx { v: (pin: string) => number; linked: (pin: string) => boolean; el: (id: string) => { current: number } | undefined; i2c: I2cDevState | undefined }
type Diag = { severity: 'info' | 'warn' | 'danger'; partId?: string; message: string };
export function measureMcp23017(part: Mcp23017Part, x: GpxMeasureCtx, diags: Diag[]) {
  const id = part.id, L = part.label, g = x.v('VSS'), vdd = x.v('VDD') - g, s = x.i2c?.sens ?? {};
  const extra: Record<string, number> = { vdd, ...s };
  let isrc = 0, isnk = 0, worst = 0, worstPin = '';
  for (let k = 0; k < 16; k++) {
    const name = `GP${k < 8 ? 'A' : 'B'}${k % 8}`;
    const ih = Math.abs(x.el(`${id}#g${k}h`)?.current ?? 0), il = Math.abs(x.el(`${id}#g${k}l`)?.current ?? 0);
    isrc += ih; isnk += il;
    extra[`v_${name}`] = x.v(name) - g;
    if (Math.max(ih, il) > worst) { worst = Math.max(ih, il); worstPin = name; }
  }
  const iq = Math.abs(x.el(`${id}#iq`)?.current ?? 0);
  const r = { current: iq + isrc, voltage: vdd, power: vdd * iq, overRated: false, extra };
  if (vdd < -0.3) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยงกลับขั้ว — ตรวจขา 9 (VDD) / 10 (VSS)` }); }
  else if (vdd > 5.5 + 0.05) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: VDD ${vdd.toFixed(2)} V เกิน 5.5 V (พิกัดสูงสุดสัมบูรณ์ในดาต้าชีต)` }); }
  else if (x.linked('VDD') && vdd > 0.5 && vdd < 1.8) diags.push({ severity: 'warn', partId: id, message: `${L}: VDD ${vdd.toFixed(2)} V ต่ำกว่า 1.8 V` });
  if (worst > 25e-3) diags.push({ severity: 'warn', partId: id, message: `${L}: ขา ${worstPin} กระแส ${(worst * 1e3).toFixed(1)} mA เกิน 25 mA ต่อขา` });
  if (isrc > 125e-3 || isnk > 150e-3) diags.push({ severity: 'warn', partId: id, message: `${L}: กระแสรวม ${isrc > 125e-3 ? `จ่ายออก ${(isrc * 1e3).toFixed(0)} mA เกิน 125 mA` : `รับเข้า ${(isnk * 1e3).toFixed(0)} mA เกิน 150 mA`} (ขา VDD/VSS)` });
  if (x.linked('VDD') && vdd > 1) {
    const floating = ['A0', 'A1', 'A2', 'RESET'].filter((p) => !x.linked(p));
    if (floating.length) diags.push({ severity: 'warn', partId: id, message: `${L}: ขา ${floating.join(', ')} ลอย — ดาต้าชีตกำหนดให้ต่อ VDD/VSS (แอปถือว่า A = 0, RESET = ไม่รีเซ็ต แต่ชิปจริงอาจทำงานผิดพลาด)` });
    if (!x.linked('SDA') || !x.linked('SCL')) diags.push({ severity: 'info', partId: id, message: `${L}: ยังไม่ได้ต่อ SDA/SCL — ไอซีตัวเปล่าไม่มีตัวดึงขึ้น ต้องใส่ 4.7–10 kΩ ไป VDD` });
  }
  if (s.in7) diags.push({ severity: 'warn', partId: id, message: `${L}: ตั้ง ${s.in7 & 1 ? 'GPA7' : ''}${s.in7 === 3 ? ' และ ' : ''}${s.in7 & 2 ? 'GPB7' : ''} เป็นขาเข้า — ดาต้าชีต MCP23017 กำหนดให้เป็นขาออกเท่านั้น (ค่าที่อ่านในแอปไม่รับรองว่าตรงกับชิปจริง)` });
  if (s.reset) diags.push({ severity: 'info', partId: id, message: `${L}: ขา RESET ต่ำ — ชิปถูกรีเซ็ตค้าง ไม่ตอบ I²C` });
  return r;
}

const b8 = (v: number) => v.toString(2).padStart(8, '0');
export function mcp23017ReadingRows(_part: Mcp23017Part, x: Record<string, number>): Array<[string, string]> {
  const rows: Array<[string, string]> = [['ไฟเลี้ยง VDD', `${x.vdd.toFixed(2)} V`]];
  if (x.iocon === undefined) return rows;
  rows.push(['สถานะ', `${x.reset ? 'รีเซ็ตค้าง (RESET ต่ำ)' : 'ทำงาน'} · ที่อยู่ ${x.addr >= 0 ? `0x${x.addr.toString(16)}` : '—'} · IOCON 0x${x.iocon.toString(16).toUpperCase().padStart(2, '0')}${x.iocon & 0x80 ? ' (BANK 1)' : ''}${x.iocon & 0x40 ? ' · MIRROR' : ''}${x.iocon & 0x20 ? ' · byte mode' : ''}${x.iocon & 4 ? ' · INT open-drain' : x.iocon & 2 ? ' · INT active high' : ''}`]);
  for (const p of ['A', 'B'] as const) {
    rows.push([`พอร์ต ${p} (บิต 7→0)`, `ทิศ ${b8(x[`iodir${p}`])} (1 = เข้า) · ขา ${b8(x[`pins${p}`])} · แลตช์ ${b8(x[`olat${p}`])} · ดึงขึ้น ${b8(x[`gppu${p}`])}`]);
    if (x[`gpinten${p}`]) rows.push([`interrupt ${p}`, `เปิด ${b8(x[`gpinten${p}`])} · INTF ${b8(x[`intf${p}`])} · INTCAP ${b8(x[`intcap${p}`])}`]);
  }
  rows.push(['การสื่อสาร', `เขียน ${x.writes} ไบต์ · อ่าน ${x.reads} ครั้ง · interrupt ${x.ints} ครั้ง`]);
  return rows;
}

export const MCP23017_SUPPORT_NOTE = 'MCP23017: ระดับรีจิสเตอร์ตามดาต้าชีต Microchip DS20001952E — IODIR/IPOL/GPINTEN/DEFVAL/INTCON/IOCON/GPPU/INTF/INTCAP/GPIO/OLAT ทั้งสองพอร์ต, BANK 0/1, SEQOP (byte mode สลับคู่ A/B), MIRROR, ODR, INTPOL, เขียน GPIO = OLAT, IPOL กลับบิตขาเข้า, interrupt-on-change เทียบค่าก่อนหน้า/DEFVAL (INTCAP ค้างจนอ่าน GPIO/INTCAP; แบบ DEFVAL เกิดใหม่ถ้าเงื่อนไขยังอยู่) · ขาในวงจร: ขาออก ≤ 233 Ω/75 Ω (ค่าแย่สุดตาราง 1-1), ดึงขึ้น 100 kΩ, ขาเข้า VIH 0.8 VDD / VIL 0.2 VDD, INTA/INTB push-pull/open-drain, ขา A0–A2 อ่านจากวงจร, RESET active low · ไอซีตัวเปล่า DIP-28 (ไม่มีตัวดึงขึ้น I²C) · การตีความ: ระหว่างมี interrupt ค้างในพอร์ต ไม่จับ INTCAP ซ้ำ, ขา A/RESET ลอยถือว่า 0/ไม่รีเซ็ต (แผงเตือน) · GPA7/GPB7 ตั้งเป็นขาเข้าได้ในแอปแต่เตือน (ดาต้าชีต: ขาออกเท่านั้น) · ไม่จำลอง: เวลาหน่วงขาออก/interrupt, slew ของ SDA (DISSLW), กระแสรั่ว, รุ่น SPI (MCP23S17/HAEN)';
