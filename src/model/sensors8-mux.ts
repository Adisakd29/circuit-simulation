/**
 * อุปกรณ์ชุด 8 (รอบ 104): โมดูลสวิตช์ I²C 1 → 8 ช่อง TCA9548A (0x70–0x77) — ชิป: src/mcu/tca9548a.ts
 *
 * วงจรโมดูล (คู่มือบอร์ดฝ่าวงจร TCA9548A ของ Adafruit): RST ดึงขึ้น, A0–A2 ดึงลง (ค่าเริ่ม 0x70) — เอกสารไม่ระบุค่า แอปใช้ 10 kΩ ·
 *   SDA/SCL ฝั่งต้นทางดึงขึ้น 10 kΩ (ค่าสมมติ) · ช่องย่อย SDx/SCx ไม่มีตัวดึงขึ้น (คู่มือ: "These pins do not have any pullups installed")
 * การจัดขา: VIN GND SDA SCL RST A0 A1 A2 SD0 SC0 … SD7 SC7 เป็นแถวเดียว 24 ขา (แบบโมดูลทั่วไป — ไม่ตรงกับผลิตภัณฑ์ใดเฉพาะ)
 */
import type { Placement } from './types';
import type { NetlistElement } from '../sim/netlist';
import type { I2cDevState, I2cSpec } from '../mcu/i2c-bus';

export interface Tca9548aPart {
  id: string; label: string; kind: 'tca9548a'; placement: Placement;
  params: {
    /** ตัวดึงขึ้นที่ SDA/SCL ฝั่งต้นทางบนโมดูล (Ω, 0 = ไม่มี) — ค่าสมมติ */
    pullUp: number;
  };
}
/** ICC ที่ 400 kHz, 5.5 V typ 50 µA */
const I_CHIP = 50e-6;
export const MUX_PULL = 10e3;
export const MUX_PINS = ['VIN', 'GND', 'SDA', 'SCL', 'RST', 'A0', 'A1', 'A2', ...Array.from({ length: 8 }, (_, k) => [`SD${k}`, `SC${k}`]).flat()];
const LBL: Record<string, string> = {
  VIN: 'VIN ไฟเลี้ยง 1.65–5.5 V (ใช้ระดับเดียวกับบอร์ด)', GND: 'GND', SDA: 'SDA ต้นทาง (ต่อบอร์ด)', SCL: 'SCL ต้นทาง (ต่อบอร์ด)', RST: 'RST (active low, ดึงขึ้นบนโมดูล) — ต่ำ = ปิดทุกช่อง',
  A0: 'A0 บิตที่อยู่ (ดึงลงบนโมดูล)', A1: 'A1 บิตที่อยู่ (ดึงลงบนโมดูล)', A2: 'A2 บิตที่อยู่ (ดึงลงบนโมดูล)',
};
const lbl = (n: string) => LBL[n] ?? `${n} ${n.startsWith('SD') ? 'SDA' : 'SCL'} ช่อง ${n.slice(2)} (ไม่มีตัวดึงขึ้น — ใช้ของโมดูลปลายทางหรือใส่เอง)`;
export function tca9548aPinDefs(_p: Tca9548aPart) { return MUX_PINS.map((name, i) => ({ name, label: lbl(name), dx: i, dy: 0 })); }
export function tca9548aDefaults(): Tca9548aPart['params'] { return { pullUp: MUX_PULL }; }

export const tca9548aCatalog = {
  kind: 'tca9548a', name: 'โมดูลสวิตช์ I²C 1 → 8 ช่อง TCA9548A', nameEn: 'TCA9548A 1-to-8 I²C multiplexer / switch with reset', labelPrefix: 'MUX', mount: 'board',
  keywords: ['tca9548a', 'pca9548', 'i2c mux', 'multiplexer', 'i2c switch', 'ที่อยู่ซ้ำ', 'address conflict', 'สวิตช์ i2c', 'มัลติเพล็กเซอร์'],
  description: 'หัวเข็ม 24 ขา VIN GND SDA SCL RST A0–A2 SD0/SC0–SD7/SC7 · เปิดช่องย่อยด้วยการเขียน 1 ไบต์ (บิต n = ช่อง n, เปิดหลายช่องได้) · ใช้ต่อเซนเซอร์ที่อยู่ซ้ำกันหลายตัว · ที่อยู่ 0x70–0x77 · RST ปิดทุกช่อง · ช่องย่อยไม่มีตัวดึงขึ้น · ไฟ 1.65–5.5 V',
} as const;

type NumFn = (errors: string[], where: string, v: unknown, min: number, max: number) => number;
export function validateTca9548a(p: Record<string, unknown>, where: string, errors: string[], num: NumFn): void { num(errors, `${where}.pullUp`, p.pullUp, 0, 1e7); }

export interface MuxNetCtx { n: (pin: string) => number; newNode: () => number; el: (e: NetlistElement) => void; i2c: (s: I2cSpec) => void }
export function buildTca9548aNet(part: Tca9548aPart, x: MuxNetCtx): void {
  const id = part.id, G = x.n('GND'), V = x.n('VIN');
  const R = (k: string, a: number, b: number, r: number) => x.el({ type: 'R', id: `${id}#${k}`, role: 'module', a, b, R: r });
  if (part.params.pullUp > 0) { R('psda', x.n('SDA'), V, part.params.pullUp); R('pscl', x.n('SCL'), V, part.params.pullUp); }
  R('prst', x.n('RST'), V, 10e3);
  for (const a of ['A0', 'A1', 'A2']) R(`p${a.toLowerCase()}`, x.n(a), G, 10e3);
  x.el({ type: 'MOS', id: `${id}#iq`, d: V, g: G, s: G, pol: 1, vth: -1, kp: 2 * I_CHIP, lambda: 0.003 });
  x.i2c({ id, dev: 'tca9548a', vcc: V, gnd: G, sda: x.n('SDA'), scl: x.n('SCL'), ad0: -1, addr: 0x70, vMin: 1.5, vMax: 7, rst: x.n('RST'),
    addrPins: [x.n('A0'), x.n('A1'), x.n('A2')], ch: Array.from({ length: 8 }, (_, k) => [x.n(`SD${k}`), x.n(`SC${k}`)] as [number, number]) });
}

export interface MuxMeasureCtx { v: (pin: string) => number; linked: (pin: string) => boolean; el: (id: string) => { current: number } | undefined; i2c: I2cDevState | undefined }
type Diag = { severity: 'info' | 'warn' | 'danger'; partId?: string; message: string };
export function measureTca9548a(part: Tca9548aPart, x: MuxMeasureCtx, diags: Diag[]) {
  const id = part.id, L = part.label, g = x.v('GND'), vcc = x.v('VIN') - g, s = x.i2c?.sens ?? {};
  const extra: Record<string, number> = { vcc, ...s };
  const iq = Math.abs(x.el(`${id}#iq`)?.current ?? 0);
  const r = { current: iq, voltage: vcc, power: vcc * iq, overRated: false, extra };
  if (vcc < -0.3) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยงกลับขั้ว — ตรวจ VIN/GND` }); }
  else if (vcc > 7 + 0.05) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: VIN ${vcc.toFixed(2)} V เกินพิกัดสูงสุดสัมบูรณ์ 7 V` }); }
  else if (vcc > 5.5 + 0.05) diags.push({ severity: 'warn', partId: id, message: `${L}: VIN ${vcc.toFixed(2)} V เกินช่วงใช้งาน 1.65–5.5 V` });
  for (let k = 0; k < 8; k++) {
    const vd = x.v(`SD${k}`) - g;
    extra[`sd${k}`] = vd;
    if ((s.reg ?? 0) >> k & 1 && (x.linked(`SD${k}`) || x.linked(`SC${k}`)) && vcc > 1 && vd < 0.5 * vcc && x.v('SDA') - g < 0.5 * vcc)
      diags.push({ severity: 'info', partId: id, message: `${L}: ช่อง ${k} เปิดอยู่แต่สาย SD${k} ต่ำ — ช่องย่อยไม่มีตัวดึงขึ้นบนโมดูล ตรวจว่ามีตัวดึงขึ้นที่ปลายทาง` });
  }
  return r;
}

export function tca9548aReadingRows(_part: Tca9548aPart, x: Record<string, number>): Array<[string, string]> {
  const rows: Array<[string, string]> = [['ไฟเลี้ยง VIN', `${x.vcc.toFixed(2)} V`]];
  if (x.reg === undefined) return rows;
  const on = [0, 1, 2, 3, 4, 5, 6, 7].filter((k) => (x.reg >> k) & 1);
  rows.push(['ช่องที่เปิด', x.reset ? 'รีเซ็ตค้าง (RST ต่ำ) — ปิดทุกช่อง' : on.length ? on.map((k) => `ช่อง ${k}`).join(' · ') + ` (0x${x.reg.toString(16).padStart(2, '0')})` : 'ไม่มี (0x00)']);
  rows.push(['การสื่อสาร', `ที่อยู่ ${x.addr >= 0 ? `0x${x.addr.toString(16)}` : '—'} · เขียน ${x.writes} ไบต์ · อ่าน ${x.reads} ครั้ง`]);
  return rows;
}

export const TCA9548A_SUPPORT_NOTE = 'TCA9548A: ตามดาต้าชีต TI SCPS207H — ที่อยู่ 0x70–0x77 ตามขา A0–A2 ในวงจร, รีจิสเตอร์ควบคุม 1 ไบต์ (บิต n = ช่อง n, เปิดหลายช่องได้, อ่านกลับได้, มีผลหลัง STOP, หลายไบต์ใช้ไบต์สุดท้าย), RESET active low ปิดทุกช่อง, จ่ายไฟปิดทุกช่อง · บัส: อุปกรณ์ในช่องที่เปิดตอบ MCU ได้ (ต่อซ้อนหลายชั้นได้), ที่อยู่ซ้ำในหลายช่องที่เปิดพร้อมกันตอบพร้อมกัน (ข้อมูลแบบ wired-AND), สายต้นทางและช่องย่อยต่อกันในวงจรผ่านสวิตช์ 10–25 Ω ตามช่วง VCC · โมดูล: RST ดึงขึ้น, A0–A2 ดึงลง (10 kΩ ค่าสมมติ), SDA/SCL ต้นทางดึงขึ้น 10 kΩ (ค่าสมมติ), ช่องย่อยไม่มีตัวดึงขึ้น · ไม่จำลอง: การจำกัดแรงดัน Vpass ของสวิตช์ (การแปลงระดับแรงดันระหว่างบัส), ความจุของบัส, การกู้บัสที่ค้างต่ำด้วย RESET · การจัดขาเป็นแบบโมดูลทั่วไป';
