/**
 * อุปกรณ์ชุด 8 (รอบ 98): โมดูลวัดกระแส/แรงดัน 3 ช่อง INA3221 (I²C 0x40/0x41) — ชิป: src/mcu/ina3221.ts
 *
 * วงจรโมดูล (ตามคู่มือบอร์ดฝ่าวงจร INA3221 ที่มีเอกสารเผยแพร่ — ดูรายงาน §98):
 *  - shunt 0.05 Ω 1 % ต่อช่อง ระหว่าง VINx+ กับ VINx− (วัด ±163.8 mV → ±3.2 A, ความละเอียด 0.8 mA ต่อ 40 µV)
 *  - ดึงขึ้น 10 kΩ ที่ SDA/SCL ไป VCC · ขา VALID ดึงขึ้นไปขา VPU (ค่าตัวต้านทานไม่ระบุในเอกสาร — แอปใช้ 10 kΩ)
 *  - ที่อยู่ 0x40 (A0 → GND) · บัดกรีจัมเปอร์ = 0x41 (A0 → VS)
 *  - ขา WRN / CRI / TC เป็น open-drain — เอกสารไม่ระบุตัวดึงขึ้นบนแผ่น แอปไม่ใส่ (ใช้ Pin.PULL_UP / INPUT_PULLUP หรือต่อตัวต้านทานเอง)
 * การจัดขา: แอปจัดเป็นหัวเข็มแถวเดียว 15 ขา (โมดูลจริงแยกขั้วต่อ VIN กับหัวเข็มสัญญาณ) — ตำแหน่งขาไม่ตรงกับผลิตภัณฑ์ใดเฉพาะ
 */
import type { Placement } from './types';
import type { NetlistElement } from '../sim/netlist';
import type { I2cDevState, I2cSpec } from '../mcu/i2c-bus';

export interface Ina3221Part {
  id: string; label: string; kind: 'ina3221'; placement: Placement;
  params: {
    /** ที่อยู่ I²C: 0x40 (ค่าเริ่ม) หรือ 0x41 (บัดกรีจัมเปอร์) */
    addr: number;
    /** ความต้านทาน shunt ต่อช่อง (Ω) */
    shunt: number;
  };
}

/** กระแสชิปขณะแปลงต่อเนื่อง — ค่าประมาณ 350 µA (ไม่ได้ตรวจกับตารางคุณสมบัติไฟฟ้าในดาต้าชีตรอบนี้) */
const I_CHIP = 350e-6;
export const INA3221_PULL = 10e3, INA3221_VPU_PULL = 10e3;
const CH_PINS = ['VIN1+', 'VIN1-', 'VIN2+', 'VIN2-', 'VIN3+', 'VIN3-'];

interface PinDef { name: string; label: string; dx: number; dy: number }
export function ina3221PinDefs(_p: Ina3221Part): PinDef[] {
  const L: Record<string, string> = {
    'VIN1+': 'VIN1+ ช่อง 1 ด้านแหล่งจ่าย (ผ่าน shunt ไป VIN1−)', 'VIN1-': 'VIN1− ช่อง 1 ด้านโหลด — แรงดันบัสวัดที่ขานี้เทียบ GND (0–26 V)',
    'VIN2+': 'VIN2+ ช่อง 2 ด้านแหล่งจ่าย', 'VIN2-': 'VIN2− ช่อง 2 ด้านโหลด (แรงดันบัส)',
    'VIN3+': 'VIN3+ ช่อง 3 ด้านแหล่งจ่าย', 'VIN3-': 'VIN3− ช่อง 3 ด้านโหลด (แรงดันบัส)',
    VCC: 'VCC ไฟเลี้ยงชิป 2.7–5.5 V', GND: 'GND กราวด์ร่วม (ทั้งไฟเลี้ยงและแรงดันบัสทุกช่อง)',
    SCL: 'SCL I²C (ดึงขึ้น 10 kΩ ไป VCC)', SDA: 'SDA I²C — 0x40 (บัดกรีจัมเปอร์ = 0x41) (ดึงขึ้น 10 kΩ ไป VCC)',
    VPU: 'VPU แรงดันสำหรับตัวดึงขึ้นของขา VALID — ต่อกับไฟลอจิกของบอร์ด', VALID: 'VALID (PV) open-drain ดึงขึ้นไป VPU บนโมดูล — สูงเมื่อแรงดันบัสทุกช่องอยู่ในช่วง Power-Valid',
    WRN: 'WRN (Warning) open-drain ต่ำเมื่อค่าเฉลี่ย shunt เกินขีดเตือน — ไม่มีตัวดึงขึ้นบนโมดูล', CRI: 'CRI (Critical) open-drain ต่ำเมื่อการแปลง shunt ครั้งใดเกินขีดวิกฤต — ไม่มีตัวดึงขึ้นบนโมดูล',
    TC: 'TC (Timing Control) open-drain — แอปไม่จำลอง (ขาปล่อยลอยเสมอ)',
  };
  return [...CH_PINS, 'VCC', 'GND', 'SCL', 'SDA', 'VPU', 'VALID', 'WRN', 'CRI', 'TC'].map((name, i) => ({ name, label: L[name], dx: i, dy: 0 }));
}
export function ina3221Defaults(): Ina3221Part['params'] { return { addr: 0x40, shunt: 0.05 }; }

export const ina3221Catalog = {
  kind: 'ina3221', name: 'โมดูลวัดกระแส/แรงดัน 3 ช่อง INA3221 (I²C)', nameEn: 'INA3221 triple-channel shunt/bus voltage monitor (I²C)', labelPrefix: 'PM', mount: 'board',
  keywords: ['ina3221', 'current', 'power', 'monitor', 'shunt', 'กระแส', 'แรงดัน', 'วัดกระแส', '3 ช่อง', 'triple', 'adafruit_ina3221'],
  description: 'หัวเข็มแถวเดียว 15 ขา (จัดโดยแอป): VIN1± VIN2± VIN3± VCC GND SCL SDA VPU VALID WRN CRI TC · shunt 0.05 Ω ต่อช่อง (±163.8 mV → ±3.2 A) · แรงดันบัส 0–26 V ความละเอียด 8 mV · ที่อยู่ 0x40/0x41 · ขาเตือน Critical/Warning/Power-Valid แบบ open-drain · Arduino: Adafruit_INA3221 · MicroPython: machine.I2C',
} as const;

type NumFn = (errors: string[], where: string, v: unknown, min: number, max: number) => number;
export function validateIna3221(p: Record<string, unknown>, where: string, errors: string[], num: NumFn): void {
  if (p.addr !== 0x40 && p.addr !== 0x41) errors.push(`${where}.addr ต้องเป็น 0x40 หรือ 0x41`);
  num(errors, `${where}.shunt`, p.shunt, 0.001, 10);
}

export interface InaNetCtx { n: (pin: string) => number; newNode: () => number; el: (e: NetlistElement) => void; i2c: (s: I2cSpec) => void }
export function buildIna3221Net(part: Ina3221Part, x: InaNetCtx): void {
  const id = part.id, G = x.n('GND'), VCC = x.n('VCC');
  const R = (k: string, a: number, b: number, r: number) => x.el({ type: 'R', id: `${id}#${k}`, role: 'module', a, b, R: r });
  for (let c = 1; c <= 3; c++) R(`sh${c}`, x.n(`VIN${c}+`), x.n(`VIN${c}-`), part.params.shunt);
  R('psda', x.n('SDA'), VCC, INA3221_PULL); R('pscl', x.n('SCL'), VCC, INA3221_PULL); R('ppv', x.n('VALID'), x.n('VPU'), INA3221_VPU_PULL);
  x.el({ type: 'MOS', id: `${id}#iq`, d: VCC, g: G, s: G, pol: 1, vth: -1, kp: 2 * I_CHIP, lambda: 0.003 });
  x.i2c({ id, dev: 'ina3221', vcc: VCC, gnd: G, sda: x.n('SDA'), scl: x.n('SCL'), ad0: -1, addr: part.params.addr, vMin: 2.7, vMax: 6, vins: CH_PINS.map((p) => x.n(p)), crit: x.n('CRI'), warn: x.n('WRN'), pv: x.n('VALID') });
}

export interface InaMeasureCtx { v: (pin: string) => number; linked: (pin: string) => boolean; el: (id: string) => { current: number } | undefined; i2c: I2cDevState | undefined }
type Diag = { severity: 'info' | 'warn' | 'danger'; partId?: string; message: string };
export function measureIna3221(part: Ina3221Part, x: InaMeasureCtx, diags: Diag[]) {
  const id = part.id, L = part.label, g = x.v('GND'), vcc = x.v('VCC') - g, s = x.i2c?.sens ?? {};
  const iq = Math.abs(x.el(`${id}#iq`)?.current ?? 0);
  const extra: Record<string, number> = { vcc, ...s };
  for (let c = 1; c <= 3; c++) {
    const vp = x.v(`VIN${c}+`) - g, vm = x.v(`VIN${c}-`) - g, i = (vp - vm) / part.params.shunt;
    extra[`vin${c}`] = vm; extra[`i${c}`] = i; extra[`vsh${c}`] = vp - vm;
    if (!x.linked(`VIN${c}+`) && !x.linked(`VIN${c}-`)) continue;
    if (Math.max(vp, vm) > 26 + 0.05) diags.push({ severity: 'danger', partId: id, message: `${L}: ช่อง ${c} แรงดันขา VIN ${Math.max(vp, vm).toFixed(1)} V เกิน 26 V ที่ INA3221 รับได้` });
    else if (Math.min(vp, vm) < -0.3) diags.push({ severity: 'danger', partId: id, message: `${L}: ช่อง ${c} แรงดันขา VIN ติดลบ ${Math.min(vp, vm).toFixed(2)} V เทียบ GND — INA3221 วัดได้ 0–26 V` });
    if (Math.abs(vp - vm) > 163.8e-3) diags.push({ severity: 'warn', partId: id, message: `${L}: ช่อง ${c} แรงดันตก shunt ${((vp - vm) * 1e3).toFixed(1)} mV เกินช่วง ±163.8 mV (กระแส ${i.toFixed(2)} A เกิน ±${(0.1638 / part.params.shunt).toFixed(2)} A) — ค่าที่อ่านได้ตันที่ขอบช่วง` });
  }
  const r = { current: iq, voltage: vcc, power: vcc * iq, overRated: false, extra };
  if (vcc < -0.3) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยงกลับขั้ว — ตรวจ VCC/GND` }); }
  else if (vcc > 6) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: VCC ${vcc.toFixed(1)} V เกินพิกัดสูงสุด 6 V ของ INA3221` }); }
  else if (x.linked('VCC') && vcc > 0.5 && vcc < 2.7) diags.push({ severity: 'warn', partId: id, message: `${L}: VCC ${vcc.toFixed(2)} V ต่ำกว่า 2.7 V — ชิปไม่ทำงาน (ไม่ตอบ I²C)` });
  if (x.linked('VALID') && !x.linked('VPU')) diags.push({ severity: 'warn', partId: id, message: `${L}: ใช้ขา VALID แต่ไม่ได้ต่อ VPU — ตัวดึงขึ้นของ VALID บนโมดูลต่ออยู่กับ VPU จึงไม่มีระดับสูง` });
  return r;
}

const MODES = ['ปิด (power-down)', 'shunt ครั้งเดียว', 'บัสครั้งเดียว', 'shunt+บัส ครั้งเดียว', 'ปิด (power-down)', 'shunt ต่อเนื่อง', 'บัสต่อเนื่อง', 'shunt+บัส ต่อเนื่อง'];
export function ina3221ReadingRows(_part: Ina3221Part, x: Record<string, number>): Array<[string, string]> {
  const rows: Array<[string, string]> = [['ไฟเลี้ยง VCC', `${x.vcc.toFixed(2)} V`]];
  for (let c = 1; c <= 3; c++) {
    const reg = x[`bus${c}`] !== undefined ? ` · รีจิสเตอร์: ${(x[`bus${c}`]).toFixed(3)} V / ${(x[`sh${c}`] * 1e3).toFixed(2)} mV` : '';
    rows.push([`ช่อง ${c}`, `บัส ${x[`vin${c}`].toFixed(3)} V · shunt ${(x[`vsh${c}`] * 1e3).toFixed(2)} mV · ${Math.abs(x[`i${c}`]) < 1 ? `${(x[`i${c}`] * 1e3).toFixed(1)} mA` : `${x[`i${c}`].toFixed(3)} A`}${reg}`]);
  }
  if (x.config !== undefined) {
    const c = x.config, en = [1, 2, 3].filter((k) => (c >> (15 - k)) & 1);
    rows.push(['การตั้งค่า', `0x${c.toString(16).toUpperCase().padStart(4, '0')} · ${MODES[c & 7]} · ช่อง ${en.join(',') || '—'} · เฉลี่ย ${[1, 4, 16, 64, 128, 256, 512, 1024][(c >> 9) & 7]} ครั้ง · แปลงแล้ว ${x.cycles ?? 0} รอบ`]);
    rows.push(['ขาเตือน', `CRI ${x.crit ? 'ต่ำ (เกินขีดวิกฤต)' : 'ปล่อย'} · WRN ${x.warn ? 'ต่ำ (เกินขีดเตือน)' : 'ปล่อย'} · VALID ${x.pv ? 'สูง (ไฟอยู่ในช่วง)' : 'ต่ำ'}`]);
  }
  return rows;
}

export const INA3221_SUPPORT_NOTE = 'INA3221: ระดับรีจิสเตอร์ตามดาต้าชีต TI SBOS576C — config 7127h (รีเซ็ตด้วยบิต 15), shunt 3 ช่อง 40 µV/LSB (±163.8 mV) และบัส 8 mV/LSB (บิต 15–3), โหมดต่อเนื่อง/ครั้งเดียว/ปิด, เปิด-ปิดรายช่อง, เวลาแปลง 140 µs–8.244 ms, เฉลี่ย 1–1024 ครั้ง (out += (ใหม่ − out)/N), CVRF ตั้งเมื่อแปลงครบทุกช่อง ล้างเมื่อเขียน config/อ่าน Mask/Enable, ขีด Critical (เทียบทุกครั้งที่แปลง) / Warning (เทียบค่าเฉลี่ย) ต่อช่อง + ผลรวม shunt (SCC) พร้อมแลตช์ CEN/WEN และธง CF/SF/WF ล้างเมื่ออ่าน, Power-Valid ขีดบน/ล่าง 10 V/9 V, ID 5449h/3220h · ขา CRI/WRN/VALID open-drain ในวงจร · โมดูล: shunt 0.05 Ω ต่อช่อง, ดึงขึ้น 10 kΩ ที่ SDA/SCL, VALID ดึงขึ้นไป VPU (10 kΩ — ค่าสมมติ), ที่อยู่ 0x40/0x41 · ไม่จำลอง: ขา/ธง TC, สัญญาณรบกวน/ความคลาดเคลื่อนของ ADC และ shunt, กระแสไบอัสของขา VIN, เวลาฟื้นจาก power-down, timeout ของ I²C · ตีความ PVF = 1 เมื่อ VALID สูง (เอกสารที่อ่านได้บอกเพียงว่า "สะท้อนสถานะขา PV") · ตัวชี้รีจิสเตอร์ไม่เพิ่มอัตโนมัติ (แบบตระกูล INA — เอกสารส่วนที่อ่านได้ไม่ระบุ) · กระแสชิป 350 µA เป็นค่าประมาณ · การจัดขาแถวเดียวเป็นของแอป · ทดสอบบน Uno (Adafruit_INA3221), Pico และ ESP32 (MicroPython)';
