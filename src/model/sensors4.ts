/**
 * เซนเซอร์ชุด 4 (รอบ 90)
 *   - โมดูล MAX6675 + เทอร์โมคัปเปิลชนิด K: แรงเคลื่อนไฟฟ้าของหัววัดอยู่ในวงจรที่คำนวณ (ฟังก์ชัน NIST) · MAX6675 อ่านผ่าน SPI แบบอ่านอย่างเดียว
 *   - โมดูลวัดกระแส ACS712 (5/20/30 A): ตัวนำ IP+→IP− 1.2 mΩ แยกจากวงจรขาออก · VIOUT = VCC/2 + ความไว × กระแส (ในวงจรที่คำนวณ)
 *   - โมดูล GPS NEO-6M (GY-NEO6MV2): UART 9600 ส่ง NMEA ทุก 1 s · ตำแหน่ง/ความเร็ว/จำนวนดาวเทียมตั้งในแผงคุณสมบัติ
 * ส่วนโปรโตคอล/เวลาของ MAX6675 และ GPS อยู่ใน src/mcu/wire-devices.ts
 */
import type { Placement } from './types';
import type { NetlistElement } from '../sim/netlist';
import type { WireDevState, WireSpec } from '../mcu/wire-devices';
import { typeKEmf } from './thermocouple';

export const SENSOR4_KINDS = ['max6675', 'thermocouple', 'acs712', 'gps'] as const;
export type Sensor4Kind = (typeof SENSOR4_KINDS)[number];
export interface Max6675Part { id: string; label: string; kind: 'max6675'; placement: Placement; params: { ambient: number; vMin: number; vMax: number; supplyCurrent: number } }
export interface ThermocouplePart { id: string; label: string; kind: 'thermocouple'; placement: Placement; params: { temperature: number; coldJunction: number; leadResistance: number } }
export interface Acs712Part { id: string; label: string; kind: 'acs712'; placement: Placement; params: { range: 5 | 20 | 30; vMin: number; vMax: number } }
export type GpsStart = 'hot' | 'cold';
export interface GpsPart {
  id: string; label: string; kind: 'gps'; placement: Placement;
  params: { lat: number; lon: number; alt: number; speed: number; course: number; sats: number; hdop: number; sky: boolean; start: GpsStart; utc: string; vMin: number; vMax: number; supplyCurrent: number };
}
export type Sensor4Part = Max6675Part | ThermocouplePart | Acs712Part | GpsPart;

export function isSensor4Kind(k: unknown): k is Sensor4Kind { return (SENSOR4_KINDS as readonly string[]).includes(k as string); }
export function isSensor4(p: { kind: string }): p is Sensor4Part { return isSensor4Kind(p.kind); }

/* ============================== ค่าคงที่ ============================== */

/** ACS712: ความไว (V/A) ที่ VCC 5 V ตามรุ่น (เอกสาร Allegro: 185 / 100 / 66 mV/A) */
export const ACS_SENS: Record<5 | 20 | 30, number> = { 5: 0.185, 20: 0.1, 30: 0.066 };
/** ความต้านทานตัวนำ IP (เอกสาร: 1.2 mΩ) */
export const ACS_RP = 0.0012;
/** ความต้านทานขาออก (เอกสาร ROUT ≈ 1 Ω) · กระแสไฟเลี้ยง 10 mA (เอกสาร) */
export const ACS_ROUT = 1, ACS_ICC = 0.01;
/** ขาออกขับได้ใกล้ราวไฟแค่ไหน — เอกสารไม่ระบุ แอปใช้ 0.2 V (ประมาณ) */
export const ACS_HEADROOM = 0.2;
/** GPS: เวลาจับสัญญาณครั้งแรก (เอกสาร NEO-6M ที่สัญญาณ −130 dBm): เริ่มร้อน < 1 s (แอปใช้ 1 s), เริ่มเย็น 32 s */
export const GPS_TTFF: Record<GpsStart, number> = { hot: 1, cold: 32 };
export const GPS_BAUD = 9600;
/** แรงดัน IO ของ NEO-6M จากเรกูเลเตอร์ 3.3 V บนโมดูล (VCC ของชิป 2.7–3.6 V) */
export const GPS_VIO = 3.3, GPS_LDO_DROP = 0.25;
/** ตัวดึงขึ้นภายใน T+ ของ MAX6675 สำหรับตรวจหัววัดขาด (แอปใช้ 10 MΩ — ผิดพลาด < 0.05 °C กับหัววัด 5 Ω) */
export const MAX_TP_PULL = 1e7;

/** เวลา UTC ที่ตั้ง (ข้อความ YYYY-MM-DDTHH:MM:SS) → วินาที epoch */
export function utcSeconds(s: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})$/.exec(s.trim());
  if (!m) return Date.UTC(2026, 0, 1) / 1000;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000;
}
/** แรงเคลื่อนไฟฟ้าที่ขั้วของหัววัด (V): E(ปลายร้อน) − E(ขั้วต่อ) */
export const tcEmf = (p: { temperature: number; coldJunction: number }) => (typeKEmf(p.temperature) - typeKEmf(p.coldJunction)) / 1000;

/* ============================== ขา ============================== */

interface PinDef { name: string; label: string; dx: number; dy: number; top?: boolean }
/** ระยะจากแถวหัวเข็มถึงขั้วต่อด้านบน (หน่วยรู) */
export const MAX6675_TOP_DY = -9;
export const ACS712_TOP_DY = -10;
export function sensor4PinDefs(p: Sensor4Part): PinDef[] {
  switch (p.kind) {
    case 'max6675': return [
      { name: 'GND', label: 'GND กราวด์ (ต่อกับ T− บนโมดูล)', dx: 0, dy: 0 },
      { name: 'VCC', label: 'VCC ไฟเลี้ยง 3.0–5.5 V', dx: 1, dy: 0 },
      { name: 'SCK', label: 'SCK สัญญาณนาฬิกา (ข้อมูลเปลี่ยนที่ขอบลง — อ่านที่ขอบขึ้น)', dx: 2, dy: 0 },
      { name: 'CS', label: 'CS เลือกชิป (ต่ำ = หยุดแปลงและเริ่มส่ง D15 · สูง = เริ่มแปลงใหม่ 0.22 s)', dx: 3, dy: 0 },
      { name: 'SO', label: 'SO ข้อมูลออก 16 บิต MSB ก่อน (สามสถานะเมื่อ CS สูง)', dx: 4, dy: 0 },
      { name: 'T+', label: 'T+ ขั้วบวกเทอร์โมคัปเปิลชนิด K (ขั้วต่อสกรู)', dx: 1, dy: MAX6675_TOP_DY, top: true },
      { name: 'T-', label: 'T− ขั้วลบเทอร์โมคัปเปิล (ต่อ GND บนโมดูล)', dx: 3, dy: MAX6675_TOP_DY, top: true },
    ];
    case 'thermocouple': return [
      { name: '+', label: 'สาย + ของเทอร์โมคัปเปิลชนิด K (โครเมล)', dx: 0, dy: 0 },
      { name: '-', label: 'สาย − ของเทอร์โมคัปเปิลชนิด K (อะลูเมล)', dx: 0, dy: 0 },
    ];
    case 'acs712': return [
      { name: 'VCC', label: 'VCC ไฟเลี้ยง 4.5–5.5 V (5 V)', dx: 0, dy: 0 },
      { name: 'OUT', label: 'OUT ขาออกแอนะล็อก = VCC/2 + ความไว × กระแส (ไม่มีกระแส ≈ 2.5 V)', dx: 1, dy: 0 },
      { name: 'GND', label: 'GND กราวด์ของวงจรขาออก', dx: 2, dy: 0 },
      { name: 'IP+', label: 'IP+ ขั้วต่อสกรู: กระแสไหลเข้า (แยกจากวงจรขาออก)', dx: 0, dy: ACS712_TOP_DY, top: true },
      { name: 'IP-', label: 'IP− ขั้วต่อสกรู: กระแสไหลออก', dx: 2, dy: ACS712_TOP_DY, top: true },
    ];
    case 'gps': return [
      { name: 'VCC', label: 'VCC ไฟเลี้ยงโมดูล 3.3–5 V (มีเรกูเลเตอร์ 3.3 V บนโมดูล)', dx: 0, dy: 0 },
      { name: 'RX', label: 'RX ขาเข้า UART ของ GPS (ระดับ 3.3 V — ต่อกับ TX ของบอร์ด)', dx: 1, dy: 0 },
      { name: 'TX', label: 'TX ขาออก UART 9600 8N1 ระดับ 3.3 V (ต่อกับ RX ของบอร์ด)', dx: 2, dy: 0 },
      { name: 'GND', label: 'GND กราวด์', dx: 3, dy: 0 },
    ];
  }
}

/* ============================== ค่าเริ่มต้น / คลัง ============================== */

export function sensor4Defaults(k: Sensor4Kind): Sensor4Part['params'] {
  switch (k) {
    // MAX6675: 3.0–5.5 V, กระแส 0.7 mA (ทั่วไป) – 1.5 mA (สูงสุด) ตามเอกสาร · อุณหภูมิตัวชิป (ขั้วต่อ) 25 °C
    case 'max6675': return { ambient: 25, vMin: 3.0, vMax: 5.5, supplyCurrent: 0.0015 };
    // หัววัดชนิด K แบบสกรู ยาว ≈ 1 m: ความต้านทานรวมสายสองเส้น ≈ 4 Ω (ประมาณ)
    case 'thermocouple': return { temperature: 200, coldJunction: 25, leadResistance: 4 };
    case 'acs712': return { range: 5, vMin: 4.5, vMax: 5.5 };
    // กรุงเทพฯ (อนุสาวรีย์ประชาธิปไตยโดยประมาณ) · กระแส ≈ 45 mA ขณะค้นหาดาวเทียม (ค่าประมาณจากเอกสาร NEO-6 ซึ่งระบุ 37–67 mA ตามโหมด)
    case 'gps': return { lat: 13.7567, lon: 100.5018, alt: 5, speed: 0, course: 0, sats: 8, hdop: 0.9, sky: true, start: 'hot', utc: '2026-01-01T05:00:00', vMin: 3.0, vMax: 5.5, supplyCurrent: 0.045 };
  }
}
export function makeSensor4Part(k: Sensor4Kind, id: string, label: string, placement: Placement): Sensor4Part {
  return { id, label, kind: k, placement, params: sensor4Defaults(k) } as Sensor4Part;
}

export const SENSOR4_CATALOG = [
  {
    kind: 'max6675', name: 'โมดูลวัดอุณหภูมิเทอร์โมคัปเปิล MAX6675 (ชนิด K, SPI)', nameEn: 'MAX6675 K-type thermocouple module (SPI)', labelPrefix: 'U', mount: 'board',
    keywords: ['max6675', 'thermocouple', 'k-type', 'type k', 'เทอร์โมคัปเปิล', 'อุณหภูมิสูง', 'temperature', 'spi', 'เตา'],
    description: 'หัวเข็ม 5 ขา GND VCC SCK CS SO (3.0–5.5 V) · ขั้วต่อสกรู T+ T− สำหรับหัววัดชนิด K · อ่าน 16 บิตทาง SO: บิต 14–3 = อุณหภูมิ × 4 (0.25 °C, 0–1023.75 °C), บิต 2 = หัววัดขาด · CS ต่ำ = หยุดแปลง · CS สูง = แปลงใหม่ 0.22 s (อ่านถี่กว่านี้ได้ค่าเดิม) · ชดเชยขั้วต่อเย็นในตัว',
  },
  {
    kind: 'thermocouple', name: 'หัววัดเทอร์โมคัปเปิลชนิด K (0–1000 °C)', nameEn: 'K-type thermocouple probe', labelPrefix: 'TC', mount: 'table',
    keywords: ['thermocouple', 'k-type', 'type k', 'probe', 'เทอร์โมคัปเปิล', 'หัววัด', 'max6675', 'อุณหภูมิสูง'],
    description: 'หัววัดแท่งสเตนเลสพร้อมสาย 2 เส้น (+ −) · แรงเคลื่อนไฟฟ้า ≈ 41 µV/°C ตามตาราง NIST ชนิด K (100 °C → 4.096 mV เทียบขั้วต่อ 0 °C) · ตั้งอุณหภูมิปลายร้อนและอุณหภูมิขั้วต่อในแผงคุณสมบัติ · ต่อกับขั้ว T+ T− ของ MAX6675 (สลับขั้ว = ค่าลดลงเมื่อร้อน)',
  },
  {
    kind: 'acs712', name: 'โมดูลวัดกระแส ACS712 (Hall, ±5 / ±20 / ±30 A)', nameEn: 'ACS712 Hall current sensor module', labelPrefix: 'U', mount: 'board',
    keywords: ['acs712', 'current', 'current sensor', 'hall', 'กระแส', 'วัดกระแส', 'แอมป์', 'ampere', 'power'],
    description: 'หัวเข็ม 3 ขา VCC OUT GND (4.5–5.5 V) · ขั้วต่อสกรู IP+ IP− ต่ออนุกรมกับโหลด (ตัวนำ 1.2 mΩ แยกฉนวนจากวงจรขาออก) · OUT = VCC/2 + ความไว × กระแส: 185 mV/A (5 A), 100 mV/A (20 A), 66 mV/A (30 A) · ต่อบอร์ด 3.3 V ผ่านตัวแบ่งแรงดัน · กระแสไหลจาก IP+ ไป IP− = ค่าบวก',
  },
  {
    kind: 'gps', name: 'โมดูล GPS NEO-6M (GY-NEO6MV2, UART NMEA)', nameEn: 'NEO-6M GPS module (GY-NEO6MV2, UART NMEA)', labelPrefix: 'U', mount: 'board',
    keywords: ['gps', 'neo-6m', 'neo6m', 'ublox', 'nmea', 'gnss', 'ตำแหน่ง', 'พิกัด', 'ละติจูด', 'tinygps', 'uart'],
    description: 'หัวเข็ม 4 ขา VCC RX TX GND (3.3–5 V) · ส่งประโยค NMEA ทุก 1 วินาทีที่ 9600 บอด ($GPRMC $GPVTG $GPGGA $GPGSA $GPGSV $GPGLL) · ตั้งตำแหน่ง ความเร็ว ทิศ จำนวนดาวเทียม ท้องฟ้าเปิด/ในอาคาร และเริ่มร้อน (1 s) / เย็น (32 s) ในแผงคุณสมบัติ · LED บนโมดูลกะพริบทุกวินาทีเมื่อจับตำแหน่งได้ · MicroPython: UART(1, 9600) · Arduino: SoftwareSerial + TinyGPS++',
  },
] as const;

/* ============================== ตรวจไฟล์ ============================== */

type NumFn = (errors: string[], where: string, v: unknown, min: number, max: number) => number;
export function validateSensor4(kind: Sensor4Kind, p: Record<string, unknown>, where: string, errors: string[], num: NumFn): void {
  switch (kind) {
    case 'max6675': num(errors, `${where}.ambient`, p.ambient, -40, 125); num(errors, `${where}.vMin`, p.vMin, 0, 10); num(errors, `${where}.vMax`, p.vMax, 1, 12); num(errors, `${where}.supplyCurrent`, p.supplyCurrent, 1e-6, 0.1); break;
    case 'thermocouple': num(errors, `${where}.temperature`, p.temperature, -200, 1372); num(errors, `${where}.coldJunction`, p.coldJunction, -40, 125); num(errors, `${where}.leadResistance`, p.leadResistance, 0.01, 1000); break;
    case 'acs712': if (p.range !== 5 && p.range !== 20 && p.range !== 30) errors.push(`${where}.range ต้องเป็น 5, 20 หรือ 30`); num(errors, `${where}.vMin`, p.vMin, 0, 10); num(errors, `${where}.vMax`, p.vMax, 1, 12); break;
    case 'gps':
      num(errors, `${where}.lat`, p.lat, -90, 90); num(errors, `${where}.lon`, p.lon, -180, 180); num(errors, `${where}.alt`, p.alt, -500, 20000);
      num(errors, `${where}.speed`, p.speed, 0, 1000); num(errors, `${where}.course`, p.course, 0, 360); num(errors, `${where}.sats`, p.sats, 3, 12); num(errors, `${where}.hdop`, p.hdop, 0.5, 50);
      if (typeof p.sky !== 'boolean') errors.push(`${where}.sky ต้องเป็น true/false`);
      if (p.start !== 'hot' && p.start !== 'cold') errors.push(`${where}.start ต้องเป็น hot หรือ cold`);
      if (typeof p.utc !== 'string' || !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}$/.test(p.utc)) errors.push(`${where}.utc ต้องเป็นรูปแบบ YYYY-MM-DDTHH:MM:SS`);
      num(errors, `${where}.vMin`, p.vMin, 0, 10); num(errors, `${where}.vMax`, p.vMax, 1, 12); num(errors, `${where}.supplyCurrent`, p.supplyCurrent, 1e-6, 0.5);
      break;
  }
}

/* ============================== netlist ============================== */

export interface Sensor4NetCtx { n: (pin: string) => number; newNode: () => number; el: (e: NetlistElement) => void; wire: (s: WireSpec) => void }
export function buildSensor4Net(part: Sensor4Part, x: Sensor4NetCtx): void {
  const id = part.id;
  const R = (k: string, a: number, b: number, r: number) => x.el({ type: 'R', id: `${id}#${k}`, role: 'module', a, b, R: r });
  switch (part.kind) {
    case 'max6675': {
      const pr = part.params, G = x.n('GND'), VCC = x.n('VCC'), TP = x.n('T+'), TM = x.n('T-');
      x.el({ type: 'MOS', id: `${id}#iq`, d: VCC, g: G, s: G, pol: 1, vth: -1, kp: 2 * pr.supplyCurrent, lambda: 0.003 });
      R('tm', TM, G, 0.01); // T− ต่อ GND บนโมดูล (เอกสาร: ต้องต่อเพื่อให้ตรวจหัววัดขาดได้)
      R('tp', TP, VCC, MAX_TP_PULL);
      for (const pin of ['SCK', 'CS']) R(`in${pin}`, x.n(pin), G, 1e9);
      x.wire({ dev: 'max6675', id, vcc: VCC, gnd: G, sck: x.n('SCK'), cs: x.n('CS'), so: x.n('SO'), tp: TP, tm: TM, ambient: pr.ambient, vMin: pr.vMin, vMax: pr.vMax });
      break;
    }
    case 'thermocouple': {
      // แรงเคลื่อนไฟฟ้า E(ปลายร้อน) − E(ขั้วต่อ) อนุกรมกับความต้านทานสาย (ค่าลบ = กลับขั้วแหล่ง)
      const pr = part.params, e = tcEmf(pr), P = x.n('+'), M = x.n('-');
      x.el({ type: 'SUPPLY', id: `${id}#emf`, p: e >= 0 ? P : M, n: e >= 0 ? M : P, V: Math.abs(e), Rint: pr.leadResistance, Ilim: 1e3 });
      break;
    }
    case 'acs712': {
      // ตัวนำ IP 1.2 mΩ · ขยายผลต่าง IP+ − IP− ด้วย ความไว/1.2 mΩ รอบจุด VCC/2 (ราวสมมติ ±1000 V ให้ช่วงเชิงเส้นกว้าง ไม่มีกระแสไหล)
      // แล้วบัฟเฟอร์ด้วยวงขยายที่ใช้ไฟ VCC/GND จริง (ขาออกอิ่มตัวใกล้ราวไฟ) + ROUT
      const pr = part.params, G = x.n('GND'), VCC = x.n('VCC'), OUT = x.n('OUT'), IPp = x.n('IP+'), IPm = x.n('IP-');
      R('rp', IPp, IPm, ACS_RP);
      R('iso', IPm, G, 1e9); // ฉนวนระหว่างตัวนำ IP กับวงจรขาออก (ทนแรงดัน 2.1 kV RMS) — ให้วงจรโหลดที่แยกจากบอร์ดมีจุดอ้างอิงในการคำนวณ (กระแสรั่วระดับนาโนแอมป์)
      const ref = x.newNode(), hi = x.newNode(), lo = x.newNode(), s = x.newNode(), y = x.newNode();
      R('ra', VCC, ref, 1e6); R('rb', ref, G, 1e6);
      x.el({ type: 'SUPPLY', id: `${id}#hi`, p: hi, n: ref, V: 1000, Rint: 1, Ilim: 1e3 });
      x.el({ type: 'SUPPLY', id: `${id}#lo`, p: ref, n: lo, V: 1000, Rint: 1, Ilim: 1e3 });
      x.el({ type: 'OPAMP', id: `${id}#hall`, inp: IPp, inn: IPm, out: s, vp: hi, vn: lo, A: ACS_SENS[pr.range] / ACS_RP, Rout: 1, headroom: 0, Rin: 1e9, Rq: 1e12, gbw: 0, sr: 0 });
      x.el({ type: 'OPAMP', id: `${id}#buf`, inp: s, inn: y, out: y, vp: VCC, vn: G, A: 1e5, Rout: 0.5, headroom: ACS_HEADROOM, Rin: 1e9, Rq: 1e9, gbw: 0, sr: 0 });
      R('ro', y, OUT, ACS_ROUT);
      x.el({ type: 'MOS', id: `${id}#iq`, d: VCC, g: G, s: G, pol: 1, vth: -1, kp: 2 * ACS_ICC, lambda: 0.003 });
      break;
    }
    case 'gps': {
      // เรกูเลเตอร์ 3.3 V บนโมดูล (แบบตามแรงดันอ้างอิง ต่ำกว่า VCC ได้ไม่เกินแรงดันตกคร่อม) → VIO ของชิป · กระแสของชิปดึงจาก VIO
      const pr = part.params, G = x.n('GND'), VCC = x.n('VCC'), RX = x.n('RX');
      const ref = x.newNode(), vio = x.newNode(), o = x.newNode();
      x.el({ type: 'SUPPLY', id: `${id}#ref`, p: ref, n: G, V: GPS_VIO, Rint: 1, Ilim: 1e3 });
      x.el({ type: 'OPAMP', id: `${id}#ldo`, inp: ref, inn: vio, out: o, vp: VCC, vn: G, A: 1e5, Rout: 0.2, headroom: GPS_LDO_DROP, Rin: 1e9, Rq: 1e9, gbw: 0, sr: 0 });
      R('ro', o, vio, 0.1);
      x.el({ type: 'MOS', id: `${id}#iq`, d: vio, g: G, s: G, pol: 1, vth: -1, kp: 2 * pr.supplyCurrent, lambda: 0.003 });
      R('rx', RX, vio, 1e5); // ขา RX มีตัวดึงขึ้นภายใน (ระดับว่าง = สูง)
      x.wire({ dev: 'gps', id, vcc: VCC, gnd: G, tx: x.n('TX'), vio, vMin: pr.vMin, vMax: pr.vMax, baud: GPS_BAUD, fix: { lat: pr.lat, lon: pr.lon, alt: pr.alt, speed: pr.speed, course: pr.course, sats: pr.sats, hdop: pr.hdop }, ttff: GPS_TTFF[pr.start], sky: pr.sky, startUtc: utcSeconds(pr.utc) });
      break;
    }
  }
}

/* ============================== การวัด ============================== */

export interface Sensor4MeasureCtx {
  v: (pin: string) => number;
  floating: (pin: string) => boolean;
  linked: (pin: string) => boolean;
  el: (id: string) => { current: number } | undefined;
  st: WireDevState | undefined;
  mcu3v3: (pin: string) => string[];
  /** ขาที่ต่อเข้ากับขา MCU (ชื่อขา) */
  mcuPins: (pin: string) => string[];
}
type Diag = { severity: 'info' | 'warn' | 'danger'; partId?: string; message: string };

export function measureSensor4(part: Sensor4Part, x: Sensor4MeasureCtx, diags: Diag[]) {
  const id = part.id, L = part.label, s = x.st?.s ?? {};
  const cur = (k: string) => Math.abs(x.el(`${id}#${k}`)?.current ?? 0);
  switch (part.kind) {
    case 'max6675': {
      const pr = part.params, g = x.v('GND'), vcc = x.v('VCC') - g, vso = x.v('SO') - g;
      const vtc = x.v('T+') - x.v('T-');
      const extra: Record<string, number> = { vcc, vtc, vso, ambient: pr.ambient, powered: x.st?.powered ? 1 : 0, ...s };
      const r = { current: cur('iq'), voltage: vcc, power: vcc * cur('iq'), overRated: false, extra };
      if (vcc < -0.5) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยงกลับขั้ว — ตรวจขา VCC/GND` }); }
      else if (vcc > pr.vMax + 0.3) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยง ${vcc.toFixed(1)} V เกินพิกัด ${pr.vMax} V` }); }
      else if (x.linked('VCC') && x.linked('GND') && vcc < pr.vMin) diags.push({ severity: 'info', partId: id, message: `${L}: ไฟเลี้ยง ${vcc.toFixed(2)} V ต่ำกว่า ${pr.vMin} V — MAX6675 ไม่ทำงาน` });
      if (vso > 3.6) for (const m of x.mcu3v3('SO')) diags.push({ severity: 'danger', partId: id, message: `${L}: ขา SO สูงถึง ${vso.toFixed(1)} V (เท่าไฟเลี้ยงโมดูล) — เกินขา ${m} ที่ทนได้ 3.3 V ให้ต่อ VCC ของโมดูลกับ 3V3` });
      if (x.st?.powered && (s.open ?? 0) > 0 && s.openBit) diags.push({ severity: 'info', partId: id, message: `${L}: ไม่ได้ต่อหัววัดที่ T+ T− (บิต D2 = 1) — ไลบรารีส่วนใหญ่คืนค่า NaN หรือแจ้งว่าหัววัดขาด` });
      else if (vcc >= pr.vMin && x.linked('T+') && vtc < -0.0002) diags.push({ severity: 'warn', partId: id, message: `${L}: แรงดัน T+ − T− ติดลบ (${(vtc * 1000).toFixed(2)} mV) — ต่อหัววัดสลับขั้ว หรือปลายหัววัดเย็นกว่าขั้วต่อ (MAX6675 อ่านได้ต่ำสุด 0 °C)` });
      if (pr.ambient < -20 || pr.ambient > 85) diags.push({ severity: 'warn', partId: id, message: `${L}: อุณหภูมิตัวชิป ${pr.ambient} °C อยู่นอกช่วงชดเชยขั้วต่อ −20 ถึง 85 °C ตามเอกสาร` });
      if ((s.aborted ?? 0) > 0) diags.push({ severity: 'info', partId: id, message: `${L}: ดึง CS ลงก่อนแปลงเสร็จ ${s.aborted} ครั้ง — การแปลงถูกหยุด ได้ค่าครั้งก่อน (อ่านห่างกันอย่างน้อย 0.22 s)` });
      return r;
    }
    case 'thermocouple': {
      const pr = part.params, v = x.v('+') - x.v('-');
      const extra: Record<string, number> = { emf: tcEmf(pr), vterm: v, temperature: pr.temperature, cold: pr.coldJunction };
      const r = { current: cur('emf'), voltage: v, power: 0, overRated: false, extra };
      if (pr.temperature > 1100) diags.push({ severity: 'warn', partId: id, message: `${L}: ${pr.temperature} °C เกินช่วงใช้งานของหัววัดชนิด K แบบแท่งทั่วไป (≈ 0–1000 °C) แม้ตารางชนิด K จะถึง 1372 °C` });
      return r;
    }
    case 'acs712': {
      const pr = part.params, g = x.v('GND'), vcc = x.v('VCC') - g, vo = x.v('OUT') - g;
      const i = (x.v('IP+') - x.v('IP-')) / ACS_RP;
      const iq = cur('iq') + cur('ro');
      const extra: Record<string, number> = { vcc, vout: vo, ip: i, sens: ACS_SENS[pr.range], range: pr.range, expect: vcc / 2 + ACS_SENS[pr.range] * i, pdiss: i * i * ACS_RP };
      const r = { current: iq, voltage: vcc, power: vcc * iq, overRated: false, extra };
      if (vcc < -0.5) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยงกลับขั้ว — ตรวจขา VCC/GND` }); }
      else if (vcc > 8) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยง ${vcc.toFixed(1)} V เกินพิกัดสูงสุด 8 V` }); }
      else if (x.linked('VCC') && x.linked('GND') && vcc > 0.5 && (vcc < pr.vMin || vcc > pr.vMax)) diags.push({ severity: 'warn', partId: id, message: `${L}: ไฟเลี้ยง ${vcc.toFixed(2)} V นอกช่วง ${pr.vMin}–${pr.vMax} V — ACS712 ออกแบบให้ใช้ 5 V (ความไวที่แอปใช้เป็นค่าที่ 5 V)` });
      const ai = Math.abs(i);
      if (ai > 5 * pr.range) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: กระแส ${ai.toFixed(1)} A เกิน 5 เท่าของพิกัด ±${pr.range} A — เกินที่เอกสารรับรองว่าทนได้` }); }
      else if (ai > pr.range) diags.push({ severity: 'warn', partId: id, message: `${L}: กระแส ${ai.toFixed(2)} A เกินช่วงวัด ±${pr.range} A — ความไวและความเป็นเชิงเส้นรับรองเฉพาะในช่วง (ใช้รุ่น ${pr.range === 5 ? 20 : 30} A)` });
      if (vo > 3.6) for (const m of x.mcu3v3('OUT')) diags.push({ severity: 'danger', partId: id, message: `${L}: ขา OUT ${vo.toFixed(2)} V เกินขา ${m} ที่ทนได้ 3.3 V — ใช้ตัวแบ่งแรงดัน (เช่น 10 kΩ + 20 kΩ) ก่อนเข้า ADC` });
      if (x.linked('OUT') && x.mcuPins('OUT').length === 0 && vo > 0 && vo < 0.3 && vcc > 4) diags.push({ severity: 'info', partId: id, message: `${L}: ขา OUT ต่ำผิดปกติ — มีโหลดหนักเกินไปที่ขา OUT (เอกสารกำหนดโหลด ≥ 4.7 kΩ)` });
      return r;
    }
    case 'gps': {
      const pr = part.params, g = x.v('GND'), vcc = x.v('VCC') - g, vtx = x.v('TX') - g, vrx = x.v('RX') - g;
      const i = cur('ro');
      const extra: Record<string, number> = { vcc, vtx, vrx, powered: x.st?.powered ? 1 : 0, ttff: GPS_TTFF[pr.start], sky: pr.sky ? 1 : 0, ...s };
      const r = { current: i, voltage: vcc, power: vcc * i, overRated: false, extra };
      if (vcc < -0.5) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยงกลับขั้ว — ตรวจขา VCC/GND` }); }
      else if (vcc > pr.vMax + 0.5) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยง ${vcc.toFixed(1)} V เกินพิกัดเรกูเลเตอร์บนโมดูล` }); }
      else if (x.linked('VCC') && x.linked('GND') && vcc < pr.vMin) diags.push({ severity: 'info', partId: id, message: `${L}: ไฟเลี้ยง ${vcc.toFixed(2)} V ต่ำกว่า ${pr.vMin} V — โมดูลไม่ทำงาน` });
      if (vrx > 3.9) diags.push({ severity: 'warn', partId: id, message: `${L}: ขา RX ของ GPS ได้ ${vrx.toFixed(1)} V — ชิป NEO-6M ทนได้สูงสุด 3.6 V ถ้าต่อกับ TX ของบอร์ด 5 V ให้ใช้ตัวแบ่งแรงดัน (เช่น 1 kΩ + 2 kΩ)` });
      if (x.st?.powered && x.linked('TX') && x.mcuPins('TX').length === 0) diags.push({ severity: 'info', partId: id, message: `${L}: ขา TX ของ GPS ยังไม่ต่อกับขาของบอร์ด — ต่อ TX ของ GPS → RX ของบอร์ด (ข้ามกัน)` });
      if (!pr.sky && x.st?.powered) diags.push({ severity: 'info', partId: id, message: `${L}: ในอาคาร (มองไม่เห็นท้องฟ้า) — ประโยค NMEA ไม่มีตำแหน่ง ($GPRMC สถานะ V)` });
      if ((s.baudErr ?? 0) > 0) diags.push({ severity: 'warn', partId: id, message: `${L}: UART ของบอร์ดตั้งอัตราบอดไม่ตรงกับ GPS (${GPS_BAUD}) — ${s.baudErr} ไบต์ไม่ถูกรับ (ของจริงได้อักขระเพี้ยน)` });
      return r;
    }
  }
}

export const SENSOR4_SUPPORT_NOTE: Record<Sensor4Kind, string> = {
  max6675: 'MAX6675: SPI แบบอ่านอย่างเดียวตามเอกสาร (CS ต่ำ = หยุดแปลง ส่ง D15 · บิตเปลี่ยนที่ขอบลง SCK · 16 บิต: อุณหภูมิ 12 บิต 0.25 °C, บิตหัววัดขาด, ID = 0 · CS สูง = แปลงใหม่ 0.22 s) ทั้งแบบสลับขาเองและ SPI ฮาร์ดแวร์ (RP2040, AVR) · อ่านแรงดัน T+ − T− จากวงจรที่คำนวณ แล้วชดเชยขั้วต่อด้วยอุณหภูมิตัวชิปตามฟังก์ชัน NIST ชนิด K · ไม่จำลอง: ความคลาดเคลื่อนของชิปจริง (ชิปใช้ค่าประมาณ 41 µV/°C ไม่ได้ทำให้เป็นเชิงเส้น — แอปให้ค่าที่ถูกต้องตามตาราง), สัญญาณรบกวน, อุณหภูมิติดลบ (อ่านได้ 0)',
  thermocouple: 'หัววัดชนิด K: แรงเคลื่อนไฟฟ้า E(ปลายร้อน) − E(ขั้วต่อ) ตามฟังก์ชันอ้างอิง ITS-90 ของ NIST อนุกรมกับความต้านทานสาย (ประมาณ 4 Ω) ในวงจรที่คำนวณ — วัดด้วยมัลติมิเตอร์ได้ระดับมิลลิโวลต์ · ไม่จำลอง: เวลาตอบสนองทางความร้อน, ความคลาดเคลื่อนตามชั้นความแม่นยำของหัววัด (±2.2 °C หรือ 0.75 %), สัญญาณรบกวนจากสายยาว',
  acs712: 'ACS712: ตัวนำ IP 1.2 mΩ แยกฉนวนจากวงจรขาออก · VIOUT = VCC/2 + ความไว (185/100/66 mV/A) × กระแส ในวงจรที่คำนวณ พร้อมขาออกอิ่มตัวใกล้ราวไฟ (0.2 V — เอกสารไม่ระบุ) และ ROUT 1 Ω · กระแสไฟเลี้ยง 10 mA · จุดศูนย์ตาม VCC/2 (ratiometric) แต่ความไวคงที่ตามค่าที่ 5 V · ไม่จำลอง: สัญญาณรบกวน (21 mV p-p ที่รุ่น 5 A), ความคลาดเคลื่อน ±1.5 %, แบนด์วิดท์ 80 kHz/ขา FILTER, ความไวที่เปลี่ยนตาม VCC, ผลจากสนามแม่เหล็กภายนอก',
  gps: 'GPS NEO-6M: UART 9600 8N1 ส่ง NMEA ทุก 1 s ตามลำดับเริ่มต้นของ u-blox 6 (RMC VTG GGA GSA GSV GLL — ไม่ส่ง TXT) พร้อมเช็กซัม · ระดับขา TX ตามเวลาบิตจริง (SoftwareSerial อ่านได้) และส่งไบต์เข้า UART ฮาร์ดแวร์ของ RP2040/AVR เมื่ออัตราบอดตรง · ก่อนจับสัญญาณ (เริ่มร้อน 1 s / เย็น 32 s ตามเอกสาร) และในอาคาร ส่งประโยคช่องว่าง · ตำแหน่งเคลื่อนตามความเร็ว/ทิศแบบพื้นราบ · ไม่จำลอง: การรับคำสั่ง UBX/PMTK ทางขา RX (เปลี่ยนอัตราบอด/อัตราส่ง), ตำแหน่งดาวเทียมจริงและความคลาดเคลื่อนของตำแหน่ง, ประโยค TXT ตอนเริ่ม, ขา PPS, แบตเตอรี่สำรอง, ค่า geoid (ให้ 0)',
};
