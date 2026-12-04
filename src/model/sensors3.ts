/**
 * เซนเซอร์ชุด 3 (รอบ 89): สื่อสารด้วยจังหวะเวลาบนขา GPIO — ไมโครคอนโทรลเลอร์ต้องสร้าง/วัดเวลาเอง
 *   - DS18B20 (TO-92) บัส 1-Wire: ต้องมีตัวต้านทานดึงขึ้น (ปกติ 4.7 kΩ) จาก DQ ไป VDD ภายนอก
 *   - โมดูล HX711 + โหลดเซลล์แบบคาน: เรกูเลเตอร์ AVDD บนโมดูล (ทรานซิสเตอร์ PNP + ตัวแบ่ง R1/R2 ป้อนกลับขา VFB) จ่าย E+ ให้บริดจ์
 *     โหลดเซลล์ = บริดจ์วีตสโตน 4 แขน ในวงจรที่คำนวณจริง (แรงดันขาออกแปรตามน้ำหนักและแรงดันกระตุ้น)
 *   - ตัวรับ IR 38 kHz (ขาเรียง OUT GND VS แบบ TSOP382/VS1838B) + รีโมต NEC ในแผงคุณสมบัติ
 * ส่วนโปรโตคอล/เวลาอยู่ใน src/mcu/wire-devices.ts
 */
import type { Placement } from './types';
import type { NetlistElement } from '../sim/netlist';
import type { WireDevState, WireSpec } from '../mcu/wire-devices';
import { dsRomFor } from '../mcu/wire-devices';

export const WIRE_SENSOR_KINDS = ['ds18b20', 'hx711', 'loadcell', 'irrecv'] as const;
export type WireSensorKind = (typeof WIRE_SENSOR_KINDS)[number];
export interface Ds18b20Part { id: string; label: string; kind: 'ds18b20'; placement: Placement; params: { temperature: number; vMin: number; vMax: number; standbyCurrent: number } }
export interface Hx711Part { id: string; label: string; kind: 'hx711'; placement: Placement; params: { rate: 10 | 80; r1: number; r2: number; vMin: number; vMax: number; supplyCurrent: number } }
export interface LoadCellPart { id: string; label: string; kind: 'loadcell'; placement: Placement; params: { capacity: number; ratedOutput: number; zeroBalance: number; bridgeR: number; load: number } }
export interface IrRecvPart { id: string; label: string; kind: 'irrecv'; placement: Placement; params: { vMin: number; vMax: number; supplyCurrent: number; pullUp: number; remoteAddr: number } }
export type WireSensorPart = Ds18b20Part | Hx711Part | LoadCellPart | IrRecvPart;

export function isWireSensorKind(k: unknown): k is WireSensorKind { return (WIRE_SENSOR_KINDS as readonly string[]).includes(k as string); }
export function isWireSensor(p: { kind: string }): p is WireSensorPart { return isWireSensorKind(p.kind); }

/* ============================== ค่าคงที่ ============================== */

/** VBG ของ HX711 (เอกสาร: VAVDD = VBG × (R1 + R2)/R2, VBG = 1.25 V) */
export const HX_VBG = 1.25;
/** แรงดันตกคร่อมทรานซิสเตอร์ PNP ของเรกูเลเตอร์ AVDD เมื่ออิ่มตัว (ค่าประมาณ — ไฟเลี้ยงต่ำ AVDD ≈ VCC − ค่านี้) */
export const HX_PNP_DROP = 0.15;
/** AVDD ตามตัวแบ่ง R1/R2 */
export const hxAvddSet = (p: { r1: number; r2: number }) => (HX_VBG * (p.r1 + p.r2)) / p.r2;
/** สัดส่วนผลต่างของบริดจ์ (VA+ − VA−)/VE ตามน้ำหนัก: เอาต์พุตพิกัด (mV/V) × น้ำหนัก/พิกัด + ค่าศูนย์ไม่สมดุล */
export function cellRatio(p: { capacity: number; ratedOutput: number; zeroBalance: number; load: number }): number {
  return (p.ratedOutput / 1000) * (p.load / (p.capacity * 1000)) + p.zeroBalance / 1000;
}
/** รีโมต 21 ปุ่มแบบที่มากับชุดคิตทั่วไป (NEC ที่อยู่ 0x00) — ป้าย, คำสั่ง */
export const IR_REMOTE_KEYS: Array<[string, number]> = [
  ['CH−', 0x45], ['CH', 0x46], ['CH+', 0x47],
  ['⏮', 0x44], ['⏭', 0x40], ['⏯', 0x43],
  ['−', 0x07], ['+', 0x15], ['EQ', 0x09],
  ['0', 0x16], ['100+', 0x19], ['200+', 0x0d],
  ['1', 0x0c], ['2', 0x18], ['3', 0x5e],
  ['4', 0x08], ['5', 0x1c], ['6', 0x5a],
  ['7', 0x42], ['8', 0x52], ['9', 0x4a],
];

/* ============================== ขา ============================== */

interface PinDef { name: string; label: string; dx: number; dy: number; top?: boolean }
/** HX711: หัวเข็ม 4 ขาเสียบบอร์ด · อีกด้านของแผ่นเป็นหัวเข็มตั้งขึ้น 6 ขาสำหรับสายโหลดเซลล์ (ต่อด้วยสายที่เข็ม) */
export const HX711_TOP_DY = -11;
export function wireSensorPinDefs(p: WireSensorPart): PinDef[] {
  switch (p.kind) {
    case 'ds18b20': return [
      { name: 'GND', label: 'ขา 1 GND (มองด้านแบนที่มีตัวอักษร ขาซ้าย)', dx: 0, dy: 0 },
      { name: 'DQ', label: 'ขา 2 DQ ข้อมูล 1-Wire (open-drain — ต้องมีตัวต้านทานดึงขึ้น 4.7 kΩ ไป VDD)', dx: 1, dy: 0 },
      { name: 'VDD', label: 'ขา 3 VDD ไฟเลี้ยง 3.0–5.5 V', dx: 2, dy: 0 },
    ];
    case 'hx711': return [
      { name: 'GND', label: 'GND กราวด์', dx: 0, dy: 0 },
      { name: 'DT', label: 'DT (DOUT) ข้อมูลออก — ต่ำเมื่อข้อมูลพร้อม', dx: 1, dy: 0 },
      { name: 'SCK', label: 'SCK (PD_SCK) สัญญาณนาฬิกาจาก MCU — สูงนานเกิน 60 µs = ปิดเครื่อง', dx: 2, dy: 0 },
      { name: 'VCC', label: 'VCC ไฟเลี้ยง 2.7–5.5 V (DVDD และไฟเข้าเรกูเลเตอร์ AVDD)', dx: 3, dy: 0 },
      { name: 'E+', label: 'E+ ไฟกระตุ้นบริดจ์ (AVDD จากเรกูเลเตอร์บนโมดูล) — สายแดงของโหลดเซลล์', dx: -1, dy: HX711_TOP_DY, top: true },
      { name: 'E-', label: 'E− กราวด์อนาล็อก — สายดำของโหลดเซลล์', dx: 0, dy: HX711_TOP_DY, top: true },
      { name: 'A-', label: 'A− ขาเข้าช่อง A ลบ — สายขาวของโหลดเซลล์', dx: 1, dy: HX711_TOP_DY, top: true },
      { name: 'A+', label: 'A+ ขาเข้าช่อง A บวก (อัตราขยาย 128/64) — สายเขียวของโหลดเซลล์', dx: 2, dy: HX711_TOP_DY, top: true },
      { name: 'B-', label: 'B− ขาเข้าช่อง B ลบ (อัตราขยาย 32)', dx: 3, dy: HX711_TOP_DY, top: true },
      { name: 'B+', label: 'B+ ขาเข้าช่อง B บวก', dx: 4, dy: HX711_TOP_DY, top: true },
    ];
    case 'loadcell': return [
      { name: 'E+', label: 'สายแดง E+ ไฟกระตุ้น +', dx: 0, dy: 0 },
      { name: 'E-', label: 'สายดำ E− ไฟกระตุ้น −', dx: 0, dy: 0 },
      { name: 'A+', label: 'สายเขียว S+ สัญญาณออก + (สูงขึ้นเมื่อกดน้ำหนักตามลูกศร)', dx: 0, dy: 0 },
      { name: 'A-', label: 'สายขาว S− สัญญาณออก −', dx: 0, dy: 0 },
    ];
    case 'irrecv': return [
      { name: 'OUT', label: 'ขา 1 OUT ขาออก (ต่ำขณะรับคลื่น IR 38 kHz · ดึงขึ้นภายใน 30 kΩ ไป VS)', dx: 0, dy: 0 },
      { name: 'GND', label: 'ขา 2 GND', dx: 1, dy: 0 },
      { name: 'VS', label: 'ขา 3 VS ไฟเลี้ยง 2.5–5.5 V', dx: 2, dy: 0 },
    ];
  }
}

/* ============================== ค่าเริ่มต้น / คลัง ============================== */

export function wireSensorDefaults(k: WireSensorKind): WireSensorPart['params'] {
  switch (k) {
    case 'ds18b20': return { temperature: 28, vMin: 3.0, vMax: 5.5, standbyCurrent: 1e-6 };
    // ตัวแบ่ง 20 kΩ / 8.2 kΩ → AVDD 4.30 V (ค่าที่พบบนโมดูลสีเขียวทั่วไป — เอกสารไม่กำหนดค่า) · กระแส: อนาล็อก 1.4 mA + ดิจิทัล 0.1 mA (เอกสาร)
    case 'hx711': return { rate: 10, r1: 20000, r2: 8200, vMin: 2.7, vMax: 5.5, supplyCurrent: 0.0015 };
    // โหลดเซลล์แบบคานอะลูมิเนียม 5 kg: เอาต์พุตพิกัด 1.0 mV/V, บริดจ์ 1 kΩ (ค่าทั่วไปของรุ่นนี้), ค่าศูนย์ไม่สมดุล 0.05 mV/V (สมมติ — ของจริงแต่ละตัวต่างกัน)
    case 'loadcell': return { capacity: 5, ratedOutput: 1.0, zeroBalance: 0.05, bridgeR: 1000, load: 0 };
    // TSOP382: 2.5–5.5 V, 0.35 mA ที่ 3.3 V (เอกสาร), ดึงขึ้นภายใน 30 kΩ (แผนภาพในเอกสาร)
    case 'irrecv': return { vMin: 2.5, vMax: 5.5, supplyCurrent: 0.00035, pullUp: 30000, remoteAddr: 0 };
  }
}
export function makeWireSensorPart(k: WireSensorKind, id: string, label: string, placement: Placement): WireSensorPart {
  return { id, label, kind: k, placement, params: wireSensorDefaults(k) } as WireSensorPart;
}

export const WIRE_SENSOR_CATALOG = [
  {
    kind: 'ds18b20', name: 'เซนเซอร์อุณหภูมิดิจิทัล DS18B20 (1-Wire, TO-92)', nameEn: 'DS18B20 digital temperature sensor (1-Wire, TO-92)', labelPrefix: 'U', mount: 'board',
    keywords: ['ds18b20', 'ds18x20', '1-wire', 'onewire', 'temperature', 'อุณหภูมิ', 'วัดน้ำ', 'probe', 'dallas'],
    description: 'TO-92 ขา 1 GND, 2 DQ, 3 VDD (3.0–5.5 V) มองด้านแบน · ต่อ 4.7 kΩ จาก DQ ไป VDD · ต่อหลายตัวบนสายเดียวได้ (แต่ละตัวมีรหัส ROM 64 บิตไม่ซ้ำ, family 28h) · สั่งแปลงค่า 0x44 แล้วรอ 750 ms (12 บิต) ก่อนอ่าน scratchpad 0xBE · ค่าก่อนสั่งแปลงครั้งแรก = 85 °C · MicroPython: onewire + ds18x20 · Arduino: OneWire + DallasTemperature',
  },
  {
    kind: 'hx711', name: 'โมดูลแปลงสัญญาณโหลดเซลล์ HX711 (ADC 24 บิต)', nameEn: 'HX711 load-cell amplifier module (24-bit ADC)', labelPrefix: 'U', mount: 'board',
    keywords: ['hx711', 'load cell', 'loadcell', 'scale', 'weight', 'ชั่ง', 'น้ำหนัก', 'ตาชั่ง', 'adc', 'โหลดเซลล์'],
    description: 'หัวเข็ม 4 ขา GND DT SCK VCC (2.7–5.5 V) เสียบบอร์ด · หัวเข็มตั้งขึ้น 6 ขา E+ E− A− A+ B− B+ สำหรับสายโหลดเซลล์ · เรกูเลเตอร์บนโมดูลจ่าย E+ ≈ 4.3 V (ไฟ 5 V) · DT ต่ำ = ข้อมูลพร้อม → ส่งพัลส์ SCK 25/26/27 ครั้ง อ่าน 24 บิต MSB ก่อน (ช่อง A ×128 / B ×32 / A ×64) · 10 ครั้ง/วินาที · ห้ามให้ SCK สูงค้างเกิน 60 µs ระหว่างอ่าน',
  },
  {
    kind: 'loadcell', name: 'โหลดเซลล์แบบคาน 5 kg (บริดจ์วีตสโตน)', nameEn: 'Bar load cell 5 kg (Wheatstone bridge)', labelPrefix: 'LC', mount: 'table',
    keywords: ['load cell', 'loadcell', 'strain gauge', 'scale', 'weight', 'โหลดเซลล์', 'ชั่ง', 'น้ำหนัก', 'ตาชั่ง', 'hx711'],
    description: 'คานอะลูมิเนียมติดสเตรนเกจ 4 แผ่นเป็นบริดจ์ 1 kΩ · สายแดง E+, ดำ E−, เขียว A+, ขาว A− (ต่อกับหัวเข็มด้านบนของ HX711) · เอาต์พุตพิกัด 1.0 mV/V ที่น้ำหนักเต็มพิกัด — ไฟกระตุ้น 4.3 V ได้ผลต่างเพียง 4.3 mV ต้องขยายด้วย HX711 · ตั้งน้ำหนักบนจานและพิกัดในแผงคุณสมบัติ · ของจริงต้องหาค่า tare และค่าสอบเทียบด้วยตุ้มน้ำหนักที่รู้ค่า',
  },
  {
    kind: 'irrecv', name: 'ตัวรับรีโมตอินฟราเรด 38 kHz (TSOP382 / VS1838B) + รีโมต', nameEn: 'IR receiver 38 kHz (TSOP382 / VS1838B pinout) + remote', labelPrefix: 'U', mount: 'board',
    keywords: ['ir', 'infrared', 'remote', 'receiver', 'tsop', 'tsop38238', 'vs1838b', 'nec', 'รีโมต', 'อินฟราเรด', 'ตัวรับ'],
    description: 'ขา 1 OUT, 2 GND, 3 VS (2.5–5.5 V) มองด้านโดม · OUT ต่ำขณะได้รับคลื่น 38 kHz (ดึงขึ้นภายใน) · กดปุ่มรีโมต 21 ปุ่มในแผงคุณสมบัติ → ส่งรหัส NEC (ที่อยู่ 0x00) · ถอดรหัสโดยจับเวลาขอบสัญญาณ (MicroPython: Pin.irq + time.ticks_us · Arduino: ไลบรารี IRremote)',
  },
] as const;

/* ============================== ตรวจไฟล์ ============================== */

type NumFn = (errors: string[], where: string, v: unknown, min: number, max: number) => number;
export function validateWireSensor(kind: WireSensorKind, p: Record<string, unknown>, where: string, errors: string[], num: NumFn): void {
  switch (kind) {
    case 'ds18b20': num(errors, `${where}.temperature`, p.temperature, -55, 125); num(errors, `${where}.vMin`, p.vMin, 0, 10); num(errors, `${where}.vMax`, p.vMax, 1, 12); num(errors, `${where}.standbyCurrent`, p.standbyCurrent, 1e-9, 0.01); break;
    case 'hx711':
      if (p.rate !== 10 && p.rate !== 80) errors.push(`${where}.rate ต้องเป็น 10 หรือ 80`);
      num(errors, `${where}.r1`, p.r1, 100, 1e6); num(errors, `${where}.r2`, p.r2, 100, 1e6); num(errors, `${where}.vMin`, p.vMin, 0, 10); num(errors, `${where}.vMax`, p.vMax, 1, 12); num(errors, `${where}.supplyCurrent`, p.supplyCurrent, 1e-6, 0.1); break;
    case 'loadcell': num(errors, `${where}.capacity`, p.capacity, 0.1, 1000); num(errors, `${where}.ratedOutput`, p.ratedOutput, 0.1, 5); num(errors, `${where}.zeroBalance`, p.zeroBalance, -2, 2); num(errors, `${where}.bridgeR`, p.bridgeR, 50, 10000); num(errors, `${where}.load`, p.load, -1e6, 1e6); break;
    case 'irrecv': num(errors, `${where}.vMin`, p.vMin, 0, 10); num(errors, `${where}.vMax`, p.vMax, 1, 12); num(errors, `${where}.supplyCurrent`, p.supplyCurrent, 1e-6, 0.1); num(errors, `${where}.pullUp`, p.pullUp, 100, 1e6); num(errors, `${where}.remoteAddr`, p.remoteAddr, 0, 0xffff); break;
  }
}

/* ============================== netlist ============================== */

export interface WireNetCtx { n: (pin: string) => number; newNode: () => number; el: (e: NetlistElement) => void; wire: (s: WireSpec) => void }
export function buildWireSensorNet(part: WireSensorPart, x: WireNetCtx): void {
  const id = part.id;
  const R = (k: string, a: number, b: number, r: number) => x.el({ type: 'R', id: `${id}#${k}`, role: 'module', a, b, R: r });
  switch (part.kind) {
    case 'ds18b20': {
      const pr = part.params, G = x.n('GND'), DQ = x.n('DQ'), VDD = x.n('VDD');
      R('iq', VDD, G, 3.3 / pr.standbyCurrent);
      R('dqin', DQ, G, 1e9); // ขาเข้า CMOS (กันเน็ตลอยในการคำนวณ)
      x.wire({ dev: 'ds18b20', id, vdd: VDD, gnd: G, dq: DQ, vMin: pr.vMin, vMax: pr.vMax, temperature: pr.temperature, rom: dsRomFor(id) });
      break;
    }
    case 'hx711': {
      // เรกูเลเตอร์ AVDD: อ้างอิง VBG 1.25 V → วงขยายความผิดพลาดขับทรานซิสเตอร์ PNP จาก VCC (แบบจำลองเป็นออปแอมป์ที่ราวบน = VCC − แรงดันอิ่มตัว)
      const pr = part.params, G = x.n('GND'), VCC = x.n('VCC'), EP = x.n('E+'), EM = x.n('E-');
      const ref = x.newNode(), fb = x.newNode(), o = x.newNode();
      x.el({ type: 'SUPPLY', id: `${id}#vbg`, p: ref, n: G, V: HX_VBG, Rint: 1, Ilim: 1e3 });
      x.el({ type: 'OPAMP', id: `${id}#reg`, inp: ref, inn: fb, out: o, vp: VCC, vn: G, A: 1e5, Rout: 0.5, headroom: HX_PNP_DROP, Rin: 1e9, Rq: 1e9, gbw: 0, sr: 0 });
      R('ro', o, EP, 0.5);
      R('r1', EP, fb, pr.r1);
      R('r2', fb, G, pr.r2);
      R('agnd', EM, G, 0.01);
      x.el({ type: 'MOS', id: `${id}#iq`, d: VCC, g: G, s: G, pol: 1, vth: -1, kp: 2 * pr.supplyCurrent, lambda: 0.003 });
      for (const pin of ['A+', 'A-', 'B+', 'B-']) R(`in${pin}`, x.n(pin), G, 1e9);
      x.wire({ dev: 'hx711', id, vcc: VCC, gnd: G, dout: x.n('DT'), sck: x.n('SCK'), ap: x.n('A+'), an: x.n('A-'), bp: x.n('B+'), bn: x.n('B-'), avdd: EP, rate: pr.rate, vMin: pr.vMin, vMax: pr.vMax });
      break;
    }
    case 'loadcell': {
      // บริดจ์วีตสโตน: E+–A+ R(1−δ), A+–E− R(1+δ), E+–A− R(1+δ), A−–E− R(1−δ) → VA+ − VA− = VE·δ
      const pr = part.params, d = cellRatio(pr), Rb = pr.bridgeR;
      const EP = x.n('E+'), EM = x.n('E-'), AP = x.n('A+'), AM = x.n('A-');
      R('g1', EP, AP, Rb * (1 - d)); R('g2', AP, EM, Rb * (1 + d)); R('g3', EP, AM, Rb * (1 + d)); R('g4', AM, EM, Rb * (1 - d));
      break;
    }
    case 'irrecv': {
      const pr = part.params, G = x.n('GND'), VS = x.n('VS'), OUT = x.n('OUT');
      R('pu', OUT, VS, pr.pullUp);
      R('iq', VS, G, 3.3 / pr.supplyCurrent);
      x.wire({ dev: 'irrecv', id, vs: VS, gnd: G, out: OUT, vMin: pr.vMin, vMax: pr.vMax });
      break;
    }
  }
}

/* ============================== การวัด ============================== */

export interface WireMeasureCtx {
  v: (pin: string) => number;
  /** แรงดันที่ขาเป็น null (เน็ตลอย) หรือไม่ */
  floating: (pin: string) => boolean;
  linked: (pin: string) => boolean;
  el: (id: string) => { current: number } | undefined;
  st: WireDevState | undefined;
  mcu3v3: (pin: string) => string[];
  /** ขานี้ต่ออยู่กับตัวต้านทานที่อีกปลายเป็นเน็ตของขา other ของอุปกรณ์เดียวกัน (ตัวดึงขึ้นภายนอก) — คืนค่าความต้านทาน */
  pullTo: (pin: string, other: string) => number | null;
}
type Diag = { severity: 'info' | 'warn' | 'danger'; partId?: string; message: string };
const hex = (v: number) => `0x${v.toString(16).toUpperCase().padStart(2, '0')}`;
export const romHex = (rom: number[]) => rom.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');

export function measureWireSensor(part: WireSensorPart, x: WireMeasureCtx, diags: Diag[]) {
  const id = part.id, L = part.label, s = x.st?.s ?? {};
  const cur = (k: string) => Math.abs(x.el(`${id}#${k}`)?.current ?? 0);
  switch (part.kind) {
    case 'ds18b20': {
      const pr = part.params, g = x.v('GND'), vdd = x.v('VDD') - g, vdq = x.v('DQ') - g;
      const extra: Record<string, number> = { vdd, vdq, set: pr.temperature, powered: x.st?.powered ? 1 : 0, ...s };
      const r = { current: cur('iq'), voltage: vdd, power: vdd * cur('iq'), overRated: false, extra };
      const pull = x.pullTo('DQ', 'VDD');
      if (pull !== null) extra.pull = pull;
      if (vdd < -0.5) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยงกลับขั้ว — มองด้านแบนที่มีตัวอักษร ขาซ้ายคือ GND ขาขวาคือ VDD (ต่อกลับ DS18B20 ร้อนจัดและเสียได้)` }); }
      else if (vdd > pr.vMax + 0.3) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยง ${vdd.toFixed(1)} V เกินพิกัด ${pr.vMax} V` }); }
      else if (x.linked('VDD') && x.linked('GND') && vdd < pr.vMin && vdq > 2.5) diags.push({ severity: 'info', partId: id, message: `${L}: VDD ${vdd.toFixed(2)} V แต่สาย DQ มีไฟ — ดูเหมือนต่อแบบใช้ไฟจากสายข้อมูล (parasite power) ซึ่งแอปยังไม่จำลอง ต่อ VDD กับ 3V3/5V` });
      else if (x.linked('VDD') && x.linked('GND') && vdd < pr.vMin) diags.push({ severity: 'info', partId: id, message: `${L}: ไฟเลี้ยง ${vdd.toFixed(2)} V ต่ำกว่า ${pr.vMin} V — DS18B20 ไม่ตอบบนบัส` });
      if (x.linked('DQ') && pull === null) diags.push({ severity: 'warn', partId: id, message: `${L}: ไม่พบตัวต้านทานดึงขึ้นระหว่าง DQ กับ VDD — บัส 1-Wire เป็น open-drain ต้องต่อ 4.7 kΩ (ขาเข้าที่เปิดตัวดึงขึ้นภายใน ≈ 50 kΩ อ่อนเกินสำหรับสายยาว)` });
      else if (pull !== null && (pull < 1000 || pull > 20000)) diags.push({ severity: 'info', partId: id, message: `${L}: ตัวดึงขึ้น DQ ${pull >= 1000 ? (pull / 1000).toFixed(1) + ' kΩ' : pull + ' Ω'} — ค่าที่ใช้ทั่วไปคือ 4.7 kΩ` });
      if (vdq > 3.6) for (const m of x.mcu3v3('DQ')) diags.push({ severity: 'danger', partId: id, message: `${L}: สาย DQ ถูกดึงขึ้นถึง ${vdq.toFixed(1)} V — เกินขา ${m} ที่ทนได้ 3.3 V ให้ต่อตัวดึงขึ้นและ VDD กับ 3V3` });
      if ((s.spReads ?? 0) > 0 && (s.convs ?? 0) === 0 && s.reg === 85) diags.push({ severity: 'info', partId: id, message: `${L}: อ่านได้ 85 °C = ค่าเริ่มต้นหลังจ่ายไฟ ยังไม่ได้สั่งแปลงค่า (คำสั่ง 0x44 / convert_temp() / requestTemperatures())` });
      if ((s.earlyReads ?? 0) > 0) diags.push({ severity: 'info', partId: id, message: `${L}: อ่าน scratchpad ระหว่างแปลงค่ายังไม่เสร็จ ${s.earlyReads} ครั้ง — ได้ค่าครั้งก่อน รอ ${[94, 188, 375, 750][(s.bits ?? 12) - 9]} ms หลังสั่ง 0x44 (ความละเอียด ${s.bits ?? 12} บิต)` });
      if ((s.badSlots ?? 0) > 0) diags.push({ severity: 'info', partId: id, message: `${L}: พบช่วงต่ำ 120–480 µs ${s.badSlots} ครั้ง (ไม่ใช่ช่องเวลาและไม่ใช่รีเซ็ต) — ตรวจจังหวะเวลาในโค้ด` });
      return r;
    }
    case 'hx711': {
      const pr = part.params, g = x.v('GND'), vcc = x.v('VCC') - g, avdd = x.v('E+') - g;
      const va = x.v('A+') - x.v('A-'), cm = (x.v('A+') + x.v('A-')) / 2 - g;
      const i = cur('iq') + Math.abs(x.el(`${id}#ro`)?.current ?? 0);
      const extra: Record<string, number> = { vcc, avdd, va, cm, vdt: x.v('DT') - g, powered: x.st?.powered ? 1 : 0, avddSet: hxAvddSet(pr), ...s };
      const r = { current: i, voltage: vcc, power: vcc * i, overRated: false, extra };
      if (vcc < -0.5) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยงกลับขั้ว — ตรวจขา VCC/GND` }); }
      else if (vcc > pr.vMax + 0.3) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยง ${vcc.toFixed(1)} V เกินพิกัด ${pr.vMax} V` }); }
      else if (x.linked('VCC') && x.linked('GND') && vcc < pr.vMin) diags.push({ severity: 'info', partId: id, message: `${L}: ไฟเลี้ยง ${vcc.toFixed(2)} V ต่ำกว่า ${pr.vMin} V — HX711 ไม่ทำงาน` });
      const dt = extra.vdt;
      if (dt > 3.6) for (const m of x.mcu3v3('DT')) diags.push({ severity: 'danger', partId: id, message: `${L}: ขา DT สูงถึง ${dt.toFixed(1)} V (ระดับเท่าไฟเลี้ยงโมดูล) — เกินขา ${m} ที่ทนได้ 3.3 V ให้ต่อ VCC ของโมดูลกับ 3V3` });
      const cellWired = x.linked('A+') && x.linked('A-') && x.linked('E+') && x.linked('E-');
      if (x.st?.powered && !cellWired && (s.reads ?? 0) > 0) diags.push({ severity: 'info', partId: id, message: `${L}: ยังต่อโหลดเซลล์ไม่ครบ (E+ E− A+ A−) — ขาเข้าลอย ของจริงได้ค่าสุ่ม แอปถือเป็น 0 V` });
      if (x.st?.powered && cellWired && (cm < 1.2 || cm > avdd - 1.3)) diags.push({ severity: 'warn', partId: id, message: `${L}: แรงดันโหมดร่วมขาเข้า ${cm.toFixed(2)} V อยู่นอกช่วง 1.2 ถึง AVDD − 1.3 V (${(avdd - 1.3).toFixed(2)} V) ตามเอกสาร — ค่าที่อ่านได้อาจผิด` });
      if (x.st?.powered && Math.abs(s.code ?? 0) >= 8388607) diags.push({ severity: 'warn', partId: id, message: `${L}: ค่าที่แปลงได้อิ่มตัว (${(s.code ?? 0) > 0 ? '7FFFFFh' : '800000h'}) — ผลต่างขาเข้าเกินเต็มสเกล ±${((0.5 * avdd) / (s.gain || 128) * 1000).toFixed(1)} mV ลดอัตราขยายหรือตรวจสายสลับ` });
      if ((s.partial ?? 0) > 0) diags.push({ severity: 'warn', partId: id, message: `${L}: SCK สูงค้างนานเกิน 60 µs ระหว่างอ่าน ${s.partial} ครั้ง — HX711 เข้าโหมดปิดเครื่อง ข้อมูลที่อ่านขาด (โค้ดถูกขัดจังหวะหรือหน่วงนานระหว่างพัลส์)` });
      return r;
    }
    case 'loadcell': {
      const pr = part.params, ve = x.v('E+') - x.v('E-'), vo = x.v('A+') - x.v('A-');
      const i = cur('g1') + cur('g3');
      const extra: Record<string, number> = { ve, vo, ratio: cellRatio(pr), load: pr.load, capacity: pr.capacity };
      const r = { current: i, voltage: ve, power: ve * i, overRated: false, extra };
      if (pr.load > pr.capacity * 1000 * 1.5) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: น้ำหนัก ${(pr.load / 1000).toFixed(2)} kg เกินพิกัด ${pr.capacity} kg มาก — คานเสียรูปถาวรได้ (แอปยังคำนวณแบบเชิงเส้น)` }); }
      else if (pr.load > pr.capacity * 1000) diags.push({ severity: 'warn', partId: id, message: `${L}: น้ำหนักเกินพิกัด ${pr.capacity} kg — ความแม่นยำที่ผู้ผลิตรับรองใช้ได้ถึงพิกัดเท่านั้น` });
      if (Math.abs(ve) > 10) diags.push({ severity: 'warn', partId: id, message: `${L}: ไฟกระตุ้น ${ve.toFixed(1)} V สูงเกินกว่าที่โหลดเซลล์ทั่วไปแนะนำ (5–10 V)` });
      return r;
    }
    case 'irrecv': {
      const pr = part.params, g = x.v('GND'), vs = x.v('VS') - g, vo = x.v('OUT') - g;
      const extra: Record<string, number> = { vs, vout: vo, powered: x.st?.powered ? 1 : 0, ...s };
      const r = { current: cur('iq'), voltage: vs, power: vs * cur('iq'), overRated: false, extra };
      if (vs < -0.5) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยงกลับขั้ว — มองด้านโดม ขา 1 OUT ขา 2 GND ขา 3 VS` }); }
      else if (vs > pr.vMax + 0.3) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยง ${vs.toFixed(1)} V เกินพิกัด ${pr.vMax} V` }); }
      else if (x.linked('VS') && x.linked('GND') && vs < pr.vMin) diags.push({ severity: 'info', partId: id, message: `${L}: ไฟเลี้ยง ${vs.toFixed(2)} V ต่ำกว่า ${pr.vMin} V — ตัวรับไม่ทำงาน` });
      if (vo > 3.6) for (const m of x.mcu3v3('OUT')) diags.push({ severity: 'warn', partId: id, message: `${L}: ขา OUT ดึงขึ้นถึง ${vo.toFixed(1)} V ผ่าน ${(pr.pullUp / 1000).toFixed(0)} kΩ ภายใน — ขา ${m} ทนได้ 3.3 V (กระแสผ่านไดโอดป้องกันไม่มากแต่เกินพิกัด) ควรต่อ VS กับ 3V3` });
      if ((s.lost ?? 0) > 0) diags.push({ severity: 'info', partId: id, message: `${L}: กดรีโมต ${s.lost} ครั้งขณะตัวรับไม่มีไฟเลี้ยง — ไม่มีสัญญาณออก` });
      return r;
    }
  }
}

export const WIRE_SENSOR_SUPPORT_NOTE: Record<WireSensorKind, string> = {
  ds18b20: 'DS18B20: บัส 1-Wire ระดับบิตตามเวลาจริงของขา (รีเซ็ต ≥ 480 µs, presence 30+120 µs, จุดสุ่มช่องเขียน 30 µs, บิต 0 ดึงต่ำ 30 µs — ค่าในช่วงที่เอกสารกำหนด) · คำสั่ง ROM ครบ 5 (รวม Search/Alarm Search หลายตัวบนสายเดียว) และฟังก์ชันครบ 6 · CRC-8, 85 °C หลังจ่ายไฟ, ความละเอียด 9–12 บิตพร้อมเวลาแปลงค่าสูงสุดตามเอกสาร, ช่องอ่านได้ 0 ระหว่างแปลง · ไม่จำลอง: โหมดใช้ไฟจากสายข้อมูล (parasite), ความคลาดเคลื่อน ±0.5 °C, เวลาตอบสนองทางความร้อน, ความยาวสาย/ความจุสาย · บิตที่เอกสารว่าไม่กำหนดค่า (ความละเอียดต่ำ) แอปให้เป็น 0',
  hx711: 'HX711: DOUT/PD_SCK ตามเอกสาร (25/26/27 พัลส์, 24 บิต MSB ก่อน, 2\'s complement ตัดที่ขอบเต็มสเกล, ปิดเครื่องเมื่อ SCK สูง > 60 µs และกลับมาด้วยค่าตั้งเดิม, เวลาตั้งตัว 400/50 ms) · อ่านแรงดันผลต่างจากวงจรที่คำนวณ เทียบกับ AVDD จากเรกูเลเตอร์บนโมดูล (VBG 1.25 V × (R1+R2)/R2) · ไม่จำลอง: สัญญาณรบกวน (50 nV rms), ออฟเซ็ตขาเข้า, ค่าที่ยังไม่นิ่งระหว่างเวลาตั้งตัว (แอปไม่ให้ข้อมูลพร้อมจนครบเวลา), วงจรกรองขาเข้าบนโมดูล',
  loadcell: 'โหลดเซลล์: บริดจ์วีตสโตน 4 แขนในวงจรที่คำนวณ — ผลต่างขาออก = ไฟกระตุ้น × (เอาต์พุตพิกัด × น้ำหนัก/พิกัด + ค่าศูนย์ไม่สมดุล) · ไม่จำลอง: ความไม่เป็นเชิงเส้น, การคืบ (creep), ผลของอุณหภูมิ, การสั่นของจาน',
  irrecv: 'ตัวรับ IR: ขาออก active low ดึงขึ้นภายใน 30 kΩ ตามแผนภาพของเอกสาร TSOP382 · รีโมตในแผงส่งรหัส NEC ตามเวลามาตรฐาน (รวมรหัสซ้ำเมื่อกดค้าง) · ความกว้างพัลส์ขาออกตรงกับที่ส่ง (ของจริงคลาดได้ −5/f₀ ถึง +6/f₀) · ไม่จำลอง: คลื่นพาห์ 38 kHz, ระยะ/มุม/สิ่งกีดขวาง, แสงรบกวน, โปรโตคอลอื่น (Sony, RC5 ฯลฯ)',
};

export { hex };
