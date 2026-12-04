/**
 * เซนเซอร์ I²C ชุด 2 (รอบ 88): AHT20, SHT31, BME280, ADXL345, QMC5883L, TCS34725
 * โมดูลมีตัวต้านทานดึงขึ้น SDA/SCL ไปไฟเลี้ยงโมดูล (หรือราง 3.3 V หลังเรกูเลเตอร์บนโมดูล) และตัวต้านทานเลือกที่อยู่ — ชิปตอบเฉพาะธุรกรรมที่ไปถึงจริงทางไฟฟ้า (I2cHub)
 * อุปกรณ์รีจิสเตอร์อยู่ใน src/mcu/i2c-sensors2.ts (BME280 ใน i2c-sensors.ts)
 */
import type { Placement } from './types';
import type { NetlistElement } from '../sim/netlist';
import type { I2cDevState, I2cSpec } from '../mcu/i2c-bus';

export const I2C_SENSOR_KINDS = ['aht20', 'sht31', 'bme280', 'adxl345', 'qmc5883l', 'tcs34725'] as const;
export type I2cSensorKind = (typeof I2C_SENSOR_KINDS)[number];
interface Common { pullUp: number; vMin: number; vMax: number; supplyCurrent: number }
export interface Aht20Part { id: string; label: string; kind: 'aht20'; placement: Placement; params: Common & { temperature: number; humidity: number } }
export interface Sht31Part { id: string; label: string; kind: 'sht31'; placement: Placement; params: Common & { temperature: number; humidity: number } }
export interface Bme280Part { id: string; label: string; kind: 'bme280'; placement: Placement; params: Common & { temperature: number; humidity: number; pressure: number } }
export interface Adxl345Part { id: string; label: string; kind: 'adxl345'; placement: Placement; params: Common & { pitch: number; roll: number } }
export interface Qmc5883lPart { id: string; label: string; kind: 'qmc5883l'; placement: Placement; params: Common & { heading: number; fieldUT: number; incl: number; temperature: number } }
export interface Tcs34725Part { id: string; label: string; kind: 'tcs34725'; placement: Placement; params: Common & { lux: number; red: number; green: number; blue: number; ledLux: number } }
export type I2cSensorPart = Aht20Part | Sht31Part | Bme280Part | Adxl345Part | Qmc5883lPart | Tcs34725Part;

export function isI2cSensorKind(k: unknown): k is I2cSensorKind { return (I2C_SENSOR_KINDS as readonly string[]).includes(k as string); }
export function isI2cSensor(p: { kind: string }): p is I2cSensorPart { return isI2cSensorKind(p.kind); }

/* ============================== ขา ============================== */

interface PinDef { name: string; label: string; dx: number; dy: number }
const row = (xs: Array<[string, string]>): PinDef[] => xs.map(([name, label], i) => ({ name, label, dx: i, dy: 0 }));
const SCL: [string, string] = ['SCL', 'SCL สัญญาณนาฬิกา I²C (ดึงขึ้น 10 kΩ บนโมดูล)'];
const SDA: [string, string] = ['SDA', 'SDA ข้อมูล I²C (ดึงขึ้น 10 kΩ บนโมดูล)'];
const GND: [string, string] = ['GND', 'GND กราวด์'];
export function i2cSensorPinDefs(p: I2cSensorPart): PinDef[] {
  switch (p.kind) {
    case 'aht20': return row([['VCC', 'VCC ไฟเลี้ยง 2.0–5.5 V'], GND, SCL, SDA]);
    case 'sht31': return row([['VIN', 'VIN ไฟเลี้ยง 2.15–5.5 V'], GND, SCL, SDA, ['ADR', 'ADR เลือกที่อยู่ (ดึงลงบนโมดูล → 0x44 · ต่อ VIN → 0x45)'], ['ALR', 'ALR ขาเตือน (แอปไม่จำลองโหมดเตือน)']]);
    case 'bme280': return row([['VCC', 'VCC ไฟเลี้ยง 1.71–3.6 V (ห้าม 5 V)'], GND, SCL, SDA, ['CSB', 'CSB เลือกชิป (ลอย/สูง = โหมด I²C)'], ['SDO', 'SDO เลือกที่อยู่ (ดึงลงบนโมดูล → 0x76 · ต่อ 3V3 → 0x77)']]);
    case 'adxl345': return row([GND, ['VCC', 'VCC ไฟเลี้ยง 3.3–5 V (เรกูเลเตอร์ 3.3 V บนโมดูล)'], ['CS', 'CS (ดึงขึ้นบนโมดูล = โหมด I²C)'], ['INT1', 'INT1 (แอปไม่จำลองขาอินเทอร์รัปต์)'], ['INT2', 'INT2 (แอปไม่จำลอง)'], ['SDO', 'SDO/ALT ADDRESS (ดึงลง → 0x53 · ต่อ VCC → 0x1D)'], SDA, SCL]);
    case 'qmc5883l': return row([['VCC', 'VCC ไฟเลี้ยง 3.3–5 V (เรกูเลเตอร์บนโมดูล)'], GND, SCL, SDA, ['DRDY', 'DRDY ขาข้อมูลพร้อม (แอปไม่จำลอง)']]);
    case 'tcs34725': return row([['LED', 'LED ขาเปิด LED ขาวบนโมดูล (ดึงขึ้น = ติด · ต่อ GND = ดับ)'], ['INT', 'INT (แอปไม่จำลอง)'], SDA, SCL, ['3V3', '3V3 ไฟออกจากเรกูเลเตอร์บนโมดูล (ไม่ต้องต่อ)'], GND, ['VIN', 'VIN ไฟเลี้ยง 3.3–5 V']]);
  }
}
export const VCC_PIN: Record<I2cSensorKind, string> = { aht20: 'VCC', sht31: 'VIN', bme280: 'VCC', adxl345: 'VCC', qmc5883l: 'VCC', tcs34725: 'VIN' };

/* ============================== ค่าเริ่มต้น / คลัง ============================== */

export function i2cSensorDefaults(k: I2cSensorKind): I2cSensorPart['params'] {
  const c = { pullUp: 10000 };
  switch (k) {
    case 'aht20': return { ...c, vMin: 2.0, vMax: 5.5, supplyCurrent: 0.00025, temperature: 30, humidity: 65 };
    case 'sht31': return { ...c, vMin: 2.15, vMax: 5.5, supplyCurrent: 0.0006, temperature: 30, humidity: 65 };
    case 'bme280': return { ...c, vMin: 1.71, vMax: 3.6, supplyCurrent: 0.0007, temperature: 30, humidity: 65, pressure: 1008 };
    case 'adxl345': return { ...c, vMin: 3.0, vMax: 6.0, supplyCurrent: 0.0006, pitch: 0, roll: 0 };
    case 'qmc5883l': return { ...c, vMin: 3.0, vMax: 6.0, supplyCurrent: 0.0006, heading: 0, fieldUT: 41, incl: 16, temperature: 30 };
    case 'tcs34725': return { ...c, vMin: 3.0, vMax: 6.0, supplyCurrent: 0.0006, lux: 300, red: 200, green: 40, blue: 40, ledLux: 300 };
  }
}
export function makeI2cSensorPart(k: I2cSensorKind, id: string, label: string, placement: Placement): I2cSensorPart {
  return { id, label, kind: k, placement, params: i2cSensorDefaults(k) } as I2cSensorPart;
}

export const I2C_SENSOR_CATALOG = [
  {
    kind: 'aht20', name: 'โมดูลอุณหภูมิ/ความชื้น AHT20 (I²C)', nameEn: 'AHT20 temperature + humidity module (I²C)', labelPrefix: 'U',
    keywords: ['aht20', 'aht10', 'humidity', 'temperature', 'ความชื้น', 'อุณหภูมิ', 'i2c', 'สถานีอากาศ', 'weather'],
    description: 'โมดูล 4 ขา VCC GND SCL SDA (2.0–5.5 V) · ที่อยู่ 0x38 · หลังจ่ายไฟรอ ≥ 20 ms (เอกสารแนะนำ 40 ms) · สั่งวัด 0xAC 0x33 0x00 รอ 80 ms แล้วอ่าน 7 ไบต์ (สถานะ ความชื้น 20 บิต อุณหภูมิ 20 บิต CRC-8) · RH = S/2²⁰ × 100 % · T = S/2²⁰ × 200 − 50 °C · ตั้งอุณหภูมิและความชื้นในแผงคุณสมบัติ',
  },
  {
    kind: 'sht31', name: 'โมดูลอุณหภูมิ/ความชื้น SHT31 (GY-SHT31-D, I²C)', nameEn: 'SHT31 temperature + humidity module (GY-SHT31-D), I²C', labelPrefix: 'U',
    keywords: ['sht31', 'sht30', 'sht3x', 'humidity', 'temperature', 'ความชื้น', 'อุณหภูมิ', 'i2c', 'สถานีอากาศ'],
    description: 'โมดูล 6 ขา VIN GND SCL SDA ADR ALR (2.15–5.5 V) · ที่อยู่ 0x44 (ADR ดึงลง) หรือ 0x45 · คำสั่ง 16 บิต เช่น 0x2400 วัดความทำซ้ำสูง (≤ 15 ms) — ระหว่างวัดชิปไม่ตอบที่อยู่ (NACK) · อ่าน 6 ไบต์ T, CRC, RH, CRC (CRC-8 พหุนาม 0x31) · T = −45 + 175·S/65535 · RH = 100·S/65535',
  },
  {
    kind: 'bme280', name: 'โมดูลอุณหภูมิ/ความชื้น/ความกดอากาศ BME280 (GY-BME280, I²C)', nameEn: 'BME280 temperature + humidity + pressure module (GY-BME280), I²C', labelPrefix: 'U',
    keywords: ['bme280', 'humidity', 'pressure', 'barometer', 'ความชื้น', 'ความกดอากาศ', 'อุณหภูมิ', 'i2c', 'สถานีอากาศ', 'weather'],
    description: 'โมดูล 6 ขา VCC (3.3 V ไม่มีเรกูเลเตอร์) GND SCL SDA CSB SDO · ที่อยู่ 0x76/0x77 · chip id 0x60 · เหมือน BMP280 เพิ่มความชื้น: ctrl_hum (0xF2) มีผลหลังเขียน ctrl_meas (0xF4) · ค่าดิบความชื้น 16 บิตที่ 0xFD–0xFE ชดเชยด้วยค่าปรับเทียบ H1 (0xA1) และ H2–H6 (0xE1–0xE7)',
  },
  {
    kind: 'adxl345', name: 'โมดูลวัดความเร่ง 3 แกน ADXL345 (GY-291, I²C)', nameEn: 'ADXL345 3-axis accelerometer module (GY-291), I²C', labelPrefix: 'U',
    keywords: ['adxl345', 'gy-291', 'accelerometer', 'tilt', 'ความเร่ง', 'เอียง', 'แกน', 'i2c', 'ตรวจการล้ม'],
    description: 'โมดูล 8 ขา GND VCC CS INT1 INT2 SDO SDA SCL (3.3–5 V ผ่านเรกูเลเตอร์บนโมดูล) · ที่อยู่ 0x53 (SDO ต่ำ) / 0x1D · DEVID 0xE5 · หลังจ่ายไฟอยู่ในโหมดพัก ต้องตั้ง POWER_CTL (0x2D) = 0x08 · ข้อมูล 0x32–0x37 ไบต์ต่ำก่อน · ±2 g ความละเอียดเต็ม 3.9 mg/LSB (256 LSB/g) · ตั้งมุมเอียงในแผงคุณสมบัติ',
  },
  {
    kind: 'qmc5883l', name: 'โมดูลเข็มทิศดิจิทัล QMC5883L (GY-271, I²C)', nameEn: 'QMC5883L 3-axis magnetometer / compass module (GY-271), I²C', labelPrefix: 'U',
    keywords: ['qmc5883l', 'hmc5883l', 'gy-271', 'compass', 'magnetometer', 'เข็มทิศ', 'ทิศ', 'แม่เหล็ก', 'i2c'],
    description: 'โมดูล 5 ขา VCC GND SCL SDA DRDY (3.3–5 V) · ที่อยู่ 0x0D (ไม่ใช่ 0x1E ของ HMC5883L — โมดูล GY-271 รุ่นใหม่ส่วนใหญ่เป็นชิปนี้) · ID 0x0D = 0xFF · ตั้งรีจิสเตอร์ 0x0B = 0x01 และ 0x09 (โหมดต่อเนื่อง) · ข้อมูล X Y Z ที่ 0x00–0x05 ไบต์ต่ำก่อน · ±2 G = 12,000 LSB/G · ตั้งทิศที่หันและสนามแม่เหล็กโลกในแผงคุณสมบัติ',
  },
  {
    kind: 'tcs34725', name: 'โมดูลเซนเซอร์สี TCS34725 (I²C)', nameEn: 'TCS34725 RGB color sensor module (I²C)', labelPrefix: 'U',
    keywords: ['tcs34725', 'color', 'colour', 'rgb', 'สี', 'แยกสี', 'คัดแยก', 'i2c'],
    description: 'โมดูล 7 ขา LED INT SDA SCL 3V3 GND VIN (3.3–5 V) · LED ขาวบนโมดูลส่องวัตถุ (ต่อขา LED ลง GND เพื่อดับ) · ที่อยู่ 0x29 · ไบต์คำสั่งต้องตั้งบิต 7 (0x80 | ที่อยู่ · 0xA0 = เพิ่มที่อยู่อัตโนมัติ) · ID 0x12 = 0x44 · ENABLE (0x00) = 0x03 · เวลารวม 2.4 ms × (256 − ATIME) · ข้อมูล C R G B 16 บิตที่ 0x14–0x1B · ตั้งสีวัตถุและแสงในแผงคุณสมบัติ',
  },
] as const;

/* ============================== ตรวจไฟล์ ============================== */

type NumFn = (errors: string[], where: string, v: unknown, min: number, max: number) => number;
export function validateI2cSensor(kind: I2cSensorKind, p: Record<string, unknown>, where: string, errors: string[], num: NumFn): void {
  num(errors, `${where}.pullUp`, p.pullUp, 100, 1e6); num(errors, `${where}.vMin`, p.vMin, 0, 10); num(errors, `${where}.vMax`, p.vMax, 1, 12); num(errors, `${where}.supplyCurrent`, p.supplyCurrent, 1e-7, 0.5);
  const th = () => { num(errors, `${where}.temperature`, p.temperature, -40, 125); num(errors, `${where}.humidity`, p.humidity, 0, 100); };
  switch (kind) {
    case 'aht20': case 'sht31': th(); break;
    case 'bme280': th(); num(errors, `${where}.pressure`, p.pressure, 300, 1100); break;
    case 'adxl345': num(errors, `${where}.pitch`, p.pitch, -180, 180); num(errors, `${where}.roll`, p.roll, -180, 180); break;
    case 'qmc5883l': num(errors, `${where}.heading`, p.heading, 0, 360); num(errors, `${where}.fieldUT`, p.fieldUT, 0, 800); num(errors, `${where}.incl`, p.incl, -90, 90); num(errors, `${where}.temperature`, p.temperature, -40, 85); break;
    case 'tcs34725': num(errors, `${where}.lux`, p.lux, 0, 100000); num(errors, `${where}.ledLux`, p.ledLux, 0, 10000); for (const k of ['red', 'green', 'blue']) num(errors, `${where}.${k}`, p[k], 0, 255); break;
  }
}

/* ============================== netlist ============================== */

export interface I2cNetCtx { n: (pin: string) => number; el: (e: NetlistElement) => void; i2c: (s: I2cSpec) => void }
export function buildI2cSensorNet(part: I2cSensorPart, x: I2cNetCtx): void {
  const pr = part.params, id = part.id;
  const VCC = x.n(VCC_PIN[part.kind]), G = x.n('GND'), SCLn = x.n('SCL'), SDAn = x.n('SDA');
  x.el({ type: 'R', id: `${id}#pscl`, role: 'module', a: SCLn, b: VCC, R: pr.pullUp });
  x.el({ type: 'R', id: `${id}#psda`, role: 'module', a: SDAn, b: VCC, R: pr.pullUp });
  x.el({ type: 'R', id: `${id}#load`, role: 'module', a: VCC, b: G, R: 3.3 / pr.supplyCurrent });
  let sel = -1;
  const down = (pin: string) => { sel = x.n(pin); x.el({ type: 'R', id: `${id}#p${pin.toLowerCase()}`, role: 'module', a: sel, b: G, R: 10000 }); };
  const up = (pin: string) => x.el({ type: 'R', id: `${id}#p${pin.toLowerCase()}`, role: 'module', a: x.n(pin), b: VCC, R: 10000 });
  const base = { id, vcc: VCC, gnd: G, sda: SDAn, scl: SCLn, vMin: pr.vMin, vMax: pr.vMax };
  switch (part.kind) {
    case 'aht20': x.i2c({ ...base, ad0: -1, dev: 'aht20', addr: 0x38, temperature: part.params.temperature, humidity: part.params.humidity }); break;
    case 'sht31': down('ADR'); x.i2c({ ...base, ad0: sel, dev: 'sht31', addr: 0x44, temperature: part.params.temperature, humidity: part.params.humidity }); break;
    case 'bme280': down('SDO'); up('CSB'); x.i2c({ ...base, ad0: sel, dev: 'bme280', addr: 0x76, temperature: part.params.temperature, humidity: part.params.humidity, pressure: part.params.pressure }); break;
    case 'adxl345': down('SDO'); up('CS'); x.i2c({ ...base, ad0: sel, dev: 'adxl345', addr: 0x53, pitch: part.params.pitch, roll: part.params.roll }); break;
    case 'qmc5883l': x.i2c({ ...base, ad0: -1, dev: 'qmc5883l', addr: 0x0d, heading: part.params.heading, fieldUT: part.params.fieldUT, incl: part.params.incl, temperature: part.params.temperature }); break;
    case 'tcs34725': {
      up('LED');
      const p2 = part.params;
      x.i2c({ ...base, ad0: -1, dev: 'tcs34725', addr: 0x29, lux: p2.lux, color: [p2.red / 255, p2.green / 255, p2.blue / 255], ledLux: p2.ledLux, led: x.n('LED') });
      break;
    }
  }
}

/* ============================== การวัด ============================== */

export interface I2cMeasureCtx {
  v: (pin: string) => number;
  linked: (pin: string) => boolean;
  el: (id: string) => { current: number } | undefined;
  st: I2cDevState | undefined;
  /** ขา GPIO ของบอร์ด 3.3 V ในเน็ตเดียวกับขานี้ */
  mcu3v3: (pin: string) => string[];
}
const NAME: Record<I2cSensorKind, string> = { aht20: 'AHT20', sht31: 'SHT31', bme280: 'BME280', adxl345: 'ADXL345', qmc5883l: 'QMC5883L', tcs34725: 'TCS34725' };
export function measureI2cSensor(part: I2cSensorPart, x: I2cMeasureCtx, diags: Array<{ severity: 'info' | 'warn' | 'danger'; partId?: string; message: string }>) {
  const pr = part.params, id = part.id, L = part.label, nm = NAME[part.kind], st = x.st;
  const g = x.v('GND'), vcc = x.v(VCC_PIN[part.kind]) - g;
  const i = Math.abs(x.el(`${id}#load`)?.current ?? 0);
  const defAddr = { aht20: 0x38, sht31: 0x44, bme280: 0x76, adxl345: 0x53, qmc5883l: 0x0d, tcs34725: 0x29 }[part.kind];
  const extra: Record<string, number> = { vcc, vsda: x.v('SDA') - g, vscl: x.v('SCL') - g, powered: st?.powered ? 1 : 0, acks: st?.acks ?? 0, addr: st?.addr ?? defAddr, conflicts: st?.conflicts ?? 0, ...(st?.sens ?? {}) };
  if (part.kind === 'tcs34725') extra.led = st?.powered && x.v('LED') - g > 1.2 ? 1 : 0;
  const r = { current: i, voltage: vcc, power: vcc * i, overRated: false, extra };
  const wired = [VCC_PIN[part.kind], 'GND', 'SDA', 'SCL'].every((p) => x.linked(p));
  if (vcc < -0.5) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยงกลับขั้ว — ตรวจขา ${VCC_PIN[part.kind]}/GND ของโมดูล` }); }
  else if (vcc > pr.vMax + 0.3) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยง ${vcc.toFixed(1)} V เกินพิกัด ${pr.vMax} V ของ ${nm}${part.kind === 'bme280' ? ' — โมดูล GY-BME280 ไม่มีเรกูเลเตอร์ ต่อ VCC กับ 3V3' : ''}` }); }
  else if (wired && vcc < pr.vMin) diags.push({ severity: 'info', partId: id, message: `${L}: ไฟเลี้ยง ${vcc.toFixed(2)} V ต่ำกว่า ${pr.vMin} V — ${nm} ไม่ทำงาน ไม่ตอบบนบัส I²C` });
  for (const line of ['SDA', 'SCL'] as const) {
    const v = line === 'SDA' ? extra.vsda : extra.vscl;
    if (v > 3.6 && vcc > 3.6) for (const m of x.mcu3v3(line)) diags.push({ severity: 'danger', partId: id, message: `${L}: สาย ${line} ถูกดึงขึ้นถึง ${v.toFixed(1)} V (ตัวต้านทานดึงขึ้นบนโมดูลต่อกับไฟเลี้ยงโมดูล) — เกินขา ${m} ที่ทนได้ 3.3 V ให้ใช้ไฟเลี้ยงโมดูลจาก 3V3` });
  }
  if ((st?.conflicts ?? 0) > 0) diags.push({ severity: 'warn', partId: id, message: `${L}: ที่อยู่ 0x${extra.addr.toString(16)} ซ้ำกับอุปกรณ์อื่นบนบัสเดียวกัน — ทั้งสองตอบพร้อมกัน ค่าที่อ่านได้ผิด` });
  const s = st?.sens;
  if (st && s) {
    if (part.kind === 'adxl345' && !s.measuring && (s.reads ?? 0) > 1) diags.push({ severity: 'info', partId: id, message: `${L}: ADXL345 ยังอยู่ในโหมดพัก (ค่าเริ่มต้นหลังจ่ายไฟ) อ่านได้ 0 ทุกแกน — เขียน POWER_CTL: i2c.writeto_mem(0x${extra.addr.toString(16)}, 0x2D, b'\\x08')` });
    if (part.kind === 'qmc5883l' && !s.cont && (s.reads ?? 0) > 1) diags.push({ severity: 'info', partId: id, message: `${L}: QMC5883L ยังอยู่ในโหมดพัก — เขียน 0x0B = 0x01 และ 0x09 = 0x1D (ต่อเนื่อง 200 Hz ±8 G) หรือ 0x0D (±2 G)` });
    if (part.kind === 'tcs34725' && !s.on && (s.reads ?? 0) > 1) diags.push({ severity: 'info', partId: id, message: `${L}: TCS34725 ยังไม่เปิด — เขียน ENABLE: i2c.writeto_mem(0x29, 0x80, b'\\x03') แล้วรอเวลารวมหนึ่งรอบก่อนอ่าน` });
    if (part.kind === 'tcs34725' && s.on && Math.max(s.c ?? 0) >= Math.min(65535, 1024 * (256 - (s.atime ?? 255)))) diags.push({ severity: 'info', partId: id, message: `${L}: ช่อง clear อิ่มตัว (นับเต็ม) — ลดอัตราขยาย (CONTROL 0x0F) หรือลดเวลารวม (ATIME)` });
    if (part.kind === 'bme280' && (st.dataReads ?? 0) > 1 && (s.osH ?? 0) === 0) diags.push({ severity: 'info', partId: id, message: `${L}: ยังไม่ได้เปิดการวัดความชื้น — เขียน ctrl_hum (0xF2) = 0x01 ก่อน แล้วเขียน ctrl_meas (0xF4) อีกครั้ง (ctrl_hum มีผลหลังเขียน ctrl_meas)` });
    if (part.kind === 'sht31' && (s.nacks ?? 0) > 0 && (s.meas ?? 0) > 0) extra.nacks = s.nacks;
  }
  return r;
}

export const I2C_SENSOR_SUPPORT_NOTE: Record<I2cSensorKind, string> = {
  aht20: 'AHT20: คำสั่ง 0x71/0xBE/0xAC/0xBA, บิต busy ระหว่างวัด 80 ms, ข้อมูล 20 บิต + CRC-8 ตามเอกสาร Aosong · รอ 20 ms หลังจ่ายไฟก่อนตอบ · ไม่จำลองความคลาดเคลื่อน/สัญญาณรบกวน (±2 %RH, ±0.3 °C) และความร้อนจากการวัดถี่',
  sht31: 'SHT31: คำสั่งวัดครั้งเดียว 6 แบบ, NACK ระหว่างวัด (เวลาสูงสุด 15/6/4 ms) และเมื่อไม่มีข้อมูล, CRC-8, สถานะ, รีเซ็ต, ฮีตเตอร์ (+1.5 °C — ค่าสมมติ) · คำสั่งแบบยืดสัญญาณนาฬิกาให้ผลทันที (ไม่จำลองการยืด) · ไม่จำลองโหมดวัดต่อเนื่อง (0x2xxx + 0xE000) และขา ALERT',
  bme280: 'BME280: ส่วนอุณหภูมิ/ความกดเหมือน BMP280 + ความชื้น 16 บิตตามสูตรชดเชยในเอกสาร Bosch (ค่าปรับเทียบตัวอย่างในช่วงปกติ) · ctrl_hum มีผลหลังเขียน ctrl_meas · ความชื้นไม่ผ่าน IIR · ไม่จำลองสัญญาณรบกวน/ความคลาดเคลื่อน ±3 %RH',
  adxl345: 'ADXL345: DEVID, POWER_CTL, DATA_FORMAT (ช่วง ความละเอียดเต็ม ชิดซ้าย/ขวา), BW_RATE, ออฟเซ็ต OFSX–OFSZ, DATA_READY, ข้อมูล 6 ไบต์ · ความเร่งจากมุมเอียงที่ตั้ง (1 g) · ไม่จำลองการสั่น/การตก/แตะ (tap) FIFO และขา INT',
  qmc5883l: 'QMC5883L: รีจิสเตอร์ 0x00–0x0D, โหมดพัก/ต่อเนื่อง, ช่วง ±2/±8 G (12000/3000 LSB/G), DRDY, OVL, ROL_PNT, รีเซ็ต · สนามโลกจากทิศที่หันและมุมก้มที่ตั้ง (ไม่มีสนามรบกวนจากเหล็ก/มอเตอร์ — ของจริงต้องสอบเทียบ hard/soft iron) · ไม่จำลองขา DRDY',
  tcs34725: 'TCS34725: ไบต์คำสั่ง, ENABLE, ATIME, CONTROL, ID, STATUS (AVALID), ข้อมูล C R G B พร้อมการตรึงไบต์สูง · จำนวนนับเป็นแบบจำลองเพื่อการสอน (ช่อง clear จาก responsivity ในเอกสาร, R/G/B = 0.4 × clear × สีวัตถุ) · LED ขาวบนโมดูลเพิ่มแสงตามค่าที่ตั้ง · ไม่จำลองสเปกตรัมจริง โหมดรอ (WEN) และอินเทอร์รัปต์',
};
