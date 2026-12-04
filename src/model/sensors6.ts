/**
 * เซนเซอร์ชุด 6 (รอบ 92): โมดูลวัดระยะด้วยเลเซอร์ VL6180X (ToF 0–100 mm ตามที่รับรอง + วัดแสงแวดล้อม, I²C 0x29)
 * โปรโตคอลอยู่ใน src/mcu/tof.ts · บัส I²C / ขา GPIO1 / ขา GPIO0(CE) อยู่ใน src/mcu/i2c-bus.ts
 * โมดูล 6 ขาแบบทั่วไป: VIN (2.6–5.5 V) · GND · SCL · SDA · GPIO1 (อินเทอร์รัปต์) · SHDN (= GPIO0/CE ของชิป)
 *   บนโมดูล: เรกูเลเตอร์ 2.8 V ให้ชิป, ตัวแปลงระดับ I²C ดึงขึ้น 10 kΩ ไป VIN, ตัวดึงขึ้น 47 kΩ ที่ GPIO1 และ SHDN (ค่าประมาณของโมดูลทั่วไป)
 */
import type { Placement } from './types';
import type { NetlistElement } from '../sim/netlist';
import type { I2cDevState, I2cSpec } from '../mcu/i2c-bus';

export const SENSOR6_KINDS = ['vl6180x'] as const;
export type Sensor6Kind = (typeof SENSOR6_KINDS)[number];
export interface Vl6180xPart {
  id: string; label: string; kind: 'vl6180x'; placement: Placement;
  params: { target: boolean; distance: number; reflectance: number; lux: number; vMin: number; vMax: number; supplyCurrent: number };
}
export type Sensor6Part = Vl6180xPart;
export function isSensor6Kind(k: unknown): k is Sensor6Kind { return (SENSOR6_KINDS as readonly string[]).includes(k as string); }
export function isSensor6(p: { kind: string }): p is Sensor6Part { return isSensor6Kind(p.kind); }

export const TOF_VREG = 2.8, TOF_LDO_DROP = 0.1, TOF_I2C_PULL = 10000, TOF_GPIO_PULL = 47000;
/** ค่าสะท้อนของเป้าในตารางสมรรถนะของเอกสาร (ขาว / เทา / ดำ) */
export const TOF_TARGETS = [['white', 'การ์ดขาว', 88], ['gray', 'การ์ดเทา', 17], ['black', 'การ์ดดำ', 3]] as const;

interface PinDef { name: string; label: string; dx: number; dy: number }
export function sensor6PinDefs(_p: Sensor6Part): PinDef[] {
  return [
    { name: 'VIN', label: 'VIN ไฟเลี้ยงโมดูล 2.6–5.5 V (เรกูเลเตอร์ 2.8 V บนโมดูล)', dx: 0, dy: 0 },
    { name: 'GND', label: 'GND กราวด์', dx: 1, dy: 0 },
    { name: 'SCL', label: 'SCL สัญญาณนาฬิกา I²C (ดึงขึ้น 10 kΩ ไป VIN ผ่านตัวแปลงระดับ)', dx: 2, dy: 0 },
    { name: 'SDA', label: 'SDA ข้อมูล I²C ที่อยู่ 0x29 (เปลี่ยนได้ด้วยซอฟต์แวร์)', dx: 3, dy: 0 },
    { name: 'GPIO1', label: 'GPIO1 อินเทอร์รัปต์ open-drain (ตั้งขั้วและโหมดได้ · ดึงขึ้น 47 kΩ)', dx: 4, dy: 0 },
    { name: 'SHDN', label: 'SHDN (GPIO0/CE) ต่ำ = ปิดชิป/รีเซ็ต · ปล่อยลอยได้ (ดึงขึ้น 47 kΩ)', dx: 5, dy: 0 },
  ];
}

export function sensor6Defaults(_k: Sensor6Kind): Sensor6Part['params'] {
  // กระแส ≈ 1.7 mA (ค่าเฉลี่ยขณะวัด 10 Hz ตามเอกสาร) + เรกูเลเตอร์ — ค่าคงที่โดยประมาณ
  return { target: true, distance: 50, reflectance: 17, lux: 300, vMin: 2.7, vMax: 5.5, supplyCurrent: 0.002 };
}
export function makeSensor6Part(k: Sensor6Kind, id: string, label: string, placement: Placement): Sensor6Part {
  return { id, label, kind: k, placement, params: sensor6Defaults(k) } as Sensor6Part;
}

export const SENSOR6_CATALOG = [
  {
    kind: 'vl6180x', name: 'โมดูลวัดระยะด้วยเลเซอร์ VL6180X (ToF 0–100 mm + วัดแสง, I²C)', nameEn: 'VL6180X time-of-flight distance + ambient light module (I²C)', labelPrefix: 'U', mount: 'board',
    keywords: ['vl6180x', 'vl6180', 'tof', 'time of flight', 'lidar', 'laser', 'distance', 'proximity', 'als', 'lux', 'ระยะ', 'เลเซอร์', 'วัดระยะ', 'แสง', 'adafruit', 'pololu'],
    description: 'หัวเข็ม 6 ขา VIN GND SCL SDA GPIO1 SHDN (2.6–5.5 V) · I²C ที่อยู่ 0x29 ดัชนีรีจิสเตอร์ 16 บิต · วัดระยะเวลาบินของแสงเลเซอร์ 850 nm ระยะที่รับรอง 0–100 mm (ไกลกว่านั้นขึ้นกับการสะท้อน) + วัดแสงแวดล้อม (lux) · ตั้งเป้า (ขาว/เทา/ดำ) ระยะ และแสงในแผงคุณสมบัติ · Arduino: ไลบรารี Adafruit_VL6180X หรือ Pololu VL6180X · MicroPython: machine.I2C (addrsize=16)',
  },
] as const;

type NumFn = (errors: string[], where: string, v: unknown, min: number, max: number) => number;
export function validateSensor6(_k: Sensor6Kind, p: Record<string, unknown>, where: string, errors: string[], num: NumFn): void {
  if (typeof p.target !== 'boolean') errors.push(`${where}.target ต้องเป็น true/false`);
  num(errors, `${where}.distance`, p.distance, 0, 1000); num(errors, `${where}.reflectance`, p.reflectance, 1, 100); num(errors, `${where}.lux`, p.lux, 0, 100000);
  num(errors, `${where}.vMin`, p.vMin, 0, 10); num(errors, `${where}.vMax`, p.vMax, 1, 12); num(errors, `${where}.supplyCurrent`, p.supplyCurrent, 1e-6, 0.5);
}

export interface Sensor6NetCtx { n: (pin: string) => number; newNode: () => number; el: (e: NetlistElement) => void; i2c: (s: I2cSpec) => void }
export function buildSensor6Net(part: Sensor6Part, x: Sensor6NetCtx): void {
  const id = part.id, pr = part.params, G = x.n('GND'), VIN = x.n('VIN');
  const R = (k: string, a: number, b: number, r: number) => x.el({ type: 'R', id: `${id}#${k}`, role: 'module', a, b, R: r });
  // เรกูเลเตอร์ 2.8 V (ตามแรงดันอ้างอิง ต่ำกว่า VIN ได้ไม่เกินแรงดันตกคร่อม)
  const ref = x.newNode(), v28 = x.newNode(), o = x.newNode();
  x.el({ type: 'SUPPLY', id: `${id}#ref`, p: ref, n: G, V: TOF_VREG, Rint: 1, Ilim: 1e3 });
  x.el({ type: 'OPAMP', id: `${id}#ldo`, inp: ref, inn: v28, out: o, vp: VIN, vn: G, A: 1e5, Rout: 0.2, headroom: TOF_LDO_DROP, Rin: 1e9, Rq: 1e9, gbw: 0, sr: 0 });
  R('ro', o, v28, 0.1);
  x.el({ type: 'MOS', id: `${id}#iq`, d: v28, g: G, s: G, pol: 1, vth: -1, kp: 2 * pr.supplyCurrent, lambda: 0.003 });
  R('pscl', x.n('SCL'), VIN, TOF_I2C_PULL); R('psda', x.n('SDA'), VIN, TOF_I2C_PULL);
  R('pgpio1', x.n('GPIO1'), VIN, TOF_GPIO_PULL); R('pshdn', x.n('SHDN'), v28, TOF_GPIO_PULL);
  // ชิปใช้ไฟ 2.6–3.0 V จากเรกูเลเตอร์ (นับว่ามีไฟเมื่อ 2.6 V ขึ้นไป)
  x.i2c({ id, dev: 'vl6180x', vcc: v28, gnd: G, sda: x.n('SDA'), scl: x.n('SCL'), ad0: -1, addr: 0x29, vMin: 2.6, vMax: 3.0, int: x.n('GPIO1'), rst: x.n('SHDN'), lux: pr.lux, tof: { target: pr.target, distance: pr.distance, reflectance: pr.reflectance, lux: pr.lux } });
}

export interface Sensor6MeasureCtx { v: (pin: string) => number; linked: (pin: string) => boolean; el: (id: string) => { current: number } | undefined; i2c: I2cDevState | undefined }
type Diag = { severity: 'info' | 'warn' | 'danger'; partId?: string; message: string };
const RANGE_ERR: Record<number, string> = { 6: 'early convergence estimate', 7: 'max convergence (ไม่พบเป้า หรือเป้าไกล/สะท้อนน้อยเกินไป)', 14: 'underflow (ค่าติดลบ)', 15: 'overflow (ไกลเกินสเกล)' };
export const rangeErrText = (e: number) => RANGE_ERR[e] ?? (e ? `รหัส ${e}` : 'ไม่มี');

export function measureSensor6(part: Sensor6Part, x: Sensor6MeasureCtx, diags: Diag[]) {
  const id = part.id, L = part.label, pr = part.params, g = x.v('GND'), vin = x.v('VIN') - g, st = x.i2c, s = st?.sens ?? {};
  const i = Math.abs(x.el(`${id}#ro`)?.current ?? 0);
  const extra: Record<string, number> = { vin, powered: st?.powered ? 1 : 0, acks: st?.acks ?? 0, target: pr.target ? 1 : 0, distance: pr.distance, reflectance: pr.reflectance, lux: pr.lux, vshdn: x.v('SHDN') - g, ...s };
  const r = { current: i, voltage: vin, power: vin * i, overRated: false, extra };
  if (vin < -0.5) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยงกลับขั้ว — ตรวจขา VIN/GND` }); }
  else if (vin > pr.vMax + 0.5) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยง ${vin.toFixed(1)} V เกินพิกัด ${pr.vMax} V ของโมดูล` }); }
  else if (x.linked('VIN') && x.linked('GND') && vin < pr.vMin) diags.push({ severity: 'info', partId: id, message: `${L}: ไฟเลี้ยง ${vin.toFixed(2)} V ต่ำเกินไป — เรกูเลเตอร์ให้ชิปไม่ถึง 2.6 V` });
  if (st?.powered && s.standby) diags.push({ severity: 'info', partId: id, message: `${L}: ขา SHDN ต่ำ — ชิปอยู่ใน hardware standby (ไม่ตอบ I²C)` });
  if (st?.powered && (s.ranges ?? 0) > 0 && s.status) diags.push({ severity: 'info', partId: id, message: `${L}: ผลวัดระยะล่าสุดมีรหัสผิดพลาด ${s.status} — ${rangeErrText(s.status)} · โค้ดควรตรวจ RESULT__RANGE_STATUS ก่อนใช้ค่าระยะ` });
  if (pr.target && pr.distance > 100) diags.push({ severity: 'info', partId: id, message: `${L}: เป้าที่ ${pr.distance} mm เกินช่วงที่ผู้ผลิตรับรอง (0–100 mm) — แอปยังให้ค่าถ้าสัญญาณพอ แต่ของจริงขึ้นกับการสะท้อนและแสงแวดล้อม` });
  if (st?.powered && s.addr !== undefined && s.addr !== 0x29) diags.push({ severity: 'info', partId: id, message: `${L}: เปลี่ยนที่อยู่เป็น 0x${s.addr.toString(16)} แล้ว — กลับเป็น 0x29 เมื่อปิดไฟหรือ SHDN ต่ำ` });
  return r;
}

export const SENSOR6_SUPPORT_NOTE: Record<Sensor6Kind, string> = {
  vl6180x: 'VL6180X: I²C 0x29 ดัชนี 16 บิตระดับรีจิสเตอร์ตามเอกสาร ST (MODEL_ID 0xB4, FRESH_OUT_OF_RESET, SYSRANGE__START ครั้งเดียว/ต่อเนื่อง + คาบ, MAX_CONVERGENCE_TIME, READOUT_AVERAGING, RANGE_SCALER ×1/×2/×3, PART_TO_PART_RANGE_OFFSET, RESULT__RANGE_STATUS รหัส 7/14/15 + บิตพร้อม, RESULT__INTERRUPT_STATUS_GPIO + โหมดระดับต่ำ/สูง/นอกหน้าต่าง/ตัวอย่างใหม่ + INTERRUPT_CLEAR, ALS เวลาสะสม/อัตราขยายจริง/0.32 lux ต่อนับ/overflow, เปลี่ยนที่อยู่ 0x212) · ขา GPIO1 open-drain ตามขั้ว · ขา SHDN (GPIO0/CE) ต่ำ = standby ขึ้น = บูตใหม่ 1 ms · เวลาวัดตามเอกสาร (pre-cal 3.2 ms + ลู่เข้า + เฉลี่ยผลอ่าน) · ไม่จำลอง: สัญญาณรบกวนของระยะ (≤ 2 mm ในเอกสาร), ครอสทอล์ค/กระจกปิด, การตรวจ SNR/ECE แยกรหัส, โหมด interleaved, ผลของอุณหภูมิ, อัตราสัญญาณเป็นค่าประมาณ, รีจิสเตอร์ private ตาม AN4545 เก็บค่าเฉย ๆ',
};
