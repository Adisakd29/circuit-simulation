/**
 * อุปกรณ์ชุด 8 (รอบ 99): โมดูล ADC 16 บิต 4 ขาเข้า ADS1115 (I²C 0x48–0x4B) — ชิป: src/mcu/ads1115.ts
 *
 * วงจรโมดูล: ดึงขึ้น 10 kΩ ที่ SDA/SCL ไป VDD (ตามคู่มือบอร์ดฝ่าวงจร ADS1115 ที่มีเอกสาร) · ขา ADDR ดึงลง 10 kΩ (ค่าสมมติ —
 *   เอกสารบอกเพียงว่าค่าเริ่มคือ 0x48) · ขา ALRT open-drain ไม่มีตัวดึงขึ้นบนโมดูล (เอกสารไม่ระบุ) · กระแส 150 µA (ตามคู่มือบอร์ด, โหมดต่อเนื่อง)
 * การจัดขา: VDD GND SCL SDA ADDR ALRT A0 A1 A2 A3 (แบบโมดูลทั่วไป — ไม่ตรงกับผลิตภัณฑ์ใดเฉพาะ)
 */
import type { Placement } from './types';
import type { NetlistElement } from '../sim/netlist';
import type { I2cDevState, I2cSpec } from '../mcu/i2c-bus';
import { ADS_DR, ADS_FSR } from '../mcu/ads1115';

export interface Ads1115Part {
  id: string; label: string; kind: 'ads1115'; placement: Placement;
  params: {
    /** ตัวต้านทานดึงลงที่ขา ADDR บนโมดูล (Ω, 0 = ไม่มี) — ค่าไม่มีในเอกสาร แอปตั้ง 10 kΩ ให้ค่าเริ่มเป็น 0x48 ตามคู่มือบอร์ด */
    addrPullDown: number;
  };
}
const I_CHIP = 150e-6;
export const ADS_PULL = 10e3;
const PINS = ['VDD', 'GND', 'SCL', 'SDA', 'ADDR', 'ALRT', 'A0', 'A1', 'A2', 'A3'];

interface PinDef { name: string; label: string; dx: number; dy: number }
export function ads1115PinDefs(_p: Ads1115Part): PinDef[] {
  const L: Record<string, string> = {
    VDD: 'VDD ไฟเลี้ยง 2.0–5.5 V', GND: 'GND กราวด์ (ขาเข้าแบบปลายเดียววัดเทียบขานี้)', SCL: 'SCL I²C (ดึงขึ้น 10 kΩ ไป VDD)', SDA: 'SDA I²C (ดึงขึ้น 10 kΩ ไป VDD)',
    ADDR: 'ADDR เลือกที่อยู่: GND (หรือปล่อย — ดึงลงบนโมดูล) 0x48 · VDD 0x49 · SDA 0x4A · SCL 0x4B', ALRT: 'ALRT (ALERT/RDY) open-drain — ตัวเปรียบเทียบ หรือสัญญาณแปลงเสร็จ · ไม่มีตัวดึงขึ้นบนโมดูล',
    A0: 'A0 ขาเข้าแอนะล็อก (ห้ามเกิน VDD + 0.3 V หรือต่ำกว่า GND − 0.3 V)', A1: 'A1 ขาเข้าแอนะล็อก (คู่ต่าง A0−A1)', A2: 'A2 ขาเข้าแอนะล็อก', A3: 'A3 ขาเข้าแอนะล็อก (คู่ต่าง A2−A3, A0/A1−A3)',
  };
  return PINS.map((name, i) => ({ name, label: L[name], dx: i, dy: 0 }));
}
export function ads1115Defaults(): Ads1115Part['params'] { return { addrPullDown: 10e3 }; }

export const ads1115Catalog = {
  kind: 'ads1115', name: 'โมดูล ADC 16 บิต 4 ช่อง ADS1115 (I²C)', nameEn: 'ADS1115 16-bit 4-channel delta-sigma ADC with PGA (I²C)', labelPrefix: 'ADC', mount: 'board',
  keywords: ['ads1115', 'ads1x15', 'adc', '16 bit', '16-bit', 'analog', 'pga', 'แอนะล็อก', 'วัดแรงดัน', 'adafruit_ads1x15'],
  description: 'หัวเข็ม 10 ขา VDD GND SCL SDA ADDR ALRT A0–A3 · ADC 16 บิต ปลายเดียว 4 ช่องหรือคู่ต่าง · PGA ±6.144…±0.256 V · 8–860 ตัวอย่าง/วินาที · ครั้งเดียว/ต่อเนื่อง · ตัวเปรียบเทียบ + ขา ALERT/RDY · ที่อยู่ 0x48–0x4B ตามขา ADDR · ไฟ 2.0–5.5 V · Arduino: Adafruit_ADS1X15 · MicroPython: machine.I2C',
} as const;

type NumFn = (errors: string[], where: string, v: unknown, min: number, max: number) => number;
export function validateAds1115(p: Record<string, unknown>, where: string, errors: string[], num: NumFn): void { num(errors, `${where}.addrPullDown`, p.addrPullDown, 0, 1e7); }

export interface AdsNetCtx { n: (pin: string) => number; newNode: () => number; el: (e: NetlistElement) => void; i2c: (s: I2cSpec) => void }
export function buildAds1115Net(part: Ads1115Part, x: AdsNetCtx): void {
  const id = part.id, G = x.n('GND'), V = x.n('VDD');
  const R = (k: string, a: number, b: number, r: number) => x.el({ type: 'R', id: `${id}#${k}`, role: 'module', a, b, R: r });
  R('psda', x.n('SDA'), V, ADS_PULL); R('pscl', x.n('SCL'), V, ADS_PULL); if (part.params.addrPullDown > 0) R('paddr', x.n('ADDR'), G, part.params.addrPullDown);
  // ขาเข้า A0–A3: ตัวต้านทาน 1 GΩ ไปกราวด์ให้เน็ตเข้าระบบสมการ (เช่น ต่อขาไฟ 3V3 ของบอร์ดเข้าขา A ตรง ๆ ก็มีแหล่งจ่าย) —
  //   ไม่ใช่อิมพีแดนซ์จริงของชิป (ดาต้าชีต: หลาย MΩ ขึ้นกับ PGA — ไม่จำลอง)
  for (const c of ['A0', 'A1', 'A2', 'A3']) { const a = x.n(c); if (a !== G) R(`in${c}`, a, G, 1e9); }
  x.el({ type: 'MOS', id: `${id}#iq`, d: V, g: G, s: G, pol: 1, vth: -1, kp: 2 * I_CHIP, lambda: 0.003 });
  x.i2c({ id, dev: 'ads1115', vcc: V, gnd: G, sda: x.n('SDA'), scl: x.n('SCL'), ad0: -1, addr: 0x48, vMin: 2.0, vMax: 6, ain: ['A0', 'A1', 'A2', 'A3'].map((p) => x.n(p)), alrt: x.n('ALRT'), addrPin: x.n('ADDR') });
}

export interface AdsMeasureCtx { v: (pin: string) => number; linked: (pin: string) => boolean; el: (id: string) => { current: number } | undefined; i2c: I2cDevState | undefined }
type Diag = { severity: 'info' | 'warn' | 'danger'; partId?: string; message: string };
export function measureAds1115(part: Ads1115Part, x: AdsMeasureCtx, diags: Diag[]) {
  const id = part.id, L = part.label, g = x.v('GND'), vdd = x.v('VDD') - g, s = x.i2c?.sens ?? {};
  const iq = Math.abs(x.el(`${id}#iq`)?.current ?? 0);
  const extra: Record<string, number> = { vdd, ...s };
  for (let c = 0; c < 4; c++) {
    const v = x.v(`A${c}`) - g; extra[`a${c}`] = v;
    if (!x.linked(`A${c}`) || !x.linked('VDD')) continue;
    if (v > vdd + 0.3 + 0.02) diags.push({ severity: 'danger', partId: id, message: `${L}: ขา A${c} ${v.toFixed(2)} V เกิน VDD + 0.3 V (${(vdd + 0.3).toFixed(2)} V) — ดาต้าชีตห้ามป้อนเกินค่านี้ (ใช้ตัวแบ่งแรงดัน)` });
    else if (v < -0.3 - 0.02) diags.push({ severity: 'danger', partId: id, message: `${L}: ขา A${c} ${v.toFixed(2)} V ต่ำกว่า GND − 0.3 V` });
  }
  const r = { current: iq, voltage: vdd, power: vdd * iq, overRated: false, extra };
  if (vdd < -0.3) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยงกลับขั้ว — ตรวจ VDD/GND` }); }
  else if (vdd > 5.5 + 0.05) diags.push({ severity: 'warn', partId: id, message: `${L}: VDD ${vdd.toFixed(2)} V เกิน 5.5 V ที่ ADS1115 รับได้` });
  else if (x.linked('VDD') && vdd > 0.5 && vdd < 2.0) diags.push({ severity: 'warn', partId: id, message: `${L}: VDD ${vdd.toFixed(2)} V ต่ำกว่า 2.0 V — ชิปไม่ทำงาน` });
  if (s.config !== undefined && s.fsr !== undefined && (s.conv === 32767 || s.conv === -32768) && s.conversions > 0)
    diags.push({ severity: 'info', partId: id, message: `${L}: ผลแปลงตันที่ขอบช่วง (${s.conv}) — แรงดันขาเข้าเกินช่วง PGA ±${s.fsr} V ให้เลือกช่วงที่กว้างขึ้น` });
  return r;
}

const MUX = ['A0 − A1', 'A0 − A3', 'A1 − A3', 'A2 − A3', 'A0 − GND', 'A1 − GND', 'A2 − GND', 'A3 − GND'];
export function ads1115ReadingRows(_part: Ads1115Part, x: Record<string, number>): Array<[string, string]> {
  const rows: Array<[string, string]> = [['ไฟเลี้ยง VDD', `${x.vdd.toFixed(2)} V`], ['ขาเข้า (วงจร)', [0, 1, 2, 3].map((c) => `A${c} ${x[`a${c}`].toFixed(4)} V`).join(' · ')]];
  if (x.config !== undefined) {
    const c = x.config;
    rows.push(['การตั้งค่า', `0x${c.toString(16).toUpperCase().padStart(4, '0')} · ${MUX[(c >> 12) & 7]} · ±${ADS_FSR[(c >> 9) & 7]} V · ${ADS_DR[(c >> 5) & 7]} SPS · ${c & 0x100 ? 'ครั้งเดียว' : 'ต่อเนื่อง'} · ที่อยู่ 0x${(x.addr ?? 0x48).toString(16)}`]);
    rows.push(['ผลแปลงล่าสุด', x.conversions ? `${x.conv} (${x.volts.toFixed(5)} V) · แปลงแล้ว ${x.conversions} ครั้ง` : 'ยังไม่ได้แปลง']);
    rows.push(['ขา ALRT', (c & 3) === 3 ? 'ปิด (ลอย — COMP_QUE = 11)' : x.alrt ? 'ต่ำ' : 'ปล่อย']);
  }
  return rows;
}

export const ADS1115_SUPPORT_NOTE = 'ADS1115: ระดับรีจิสเตอร์ตามดาต้าชีต TI SBAS444E — ตัวชี้ P[1:0], config 8583h (OS เริ่มแปลง/สถานะ, MUX 8 แบบ ปลายเดียว/คู่ต่าง, PGA ±6.144…±0.256 V, ครั้งเดียว/ต่อเนื่อง, 8–860 SPS), ผลแปลง 16 บิตค่าเชิงซ้อนสอง ตันที่ขอบ, ตัวเปรียบเทียบดิจิทัล (ดั้งเดิม/หน้าต่าง, คิว 1/2/4, แลตช์ล้างเมื่ออ่านผลแปลง, ขั้ว), โหมด conversion-ready (ต่อเนื่อง = พัลส์ ≈ 8 µs, ครั้งเดียว = แอกทีฟเมื่อแปลงเสร็จ), ที่อยู่ 0x48–0x4B ตามขา ADDR (GND/VDD/SDA/SCL) · ขา ALRT open-drain ในวงจร · โมดูล: ดึงขึ้น 10 kΩ ที่ SDA/SCL, ADDR ดึงลง 10 kΩ (ค่าสมมติ), กระแส 150 µA · ไม่จำลอง: ความคลาดเคลื่อน ±10 % ของอัตราข้อมูล, สัญญาณรบกวน/ออฟเซ็ต/ความคลาดเคลื่อนของ PGA, อิมพีแดนซ์ขาเข้า (ถือว่าสูงมาก), การเฉลี่ยระหว่างช่วงแปลง (สุ่มค่าตอนแปลงเสร็จ), เวลาตื่นจาก power-down, SMBus alert response · การจัดขาเป็นแบบโมดูลทั่วไป · ทดสอบบน Uno (Adafruit_ADS1X15), Pico และ ESP32 (MicroPython) · ข้อสมมติ: เขียน OS = 1 พร้อมโหมดครั้งเดียวขณะอยู่โหมดต่อเนื่อง = เริ่มแปลงครั้งเดียวใหม่ · ขาเข้า A0–A3 มีตัวต้านทาน 1 GΩ ไปกราวด์เพื่อให้เน็ตเข้าระบบสมการ (ไม่ใช่อิมพีแดนซ์จริง)';
