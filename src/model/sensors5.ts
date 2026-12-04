/**
 * เซนเซอร์ชุด 5 (รอบ 91)
 *   - โมดูลเครื่องอ่าน RFID RC522 (ชิป MFRC522, 13.56 MHz, SPI) + บัตร MIFARE Classic 1K แบบบัตรขาว / พวงกุญแจ (เลือกวางบนเครื่องอ่านในแผงคุณสมบัติ)
 *   - โมดูลวัดชีพจรและออกซิเจนในเลือด MAX30102 (I²C 0x57) + นิ้วจำลอง (ชีพจร SpO2 ดัชนีการไหลเวียนตั้งในแผง)
 * ส่วนโปรโตคอลอยู่ใน src/mcu/rfid.ts (MFRC522 + บัตร), src/mcu/wire-devices.ts (ขา SPI/RST), src/mcu/ppg.ts (MAX30102), src/mcu/i2c-bus.ts (บัส I²C/ขา INT)
 */
import type { Placement } from './types';
import type { NetlistElement } from '../sim/netlist';
import type { WireDevState, WireSpec } from '../mcu/wire-devices';
import type { I2cDevState, I2cSpec } from '../mcu/i2c-bus';

export const SENSOR5_KINDS = ['rc522', 'max30102'] as const;
export type Sensor5Kind = (typeof SENSOR5_KINDS)[number];
export type RfidCard = 'none' | 'card' | 'fob' | 'ul' | 'ntag';
export interface Rc522Part {
  id: string; label: string; kind: 'rc522'; placement: Placement;
  params: { card: RfidCard; uidCard: string; uidFob: string; uidUl: string; uidNtag: string; vMin: number; vMax: number; supplyCurrent: number; fieldCurrent: number };
}
export interface Max30102Part {
  id: string; label: string; kind: 'max30102'; placement: Placement;
  params: { finger: boolean; bpm: number; spo2: number; pi: number; temperature: number; vMin: number; vMax: number; supplyCurrent: number };
}
export type Sensor5Part = Rc522Part | Max30102Part;

export function isSensor5Kind(k: unknown): k is Sensor5Kind { return (SENSOR5_KINDS as readonly string[]).includes(k as string); }
export function isSensor5(p: { kind: string }): p is Sensor5Part { return isSensor5Kind(p.kind); }

/* ============================== ค่าคงที่ ============================== */

/** RC522: ตัวดึงขึ้นที่ขา RST บนโมดูล (ค่าประมาณ — ไลบรารีรองรับการไม่ต่อขานี้ จึงต้องมีตัวดึงขึ้น) */
export const RC522_RST_PULL = 10000;
/** MAX30102 (โมดูล 7 ขา): เรกูเลเตอร์ 3.3 V (VLED และตัวดึงขึ้น) + 1.8 V (VDD ของชิป) · ตัวดึงขึ้น 4.7 kΩ ที่ SDA SCL INT ไปยัง 3.3 V (รุ่นที่ต่อ 1.8 V ไม่ได้จำลอง) */
export const PPG_PULL = 4700;
/** UID 7 ไบต์เริ่มต้นของบัตร Ultralight และสติกเกอร์ NTAG213 (ไบต์แรก 04h = รหัสผู้ผลิตตามมาตรฐาน — ไบต์อื่นเป็นค่าตัวอย่าง) */
export const RC522_UID7 = { uidUl: '04 A2 3C 1A 5B 6E 80', uidNtag: '04 7F 2D 9A 61 3B 80' };
export const RFID_CARDS: ReadonlyArray<readonly [RfidCard, string]> = [['none', 'ไม่มีบัตร'], ['card', 'แตะบัตรขาว'], ['fob', 'แตะพวงกุญแจ'], ['ul', 'แตะบัตร Ultralight'], ['ntag', 'แตะสติกเกอร์ NTAG213']];
export const PPG_VREG = 3.3, PPG_LDO_DROP = 0.05;

/** UID ข้อความฐานสิบหก "93 4A 1C 7E" (4 ไบต์) หรือ "04 A2 3C 1A 5B 6E 80" (7 ไบต์ — n = 7) → ไบต์ (null = ผิดรูปแบบ) */
export function parseUid(s: string, n: 4 | 7 = 4): number[] | null {
  const t = s.trim().replace(/[:\-,]/g, ' ').split(/\s+/).filter(Boolean);
  const hex = t.length === 1 && t[0].length === 2 * n ? t[0].match(/../g)! : t;
  if (hex.length !== n || hex.some((x) => !/^[0-9a-fA-F]{1,2}$/.test(x))) return null;
  const b = hex.map((x) => parseInt(x, 16));
  // UID 4 ไบต์ไบต์แรก 88h = cascade tag (ใช้ไม่ได้) · ตามมาตรฐาน NUID ทั่วไป
  return b[0] === 0x88 ? null : b;
}
export const fmtUid = (b: ArrayLike<number>) => Array.from(b, (x) => x.toString(16).toUpperCase().padStart(2, '0')).join(' ');

/* ============================== ขา ============================== */

interface PinDef { name: string; label: string; dx: number; dy: number }
export function sensor5PinDefs(p: Sensor5Part): PinDef[] {
  switch (p.kind) {
    case 'rc522': return [
      { name: 'SDA', label: 'SDA (NSS) เลือกชิป SPI — ต่ำ = เริ่มเฟรม (ต่อขา SS/CS ของบอร์ด)', dx: 0, dy: 0 },
      { name: 'SCK', label: 'SCK สัญญาณนาฬิกา SPI (โหมด 0 สูงสุด 10 MHz)', dx: 1, dy: 0 },
      { name: 'MOSI', label: 'MOSI ข้อมูลเข้าชิป', dx: 2, dy: 0 },
      { name: 'MISO', label: 'MISO ข้อมูลออกจากชิป (สามสถานะเมื่อ SDA สูง)', dx: 3, dy: 0 },
      { name: 'IRQ', label: 'IRQ ขาอินเทอร์รัปต์ (ไม่ได้จำลอง — ปล่อยว่างได้)', dx: 4, dy: 0 },
      { name: 'GND', label: 'GND กราวด์', dx: 5, dy: 0 },
      { name: 'RST', label: 'RST (NRSTPD) ต่ำ = ปิดเครื่อง · ขึ้น = รีเซ็ต (มีตัวดึงขึ้นบนโมดูล)', dx: 6, dy: 0 },
      { name: '3.3V', label: '3.3V ไฟเลี้ยง 2.5–3.6 V (ห้ามต่อ 5 V)', dx: 7, dy: 0 },
    ];
    case 'max30102': return [
      { name: 'VIN', label: 'VIN ไฟเลี้ยงโมดูล 3.3–5 V (เรกูเลเตอร์ 3.3 V และ 1.8 V บนโมดูล)', dx: 0, dy: 0 },
      { name: 'SCL', label: 'SCL สัญญาณนาฬิกา I²C (ดึงขึ้น 4.7 kΩ ไป 3.3 V บนโมดูล)', dx: 1, dy: 0 },
      { name: 'SDA', label: 'SDA ข้อมูล I²C ที่อยู่ 0x57', dx: 2, dy: 0 },
      { name: 'INT', label: 'INT อินเทอร์รัปต์ open-drain ต่ำเมื่อมีข้อมูล (ดึงขึ้นบนโมดูล)', dx: 3, dy: 0 },
      { name: 'IRD', label: 'IRD ขาขับ LED อินฟราเรด (ไม่ต้องต่อ)', dx: 4, dy: 0 },
      { name: 'RD', label: 'RD ขาขับ LED แดง (ไม่ต้องต่อ)', dx: 5, dy: 0 },
      { name: 'GND', label: 'GND กราวด์', dx: 6, dy: 0 },
    ];
  }
}

/* ============================== ค่าเริ่มต้น / คลัง ============================== */

export function sensor5Defaults(k: Sensor5Kind): Sensor5Part['params'] {
  switch (k) {
    // กระแสโมดูล RC522: ≈ 13 mA ขณะว่าง, ≈ 26 mA เมื่อเปิดสนาม (ช่วงที่ผู้ขายโมดูลทั่วไประบุ 13–26 mA — ขึ้นกับวงจรสายอากาศ)
    case 'rc522': return { card: 'none', uidCard: '93 4A 1C 7E', uidFob: '5A 3F 81 0C', ...RC522_UID7, vMin: 2.5, vMax: 3.6, supplyCurrent: 0.013, fieldCurrent: 0.013 };
    // กระแส ≈ 3 mA (ชิป 0.6–1.2 mA + LED เฉลี่ยที่ค่าตั้งของไลบรารี — ประมาณ) · อุณหภูมิตัวชิปเมื่อแตะนิ้ว ≈ 31 °C
    case 'max30102': return { finger: true, bpm: 72, spo2: 98, pi: 0.8, temperature: 31, vMin: 3.1, vMax: 5.5, supplyCurrent: 0.003 };
  }
}
export function makeSensor5Part(k: Sensor5Kind, id: string, label: string, placement: Placement): Sensor5Part {
  return { id, label, kind: k, placement, params: sensor5Defaults(k) } as Sensor5Part;
}

export const SENSOR5_CATALOG = [
  {
    kind: 'rc522', name: 'โมดูลอ่านบัตร RFID RC522 (MFRC522 13.56 MHz, SPI) + บัตร/พวงกุญแจ', nameEn: 'RC522 RFID reader module (MFRC522, SPI) with card and key fob', labelPrefix: 'U', mount: 'board',
    keywords: ['rc522', 'mfrc522', 'rfid', 'nfc', 'mifare', 'ultralight', 'ntag', 'ntag213', 'sticker', 'สติกเกอร์', 'บัตร', 'คีย์การ์ด', 'พวงกุญแจ', 'แตะบัตร', 'card', 'tag', 'spi', '13.56'],
    description: 'หัวเข็ม 8 ขา SDA SCK MOSI MISO IRQ GND RST 3.3V (ไฟ 3.3 V เท่านั้น) · ชิป MFRC522 จำลองระดับรีจิสเตอร์ทาง SPI · บัตร MIFARE Classic 1K (UID 4 ไบต์, 16 เซกเตอร์ × 4 บล็อก × 16 ไบต์, คีย์ค่าโรงงาน FF FF FF FF FF FF) บัตร Ultralight และสติกเกอร์ NTAG213 (UID 7 ไบต์) — แตะบัตรในแผงคุณสมบัติ · อ่าน UID, ยืนยันคีย์ A/B, อ่าน/เขียนบล็อกตามสิทธิ์ของบิตควบคุม · Arduino: ไลบรารี MFRC522 · MicroPython: เขียนไดรเวอร์ด้วย machine.SPI',
  },
  {
    kind: 'max30102', name: 'โมดูลวัดชีพจรและออกซิเจนในเลือด MAX30102 (I²C)', nameEn: 'MAX30102 pulse oximeter and heart-rate module (I²C)', labelPrefix: 'U', mount: 'board',
    keywords: ['max30102', 'max30105', 'pulse', 'heart rate', 'spo2', 'oximeter', 'ชีพจร', 'หัวใจ', 'ออกซิเจน', 'ppg', 'i2c', 'sparkfun'],
    description: 'หัวเข็ม 7 ขา VIN SCL SDA INT IRD RD GND (3.3–5 V) · I²C ที่อยู่ 0x57 · LED แดง 660 nm + อินฟราเรด 880 nm และโฟโตไดโอด · FIFO 32 ตัวอย่าง ADC 18 บิต · วางนิ้ว/เอานิ้วออก ตั้งชีพจร SpO2 และดัชนีการไหลเวียนในแผงคุณสมบัติ (สัญญาณจำลองตามรูปคลื่นชีพจร ไม่ใช่ค่าจากคนจริง) · Arduino: ไลบรารี SparkFun MAX3010x (heartRate, spo2_algorithm)',
  },
] as const;

/* ============================== ตรวจไฟล์ ============================== */

type NumFn = (errors: string[], where: string, v: unknown, min: number, max: number) => number;
export function validateSensor5(kind: Sensor5Kind, p: Record<string, unknown>, where: string, errors: string[], num: NumFn): void {
  switch (kind) {
    case 'rc522':
      if (!RFID_CARDS.some(([k]) => k === p.card)) errors.push(`${where}.card ต้องเป็น none, card, fob, ul หรือ ntag`);
      for (const k of ['uidCard', 'uidFob']) if (typeof p[k] !== 'string' || !parseUid(p[k] as string)) errors.push(`${where}.${k} ต้องเป็น UID 4 ไบต์ฐานสิบหก เช่น "93 4A 1C 7E"`);
      for (const k of ['uidUl', 'uidNtag']) if (typeof p[k] !== 'string' || !parseUid(p[k] as string, 7)) errors.push(`${where}.${k} ต้องเป็น UID 7 ไบต์ฐานสิบหก เช่น "04 A2 3C 1A 5B 6E 80" (ไบต์แรกห้ามเป็น 88)`);
      num(errors, `${where}.vMin`, p.vMin, 0, 10); num(errors, `${where}.vMax`, p.vMax, 1, 12); num(errors, `${where}.supplyCurrent`, p.supplyCurrent, 1e-6, 0.5); num(errors, `${where}.fieldCurrent`, p.fieldCurrent, 0, 0.5);
      break;
    case 'max30102':
      if (typeof p.finger !== 'boolean') errors.push(`${where}.finger ต้องเป็น true/false`);
      num(errors, `${where}.bpm`, p.bpm, 30, 220); num(errors, `${where}.spo2`, p.spo2, 70, 100); num(errors, `${where}.pi`, p.pi, 0.1, 10); num(errors, `${where}.temperature`, p.temperature, -40, 85);
      num(errors, `${where}.vMin`, p.vMin, 0, 10); num(errors, `${where}.vMax`, p.vMax, 1, 12); num(errors, `${where}.supplyCurrent`, p.supplyCurrent, 1e-6, 0.5);
      break;
  }
}

/* ============================== netlist ============================== */

export interface Sensor5NetCtx { n: (pin: string) => number; newNode: () => number; el: (e: NetlistElement) => void; wire: (s: WireSpec) => void; i2c: (s: I2cSpec) => void }
export function buildSensor5Net(part: Sensor5Part, x: Sensor5NetCtx): void {
  const id = part.id;
  const R = (k: string, a: number, b: number, r: number) => x.el({ type: 'R', id: `${id}#${k}`, role: 'module', a, b, R: r });
  switch (part.kind) {
    case 'rc522': {
      const pr = part.params, G = x.n('GND'), VCC = x.n('3.3V');
      x.el({ type: 'MOS', id: `${id}#iq`, d: VCC, g: G, s: G, pol: 1, vth: -1, kp: 2 * pr.supplyCurrent, lambda: 0.003 });
      R('rst', x.n('RST'), VCC, RC522_RST_PULL);
      for (const pin of ['SDA', 'SCK', 'MOSI']) R(`in${pin}`, x.n(pin), G, 1e9);
      const uid = pr.card === 'card' ? parseUid(pr.uidCard) : pr.card === 'fob' ? parseUid(pr.uidFob) : pr.card === 'ul' ? parseUid(pr.uidUl, 7) : pr.card === 'ntag' ? parseUid(pr.uidNtag, 7) : null;
      x.wire({ dev: 'rc522', id, vcc: VCC, gnd: G, sck: x.n('SCK'), mosi: x.n('MOSI'), miso: x.n('MISO'), cs: x.n('SDA'), rst: x.n('RST'), vMin: pr.vMin, vMax: pr.vMax, card: uid && pr.card !== 'none' ? { uid, kind: pr.card } : null, fieldCurrent: pr.fieldCurrent });
      break;
    }
    case 'max30102': {
      // เรกูเลเตอร์ 3.3 V บนโมดูล (ตามแรงดันอ้างอิง ต่ำกว่า VIN ได้ไม่เกินแรงดันตกคร่อม) → VLED + ตัวดึงขึ้น I²C/INT · กระแสของชิปดึงจากราว 3.3 V
      const pr = part.params, G = x.n('GND'), VIN = x.n('VIN');
      const ref = x.newNode(), v33 = x.newNode(), o = x.newNode();
      x.el({ type: 'SUPPLY', id: `${id}#ref`, p: ref, n: G, V: PPG_VREG, Rint: 1, Ilim: 1e3 });
      x.el({ type: 'OPAMP', id: `${id}#ldo`, inp: ref, inn: v33, out: o, vp: VIN, vn: G, A: 1e5, Rout: 0.2, headroom: PPG_LDO_DROP, Rin: 1e9, Rq: 1e9, gbw: 0, sr: 0 });
      R('ro', o, v33, 0.1);
      x.el({ type: 'MOS', id: `${id}#iq`, d: v33, g: G, s: G, pol: 1, vth: -1, kp: 2 * pr.supplyCurrent, lambda: 0.003 });
      R('pscl', x.n('SCL'), v33, PPG_PULL); R('psda', x.n('SDA'), v33, PPG_PULL); R('pint', x.n('INT'), v33, PPG_PULL);
      R('ird', x.n('IRD'), G, 1e9); R('rd', x.n('RD'), G, 1e9);
      // ช่วงไฟเลี้ยงของบัสคิดที่ราว 3.3 V ภายใน (VLED ต้อง ≥ 3.1 V)
      x.i2c({ id, dev: 'max30102', vcc: v33, gnd: G, sda: x.n('SDA'), scl: x.n('SCL'), ad0: -1, addr: 0x57, vMin: pr.vMin, vMax: 3.6, int: x.n('INT'), temperature: pr.temperature, ppg: { finger: pr.finger, bpm: pr.bpm, spo2: pr.spo2, pi: pr.pi } });
      break;
    }
  }
}

/* ============================== การวัด ============================== */

export interface Sensor5MeasureCtx {
  v: (pin: string) => number;
  linked: (pin: string) => boolean;
  el: (id: string) => { current: number } | undefined;
  wire: WireDevState | undefined;
  i2c: I2cDevState | undefined;
  /** ขาที่ต่อเข้ากับขา MCU (ชื่อขา) */
  mcuPins: (pin: string) => string[];
  /** ขาของบอร์ดลอจิก 5 V (Uno, Nano, Mega, Pro Mini 5 V) ในเน็ตเดียวกับขานี้ */
  mcu5v: (pin: string) => string[];
}
type Diag = { severity: 'info' | 'warn' | 'danger'; partId?: string; message: string };

export function measureSensor5(part: Sensor5Part, x: Sensor5MeasureCtx, diags: Diag[]) {
  const id = part.id, L = part.label;
  const cur = (k: string) => Math.abs(x.el(`${id}#${k}`)?.current ?? 0);
  switch (part.kind) {
    case 'rc522': {
      const pr = part.params, g = x.v('GND'), vcc = x.v('3.3V') - g, s = x.wire?.s ?? {};
      const i = cur('iq') + cur('rf') + cur('rst');
      const uid = x.wire?.bytes ?? [];
      const extra: Record<string, number> = { vcc, powered: x.wire?.powered ? 1 : 0, vrst: x.v('RST') - g, cardSel: RFID_CARDS.findIndex(([k]) => k === pr.card), uidN: uid.length, ...Object.fromEntries(uid.map((b, k) => [`uid${k}`, b])), ...s };
      const r = { current: i, voltage: vcc, power: vcc * i, overRated: false, extra };
      if (vcc < -0.5) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยงกลับขั้ว — ตรวจขา 3.3V/GND` }); }
      else if (vcc > pr.vMax + 0.3) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยง ${vcc.toFixed(2)} V เกินพิกัด ${pr.vMax} V ของ MFRC522 — ต่อขา 3.3V กับ 3V3 ของบอร์ด (ห้ามต่อ 5V)` }); }
      else if (x.linked('3.3V') && x.linked('GND') && vcc < pr.vMin) diags.push({ severity: 'info', partId: id, message: `${L}: ไฟเลี้ยง ${vcc.toFixed(2)} V ต่ำกว่า ${pr.vMin} V — MFRC522 ไม่ทำงาน` });
      // ขาเข้าที่ต่อกับขาบอร์ด 5 V: ระดับสูงของบอร์ด (5 V) เกิน VDD + 0.5 V — ตรวจจากการต่อสาย (ระดับขาเปลี่ยนตลอดขณะสื่อสาร)
      const hi = ['SDA', 'SCK', 'MOSI', 'RST'].filter((pin) => x.mcu5v(pin).length > 0 || x.v(pin) - g > vcc + 0.5);
      if (vcc > 2 && hi.length) diags.push({ severity: 'warn', partId: id, message: `${L}: ขา ${hi.join(', ')} ต่อกับขาของบอร์ดลอจิก 5 V — ระดับสูง 5 V เกินพิกัดสูงสุด VDD + 0.5 V ของ MFRC522 · หลายตัวอย่างต่อตรงและใช้งานได้ แต่เกินที่เอกสารรับรอง ควรใช้ตัวแปลงระดับหรือตัวแบ่งแรงดัน` });
      if (x.wire?.powered && !s.run) diags.push({ severity: 'info', partId: id, message: `${L}: ขา RST ต่ำ — ชิปอยู่ในโหมดปิดเครื่อง (ไม่ตอบ SPI, สนามดับ)` });
      if (x.wire?.powered && s.run && x.linked('SCK') && x.mcuPins('MISO').length === 0) diags.push({ severity: 'info', partId: id, message: `${L}: ขา MISO ยังไม่ต่อกับขาของบอร์ด — อ่านรีจิสเตอร์ไม่ได้ (VersionReg ได้ 0x00/0xFF)` });
      const ul = pr.card === 'ul' || pr.card === 'ntag';
      if ((s.authBad ?? 0) > 0) diags.push({ severity: 'info', partId: id, message: ul ? `${L}: สั่งยืนยันคีย์ MIFARE (MFAuthent) กับบัตร ${pr.card === 'ul' ? 'Ultralight' : 'NTAG213'} ${s.authBad} ครั้ง — บัตรชนิดนี้ไม่มีคีย์ A/B (บัตรไม่ตอบ ไลบรารีแจ้ง Timeout) อ่าน/เขียนได้เลยหลังเลือกบัตร` : `${L}: ยืนยันคีย์ไม่ผ่าน ${s.authBad} ครั้ง — คีย์ไม่ตรงกับส่วนท้ายเซกเตอร์ของบัตร หรือยังไม่ได้เลือกบัตร (ไลบรารีแจ้ง Timeout)` });
      if (ul && (s.denied ?? 0) > 0) diags.push({ severity: 'info', partId: id, message: `${L}: บัตรตอบ NAK ${s.denied} ครั้ง — หน้าเกินขนาดบัตร, หน้า 0–1 (UID), หน้าที่ล็อกแล้ว${pr.card === 'ntag' ? ' หรือหน้าที่ป้องกันด้วยรหัสผ่าน (AUTH0)' : ''}` });
      if (!ul && (s.denied ?? 0) > 0) diags.push({ severity: 'info', partId: id, message: `${L}: บัตรปฏิเสธ (NAK) ${s.denied} ครั้ง — บล็อกอยู่นอกเซกเตอร์ที่ยืนยันคีย์ หรือบิตควบคุมไม่อนุญาต (บล็อก 0 เขียนไม่ได้)` });
      if ((s.reqaCrypto ?? 0) > 0) diags.push({ severity: 'info', partId: id, message: `${L}: ส่ง REQA/WUPA ค้นหาบัตร ${s.reqaCrypto} ครั้งขณะ Crypto1 ยังเปิด (บัตรได้ข้อมูลเพี้ยน ไม่ตอบ) — เรียก PCD_StopCrypto1() หลังจบงานกับบัตรแต่ละใบ` });
      return r;
    }
    case 'max30102': {
      const pr = part.params, g = x.v('GND'), vin = x.v('VIN') - g, st = x.i2c, s = st?.sens ?? {};
      const i = cur('ro');
      const extra: Record<string, number> = { vin, powered: st?.powered ? 1 : 0, acks: st?.acks ?? 0, finger: pr.finger ? 1 : 0, bpm: pr.bpm, spo2: pr.spo2, pi: pr.pi, vint: x.v('INT') - g, ...s };
      const r = { current: i, voltage: vin, power: vin * i, overRated: false, extra };
      if (vin < -0.5) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยงกลับขั้ว — ตรวจขา VIN/GND` }); }
      else if (vin > pr.vMax + 0.5) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยง ${vin.toFixed(1)} V เกินพิกัดเรกูเลเตอร์บนโมดูล` }); }
      else if (x.linked('VIN') && x.linked('GND') && vin < pr.vMin) diags.push({ severity: 'info', partId: id, message: `${L}: ไฟเลี้ยง ${vin.toFixed(2)} V ต่ำเกินไป — LED ต้องการ ≥ ${pr.vMin} V (ต่อ VIN กับ 3V3 หรือ 5V)` });
      if (st?.powered && s.badCombo) diags.push({ severity: 'warn', partId: id, message: `${L}: อัตราสุ่ม ${s.sr} sps กับความกว้างพัลส์ ${s.pw} µs เกินที่เอกสารอนุญาตในโหมด SpO2 — ลดอัตราสุ่มหรือความกว้างพัลส์` });
      if (st?.powered && (s.lost ?? 0) > 0) diags.push({ severity: 'info', partId: id, message: `${L}: FIFO เต็ม ตัวอย่างหาย ${s.lost} ค่า — อ่าน FIFO ไม่ทัน (หรือเปิด rollover)` });
      if (st?.powered && !pr.finger && (s.samples ?? 0) > 0) diags.push({ severity: 'info', partId: id, message: `${L}: ยังไม่ได้วางนิ้วบนเซนเซอร์ — ค่า IR ต่ำ (ตัวอย่างของ SparkFun แจ้ง "No finger?")` });
      return r;
    }
  }
}

export const SENSOR5_SUPPORT_NOTE: Record<Sensor5Kind, string> = {
  rc522: 'RC522: ชิป MFRC522 ระดับรีจิสเตอร์ผ่าน SPI (ไบต์ที่อยู่ อ่าน/เขียน, FIFO 64 ไบต์, ComIrq/DivIrq, คำสั่ง CalcCRC Transceive MFAuthent SoftReset, BitFraming/RxLastBits, ตัวตั้งเวลา TAuto, เปิด/ปิดสนาม, MFCrypto1On, VersionReg 0x92) ทั้ง SPI ฮาร์ดแวร์ (RP2040, AVR) และแบบสลับขาเอง · ขา RST: ต่ำ = ปิดเครื่อง ขึ้น = รีเซ็ต · บัตร MIFARE Classic 1K: REQA/WUPA, ANTICOLLISION/SELECT, HLTA, AUTH คีย์ A/B, READ, WRITE ตามบิตควบคุมการเข้าถึง พร้อม CRC_A และ ACK/NAK · บัตร UID 7 ไบต์ (รอบ 94): MIFARE Ultralight (MF0ICU1 64 ไบต์) และสติกเกอร์ NTAG213 (180 ไบต์) — เลือกบัตร 2 ระดับ (CT 88h, SAK 04h/00h), READ วนกลับหน้า 0, WRITE/COMPATIBILITY WRITE, ไบต์ล็อก/OTP แบบ OR มีผลหลัง REQA/WUPA, NTAG213: GET_VERSION, FAST_READ, PWD_AUTH/PACK + AUTH0/PROT, ไบต์ล็อกไดนามิก, READ_CNT · ข้อมูลที่เขียนลงบัตรอยู่จนกว่าจะรีโหลดหน้า (ไม่บันทึกลงไฟล์) · ไม่จำลอง: การเข้ารหัส Crypto1 ระดับบิต (จำลองผลลัพธ์: คีย์ผิด = หมดเวลา), บัตรหลายใบพร้อมกัน/การชนกันของ UID, Ultralight C/EV1, ตัวนับ AUTHLIM และ mirror UID/ตัวนับลง NDEF ของ NTAG213, ลายเซ็นผู้ผลิต (READ_SIG คืนศูนย์), คำสั่ง Value block, Mem/GenerateRandomID/self-test, ขา IRQ, ระยะอ่านตามจริง, เวลาตอบของบัตรเป็นค่าประมาณ',
  max30102: 'MAX30102: I²C 0x57 ระดับรีจิสเตอร์ตามเอกสาร (Part ID 0x15, โหมด HR/SpO2/หลาย LED, ช่อง SLOT, อัตราสุ่ม 50–3200 sps, เฉลี่ย 1–32, ความกว้างพัลส์ 69–411 µs = 15–18 บิต, ช่วง ADC 2048–16384 nA, กระแส LED 0.2 mA/LSB, FIFO 32 ตัวอย่างพร้อม WR/RD_PTR, OVF_COUNTER, rollover, A_FULL/PPG_RDY/PWR_RDY/DIE_TEMP_RDY ล้างเมื่ออ่าน, อุณหภูมิตัวชิป 29 ms, RESET/SHDN) · ขา INT open-drain · สัญญาณแสงจำลองจากชีพจร SpO2 และดัชนีการไหลเวียนที่ตั้ง (อัตราส่วน R ตามสูตรของอัลกอริทึม Maxim) — ระดับสัญญาณเป็นค่าประมาณ ไม่ใช่การวัดจากคนจริง · ไม่จำลอง: การตัดแสงแวดล้อม/ALC_OVF, โหมด proximity, สัญญาณรบกวนและการขยับนิ้ว, ความแปรปรวนของชีพจร, โมดูลรุ่นที่ดึงขึ้น I²C ไป 1.8 V',
};
