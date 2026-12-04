/**
 * อุปกรณ์ชุด 8 (รอบ 97): โมดูลนาฬิกา Tiny RTC — DS1307 (I²C 0x68) + EEPROM AT24C32 (0x50) + แบตสำรองแบบเหรียญ
 * ชิป: src/mcu/rtc1307.ts · บัส/ขา SQW: src/mcu/i2c-bus.ts
 *
 * ข้อมูลที่ใช้ (อ้างอิงในรายงาน §97):
 *  - ดาต้าชีต DS1307: VCC 4.5–5.5 V, VBAT 2.0–3.5 V, VPF = 1.25 × VBAT (1.216–1.284), VCC < VPF ห้ามเข้าถึง, VCC < VBAT ใช้แบต,
 *    ICCA ≤ 1.5 mA (100 kHz) · ICCS ≤ 200 µA, SQW/OUT open-drain, I²C 100 kHz เท่านั้น
 *  - วงจรโมดูล TinyRTC V1.1: ตัวต้านทานแถว 4.7 kΩ (ดึงขึ้น SDA/SCL/SQ — หน้าที่อนุมานจากตำแหน่งในวงจร), D1 1N4148 + R1 200 Ω (วงจรชาร์จแบต),
 *    แบตแบบชาร์จได้ LIR2032 (3.6 V) · โมดูลนี้ใช้ CR2032 (ชาร์จไม่ได้) ต้องถอด D1 (ตามคำแนะนำโมดูล RTC แบบเดียวกัน)
 *  - หัวเข็ม P1 7 ขา: SQ DS SCL SDA VCC GND BAT · DS = ขา DQ ของ DS18B20 ที่เว้นตำแหน่งไว้ (แบบที่จำลอง: ไม่ใส่ DS18B20)
 * ไม่จำลอง: ตัวแบ่งแรงดันแบต/ตัวต้านทานอื่นบนแผ่นที่หน้าที่ไม่ชัด (แอปถือว่า VBAT ของชิป = แรงดันแบต), หัวเข็ม P2, DS18B20
 */
import type { Placement } from './types';
import type { NetlistElement } from '../sim/netlist';
import type { I2cDevState, I2cSpec } from '../mcu/i2c-bus';
import { DS1307_SQW, DS1307_VPF } from '../mcu/rtc1307';
import { formatClock } from '../mcu/i2c-devices';
import { type Ina3221Part, ina3221Catalog, ina3221Defaults, ina3221PinDefs, validateIna3221, buildIna3221Net, measureIna3221, ina3221ReadingRows, INA3221_SUPPORT_NOTE } from './sensors8-ina';
export type { Ina3221Part } from './sensors8-ina';
import { type Ads1115Part, ads1115Catalog, ads1115Defaults, ads1115PinDefs, validateAds1115, buildAds1115Net, measureAds1115, ads1115ReadingRows, ADS1115_SUPPORT_NOTE } from './sensors8-ads';
export type { Ads1115Part } from './sensors8-ads';
import { type Pca9685Part, pca9685Catalog, pca9685Defaults, pca9685PinDefs, validatePca9685, buildPca9685Net, measurePca9685, pca9685ReadingRows, PCA9685_SUPPORT_NOTE } from './sensors8-pca';
export type { Pca9685Part } from './sensors8-pca';
import { type Mcp4725Part, mcp4725Catalog, mcp4725Defaults, mcp4725PinDefs, validateMcp4725, buildMcp4725Net, measureMcp4725, mcp4725ReadingRows, MCP4725_SUPPORT_NOTE } from './sensors8-dac';
export type { Mcp4725Part } from './sensors8-dac';
import { type Mcp23017Part, mcp23017Catalog, mcp23017Defaults, mcp23017PinDefs, validateMcp23017, buildMcp23017Net, measureMcp23017, mcp23017ReadingRows, MCP23017_SUPPORT_NOTE } from './sensors8-gpx';
export type { Mcp23017Part } from './sensors8-gpx';
import { type Pcf8574Part, pcf8574Catalog, pcf8574Defaults, pcf8574PinDefs, validatePcf8574, buildPcf8574Net, measurePcf8574, pcf8574ReadingRows, PCF8574_SUPPORT_NOTE } from './sensors8-pcf';
export type { Pcf8574Part } from './sensors8-pcf';
import { type Tca9548aPart, tca9548aCatalog, tca9548aDefaults, tca9548aPinDefs, validateTca9548a, buildTca9548aNet, measureTca9548a, tca9548aReadingRows, TCA9548A_SUPPORT_NOTE } from './sensors8-mux';
export type { Tca9548aPart } from './sensors8-mux';

export const SENSOR8_KINDS = ['ds1307', 'ina3221', 'ads1115', 'pca9685', 'mcp4725', 'mcp23017', 'pcf8574', 'tca9548a'] as const;
export type Sensor8Kind = (typeof SENSOR8_KINDS)[number];
export type RtcBattery = 'lir2032' | 'cr2032' | 'none';
export interface Ds1307Part {
  id: string; label: string; kind: 'ds1307'; placement: Placement;
  params: {
    /** เวลาในชิปตอนเริ่มจำลอง "YYYY-MM-DD HH:MM:SS" (ใช้เมื่อ running = true) */
    clock: string;
    /** true = ตั้งเวลาไว้แล้ว นาฬิกาเดิน (CH = 0) · false = ชิปใหม่/ข้อมูลหาย (CH = 1) */
    running: boolean;
    battery: RtcBattery;
    /** แรงดันแบตเมื่อไม่มีโหลด (V) */
    vbat: number;
    /** ไดโอดชาร์จ D1 ยังอยู่บนแผ่น */
    chargeDiode: boolean;
  };
}
export type Sensor8Part = Ds1307Part | Ina3221Part | Ads1115Part | Pca9685Part | Mcp4725Part | Mcp23017Part | Pcf8574Part | Tca9548aPart;
export function isSensor8Kind(k: unknown): k is Sensor8Kind { return (SENSOR8_KINDS as readonly string[]).includes(k as string); }
export function isSensor8(p: { kind: string }): p is Sensor8Part { return isSensor8Kind(p.kind); }

/** แบตเหรียญ: แรงดันระบุ — LIR2032 3.6 V (ลิเทียมไอออนชาร์จได้), CR2032 3.0 V (ลิเทียมปฐมภูมิ ชาร์จไม่ได้) */
export const RTC_BATTERIES: ReadonlyArray<readonly [RtcBattery, string, number]> = [['lir2032', 'LIR2032 (ชาร์จได้ 3.6 V)', 3.6], ['cr2032', 'CR2032 (ชาร์จไม่ได้ 3.0 V)', 3.0], ['none', 'ไม่ใส่แบต', 0]];
/** ความต้านทานภายในแบตเหรียญ — ค่าประมาณ (ไม่ได้มาจากเอกสารของรุ่นใดรุ่นหนึ่ง) */
const R_CELL = 15;
export const RTC_PULL = 4700, RTC_CHG_R = 200;
/** กระแสชิปขณะไม่สื่อสาร — ใช้ค่าสูงสุด ICCS 200 µA (ดาต้าชีต, VCC 5 V) เป็นโหลดคงที่ */
const I_CHIP = 200e-6;

interface PinDef { name: string; label: string; dx: number; dy: number }
export function sensor8PinDefs(p: Sensor8Part): PinDef[] {
  if (p.kind === 'ina3221') return ina3221PinDefs(p);
  if (p.kind === 'ads1115') return ads1115PinDefs(p);
  if (p.kind === 'pca9685') return pca9685PinDefs(p);
  if (p.kind === 'mcp4725') return mcp4725PinDefs(p);
  if (p.kind === 'mcp23017') return mcp23017PinDefs(p);
  if (p.kind === 'pcf8574') return pcf8574PinDefs(p);
  if (p.kind === 'tca9548a') return tca9548aPinDefs(p);
  return [
    { name: 'SQ', label: 'SQ — ขา SQW/OUT ของ DS1307 (open-drain, ดึงขึ้น 4.7 kΩ บนโมดูล) คลื่นสี่เหลี่ยม 1 Hz–32.768 kHz หรือระดับตามบิต OUT', dx: 0, dy: 0 },
    { name: 'DS', label: 'DS — ตำแหน่ง DS18B20 บนแผ่น (โมดูลที่จำลองไม่ได้ใส่ — ไม่มีวงจรต่อ)', dx: 1, dy: 0 },
    { name: 'SCL', label: 'SCL สัญญาณนาฬิกา I²C (ดึงขึ้น 4.7 kΩ ไป VCC) · DS1307 รองรับ 100 kHz เท่านั้น', dx: 2, dy: 0 },
    { name: 'SDA', label: 'SDA ข้อมูล I²C — DS1307 ที่ 0x68 · EEPROM AT24C32 ที่ 0x50 (ดึงขึ้น 4.7 kΩ ไป VCC)', dx: 3, dy: 0 },
    { name: 'VCC', label: 'VCC 5 V (DS1307 รับรอง 4.5–5.5 V) — จ่ายผ่านไดโอดชาร์จแบตด้วย', dx: 4, dy: 0 },
    { name: 'GND', label: 'GND กราวด์', dx: 5, dy: 0 },
    { name: 'BAT', label: 'BAT ขั้วบวกแบตสำรอง (VBAT ของชิป)', dx: 6, dy: 0 },
  ];
}

export function sensor8Defaults(k: Sensor8Kind): Sensor8Part['params'] {
  if (k === 'ina3221') return ina3221Defaults();
  if (k === 'ads1115') return ads1115Defaults();
  if (k === 'pca9685') return pca9685Defaults();
  if (k === 'mcp4725') return mcp4725Defaults();
  if (k === 'mcp23017') return mcp23017Defaults();
  if (k === 'pcf8574') return pcf8574Defaults();
  if (k === 'tca9548a') return tca9548aDefaults();
  return { clock: '2026-01-01 08:00:00', running: true, battery: 'lir2032', vbat: 3.6, chargeDiode: true };
}
export function makeSensor8Part(k: Sensor8Kind, id: string, label: string, placement: Placement): Sensor8Part {
  return { id, label, kind: k, placement, params: sensor8Defaults(k) } as Sensor8Part;
}

export const SENSOR8_CATALOG = [
  {
    kind: 'ds1307', name: 'โมดูลนาฬิกา Tiny RTC (DS1307 + EEPROM AT24C32, I²C)', nameEn: 'Tiny RTC module — DS1307 real-time clock + AT24C32 EEPROM (I²C)', labelPrefix: 'RTC', mount: 'board',
    keywords: ['ds1307', 'tiny rtc', 'tinyrtc', 'rtc', 'real time clock', 'clock', 'at24c32', 'eeprom', 'นาฬิกา', 'เวลา', 'rtclib', 'lir2032', 'cr2032'],
    description: 'หัวเข็ม 7 ขา SQ DS SCL SDA VCC GND BAT · DS1307 ที่ 0x68 (เวลา BCD + RAM 56 ไบต์ 0x08–0x3F, บิต CH หยุดนาฬิกา) · EEPROM 4 KB ที่ 0x50 · ไฟ 5 V (ชิปรับรอง 4.5–5.5 V — ที่ 3.3 V พร้อมแบต 3 V ขึ้นไปชิปจะไม่ตอบ I²C เพราะ VCC ต่ำกว่า 1.25 × VBAT) · แบตสำรอง LIR2032/CR2032/ไม่ใส่ ตั้งในแผงคุณสมบัติ · Arduino: RTClib (RTC_DS1307) · MicroPython: machine.I2C',
  },
  ina3221Catalog,
  ads1115Catalog,
  pca9685Catalog,
  mcp4725Catalog,
  mcp23017Catalog,
  pcf8574Catalog,
  tca9548aCatalog,
] as const;

type NumFn = (errors: string[], where: string, v: unknown, min: number, max: number) => number;
export function validateSensor8(k: Sensor8Kind, p: Record<string, unknown>, where: string, errors: string[], num: NumFn): void {
  if (k === 'ina3221') { validateIna3221(p, where, errors, num); return; }
  if (k === 'ads1115') { validateAds1115(p, where, errors, num); return; }
  if (k === 'pca9685') { validatePca9685(p, where, errors, num); return; }
  if (k === 'mcp4725') { validateMcp4725(p, where, errors, num); return; }
  if (k === 'mcp23017') { validateMcp23017(p, where, errors, num); return; }
  if (k === 'pcf8574') { validatePcf8574(p, where, errors, num); return; }
  if (k === 'tca9548a') { validateTca9548a(p, where, errors, num); return; }
  if (typeof p.clock !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(p.clock)) errors.push(`${where}.clock ต้องเป็น "YYYY-MM-DD HH:MM:SS"`);
  else { const y = Number(p.clock.slice(0, 4)); if (y < 2000 || y > 2099) errors.push(`${where}.clock: DS1307 เก็บปี 2000–2099`); }
  if (typeof p.running !== 'boolean') errors.push(`${where}.running ต้องเป็น true/false`);
  if (!RTC_BATTERIES.some(([k]) => k === p.battery)) errors.push(`${where}.battery ต้องเป็น lir2032 / cr2032 / none`);
  num(errors, `${where}.vbat`, p.vbat, 0, 4.5);
  if (typeof p.chargeDiode !== 'boolean') errors.push(`${where}.chargeDiode ต้องเป็น true/false`);
}

export interface Sensor8NetCtx { n: (pin: string) => number; newNode: () => number; el: (e: NetlistElement) => void; i2c: (s: I2cSpec) => void }
export function buildSensor8Net(part: Sensor8Part, x: Sensor8NetCtx): void {
  if (part.kind === 'ina3221') { buildIna3221Net(part, x); return; }
  if (part.kind === 'ads1115') { buildAds1115Net(part, x); return; }
  if (part.kind === 'pca9685') { buildPca9685Net(part, x); return; }
  if (part.kind === 'mcp4725') { buildMcp4725Net(part, x); return; }
  if (part.kind === 'mcp23017') { buildMcp23017Net(part, x); return; }
  if (part.kind === 'pcf8574') { buildPcf8574Net(part, x); return; }
  if (part.kind === 'tca9548a') { buildTca9548aNet(part, x); return; }
  const id = part.id, pr = part.params, G = x.n('GND'), VCC = x.n('VCC'), BAT = x.n('BAT');
  const R = (k: string, a: number, b: number, r: number) => x.el({ type: 'R', id: `${id}#${k}`, role: 'module', a, b, R: r });
  R('psda', x.n('SDA'), VCC, RTC_PULL); R('pscl', x.n('SCL'), VCC, RTC_PULL); R('psq', x.n('SQ'), VCC, RTC_PULL);
  // ชิป: โหลดกระแสคงที่ ≈ ICCS (แหล่งกระแสแบบ MOS เดียวกับโมดูลอื่น)
  x.el({ type: 'MOS', id: `${id}#iq`, d: VCC, g: G, s: G, pol: 1, vth: -1, kp: 2 * I_CHIP, lambda: 0.003 });
  if (pr.battery !== 'none' && pr.vbat > 0) {
    const cp = x.newNode();
    x.el({ type: 'SUPPLY', id: `${id}#cell`, p: cp, n: G, V: pr.vbat, Rint: 0.01, Ilim: 1 });
    R('rcell', cp, BAT, R_CELL);
  }
  if (pr.chargeDiode) {
    const m = x.newNode();
    x.el({ type: 'D', id: `${id}#d1`, a: VCC, k: m, Is: 2.52e-9, n: 1.752, Rs: 0.568, Bv: 100, Ibv: 1e-4 });
    R('rchg', m, BAT, RTC_CHG_R);
  }
  x.i2c({ id, dev: 'ds1307', vcc: VCC, gnd: G, sda: x.n('SDA'), scl: x.n('SCL'), ad0: -1, addr: 0x68, vMin: 0, vMax: 7, sqw: x.n('SQ'), bat: pr.battery !== 'none' ? BAT : -1, clock: pr.clock, rtcRun: pr.running });
}

export interface Sensor8MeasureCtx { v: (pin: string) => number; linked: (pin: string) => boolean; el: (id: string) => { current: number } | undefined; i2c: I2cDevState | undefined }
type Diag = { severity: 'info' | 'warn' | 'danger'; partId?: string; message: string };

export function measureSensor8(part: Sensor8Part, x: Sensor8MeasureCtx, diags: Diag[]) {
  if (part.kind === 'ina3221') return measureIna3221(part, x, diags);
  if (part.kind === 'ads1115') return measureAds1115(part, x, diags);
  if (part.kind === 'pca9685') return measurePca9685(part, x, diags);
  if (part.kind === 'mcp4725') return measureMcp4725(part, x, diags);
  if (part.kind === 'mcp23017') return measureMcp23017(part, x, diags);
  if (part.kind === 'pcf8574') return measurePcf8574(part, x, diags);
  if (part.kind === 'tca9548a') return measureTca9548a(part, x, diags);
  const id = part.id, L = part.label, pr = part.params, g = x.v('GND'), vcc = x.v('VCC') - g, vbat = x.v('BAT') - g, st = x.i2c, s = st?.sens ?? {};
  const iq = Math.abs(x.el(`${id}#iq`)?.current ?? 0);
  // กระแสเข้าแบต (บวก = ชาร์จ) ผ่านตัวต้านทานภายในแบต: ไหลจาก BAT เข้าเซลล์
  const icell = pr.battery !== 'none' ? -(x.el(`${id}#rcell`)?.current ?? 0) : 0;
  const ichg = Math.abs(x.el(`${id}#rchg`)?.current ?? 0);
  const extra: Record<string, number> = { vcc, vbat, vpf: pr.battery === 'none' ? 0 : DS1307_VPF * Math.max(0, vbat), icell, ichg, clock: st?.clock ?? NaN, control: st?.rtcControl ?? 0, sqwLow: st?.sqwLow ? 1 : 0, timeReads: st?.timeReads ?? 0, timeWrites: st?.timeWrites ?? 0, acks: st?.acks ?? 0, ...s };
  const i = iq + Math.max(0, ichg);
  const r = { current: i, voltage: vcc, power: vcc * i, overRated: false, extra };
  if (vcc < -0.5) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยงกลับขั้ว — ตรวจขา VCC/GND` }); }
  else if (vcc > 7) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: VCC ${vcc.toFixed(1)} V เกินพิกัดสูงสุดสัมบูรณ์ 7.0 V ของ DS1307` }); }
  else if (vcc > 5.5 + 0.05) diags.push({ severity: 'warn', partId: id, message: `${L}: VCC ${vcc.toFixed(2)} V เกินช่วงใช้งาน 4.5–5.5 V ของ DS1307` });
  const vccLinked = x.linked('VCC') && x.linked('GND');
  if (vccLinked && vcc > 1 && vcc < 4.5) {
    if (st && !s.access) diags.push({ severity: 'warn', partId: id, message: `${L}: VCC ${vcc.toFixed(2)} V ต่ำกว่า VPF ≈ ${extra.vpf.toFixed(2)} V (1.25 × VBAT ${vbat.toFixed(2)} V) — DS1307 ห้ามเข้าถึงและใช้แบตสำรอง จึงไม่ตอบ I²C (ที่อยู่ 0x68 หายจาก scan) · ใช้ไฟ 5 V หรือ RTC ที่ทำงาน 3.3 V ได้ (เช่น DS3231)` });
    else diags.push({ severity: 'warn', partId: id, message: `${L}: VCC ${vcc.toFixed(2)} V ต่ำกว่า 4.5 V ที่ DS1307 รับรอง — แอปยังให้ทำงานเพราะไม่มีแบต (VPF ≈ 0) แต่ชิปจริงไม่รับรองผล` });
  }
  if (pr.battery === 'cr2032' && pr.chargeDiode && icell > 50e-6) diags.push({ severity: 'danger', partId: id, message: `${L}: กำลังชาร์จแบต CR2032 ที่ชาร์จไม่ได้ ${(icell * 1e3).toFixed(2)} mA ผ่านไดโอด D1 + 200 Ω — แบตลิเทียมปฐมภูมิอาจบวม/รั่ว · ใช้ LIR2032 หรือถอด D1 (ตั้ง "ไดโอดชาร์จ" ในแผง)` });
  if (st && s.ch && vccLinked && s.access) diags.push({ severity: 'info', partId: id, message: `${L}: นาฬิกาหยุดอยู่ (บิต CH = 1 ในรีจิสเตอร์ 0x00) — ตั้งเวลาโดยเขียนวินาทีให้บิต 7 = 0 (RTClib: rtc.adjust(...) · rtc.isrunning() คืน false ตอนนี้)` });
  if (st && (s.lost ?? 0) > 0) diags.push({ severity: 'info', partId: id, message: `${L}: ไฟ VCC หายขณะไม่มีแบตสำรอง ${s.lost} ครั้ง — เวลาและ RAM หาย (ดาต้าชีต: ค่าหลังจ่ายไฟไม่ได้กำหนด แอปตั้ง CH = 1, 2000-01-01 00:00:00)` });
  return r;
}

/** แถวแผงผลการวัด */
export function sensor8ReadingRows(part: Sensor8Part, x: Record<string, number>): Array<[string, string]> {
  if (part.kind === 'ina3221') return ina3221ReadingRows(part, x);
  if (part.kind === 'ads1115') return ads1115ReadingRows(part, x);
  if (part.kind === 'pca9685') return pca9685ReadingRows(part, x);
  if (part.kind === 'mcp4725') return mcp4725ReadingRows(part, x);
  if (part.kind === 'mcp23017') return mcp23017ReadingRows(part, x);
  if (part.kind === 'pcf8574') return pcf8574ReadingRows(part, x);
  if (part.kind === 'tca9548a') return tca9548aReadingRows(part, x);
  const f2 = (v: number) => `${v.toFixed(2)} V`;
  const rows: Array<[string, string]> = [['ไฟเลี้ยง VCC', f2(x.vcc)], ['แบตสำรอง (BAT)', part.params.battery === 'none' ? 'ไม่ใส่แบต — แอปถือว่า VBAT ของชิป = 0 V (โมดูลจริงมีตัวต้านทานที่ขานี้ซึ่งไม่ได้จำลอง)' : `${f2(x.vbat)} · VPF ≈ ${f2(x.vpf)}`]];
  if (part.params.battery !== 'none') rows.push(['กระแสแบต', Math.abs(x.icell) < 1e-6 ? 'ไม่มี' : x.icell > 0 ? `ชาร์จ ${(x.icell * 1e3).toFixed(2)} mA` : `จ่าย ${(-x.icell * 1e6).toFixed(1)} µA`]);
  rows.push(['แหล่งไฟของชิป', x.running === undefined ? '—' : x.battery ? 'แบตสำรอง (VCC < VBAT) — ไม่ตอบ I²C' : x.access ? 'VCC — ตอบ I²C ที่ 0x68' : 'VCC ต่ำกว่า VPF — ไม่ตอบ I²C']);
  if (Number.isFinite(x.clock)) rows.push(['เวลาในชิป', `${formatClock(x.clock)}${x.ch ? ' · หยุด (CH = 1)' : ''}${x.h12 ? ' · โหมด 12 ชม.' : ''}`]);
  const c = x.control ?? 0;
  rows.push(['ขา SQ', c & 0x10 ? `คลื่นสี่เหลี่ยม ${DS1307_SQW[c & 3] >= 1000 ? `${DS1307_SQW[c & 3] / 1000} kHz` : '1 Hz'}${x.ch ? ' (หยุดเพราะ CH = 1)' : ''}` : `ระดับคงที่ตามบิต OUT = ${c & 0x80 ? '1 (สูง)' : '0 (ต่ำ)'}`]);
  rows.push(['การสื่อสาร', `อ่านเวลา ${x.timeReads ?? 0} · ตั้งเวลา ${x.timeWrites ?? 0} · เขียน RAM ${x.ramWrites ?? 0} ไบต์${x.nacks ? ` · ไม่ตอบ ${x.nacks} ครั้ง` : ''}`]);
  return rows;
}

export const SENSOR8_SUPPORT_NOTE: Record<Sensor8Kind, string> = {
  ina3221: INA3221_SUPPORT_NOTE,
  ads1115: ADS1115_SUPPORT_NOTE,
  pca9685: PCA9685_SUPPORT_NOTE,
  mcp4725: MCP4725_SUPPORT_NOTE,
  mcp23017: MCP23017_SUPPORT_NOTE,
  pcf8574: PCF8574_SUPPORT_NOTE,
  tca9548a: TCA9548A_SUPPORT_NOTE,
  ds1307: 'Tiny RTC (DS1307 + AT24C32): DS1307 ระดับรีจิสเตอร์ตามดาต้าชีต — เวลา/วันที่ BCD 00h–06h, บิต CH หยุด/เดินออสซิลเลเตอร์, โหมด 12/24 ชม., วันในสัปดาห์ผู้ใช้กำหนด, ควบคุม 07h (OUT/SQWE/RS → 1 Hz–32.768 kHz ที่ขา SQ open-drain), RAM 56 ไบต์ 08h–3Fh ตัวชี้วนกลับ 00h, บัฟเฟอร์เวลาซิงก์ทุก START, เขียนวินาที = รีเซ็ตตัวหาร · ไฟ: VCC < 1.25 × VBAT = ไม่ตอบ I²C, VCC < VBAT = ใช้แบต (นาฬิกาเดินต่อ), ไม่มีทั้งสองแหล่ง = ข้อมูลหาย · โมดูล: ดึงขึ้น 4.7 kΩ ที่ SDA/SCL/SQ, ไดโอดชาร์จ 1N4148 + 200 Ω, แบต LIR2032/CR2032/ไม่ใส่, EEPROM AT24C32 ที่ 0x50 · ค่าเริ่มเมื่อข้อมูลหาย (ดาต้าชีตไม่กำหนด): CH = 1, 2000-01-01 00:00:00, RAM 0, ควบคุม 00h · ไม่จำลอง: ความคลาดเคลื่อนของคริสตัล/อุณหภูมิ, ลอจิกที่ VCC ต่ำกว่า 4.5 V (แอปให้ทำงานถึง 2.0 V เมื่อไม่มีแบต — ค่าสมมติ), ความผิดพลาดที่ SCL > 100 kHz (ดาต้าชีต: รองรับ 100 kHz เท่านั้น — แอปไม่ตรวจความถี่), ตัวแบ่งแรงดันแบตบนแผ่น, เวลาเขียน EEPROM, DS18B20 · ทดสอบบน Uno (RTClib), Pico และ ESP32 (MicroPython)',
};
