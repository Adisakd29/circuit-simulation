/**
 * อุปกรณ์ชุด 8 (รอบ 103): ไอซีขยาย I/O 8 ขา PCF8574 / PCF8574A (PDIP-16, I²C) — ชิป: src/mcu/pcf8574.ts
 *
 * ไอซีตัวเปล่า วางคร่อมร่องกลาง · ไม่มีตัวดึงขึ้น SDA/SCL/INT ในตัว · ขา A0–A2 ต้องต่อเอง
 * การจัดขา PDIP-16 (TI ตาราง 4-1): 1 A0 · 2 A1 · 3 A2 · 4–7 P0–P3 · 8 GND · 9–12 P4–P7 · 13 INT · 14 SCL · 15 SDA · 16 VCC
 */
import type { Placement } from './types';
import type { NetlistElement } from '../sim/netlist';
import type { I2cDevState, I2cSpec } from '../mcu/i2c-bus';

export interface Pcf8574Part {
  id: string; label: string; kind: 'pcf8574'; placement: Placement;
  params: {
    /** รุ่น: PCF8574 (0x20–0x27) หรือ PCF8574A (0x38–0x3F) */
    variant: 'PCF8574' | 'PCF8574A';
  };
}
/** ICC operating typ 40 µA (6 V, 100 kHz) — โหลดคงที่ */
const I_CHIP = 40e-6;
export const PCF_PINOUT = ['A0', 'A1', 'A2', 'P0', 'P1', 'P2', 'P3', 'GND', 'P4', 'P5', 'P6', 'P7', 'INT', 'SCL', 'SDA', 'VCC'];
const LBL: Record<string, string> = {
  A0: 'A0 บิตที่อยู่ — ต่อ VCC หรือ GND', A1: 'A1 บิตที่อยู่ — ต่อ VCC หรือ GND', A2: 'A2 บิตที่อยู่ — ต่อ VCC หรือ GND', GND: 'GND', VCC: 'VCC 2.5–6 V',
  INT: 'INT open-drain (ต่ำเมื่อขาเข้าเปลี่ยน) — ต้องมีตัวดึงขึ้น', SCL: 'SCL I²C (ต้องมีตัวดึงขึ้นภายนอก)', SDA: 'SDA I²C (ต้องมีตัวดึงขึ้นภายนอก)',
};
const lbl = (n: string) => LBL[n] ?? `${n} quasi-bidirectional (เขียน 0 = ขับต่ำ, 1 = ดึงขึ้นอ่อน ≈ 100 µA ใช้เป็นขาเข้า)`;
export function pcf8574PinDefs(_p: Pcf8574Part) {
  return PCF_PINOUT.map((name, k) => { const pin = k + 1; return { name, label: `ขา ${pin} ${lbl(name)}`, dx: pin <= 8 ? pin - 1 : 16 - pin, dy: pin <= 8 ? 0 : -3 }; });
}
export function pcf8574Defaults(): Pcf8574Part['params'] { return { variant: 'PCF8574' }; }

export const pcf8574Catalog = {
  kind: 'pcf8574', name: 'ไอซีขยาย I/O 8 ขา PCF8574 (I²C, DIP-16)', nameEn: 'PCF8574 / PCF8574A 8-bit quasi-bidirectional I/O expander, PDIP-16 (I²C)', labelPrefix: 'U', mount: 'board',
  keywords: ['pcf8574', 'pcf8574a', 'io expander', 'gpio expander', 'ขยายขา', 'quasi-bidirectional', 'adafruit_pcf8574', 'dip-16', 'interrupt'],
  description: 'ไอซี DIP-16 วางคร่อมร่องกลาง · ขา P0–P7 แบบ quasi-bidirectional (เขียน 0 ขับต่ำได้แรง, เขียน 1 ดึงขึ้นอ่อนใช้เป็นขาเข้า — LED ต่อแบบขับต่ำ) · INT open-drain · ที่อยู่ 0x20–0x27 (PCF8574A: 0x38–0x3F) ตามขา A0–A2 · ไม่มีตัวดึงขึ้น I²C ในตัว · ไฟ 2.5–6 V · Arduino: Adafruit PCF8574 · MicroPython: machine.I2C',
} as const;

type NumFn = (errors: string[], where: string, v: unknown, min: number, max: number) => number;
export function validatePcf8574(p: Record<string, unknown>, where: string, errors: string[], _num: NumFn): void {
  if (p.variant !== 'PCF8574' && p.variant !== 'PCF8574A') errors.push(`${where}.variant ต้องเป็น PCF8574 หรือ PCF8574A`);
}

export interface PcfNetCtx { n: (pin: string) => number; newNode: () => number; el: (e: NetlistElement) => void; i2c: (s: I2cSpec) => void }
export function buildPcf8574Net(part: Pcf8574Part, x: PcfNetCtx): void {
  const id = part.id, G = x.n('GND'), V = x.n('VCC');
  x.el({ type: 'MOS', id: `${id}#iq`, d: V, g: G, s: G, pol: 1, vth: -1, kp: 2 * I_CHIP, lambda: 0.003 });
  x.i2c({ id, dev: 'pcf8574', vcc: V, gnd: G, sda: x.n('SDA'), scl: x.n('SCL'), ad0: -1, addr: part.params.variant === 'PCF8574A' ? 0x38 : 0x20, vMin: 2.5, vMax: 7,
    pio: Array.from({ length: 8 }, (_, k) => x.n(`P${k}`)), int: x.n('INT'), addrPins: [x.n('A0'), x.n('A1'), x.n('A2')] });
}

export interface PcfMeasureCtx { v: (pin: string) => number; linked: (pin: string) => boolean; el: (id: string) => { current: number } | undefined; i2c: I2cDevState | undefined }
type Diag = { severity: 'info' | 'warn' | 'danger'; partId?: string; message: string };
export function measurePcf8574(part: Pcf8574Part, x: PcfMeasureCtx, diags: Diag[]) {
  const id = part.id, L = part.label, g = x.v('GND'), vcc = x.v('VCC') - g, s = x.i2c?.sens ?? {};
  const extra: Record<string, number> = { vcc, ...s };
  let isnk = 0, worst = 0, wp = -1;
  for (let k = 0; k < 8; k++) {
    const i = Math.abs(x.el(`${id}#p${k}l`)?.current ?? 0);
    extra[`v${k}`] = x.v(`P${k}`) - g; extra[`i${k}`] = i; isnk += i;
    if (i > worst) { worst = i; wp = k; }
  }
  const iq = Math.abs(x.el(`${id}#iq`)?.current ?? 0);
  const r = { current: iq, voltage: vcc, power: vcc * iq, overRated: false, extra };
  if (vcc < -0.3) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยงกลับขั้ว — ตรวจขา 16 (VCC) / 8 (GND)` }); }
  else if (vcc > 6.5 + 0.05) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: VCC ${vcc.toFixed(2)} V เกินพิกัดสูงสุดสัมบูรณ์ 6.5 V` }); }
  else if (vcc > 6 + 0.05) diags.push({ severity: 'warn', partId: id, message: `${L}: VCC ${vcc.toFixed(2)} V เกินช่วงใช้งาน 2.5–6 V` });
  else if (x.linked('VCC') && vcc > 0.5 && vcc < 2.5) diags.push({ severity: 'warn', partId: id, message: `${L}: VCC ${vcc.toFixed(2)} V ต่ำกว่า 2.5 V` });
  if (worst > 25e-3) diags.push({ severity: 'warn', partId: id, message: `${L}: ขา P${wp} รับกระแส ${(worst * 1e3).toFixed(1)} mA เกิน 25 mA (ค่าในตารางที่ VOL 1 V)` });
  if (isnk > 100e-3) diags.push({ severity: 'warn', partId: id, message: `${L}: กระแสรวมเข้าขา GND ${(isnk * 1e3).toFixed(0)} mA เกิน 100 mA (พิกัดสูงสุดสัมบูรณ์)` });
  if (x.linked('VCC') && vcc > 1) {
    const fl = ['A0', 'A1', 'A2'].filter((p) => !x.linked(p));
    if (fl.length) diags.push({ severity: 'warn', partId: id, message: `${L}: ขา ${fl.join(', ')} ลอย — ต้องต่อ VCC หรือ GND (แอปถือว่าเป็น 0)` });
    if (!x.linked('SDA') || !x.linked('SCL')) diags.push({ severity: 'info', partId: id, message: `${L}: ยังไม่ได้ต่อ SDA/SCL — ไอซีตัวเปล่าไม่มีตัวดึงขึ้น ต้องใส่ 4.7–10 kΩ ไป VCC` });
  }
  return r;
}

const b8 = (v: number) => v.toString(2).padStart(8, '0');
export function pcf8574ReadingRows(part: Pcf8574Part, x: Record<string, number>): Array<[string, string]> {
  const rows: Array<[string, string]> = [['ไฟเลี้ยง VCC', `${x.vcc.toFixed(2)} V`]];
  if (x.latch === undefined) return rows;
  rows.push(['สถานะ', `${part.params.variant} · ที่อยู่ 0x${x.addr.toString(16)} · INT ${x.int ? 'ต่ำ (มีขาเข้าเปลี่ยน)' : 'ปล่อย'}`]);
  rows.push(['พอร์ต (P7→P0)', `แลตช์ ${b8(x.latch)} (0 = ขับต่ำ) · ขา ${b8(x.pins)}`]);
  const on = [0, 1, 2, 3, 4, 5, 6, 7].filter((k) => x[`i${k}`] > 0.2e-3).map((k) => `P${k} ${(x[`i${k}`] * 1e3).toFixed(1)} mA`);
  if (on.length) rows.push(['กระแสขาที่ขับต่ำ', on.join(' · ')]);
  rows.push(['การสื่อสาร', `เขียน ${x.writes} ครั้ง · อ่าน ${x.reads} ครั้ง${x.ignored ? ` · ไบต์เกินที่ถูกละเลย ${x.ignored}` : ''}`]);
  return rows;
}

export const PCF8574_SUPPORT_NOTE = 'PCF8574/PCF8574A: ตามดาต้าชีต TI SCPS068/SCPS069 — ที่อยู่ 0x20–0x27 / 0x38–0x3F ตามขา A0–A2 ในวงจร, จ่ายไฟขาสูง, ขา quasi-bidirectional (0 = ขับต่ำ ≤ 100 Ω จาก IOL 10 mA ที่ 1 V, 1 = แหล่งกระแสอ่อน ≈ 100 µA แทนด้วย 50 kΩ ไป VCC), อ่านได้ระดับขา (VIH 0.7 VCC / VIL 0.3 VCC), เขียนรับเฉพาะไบต์แรกของธุรกรรม (ตาม TI), INT open-drain ต่ำเมื่อขาเข้าเปลี่ยนและหายเมื่อขากลับค่าเดิม/อ่าน/เขียน · ไอซีตัวเปล่า DIP-16 (ไม่มีตัวดึงขึ้น I²C/INT) · การตีความ: ค่าอ้างอิงของ interrupt = ค่าอ่านล่าสุดหรือค่าที่เขียน (เปลี่ยนขาออกเป็นขาเข้าขณะขาถูกดึงต่ำเกิด interrupt) · ไม่จำลอง: พัลส์ดึงขึ้นแรง ≈ 1 mA ช่วง ACK หลังเขียน 1, interrupt ที่หายหรือสั้นเมื่อเกิดตรงช่วง ACK, เวลาหน่วงขา, ผู้ผลิตอื่นที่รับหลายไบต์ต่อธุรกรรม';
