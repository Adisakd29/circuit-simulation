/**
 * อุปกรณ์ชุด 8 (รอบ 100): บอร์ดขับ PWM/เซอร์โว 16 ช่อง PCA9685 (I²C 0x40–0x7F) — ชิป: src/mcu/pca9685.ts
 *
 * วงจรโมดูล (ตามคู่มือบอร์ดฝ่าวงจร PCA9685 ของ Adafruit): หัวเข็ม 6 ขา GND OE SCL SDA VCC V+ ทั้งสองด้าน (ต่อขนานกันเพื่อพ่วงบอร์ด) ·
 *   ดึงขึ้น 10 kΩ ที่ SDA/SCL ไป VCC · ขา OE ดึงลงบนโมดูล (เอกสารไม่ระบุค่า — แอปใช้ 10 kΩ) · ตัวต้านทาน 220 Ω อนุกรมทุกขา PWM ·
 *   หัวเซอร์โว 16 ชุด (PWM, V+, GND) · ขั้วสกรู V+/GND สำหรับไฟเซอร์โว (ชิปไม่ใช้ V+) · ที่อยู่ 0x40 + จัมเปอร์บัดกรี A0–A5
 * ไม่จำลอง: วงจรกันกลับขั้วที่ขั้วสกรู (เอกสารไม่ระบุ — แอปต่อขั้วสกรูตรงกับราง V+), ตัวเก็บประจุที่ไม่ได้ใส่มากับบอร์ด, LED ไฟเลี้ยง
 */
import type { Placement } from './types';
import type { NetlistElement } from '../sim/netlist';
import type { I2cDevState, I2cSpec } from '../mcu/i2c-bus';

export interface Pca9685Part {
  id: string; label: string; kind: 'pca9685'; placement: Placement;
  params: {
    /** จัมเปอร์ที่อยู่ A0–A5 ที่บัดกรีแล้ว (บิตมาสก์ 0–63) → ที่อยู่ 0x40 + ค่านี้ */
    addrJumpers: number;
  };
}
export const PCA_PULL = 10e3, PCA_OE_PULL = 10e3, PCA_SERIES = 220;
/** IDD ขณะทำงาน (ตาราง 14: typ 6 mA ที่ fSCL 1 MHz) — ใช้เป็นโหลดคงที่ */
const I_CHIP = 6e-3;
const HDR = ['GND', 'OE', 'SCL', 'SDA', 'VCC', 'V+'];
export const PCA_PINS: Array<[string, string]> = [
  ...HDR.flatMap((n) => [n, `${n}.2`]).map((n) => [n, pcaHdrLabel(n)] as [string, string]),
  ['TB+', 'ขั้วสกรู V+ ไฟเซอร์โว (5–6 V แนะนำ) — ต่อกับราง V+ ของหัวเซอร์โวทุกช่อง (ชิปไม่ใช้ไฟนี้)'],
  ['TB-', 'ขั้วสกรู GND ไฟเซอร์โว'],
  ...Array.from({ length: 16 }, (_, c) => [
    [`PWM${c}`, `ช่อง ${c} PWM — ขาออก LED${c} ผ่านตัวต้านทาน 220 Ω (สายส้ม/เหลืองของเซอร์โว)`],
    [`V${c}`, `ช่อง ${c} V+ — รางไฟเซอร์โว (สายแดง)`],
    [`G${c}`, `ช่อง ${c} GND (สายน้ำตาล/ดำ)`],
  ] as Array<[string, string]>).flat(),
];
function pcaHdrLabel(n: string): string {
  const side = n.endsWith('.2') ? ' (หัวเข็มด้านขวา — ต่อขนานกับด้านซ้าย สำหรับพ่วงบอร์ด)' : '';
  const b = n.replace('.2', '');
  const L: Record<string, string> = {
    GND: 'GND กราวด์ (ไฟและสัญญาณ)', OE: 'OE เปิดขาออก (active low, ดึงลงบนโมดูล) — สูง = ขาออกตาม OUTNE', SCL: 'SCL I²C (ดึงขึ้น 10 kΩ ไป VCC)',
    SDA: 'SDA I²C (ดึงขึ้น 10 kΩ ไป VCC)', VCC: 'VCC ไฟลอจิก 2.3–5.5 V (ระดับขาออก PWM = VCC)', 'V+': 'V+ ไฟเซอร์โว (ไม่ต่อกับชิป) — ห้ามต่อกับ VCC',
  };
  return L[b] + side;
}
export function pca9685PinDefs(_p: Pca9685Part) { return PCA_PINS.map(([name, label]) => ({ name, label, dx: 0, dy: 0 })); }
export function pca9685Defaults(): Pca9685Part['params'] { return { addrJumpers: 0 }; }
/** ขาที่ต่อถึงกันบนแผ่นวงจร */
export function pca9685Links(): string[][] {
  return [
    ['GND', 'GND.2', 'TB-', ...Array.from({ length: 16 }, (_, c) => `G${c}`)],
    ['V+', 'V+.2', 'TB+', ...Array.from({ length: 16 }, (_, c) => `V${c}`)],
    ['VCC', 'VCC.2'], ['SDA', 'SDA.2'], ['SCL', 'SCL.2'], ['OE', 'OE.2'],
  ];
}

export const pca9685Catalog = {
  kind: 'pca9685', name: 'บอร์ดขับ PWM/เซอร์โว 16 ช่อง PCA9685 (I²C)', nameEn: 'PCA9685 16-channel 12-bit PWM / servo driver board (I²C)', labelPrefix: 'PWM', mount: 'table',
  keywords: ['pca9685', 'servo driver', 'pwm driver', 'servo', 'เซอร์โว', '16 channel', '16 ช่อง', 'pwm', 'led driver', 'adafruit_pwmservodriver', 'แขนกล', 'หุ่นยนต์'],
  description: 'หัวเข็ม GND OE SCL SDA VCC V+ (สองด้าน) · PWM 12 บิต 16 ช่อง ความถี่ร่วม 24–1526 Hz (ออสซิลเลเตอร์ 25 MHz) · ตัวต้านทาน 220 Ω ทุกขา · หัวเซอร์โว PWM/V+/GND 16 ชุด · ขั้วสกรูไฟเซอร์โว · ที่อยู่ 0x40 + จัมเปอร์ A0–A5 · Arduino: Adafruit PWM Servo Driver Library · MicroPython: machine.I2C',
} as const;

type NumFn = (errors: string[], where: string, v: unknown, min: number, max: number) => number;
export function validatePca9685(p: Record<string, unknown>, where: string, errors: string[], num: NumFn): void {
  const v = num(errors, `${where}.addrJumpers`, p.addrJumpers, 0, 63);
  if (Number.isFinite(v) && !Number.isInteger(v)) errors.push(`${where}.addrJumpers ต้องเป็นจำนวนเต็ม 0–63`);
}

export interface PcaNetCtx { n: (pin: string) => number; newNode: () => number; el: (e: NetlistElement) => void; i2c: (s: I2cSpec) => void }
export function buildPca9685Net(part: Pca9685Part, x: PcaNetCtx): void {
  const id = part.id, G = x.n('GND'), V = x.n('VCC');
  const R = (k: string, a: number, b: number, r: number) => x.el({ type: 'R', id: `${id}#${k}`, role: 'module', a, b, R: r });
  R('psda', x.n('SDA'), V, PCA_PULL); R('pscl', x.n('SCL'), V, PCA_PULL); R('poe', x.n('OE'), G, PCA_OE_PULL);
  x.el({ type: 'MOS', id: `${id}#iq`, d: V, g: G, s: G, pol: 1, vth: -1, kp: 2 * I_CHIP, lambda: 0.003 });
  const pwm: number[] = [], pwmPin: number[] = [];
  for (let c = 0; c < 16; c++) { const o = x.newNode(), p = x.n(`PWM${c}`); pwm.push(o); pwmPin.push(p); R(`r${c}`, o, p, PCA_SERIES); }
  x.i2c({ id, dev: 'pca9685', vcc: V, gnd: G, sda: x.n('SDA'), scl: x.n('SCL'), ad0: -1, addr: 0x40 + (part.params.addrJumpers & 63), vMin: 2.3, vMax: 6, pwm, pwmPin, oe: x.n('OE') });
}

export interface PcaMeasureCtx { v: (pin: string) => number; linked: (pin: string) => boolean; el: (id: string) => { current: number } | undefined; i2c: I2cDevState | undefined }
type Diag = { severity: 'info' | 'warn' | 'danger'; partId?: string; message: string };
export function measurePca9685(part: Pca9685Part, x: PcaMeasureCtx, diags: Diag[]) {
  const id = part.id, L = part.label, g = x.v('GND'), vcc = x.v('VCC') - g, vp = x.v('V+') - g, s = x.i2c?.sens ?? {};
  let iOut = 0, worst = 0, worstC = -1;
  const extra: Record<string, number> = { vcc, vplus: vp, ...s };
  for (let c = 0; c < 16; c++) {
    const i = Math.abs(x.el(`${id}#r${c}`)?.current ?? 0);
    extra[`i${c}`] = i; extra[`v${c}`] = x.v(`PWM${c}`) - g; iOut += i;
    if (i > worst) { worst = i; worstC = c; }
  }
  const iq = Math.abs(x.el(`${id}#iq`)?.current ?? 0);
  const r = { current: iq + iOut, voltage: vcc, power: vcc * iq, overRated: false, extra };
  if (vcc < -0.3) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยงกลับขั้ว — ตรวจ VCC/GND` }); }
  else if (vcc > 6 + 0.05) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: VCC ${vcc.toFixed(2)} V เกินพิกัดสูงสุดสัมบูรณ์ 6.0 V ของ PCA9685 — ห้ามต่อ V+ ไฟเซอร์โวเข้า VCC` }); }
  else if (vcc > 5.5 + 0.05) diags.push({ severity: 'warn', partId: id, message: `${L}: VCC ${vcc.toFixed(2)} V เกินช่วงใช้งาน 2.3–5.5 V` });
  else if (x.linked('VCC') && vcc > 0.5 && vcc < 2.3) diags.push({ severity: 'warn', partId: id, message: `${L}: VCC ${vcc.toFixed(2)} V ต่ำกว่า 2.3 V — ชิปไม่ทำงาน` });
  if (worst > 25e-3) diags.push({ severity: 'warn', partId: id, message: `${L}: ขา PWM${worstC} กระแส ${(worst * 1e3).toFixed(1)} mA เกิน 25 mA ต่อขาที่ดาต้าชีตกำหนด` });
  if (x.linked('V+') && vp > 0.5) {
    if (vp > 12.5) diags.push({ severity: 'warn', partId: id, message: `${L}: ไฟเซอร์โว V+ ${vp.toFixed(1)} V สูงเกินที่คู่มือบอร์ดระบุ (แนะนำ 5–6 V, สูงสุดราว 12 V)` });
  }
  return r;
}

export function pca9685ReadingRows(_part: Pca9685Part, x: Record<string, number>): Array<[string, string]> {
  const rows: Array<[string, string]> = [['ไฟลอจิก VCC', `${x.vcc.toFixed(2)} V`], ['ไฟเซอร์โว V+', `${x.vplus.toFixed(2)} V`]];
  if (x.mode1 === undefined) return rows;
  const h2 = (v: number) => `0x${v.toString(16).toUpperCase().padStart(2, '0')}`;
  rows.push(['สถานะ', `MODE1 ${h2(x.mode1)} · MODE2 ${h2(x.mode2)} · ${x.mode1 & 0x10 ? 'หลับ (SLEEP)' : x.running ? 'ทำงาน' : 'รอออสซิลเลเตอร์'} · ${x.mode2 & 4 ? 'totem pole' : 'open-drain'}${x.mode2 & 0x10 ? ' · กลับขั้ว' : ''} · OE ${x.oe ? 'สูง (ปิดขาออก)' : 'ต่ำ'} · ที่อยู่ ${h2(x.addr)}${x.allcall >= 0 ? ` + All Call ${h2(x.allcall)}` : ''}`]);
  rows.push(['ความถี่ PWM', `${x.freq.toFixed(2)} Hz (PRE_SCALE ${x.prescale}) · คาบ ${(1000 / x.freq).toFixed(3)} ms`]);
  const ch: string[] = [];
  for (let c = 0; c < 16; c++) {
    const f = x[`f${c}`], d = x[`d${c}`];
    if (f === 2 && x[`o${c}`] !== 0) continue;
    const pw = (d / x.freq) * 1e3;
    ch.push(`${c}: ${f === 1 ? 'เปิดเต็ม' : f === 2 ? 'ปิดเต็ม' : `${(d * 100).toFixed(1)} % (${pw.toFixed(3)} ms)`}${x[`i${c}`] > 0.5e-3 ? ` ${(x[`i${c}`] * 1e3).toFixed(1)} mA` : ''}`);
  }
  rows.push(['ช่องที่ใช้งาน', ch.length ? ch.join(' · ') : 'ทุกช่องปิดเต็ม (ค่าเริ่มต้น)']);
  rows.push(['การสื่อสาร', `เขียน ${x.writes} ไบต์ · อ่าน ${x.reads} ครั้ง · RESTART ${x.restarts} · รีเซ็ต ${x.resets}`]);
  return rows;
}

export const PCA9685_SUPPORT_NOTE = 'PCA9685: ระดับรีจิสเตอร์ตามดาต้าชีต NXP PCA9685 Rev. 4 — MODE1 (RESTART, EXTCLK, AI, SLEEP, SUB1–3, ALLCALL; ค่าเริ่ม 11h), MODE2 (INVRT, OCH, OUTDRV, OUTNE; 04h), LEDn_ON/OFF 12 บิต + บิตเปิด/ปิดเต็ม (ปิดเต็มก่อน), ALL_LED (เขียนอย่างเดียว), PRE_SCALE (ต่ำสุด 3, เขียนได้เฉพาะตอน SLEEP), ตัวชี้เพิ่มอัตโนมัติ (45h → 00h, FEh → 00h), ที่อยู่สงวนไม่ตอบ, All Call 0x70 / Sub Call, software reset (General Call 06h), ออสซิลเลเตอร์ 25 MHz รอ 500 µs หลังออกจาก SLEEP · ขาออก 16 ช่องในวงจรเป็นขอบจริง (totem pole ≤ 50 Ω/42 Ω ค่าแย่สุดในตาราง 14 หรือ open-drain) + ขา OE/OUTNE · ขับเซอร์โวในแอปได้ · โมดูล: ดึงขึ้น 10 kΩ SDA/SCL, OE ดึงลง 10 kΩ (ค่าสมมติ), 220 Ω ทุกขา PWM, ราง V+/GND ของหัวเซอร์โว, ขั้วสกรู, IDD 6 mA · การตีความ: ระหว่าง SLEEP ขาค้างที่ระดับปลายรอบ, ออกจาก SLEEP แล้ว PWM เดินต่อโดยไม่ต้องเขียน RESTART, บิตเปิดเต็มไม่หน่วงตามค่า ON · ไม่จำลอง: ขา EXTCLK, ความคลาดเคลื่อนของออสซิลเลเตอร์ภายใน (บอร์ดจริงมักไม่ตรง 25 MHz — ไลบรารีมี setOscillatorFrequency), การรอปลายช่วง LOW ก่อนใช้ค่าใหม่, เวลาหน่วง OE, วงจรกันกลับขั้วของขั้วสกรู';
