/**
 * อุปกรณ์ชุด 8 (รอบ 101): โมดูล DAC 12 บิต MCP4725 (I²C 0x60–0x67) — ชิป: src/mcu/mcp4725.ts
 *
 * วงจรโมดูล (ตามคู่มือบอร์ดฝ่าวงจร MCP4725 ของ Adafruit): ดึงขึ้น 10 kΩ ที่ SDA/SCL · ที่อยู่ 0x62 เมื่อขา A0 ปล่อย (มีตัวดึงลง — เอกสารไม่ระบุค่า,
 *   แอปใช้ 10 kΩ) / 0x63 เมื่อ A0 สูง · ชิปรุ่น A0–A3 (A2/A1 ตั้งจากโรงงาน) เลือกได้ในแผง — ค่าเริ่ม A1 (0x62) ตามบอร์ดของ Adafruit
 * การจัดขา: GND VCC SDA SCL A0 VOUT (แบบโมดูลทั่วไป — ไม่ตรงกับผลิตภัณฑ์ใดเฉพาะ)
 */
import type { Placement } from './types';
import type { NetlistElement } from '../sim/netlist';
import type { I2cDevState, I2cSpec } from '../mcu/i2c-bus';

export interface Mcp4725Part {
  id: string; label: string; kind: 'mcp4725'; placement: Placement;
  params: {
    /** รุ่นที่อยู่จากโรงงาน A0–A3 (A2 A1 = 00/01/10/11) → ที่อยู่ 0x60/0x62/0x64/0x66 (+1 เมื่อขา A0 สูง) */
    variant: number;
    /** ตัวดึงลงที่ขา A0 บนโมดูล (Ω, 0 = ไม่มี) — ค่าสมมติ */
    a0PullDown: number;
    /** ค่าใน EEPROM ตอนเริ่มจำลอง (0–4095, โรงงาน 2048) และบิต PD (0–3) — ชิปโหลดเข้า DAC เมื่อจ่ายไฟ */
    eeprom: number;
    eepromPd: number;
  };
}
export const DAC_PULL = 10e3;
/** IDD (รหัส 000h ไม่มีโหลด) typ 210 µA */
const I_CHIP = 210e-6;
const PINS = ['GND', 'VCC', 'SDA', 'SCL', 'A0', 'VOUT'];

export function mcp4725PinDefs(_p: Mcp4725Part) {
  const L: Record<string, string> = {
    GND: 'GND กราวด์', VCC: 'VCC ไฟเลี้ยง 2.7–5.5 V — เป็นแรงดันอ้างอิงของ DAC (VOUT = VCC × รหัส / 4096)', SDA: 'SDA I²C (ดึงขึ้น 10 kΩ ไป VCC)', SCL: 'SCL I²C (ดึงขึ้น 10 kΩ ไป VCC)',
    A0: 'A0 บิตที่อยู่ (ปล่อย = 0 ดึงลงบนโมดูล · ต่อ VCC = 1)', VOUT: 'VOUT แรงดันขาออก 0–VCC (rail-to-rail, จ่ายได้ราว 15 mA เมื่อลัดวงจร)',
  };
  return PINS.map((name, i) => ({ name, label: L[name], dx: i, dy: 0 }));
}
export function mcp4725Defaults(): Mcp4725Part['params'] { return { variant: 1, a0PullDown: 10e3, eeprom: 2048, eepromPd: 0 }; }

export const mcp4725Catalog = {
  kind: 'mcp4725', name: 'โมดูล DAC 12 บิต MCP4725 (I²C)', nameEn: 'MCP4725 12-bit DAC with EEPROM (I²C)', labelPrefix: 'DAC', mount: 'board',
  keywords: ['mcp4725', 'dac', 'digital to analog', '12 bit', '12-bit', 'แปลงดิจิทัลเป็นแอนะล็อก', 'แรงดันขาออก', 'analog output', 'adafruit_mcp4725', 'eeprom'],
  description: 'หัวเข็ม 6 ขา GND VCC SDA SCL A0 VOUT · DAC 12 บิต VOUT = VCC × รหัส / 4096 · EEPROM เก็บค่าตอนจ่ายไฟ (โรงงาน = กลางสเกล) · โหมดปิด 1k/100k/500k · ที่อยู่ 0x62/0x63 (รุ่น A1) · ไฟ 2.7–5.5 V · Arduino: Adafruit MCP4725 · MicroPython: machine.I2C',
} as const;

type NumFn = (errors: string[], where: string, v: unknown, min: number, max: number) => number;
export function validateMcp4725(p: Record<string, unknown>, where: string, errors: string[], num: NumFn): void {
  num(errors, `${where}.variant`, p.variant, 0, 3); num(errors, `${where}.a0PullDown`, p.a0PullDown, 0, 1e7);
  num(errors, `${where}.eeprom`, p.eeprom, 0, 4095); num(errors, `${where}.eepromPd`, p.eepromPd, 0, 3);
  for (const k of ['variant', 'eeprom', 'eepromPd'] as const) if (typeof p[k] === 'number' && !Number.isInteger(p[k])) errors.push(`${where}.${k} ต้องเป็นจำนวนเต็ม`);
}

export interface DacNetCtx { n: (pin: string) => number; newNode: () => number; el: (e: NetlistElement) => void; i2c: (s: I2cSpec) => void }
export function buildMcp4725Net(part: Mcp4725Part, x: DacNetCtx): void {
  const id = part.id, pr = part.params, G = x.n('GND'), V = x.n('VCC');
  const R = (k: string, a: number, b: number, r: number) => x.el({ type: 'R', id: `${id}#${k}`, role: 'module', a, b, R: r });
  R('psda', x.n('SDA'), V, DAC_PULL); R('pscl', x.n('SCL'), V, DAC_PULL);
  if (pr.a0PullDown > 0) R('pa0', x.n('A0'), G, pr.a0PullDown);
  x.el({ type: 'MOS', id: `${id}#iq`, d: V, g: G, s: G, pol: 1, vth: -1, kp: 2 * I_CHIP, lambda: 0.003 });
  x.i2c({ id, dev: 'mcp4725', vcc: V, gnd: G, sda: x.n('SDA'), scl: x.n('SCL'), ad0: -1, addr: 0x60 + 2 * (pr.variant & 3), vMin: 2.0, vMax: 6.5, vout: x.n('VOUT'), a0pin: x.n('A0'), eeprom: pr.eeprom, eepromPd: pr.eepromPd });
}

export interface DacMeasureCtx { v: (pin: string) => number; linked: (pin: string) => boolean; el: (id: string) => { current: number } | undefined; i2c: I2cDevState | undefined }
type Diag = { severity: 'info' | 'warn' | 'danger'; partId?: string; message: string };
export function measureMcp4725(part: Mcp4725Part, x: DacMeasureCtx, diags: Diag[]) {
  const id = part.id, L = part.label, g = x.v('GND'), vdd = x.v('VCC') - g, s = x.i2c?.sens ?? {};
  const iq = Math.abs(x.el(`${id}#iq`)?.current ?? 0), iout = x.el(`${id}#dac`)?.current ?? 0;
  const extra: Record<string, number> = { vdd, vout: x.v('VOUT') - g, iout: Math.abs(iout), ...s };
  const r = { current: iq + Math.abs(iout), voltage: vdd, power: vdd * iq, overRated: false, extra };
  if (vdd < -0.3) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยงกลับขั้ว — ตรวจ VCC/GND` }); }
  else if (vdd > 6.5 + 0.05) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: VCC ${vdd.toFixed(2)} V เกินพิกัดสูงสุดสัมบูรณ์ 6.5 V ของ MCP4725` }); }
  else if (vdd > 5.5 + 0.05) diags.push({ severity: 'warn', partId: id, message: `${L}: VCC ${vdd.toFixed(2)} V เกินช่วงใช้งาน 2.7–5.5 V` });
  else if (x.linked('VCC') && vdd > 0.5 && vdd < 2.7) diags.push({ severity: 'warn', partId: id, message: `${L}: VCC ${vdd.toFixed(2)} V ต่ำกว่า 2.7 V${vdd < 2.0 ? ' และต่ำกว่า VPOR ≈ 2 V — ชิปไม่ทำงาน' : ''}` });
  if (s.pd === 0 && Math.abs(iout) > 14e-3) diags.push({ severity: 'warn', partId: id, message: `${L}: ขา VOUT จ่าย ${(Math.abs(iout) * 1e3).toFixed(1)} mA ใกล้กระแสลัดวงจร (typ 15 mA) — แรงดันขาออกตกจากค่าที่ตั้ง ใช้บัฟเฟอร์/ทรานซิสเตอร์ขับโหลด` });
  return r;
}

const PD = ['ปกติ', 'ปิด — 1 kΩ ลงกราวด์', 'ปิด — 100 kΩ ลงกราวด์', 'ปิด — 500 kΩ ลงกราวด์'];
export function mcp4725ReadingRows(_part: Mcp4725Part, x: Record<string, number>): Array<[string, string]> {
  const rows: Array<[string, string]> = [['ไฟเลี้ยง VCC', `${x.vdd.toFixed(3)} V`], ['VOUT (วงจร)', `${x.vout.toFixed(4)} V${x.iout > 50e-6 ? ` · จ่าย ${(x.iout * 1e3).toFixed(2)} mA` : ''}`]];
  if (x.code === undefined) return rows;
  rows.push(['รีจิสเตอร์ DAC', `${x.code} (0x${x.code.toString(16).toUpperCase().padStart(3, '0')}) → ${x.vset.toFixed(4)} V · ${PD[x.pd]}`]);
  rows.push(['EEPROM', `${x.ee} · ${PD[x.eePd]}${x.busy ? ' · กำลังเขียน (RDY/BSY = 0)' : ''}`]);
  rows.push(['การสื่อสาร', `ที่อยู่ 0x${x.addr.toString(16)} · เขียน ${x.writes} ครั้ง · EEPROM ${x.eeWrites} ครั้ง · อ่าน ${x.reads}${x.ignored ? ` · ละเลยระหว่างเขียน EEPROM ${x.ignored}` : ''}${x.resets ? ` · General Call reset ${x.resets}` : ''}`]);
  return rows;
}

export const MCP4725_SUPPORT_NOTE = 'MCP4725: ระดับคำสั่งตามดาต้าชีต Microchip DS22039D — Fast Mode, Write DAC Register, Write DAC Register + EEPROM (เขียน 25 ms, RDY/BSY = 0 และคำสั่งเขียนถูกละเลยระหว่างนั้น), คำสั่งสงวน, ส่งชุดซ้ำในธุรกรรมเดียว, อ่าน 5 ไบต์ (สถานะ/DAC/EEPROM วนซ้ำ), โหมดปิด 1k/100k/500k, General Call reset (06h) / wake-up (09h), จ่ายไฟใหม่โหลด EEPROM (โรงงาน 800h), ที่อยู่ 1100 A2 A1 A0 ตามรุ่นและขา A0 · ขาออกในวงจร: แหล่งแรงดัน VCC × รหัส / 4096 ความต้านทาน ≈ 1 Ω จำกัดกระแส 15 mA (typ) · โมดูล: ดึงขึ้น 10 kΩ SDA/SCL, A0 ดึงลง 10 kΩ (ค่าสมมติ), IDD 210 µA · การตีความ: บิต POR อ่านได้ 1 เมื่อมีไฟ · ไม่จำลอง: เวลา settling 6 µs/slew 0.55 V/µs (ค่าใหม่มีผลทันที), ความคลาดเคลื่อน INL/DNL/ออฟเซ็ต/เกน (±2 % FSR), ขีดจำกัดการสวิงใกล้ราง, จำนวนรอบเขียน EEPROM · การจัดขาเป็นแบบโมดูลทั่วไป';
