/**
 * อุปกรณ์สายสัญญาณแบบจับเวลา (รอบ 89) — ทำงานจากระดับขาที่ไมโครคอนโทรลเลอร์ขับจริงและเวลาจำลอง (co-simulation)
 *
 * DS18B20 (1-Wire, เอกสาร Maxim/Analog Devices DS18B20):
 *   - รีเซ็ต: โฮสต์ดึงสายต่ำ ≥ 480 µs แล้วปล่อย → ชิปรอ tPDHIGH (15–60 µs; แอปใช้ 30 µs) แล้วดึงต่ำ tPDLOW (60–240 µs; แอปใช้ 120 µs) = presence
 *   - ช่องเวลาเขียน: ชิปสุ่มระดับสายในช่วง 15–60 µs หลังขอบลง (แอปใช้จุดกลาง 30 µs) → ยังต่ำ = 0, ปล่อยแล้ว = 1
 *   - ช่องเวลาอ่าน: บิต 0 = ชิปดึงสายต่ำตั้งแต่ขอบลงของโฮสต์ถึง 30 µs (ข้อมูลใช้ได้ 15 µs จากขอบลง) · บิต 1 = ไม่ดึง
 *   - ROM: F0 ค้นหา, EC ค้นหาเฉพาะตัวที่เตือน, 33 อ่าน ROM, 55 เลือกตาม ROM, CC ข้าม ROM
 *   - ฟังก์ชัน: 44 แปลงค่า (93.75/187.5/375/750 ms ตามความละเอียด — ใช้ค่าสูงสุดในเอกสาร; ระหว่างแปลงช่องอ่านได้ 0 เมื่อจ่ายไฟภายนอก)
 *     BE อ่าน scratchpad 9 ไบต์ (CRC-8 พหุนาม X⁸+X⁵+X⁴+1), 4E เขียน TH TL config, 48 คัดลอกลง EEPROM (10 ms), B8 เรียกคืน, B4 อ่านแหล่งไฟ
 *   - หลังจ่ายไฟ: อุณหภูมิใน scratchpad = +85 °C (0550h) จนกว่าจะสั่งแปลงค่า · เตือนเมื่อ T ≤ TL หรือ T > TH (เทียบบิต 11–4)
 *   - ไม่จำลองโหมดใช้ไฟจากสายข้อมูล (parasite: VDD ต่อ GND) — ชิปถือว่าไม่มีไฟ
 * HX711 (เอกสาร AVIA HX711): DOUT สูง = ข้อมูลยังไม่พร้อม · พร้อมแล้ว DOUT ต่ำ · ขอบขึ้นของ PD_SCK ที่ 1–24 เลื่อนบิตออก (MSB ก่อน)
 *   ขอบที่ 25 ดึง DOUT กลับสูง · จำนวนพัลส์รวม 25/26/27 = ช่อง A ขยาย 128 / ช่อง B ขยาย 32 / ช่อง A ขยาย 64 สำหรับการแปลงครั้งถัดไป
 *   PD_SCK สูงนานกว่า 60 µs = ปิดเครื่อง · กลับต่ำ = ทำงานต่อด้วยค่าตั้งเดิม · เวลาตั้งตัวหลังจ่ายไฟ/รีเซ็ต/เปลี่ยนช่อง 400 ms (10 SPS) หรือ 50 ms (80 SPS)
 *   ค่าที่ได้ = (VA+ − VA−) × อัตราขยาย / AVDD × 2²⁴ (เต็มสเกล ±0.5·AVDD/อัตราขยาย = ±2²³) แบบ 2's complement ตัดที่ 800000h–7FFFFFh
 * ตัวรับ IR 38 kHz (เอกสาร Vishay TSOP382): ขาออกต่ำขณะได้รับคลื่นพาห์ (active low) ดึงขึ้นภายใน 30 kΩ
 *   รีโมตส่งรหัส NEC: ต่ำ 9 ms, สูง 4.5 ms, 32 บิต (ที่อยู่, ~ที่อยู่, คำสั่ง, ~คำสั่ง บิตต่ำก่อน: พัลส์ 562.5 µs + ช่อง 562.5/1687.5 µs), พัลส์ปิดท้าย 562.5 µs
 *   กดค้าง: รหัสซ้ำทุก 108 ms (ต่ำ 9 ms, สูง 2.25 ms, พัลส์ 562.5 µs) · ความกว้างพัลส์ขาออกตรงกับที่ส่ง (ของจริงคลาดได้ −5/f₀ ถึง +6/f₀)
 * MAX6675 (รอบ 90, เอกสาร Maxim MAX6675): CS ต่ำ = หยุดการแปลงทันทีและเริ่มส่ง D15 ที่ SO · บิตถัดไปเปลี่ยนที่ขอบลงของ SCK (โฮสต์อ่านที่ขอบขึ้น)
 *   16 บิต: D15 = 0, D14–D3 อุณหภูมิ 12 บิต (0.25 °C), D2 = เทอร์โมคัปเปิลขาด, D1 = 0, D0 = สามสถานะ · CS สูง = เริ่มแปลงใหม่ (0.17–0.22 s — แอปใช้ 0.22 s)
 *   ขณะ CS สูง SO เป็นสามสถานะ · อ่านแรงดัน T+ − T− จากวงจรที่คำนวณ + ชดเชยขั้วต่อด้วยอุณหภูมิตัวชิป (ฟังก์ชัน NIST ชนิด K — ชิปจริงใช้ค่าประมาณเชิงเส้น)
 *   ใช้ได้ทั้งแบบสลับขาเอง (bit-bang/SoftSPI) และ SPI ฮาร์ดแวร์ (spiByte — ไบต์ละ 8 บิตถัดไป)
 * GPS NEO-6M (รอบ 90, เอกสาร u-blox NEO-6): UART 9600 8N1 · ทุก 1 s ส่งประโยค NMEA ตามค่าเริ่มต้น RMC VTG GGA GSA GSV GLL (ไม่ส่ง TXT)
 *   ขา TX สร้างเป็นระดับตามเวลา (บิตเริ่ม 0, ข้อมูล 8 บิตบิตต่ำก่อน, บิตหยุด 1) — SoftwareSerial/PIO อ่านจากระดับขาได้ตรง
 *   และส่งไบต์ให้ UART ฮาร์ดแวร์ของ MCU เมื่อครบเฟรม (takeRx) · ก่อนจับสัญญาณได้ (TTFF) ส่งประโยคแบบไม่มีตำแหน่ง
 * RC522 (รอบ 91, ชิป MFRC522 — รายละเอียดใน rfid.ts): SPI โหมด 0 MSB ก่อน · NSS ต่ำ = เริ่มเฟรม · NRSTPD ต่ำ = ปิดเครื่อง ขึ้น = รีเซ็ต
 *   (โมดูลมีตัวดึงขึ้นที่ RST — ไม่ต่อขานี้ใช้ได้ด้วยการรีเซ็ตทางซอฟต์แวร์) · ทั้ง SPI ฮาร์ดแวร์ (spiByte พร้อมไบต์ MOSI) และแบบสลับขาเอง
 *   สนามแม่เหล็กเปิด = กระแสไฟเลี้ยงเพิ่ม (โหลดในวงจรที่คำนวณ)
 * microSD (รอบ 93, บัตรโหมด SPI — รายละเอียดใน sdcard.ts, ระบบไฟล์ใน fat.ts): SPI โหมด 0 · ไบต์ออกของบัตรถูกกำหนดก่อนช่องไบต์ (สองทิศพร้อมกัน)
 *   นาฬิกาขณะ CS สูงนับเป็นรอบปลุกบัตร (ต้อง ≥ 74 ก่อน CMD0) · CS สูง = บัตรปล่อย MISO
 *   บัฟเฟอร์ MISO บนโมดูล: ขับต่ำเมื่อบัตรไม่ได้ขับ (ขาเข้าลอย — ตามที่วัดในกระทู้ Arduino Forum) · รุ่นเก่าเปิดตลอด → อุปกรณ์ SPI อื่นบนสายเดียวกันอ่านไม่ได้
 *   รุ่นปกติเปิดเมื่อ CS ต่ำ → ถอดบัตรแล้วโฮสต์อ่านได้ 00h (แน่นอน ไม่ขึ้นกับระดับเดิมของสาย)
 */
import type { NetlistElement } from '../sim/netlist';
import { typeKEmf, typeKTemp } from '../model/thermocouple';
import { MifareClassic, MifareUltralight, Mfrc522, PCD_OSC_T } from './rfid';
import { SdCard, type SdKind } from './sdcard';
import { formatCard, listFiles, readFile, readVolume, valid83 } from './fat';

export interface Ds18b20Spec { dev: 'ds18b20'; id: string; vdd: number; gnd: number; dq: number; vMin: number; vMax: number; temperature: number; rom: number[] }
export interface Hx711Spec { dev: 'hx711'; id: string; vcc: number; gnd: number; dout: number; sck: number; ap: number; an: number; bp: number; bn: number; avdd: number; rate: 10 | 80; vMin: number; vMax: number }
export interface IrRecvSpec { dev: 'irrecv'; id: string; vs: number; gnd: number; out: number; vMin: number; vMax: number }
export interface Max6675Spec { dev: 'max6675'; id: string; vcc: number; gnd: number; sck: number; cs: number; so: number; tp: number; tm: number; ambient: number; vMin: number; vMax: number }
/** ตำแหน่งที่ตั้งให้ GPS: ละติจูด/ลองจิจูด (องศา, เหนือ/ตะวันออกเป็นบวก), ความสูงเหนือระดับทะเล (m), ความเร็ว (km/h), ทิศ (องศาจากเหนือ), ดาวเทียมที่ใช้, HDOP */
export interface GpsFix { lat: number; lon: number; alt: number; speed: number; course: number; sats: number; hdop: number }
export interface GpsSpec { dev: 'gps'; id: string; vcc: number; gnd: number; tx: number; vio: number; vMin: number; vMax: number; baud: number; fix: GpsFix; ttff: number; sky: boolean; startUtc: number }
/** บัตรที่วางบนเครื่องอ่าน (UID 4 ไบต์) */
export interface RfidCardSpec { uid: number[]; kind: 'card' | 'fob' | 'ul' | 'ntag' }
export interface Rc522Spec { dev: 'rc522'; id: string; vcc: number; gnd: number; sck: number; mosi: number; miso: number; cs: number; rst: number; vMin: number; vMax: number; card: RfidCardSpec | null; fieldCurrent: number }
/** ไฟล์เริ่มต้นบนบัตร (ชื่อ 8.3) */
export interface SdFileInit { name: string; text: string }
/** microSD: vcc = ไฟของบัตร (หลังเรกูเลเตอร์ของโมดูล) · vio = ราวที่ขับ MISO · mod = ไฟของบัฟเฟอร์บนโมดูล (−1 = ไม่มีบัฟเฟอร์) */
export interface SdSpec { dev: 'sdcard'; id: string; vcc: number; gnd: number; sck: number; mosi: number; miso: number; cs: number; vio: number; vMin: number; vMax: number; card: { kind: SdKind; files: SdFileInit[] } | null; /** บัฟเฟอร์ MISO บนโมดูล: ไม่มี / เปิดเมื่อ CS ต่ำ / เปิดตลอด (รุ่นเก่า) */ buffer: 'none' | 'cs' | 'always'; cardCurrent: number }
export type WireSpec = Ds18b20Spec | Hx711Spec | IrRecvSpec | Max6675Spec | GpsSpec | Rc522Spec | SdSpec;

/** กดปุ่มรีโมต: ที่อยู่ (0–255 = NEC ปกติ, > 255 = NEC แบบขยาย 16 บิต), คำสั่ง 0–255, จำนวนรหัสซ้ำ (กดค้าง) */
export interface IrPress { addr: number; cmd: number; repeats?: number }

export interface WireDevState {
  dev: WireSpec['dev'];
  powered: boolean;
  /** ค่าตัวเลขสำหรับแผงผล */
  s: Record<string, number>;
  /** ROM (DS18B20) หรือข้อมูลอื่นแบบไบต์ */
  bytes?: number[];
  /** microSD: ไฟล์บนบัตร (อ่านจากระบบไฟล์ FAT ในบัตรที่จำลอง) + ตัวอย่างเนื้อหาไฟล์ข้อความ */
  files?: Array<{ path: string; size: number; dir: boolean; text?: string }>;
}

/* ============================== ค่าคงที่ ============================== */

export const OW = { reset: 480e-6, pdHigh: 30e-6, pdLow: 120e-6, sample: 30e-6, hold0: 30e-6 } as const;
export const DS_CONV = [0.09375, 0.1875, 0.375, 0.75] as const;
export const DS_COPY = 0.01;
/** ค่าใน EEPROM ตอนเริ่ม: TH = 75 °C, TL = 70 °C (ค่าที่พบในชิปทั่วไป — เอกสารไม่ระบุค่าจากโรงงาน), config = 7Fh (12 บิต) */
export const DS_EEPROM0 = [0x4b, 0x46, 0x7f] as const;
export const HX_PD = 60e-6;
export const NEC = { lead: 9e-3, space: 4.5e-3, rspace: 2.25e-3, bit: 562.5e-6, one: 1687.5e-6, period: 0.108 } as const;
/** ความต้านทานของทรานซิสเตอร์ขาออกขณะดึงต่ำ: DS18B20 VOL ≤ 0.4 V ที่ 4 mA (≈ 100 Ω) · TSOP382 VOSL ≤ 100 mV ที่ 0.5 mA · HX711 ขาออกดิจิทัล */
const R_LOW = 100;

/** CRC-8 แบบ Dallas/Maxim (X⁸ + X⁵ + X⁴ + 1, เลื่อนบิตต่ำก่อน, เริ่ม 0) */
export function owCrc8(b: ArrayLike<number>, n = b.length): number {
  let c = 0;
  for (let i = 0; i < n; i++) {
    let x = b[i] & 0xff;
    for (let k = 0; k < 8; k++) { const mix = (c ^ x) & 1; c >>= 1; if (mix) c ^= 0x8c; x >>= 1; }
  }
  return c;
}

/** รหัส ROM 64 บิตของ DS18B20: family 28h + หมายเลข 48 บิต (สร้างจาก id ชิ้นส่วนแบบคงที่) + CRC */
export function dsRomFor(id: string, serial?: number): number[] {
  let h = serial ?? 0;
  if (serial === undefined) { h = 0x811c9dc5; for (const ch of id) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; } }
  const s = [h & 0xff, (h >>> 8) & 0xff, (h >>> 16) & 0xff, (h >>> 24) & 0xff, 0x0b, 0x00];
  const rom = [0x28, ...s];
  rom.push(owCrc8(rom));
  return rom;
}

/** ค่าในรีจิสเตอร์อุณหภูมิ (16 บิต) ตามความละเอียด 9–12 บิต — บิตที่เอกสารระบุว่าไม่กำหนดค่า แอปตั้งเป็น 0 */
export function dsRaw(t: number, bits: number): number {
  const r = Math.max(-55 * 16, Math.min(125 * 16, Math.round(t * 16)));
  const mask = 0xffff & ~((1 << (12 - bits)) - 1);
  return r & 0xffff & mask;
}
export function dsTempOf(raw: number): number { return ((raw & 0x8000 ? raw - 0x10000 : raw) / 16); }
export const dsBits = (cfg: number) => 9 + ((cfg >> 5) & 3);

/** รหัส HX711 จากแรงดันผลต่าง (2's complement 24 บิต — คืนเป็นจำนวนเต็มมีเครื่องหมาย) */
export function hxCode(vdiff: number, gain: number, avdd: number): number {
  if (!(avdd > 0)) return 0;
  const c = Math.round((vdiff * gain) / avdd * 16777216);
  return Math.max(-8388608, Math.min(8388607, c));
}
export const HX_SEL: Record<number, { ch: 'A' | 'B'; gain: number }> = { 25: { ch: 'A', gain: 128 }, 26: { ch: 'B', gain: 32 }, 27: { ch: 'A', gain: 64 } };

/** ช่วงต่ำ (มีคลื่นพาห์) ของรหัส NEC หนึ่งชุด เริ่มที่เวลา t0 — คืน [เริ่ม, จบ] เรียงตามเวลา และเวลาจบ */
export function necMarks(p: IrPress, t0: number): { marks: Array<[number, number]>; end: number } {
  const marks: Array<[number, number]> = [];
  let t = t0;
  marks.push([t, t + NEC.lead]);
  t += NEC.lead + NEC.space;
  const a = p.addr & 0xffff, c = p.cmd & 0xff;
  const bytes = a > 0xff ? [a & 0xff, a >> 8, c, ~c & 0xff] : [a, ~a & 0xff, c, ~c & 0xff];
  for (const b of bytes) for (let k = 0; k < 8; k++) {
    marks.push([t, t + NEC.bit]);
    t += NEC.bit + ((b >> k) & 1 ? NEC.one : NEC.bit);
  }
  marks.push([t, t + NEC.bit]);
  let end = t + NEC.bit;
  for (let r = 1; r <= (p.repeats ?? 0); r++) {
    const s = t0 + r * NEC.period;
    marks.push([s, s + NEC.lead], [s + NEC.lead + NEC.rspace, s + NEC.lead + NEC.rspace + NEC.bit]);
    end = s + NEC.lead + NEC.rspace + NEC.bit;
  }
  return { marks, end };
}

export const MAX_CONV = 0.22;
/** ขา T+ ลอยถูกดึงขึ้นเกินค่านี้ (เทียบ GND) = เทอร์โมคัปเปิลขาด (แรงเคลื่อนไฟฟ้าชนิด K สูงสุด ≈ 55 mV) */
export const MAX_OPEN_V = 0.3;
/** คำ 16 บิตของ MAX6675 จากแรงดันขาเข้า (V) และอุณหภูมิขั้วต่อ (°C) — null แรงดัน = เปิดวงจร */
export function maxWord(vtc: number | null, open: boolean, ambient: number): { word: number; temp: number } {
  if (open || vtc === null) return { word: 0x0004, temp: NaN };
  const t = typeKTemp(vtc * 1000 + typeKEmf(ambient));
  const code = Math.max(0, Math.min(4095, Math.round(t * 4)));
  return { word: code << 3, temp: code / 4 };
}

/** เช็กซัม NMEA: XOR ของอักขระระหว่าง $ กับ * (เลขฐานสิบหกสองหลักตัวใหญ่) */
export function nmeaChecksum(body: string): string {
  let c = 0;
  for (let i = 0; i < body.length; i++) c ^= body.charCodeAt(i);
  return c.toString(16).toUpperCase().padStart(2, '0');
}
const nmea = (body: string) => `$${body}*${nmeaChecksum(body)}\r\n`;
/** ดาวเทียม GPS ที่มองเห็น (PRN, มุมเงย, มุมทิศ, SNR dB-Hz) — ชุดคงที่เพื่อให้ผลซ้ำได้ (ไม่ใช่ตำแหน่งดาวเทียมจริง) */
export const GPS_SKY: Array<[number, number, number, number]> = [
  [2, 62, 31, 44], [5, 48, 285, 42], [7, 35, 120, 40], [9, 71, 210, 46], [13, 22, 48, 36], [15, 18, 330, 33],
  [18, 55, 160, 43], [20, 29, 250, 38], [23, 41, 95, 41], [26, 12, 15, 30], [29, 66, 300, 45], [30, 9, 180, 28],
];
const pad = (n: number, w: number) => String(Math.trunc(n)).padStart(w, '0');
function nmeaLat(d: number) { const a = Math.abs(d), deg = Math.floor(a), m = (a - deg) * 60; return `${pad(deg, 2)}${m.toFixed(5).padStart(8, '0')},${d < 0 ? 'S' : 'N'}`; }
function nmeaLon(d: number) { const a = Math.abs(d), deg = Math.floor(a), m = (a - deg) * 60; return `${pad(deg, 3)}${m.toFixed(5).padStart(8, '0')},${d < 0 ? 'W' : 'E'}`; }
/** ตำแหน่งหลังเคลื่อนที่ s วินาทีด้วยความเร็วและทิศที่ตั้ง (ประมาณพื้นราบ — ใช้ได้กับระยะสั้น) */
export function gpsPos(f: GpsFix, s: number): { lat: number; lon: number } {
  const d = (f.speed / 3.6) * s, c = (f.course * Math.PI) / 180;
  const lat = f.lat + (d * Math.cos(c)) / 111320;
  const lon = f.lon + (d * Math.sin(c)) / (111320 * Math.max(0.01, Math.cos((f.lat * Math.PI) / 180)));
  return { lat, lon };
}
/** ประโยค NMEA หนึ่งรอบ (1 s) ตามลำดับเริ่มต้นของ u-blox 6 — fix = null คือยังจับสัญญาณไม่ได้ (ช่องว่างตามรูปแบบของ NEO-6) */
export function gpsSentences(fix: (GpsFix & { lat: number; lon: number }) | null, utc: number): string {
  if (!fix) {
    return [nmea('GPRMC,,V,,,,,,,,,,N'), nmea('GPVTG,,,,,,,,,N'), nmea('GPGGA,,,,,,0,00,99.99,,,,,,'), nmea('GPGSA,A,1,,,,,,,,,,,,,99.99,99.99,99.99'), nmea('GPGSV,1,1,00'), nmea('GPGLL,,,,,,V,N')].join('');
  }
  const dt = new Date(utc * 1000);
  const hms = `${pad(dt.getUTCHours(), 2)}${pad(dt.getUTCMinutes(), 2)}${pad(dt.getUTCSeconds(), 2)}.00`;
  const dmy = `${pad(dt.getUTCDate(), 2)}${pad(dt.getUTCMonth() + 1, 2)}${pad(dt.getUTCFullYear() % 100, 2)}`;
  const la = nmeaLat(fix.lat), lo = nmeaLon(fix.lon);
  const kn = fix.speed / 1.852, cog = fix.course.toFixed(2);
  const n = Math.max(3, Math.min(12, Math.round(fix.sats)));
  const used = GPS_SKY.slice(0, n), vis = GPS_SKY.slice(0, Math.min(12, n + 3));
  const hd = fix.hdop, vd = hd * 1.3, pd = Math.hypot(hd, vd);
  const out = [
    nmea(`GPRMC,${hms},A,${la},${lo},${kn.toFixed(3)},${cog},${dmy},,,A`),
    nmea(`GPVTG,${cog},T,,M,${kn.toFixed(3)},N,${fix.speed.toFixed(3)},K,A`),
    nmea(`GPGGA,${hms},${la},${lo},1,${pad(n, 2)},${hd.toFixed(2)},${fix.alt.toFixed(1)},M,0.0,M,,`),
    nmea(`GPGSA,A,${n >= 4 ? 3 : 2},${[...used.map((s) => pad(s[0], 2)), ...Array(12 - used.length).fill('')].join(',')},${pd.toFixed(2)},${hd.toFixed(2)},${vd.toFixed(2)}`),
  ];
  const pages = Math.ceil(vis.length / 4);
  for (let p = 0; p < pages; p++) {
    const sv = vis.slice(p * 4, p * 4 + 4).map((s) => `${pad(s[0], 2)},${pad(s[1], 2)},${pad(s[2], 3)},${pad(s[3], 2)}`).join(',');
    out.push(nmea(`GPGSV,${pages},${p + 1},${pad(vis.length, 2)},${sv}`));
  }
  out.push(nmea(`GPGLL,${la},${lo},${hms},A,A`));
  return out.join('');
}

/* ============================== DS18B20 ============================== */

type DsPhase = 'wait' | 'rom' | 'readrom' | 'match' | 'search' | 'func' | 'wsp' | 'rsp' | 'status' | 'pwr';

class Ds18b20 {
  spec: Ds18b20Spec;
  powered = false;
  ee: number[] = [...DS_EEPROM0];
  sp = [0x50, 0x05, 0x4b, 0x46, 0x7f, 0xff, 0x0c, 0x10, 0];
  phase: DsPhase = 'wait';
  /** ขอบลงของโฮสต์ (−1 = สายไม่ถูกโฮสต์ดึง) */
  fall = -1;
  slotRx = false;
  rx = 0; rxN = 0; rxBytes: number[] = [];
  tx: number[] = []; txPos = 0;
  search = { i: 0, step: 0 };
  /** ช่วงที่ชิปดึงสายต่ำ */
  hold: Array<[number, number]> = [];
  busyUntil = -1;
  convPending = false;
  alarm = false;
  // สถิติ
  resets = 0; presences = 0; convs = 0; spReads = 0; searches = 0; lastFunc = -1; lastRom = -1; badSlots = 0; earlyReads = 0; powerT = -1;
  constructor(spec: Ds18b20Spec) { this.spec = spec; }

  powerUp(t: number) {
    this.powered = true; this.powerT = t;
    this.sp = [0x50, 0x05, this.ee[0], this.ee[1], this.ee[2], 0xff, 0x0c, 0x10, 0];
    this.sp[8] = owCrc8(this.sp, 8);
    this.phase = 'wait'; this.fall = -1; this.hold = []; this.busyUntil = -1; this.convPending = false;
  }
  powerDown() { this.powered = false; this.phase = 'wait'; this.hold = []; this.fall = -1; }

  holding(t: number) { return this.hold.some(([a, b]) => t >= a - 1e-12 && t < b - 1e-12); }

  /** ขอบลงของโฮสต์: ช่องเวลาอ่าน → ชิปตัดสินบิตที่ส่ง */
  onFall(t: number) {
    this.fall = t;
    // ช่องเวลานี้เป็นช่องเขียน (ชิปรับ) หรือช่องอ่าน (ชิปส่ง) ตัดสินที่ขอบลง — ขอบขึ้นของช่องอ่านไม่ใช่บิตที่โฮสต์เขียน
    this.slotRx = this.receiving();
    const bit = this.txBit(t);
    if (bit === 0) this.hold.push([t, t + OW.hold0]);
  }

  /** ขอบขึ้นของโฮสต์: ความยาวช่วงต่ำ → รีเซ็ต / บิตที่เขียน */
  onRise(t: number) {
    if (this.fall < 0) return;
    const dur = t - this.fall;
    this.fall = -1;
    if (dur >= OW.reset - 0.5e-6) {
      this.resets++;
      this.phase = 'rom'; this.rx = 0; this.rxN = 0; this.tx = []; this.txPos = 0;
      // คำสั่งแปลงค่าที่ค้างอยู่ทำต่อจนเสร็จ (รีเซ็ตบัสไม่หยุดการแปลง)
      this.hold.push([t + OW.pdHigh, t + OW.pdHigh + OW.pdLow]);
      this.presences++;
      return;
    }
    if (dur > 120e-6) this.badSlots++;
    if (this.slotRx && this.receiving()) this.rxBit(dur < OW.sample ? 1 : 0, t);
  }

  private receiving() { return this.phase === 'rom' || this.phase === 'match' || this.phase === 'func' || this.phase === 'wsp' || (this.phase === 'search' && this.search.step === 2); }
  private transmitting() { return this.phase === 'readrom' || this.phase === 'rsp' || this.phase === 'status' || this.phase === 'pwr' || (this.phase === 'search' && this.search.step < 2); }

  /** บิตที่ชิปส่งในช่องอ่านนี้ (null = ชิปไม่ได้อยู่ในช่วงส่ง — ไม่ดึงสาย) */
  private txBit(t: number): 0 | 1 | null {
    if (!this.transmitting()) return null;
    switch (this.phase) {
      case 'status': this.finish(t); return t < this.busyUntil ? 0 : 1;
      case 'pwr': return 1; // จ่ายไฟภายนอก: ไม่ดึงสาย
      case 'search': {
        const bit = (this.spec.rom[this.search.i >> 3] >> (this.search.i & 7)) & 1;
        const out = this.search.step === 0 ? bit : bit ^ 1;
        this.search.step++;
        return out as 0 | 1;
      }
      default: {
        if (this.txPos >= this.tx.length * 8) { if (this.phase === 'readrom') this.phase = 'func'; return 1; }
        const b = (this.tx[this.txPos >> 3] >> (this.txPos & 7)) & 1;
        this.txPos++;
        if (this.phase === 'readrom' && this.txPos >= 64) { this.phase = 'func'; this.rx = 0; this.rxN = 0; }
        return b as 0 | 1;
      }
    }
  }

  private rxBit(b: number, t: number) {
    if (this.phase === 'search') {
      const own = (this.spec.rom[this.search.i >> 3] >> (this.search.i & 7)) & 1;
      if (b !== own) { this.phase = 'wait'; return; }
      this.search.i++; this.search.step = 0;
      if (this.search.i >= 64) { this.phase = 'func'; this.rx = 0; this.rxN = 0; }
      return;
    }
    this.rx |= b << (this.rxN & 7);
    this.rxN++;
    if ((this.rxN & 7) !== 0) return;
    const byte = this.rx & 0xff;
    this.rx = 0;
    if (this.phase === 'rom') this.romCmd(byte, t);
    else if (this.phase === 'match') {
      this.rxBytes.push(byte);
      if (this.rxBytes.length === 8) { this.phase = this.rxBytes.every((x, i) => x === this.spec.rom[i]) ? 'func' : 'wait'; this.rxN = 0; }
    } else if (this.phase === 'func') this.funcCmd(byte, t);
    else if (this.phase === 'wsp') {
      this.rxBytes.push(byte);
      if (this.rxBytes.length === 3) {
        this.finish(t);
        this.sp[2] = this.rxBytes[0]; this.sp[3] = this.rxBytes[1];
        this.sp[4] = 0x1f | (this.rxBytes[2] & 0x60); // ใช้ได้เฉพาะบิต R1 R0 (บิต 6–5) บิตอื่นคงที่
        this.sp[8] = owCrc8(this.sp, 8);
        this.phase = 'wait';
      }
    }
  }

  private romCmd(c: number, t: number) {
    this.lastRom = c; this.rxN = 0;
    switch (c) {
      case 0x33: this.phase = 'readrom'; this.tx = [...this.spec.rom]; this.txPos = 0; break;
      case 0x55: this.phase = 'match'; this.rxBytes = []; break;
      case 0xcc: this.phase = 'func'; break;
      case 0xf0: this.searches++; this.phase = 'search'; this.search = { i: 0, step: 0 }; break;
      case 0xec: this.finish(t); if (this.alarm) { this.searches++; this.phase = 'search'; this.search = { i: 0, step: 0 }; } else this.phase = 'wait'; break;
      default: this.phase = 'wait';
    }
  }

  private funcCmd(c: number, t: number) {
    this.lastFunc = c; this.rxN = 0;
    switch (c) {
      case 0x44: this.finish(t); this.busyUntil = t + DS_CONV[dsBits(this.sp[4]) - 9]; this.convPending = true; this.convs++; this.phase = 'status'; break;
      case 0xbe: this.finish(t); this.sp[8] = owCrc8(this.sp, 8); this.tx = [...this.sp]; this.txPos = 0; this.phase = 'rsp'; this.spReads++; if (t < this.busyUntil) this.earlyReads++; break;
      case 0x4e: this.phase = 'wsp'; this.rxBytes = []; break;
      case 0x48: this.finish(t); this.ee = [this.sp[2], this.sp[3], this.sp[4]]; this.busyUntil = t + DS_COPY; this.phase = 'status'; break;
      case 0xb8: this.finish(t); this.sp[2] = this.ee[0]; this.sp[3] = this.ee[1]; this.sp[4] = this.ee[2]; this.sp[8] = owCrc8(this.sp, 8); this.busyUntil = t; this.phase = 'status'; break;
      case 0xb4: this.phase = 'pwr'; break;
      default: this.phase = 'wait';
    }
  }

  /** การแปลงค่าเสร็จ (เวลาผ่าน busyUntil): เขียนอุณหภูมิลง scratchpad และปรับสถานะเตือน */
  finish(t: number) {
    if (!this.convPending || t < this.busyUntil) return;
    this.convPending = false;
    const raw = dsRaw(this.spec.temperature, dsBits(this.sp[4]));
    this.sp[0] = raw & 0xff; this.sp[1] = raw >> 8;
    this.sp[8] = owCrc8(this.sp, 8);
    const ti = (raw & 0x8000 ? raw - 0x10000 : raw) >> 4;
    const s8 = (v: number) => (v & 0x80 ? v - 256 : v);
    this.alarm = ti <= s8(this.sp[3]) || ti > s8(this.sp[2]);
  }
}

/* ============================== HX711 ============================== */

class Hx711 {
  spec: Hx711Spec;
  powered = false;
  pd = false;
  sel = 25;
  data = 0;
  ready = false;
  count = 0;
  sckHigh = false;
  sckRise = -1;
  nextConv = Infinity;
  convs = 0; reads = 0; partial = 0; pdCount = 0; lastCode = 0; lastVd = 0; lastAvdd = 0;
  constructor(spec: Hx711Spec) { this.spec = spec; }
  get settle() { return this.spec.rate === 80 ? 0.05 : 0.4; }
  get period() { return 1 / this.spec.rate; }
  powerUp(t: number) { this.powered = true; this.pd = false; this.sel = 25; this.ready = false; this.count = 0; this.nextConv = t + this.settle; }
  powerDown() { this.powered = false; this.ready = false; this.count = 0; this.nextConv = Infinity; }
  /** ระดับ DOUT */
  dout(): boolean {
    if (this.pd) return true;
    if (this.count >= 1 && this.count <= 24) return ((this.data >> (24 - this.count)) & 1) === 1;
    if (this.count === 0 && this.ready) return false;
    return true;
  }
}

/* ============================== ตัวรับ IR ============================== */

class IrRecv {
  spec: IrRecvSpec;
  powered = false;
  marks: Array<[number, number]> = [];
  tEnd = 0;
  frames = 0; repeats = 0; lost = 0; lastAddr = -1; lastCmd = -1;
  constructor(spec: IrRecvSpec) { this.spec = spec; }
  mark(t: number) { return this.marks.some(([a, b]) => t >= a - 1e-12 && t < b - 1e-12); }
}

/* ============================== MAX6675 ============================== */

class Max6675 {
  spec: Max6675Spec;
  powered = false;
  csLow = false;
  sckHigh = false;
  /** บิตที่กำลังส่ง (0 = D15) */
  pos = 0;
  word = 0;
  /** ผลการแปลงล่าสุด */
  reg = 0;
  regTemp = NaN;
  convAt = Infinity;
  convs = 0; reads = 0; aborted = 0; partial = 0; open = 0;
  /** CS ลงก่อนการแปลงเสร็จ (ถ้ามีการอ่านในช่วงนั้น = ได้ค่าครั้งก่อน) */
  early = false;
  constructor(spec: Max6675Spec) { this.spec = spec; }
  so(): boolean | null {
    if (!this.powered || !this.csLow || this.pos > 14) return null; // D0 และหลังจากนั้น = สามสถานะ
    return ((this.word >> (15 - this.pos)) & 1) === 1;
  }
}

/* ============================== GPS ============================== */

class Gps {
  spec: GpsSpec;
  powered = false;
  pwrT = 0;
  epoch = 0;
  nextEpoch = Infinity;
  burst: { t0: number; bytes: Uint8Array; delivered: number } | null = null;
  bursts = 0; fixes = 0; bytesOut = 0; baudErr = 0; lastLat = NaN; lastLon = NaN; lastUtc = 0; fixed = false; ledAt = -1;
  constructor(spec: GpsSpec) { this.spec = spec; }
  get tb() { return 1 / this.spec.baud; }
  /** ระดับขา TX ที่บิตลำดับ k ของรอบส่งปัจจุบัน */
  bitLevel(k: number): boolean {
    const b = this.burst;
    if (!b || k < 0 || k >= b.bytes.length * 10) return true;
    const j = k % 10;
    if (j === 0) return false;
    if (j === 9) return true;
    return ((b.bytes[(k / 10) | 0] >> (j - 1)) & 1) === 1;
  }
  bitIndex(t: number): number { return this.burst ? Math.floor((t - this.burst.t0) / this.tb + 1e-9) : -1; }
  level(t: number): boolean { return this.bitLevel(this.bitIndex(t)); }
  led(t: number) { return this.fixed && this.ledAt >= 0 && t >= this.ledAt - 1e-12 && t < this.ledAt + 0.1; }
}

/* ============================== RC522 ============================== */

class Rc522 {
  spec: Rc522Spec;
  chip = new Mfrc522();
  powered = false;
  /** NRSTPD สูง (ทำงาน) */
  run = false;
  readyAt = Infinity;
  csLow = false;
  sckHigh = false;
  bit = 0; inByte = 0; outByte = 0; falls = 0;
  pendingNext = false;
  cardKey = '';
  constructor(spec: Rc522Spec) { this.spec = spec; }
  ready(t: number) { return this.powered && this.run && t >= this.readyAt - 1e-12; }
  /** ระดับขา MISO ขณะเลือกชิป (สลับขาเอง: บิตเปลี่ยนหลังขอบลงของ SCK) */
  miso(): boolean | null {
    if (!this.powered || !this.csLow || !this.run) return null;
    return ((this.outByte >> (7 - Math.min(7, this.falls))) & 1) === 1;
  }
  syncCard() {
    const c = this.spec.card, k = c ? `${c.kind}:${c.uid.join(',')}` : '';
    if (k === this.cardKey) return;
    this.cardKey = k;
    this.chip.setCard(!c ? null : c.kind === 'ul' ? new MifareUltralight(c.uid, 'ul') : c.kind === 'ntag' ? new MifareUltralight(c.uid, 'ntag213') : new MifareClassic(c.uid, c.kind));
  }
}

/* ============================== microSD ============================== */

const SD_PREVIEW = 1024, SD_PREVIEW_FILES = 8;
/** บัตรแต่ละใบ (ตามอุปกรณ์ + ชนิด + ไฟล์เริ่มต้น) — อยู่ตลอดที่หน้าเว็บเปิด: ข้อมูลที่เขียนไม่หายเมื่อหยุด/รันใหม่ หรือถอด/เสียบบัตร (ไม่บันทึกลงไฟล์) */
const SD_STORE = new Map<string, SdCard>();
/** ล้างบัตรที่เก็บไว้ทั้งหมด (ใช้ในเทสต์) */
export function sdStoreClear() { SD_STORE.clear(); }
/** บัตรที่เก็บไว้ของอุปกรณ์ (ใช้ในเทสต์ — ตรวจอิมเมจด้วยเครื่องมืออิสระ) */
export function sdStoreCards(id: string): SdCard[] { return [...SD_STORE].filter(([k]) => k.startsWith(`${id}|`)).map(([, c]) => c); }
class SdDev {
  spec: SdSpec;
  card: SdCard | null = null;
  cardKey = '';
  powered = false;
  csLow = false;
  sckHigh = false;
  bit = 0; inByte = 0; outByte = 0xff; falls = 0;
  pendingNext = false;
  listVer = -1;
  files: NonNullable<WireDevState['files']> = [];
  fat = 0;
  /** ช่วงเวลาสั้นสุดระหว่างไบต์/ขอบ SCK ช่วงเริ่มต้นบัตร (หลัง CMD0 ในโหมด SPI จนเริ่มเสร็จ) — ประมาณความเร็วนาฬิกาช่วงเริ่มต้น · เริ่มนับใหม่เมื่อบัตรได้ไฟ */
  lastByteT = -1; minByteDt = Infinity; lastRise = -1; minRiseDt = Infinity;
  /** ไบต์ช่วงเริ่มต้นมาที่เวลาเดียวกัน (ESP32 ใน QEMU ส่งทั้งธุรกรรมในเวลาเสมือนเดียว) — ประมาณความเร็วนาฬิกาไม่ได้ */
  initTimeless = false;
  constructor(spec: SdSpec) { this.spec = spec; }
  syncCard() {
    const c = this.spec.card, k = c ? `${c.kind}:${JSON.stringify(c.files)}` : '';
    if (k === this.cardKey) return;
    this.card?.powerOff();
    this.cardKey = k; this.powered = false;
    if (!c) { this.card = null; return; }
    const sk = `${this.spec.id}|${k}`;
    let card = SD_STORE.get(sk);
    if (!card) {
      card = new SdCard(c.kind);
      // ชื่อไฟล์ที่ไม่ใช่ 8.3 (แผงคุณสมบัติกันไว้แล้ว) ถูกข้าม — ไม่ให้การจำลองล้ม
      formatCard(card.disk, c.kind === 'sdhc', c.files.filter((f) => valid83(f.name)).map((f) => ({ name: f.name, data: new TextEncoder().encode(f.text) })));
      // จำกัดจำนวนบัตรที่เก็บไว้ (เปลี่ยนไฟล์เริ่มต้นบ่อย ๆ ไม่ให้ใช้หน่วยความจำมาก) — ใบที่เก่าที่สุดถูกทิ้ง
      if (SD_STORE.size >= 8) SD_STORE.delete(SD_STORE.keys().next().value!);
      SD_STORE.set(sk, card);
    }
    this.card = card; this.listVer = -1;
  }
  miso(): boolean | null {
    if (!this.powered || !this.csLow || !this.card) return null;
    return ((this.outByte >> (7 - Math.min(7, this.falls))) & 1) === 1;
  }
  /** สแกนระบบไฟล์เมื่อข้อมูลบนบัตรเปลี่ยน */
  refreshFiles() {
    const c = this.card;
    if (!c) { this.files = []; this.fat = 0; this.listVer = -1; return; }
    if (c.disk.version === this.listVer) return;
    this.listVer = c.disk.version;
    try {
      const v = readVolume(c.disk);
      this.fat = v ? (v.type === 'FAT32' ? 32 : 16) : 0;
      if (!v) { this.files = []; return; }
      let n = 0;
      this.files = listFiles(c.disk, v).map((e) => {
        const out: { path: string; size: number; dir: boolean; text?: string } = { path: e.path, size: e.size, dir: e.dir };
        if (!e.dir && n < SD_PREVIEW_FILES) { n++; out.text = new TextDecoder('utf-8', { fatal: false }).decode(readFile(c.disk, v, e, SD_PREVIEW)); }
        return out;
      });
    } catch { this.files = []; this.fat = 0; }
  }
}

type Dev = Ds18b20 | Hx711 | IrRecv | Max6675 | Gps | Rc522 | SdDev;

export class WireHub {
  private devs = new Map<string, Dev>();
  levels: { v(net: number, ref: number): number | null } | null = null;
  drive: ((net: number) => boolean | null) | null = null;
  private outKey = '';
  private lastT = 0;

  sync(specs: WireSpec[]) {
    for (const id of [...this.devs.keys()]) if (!specs.some((s) => s.id === id && this.devs.get(id) && kindOf(this.devs.get(id)!) === s.dev)) this.devs.delete(id);
    for (const s of specs) {
      const d = this.devs.get(s.id);
      if (d) (d as { spec: WireSpec }).spec = s;
      else this.devs.set(s.id, s.dev === 'ds18b20' ? new Ds18b20(s) : s.dev === 'hx711' ? new Hx711(s) : s.dev === 'max6675' ? new Max6675(s) : s.dev === 'gps' ? new Gps(s) : s.dev === 'rc522' ? new Rc522(s) : s.dev === 'sdcard' ? new SdDev(s) : new IrRecv(s));
      const r = this.devs.get(s.id);
      if (r instanceof Rc522 || r instanceof SdDev) r.syncCard();
    }
  }
  reset() { this.devs.clear(); this.outKey = ''; }
  get size() { return this.devs.size; }

  private v(net: number, ref: number) { return net < 0 || ref < 0 ? null : (this.levels?.v(net, ref) ?? null); }
  private supplyOk(p: number, g: number, vMin: number, vMax: number) { const v = this.v(p, g); return v !== null && v >= vMin && v <= vMax + 0.5; }

  /** เรียกหลังขา MCU เปลี่ยน: ตรวจไฟเลี้ยงและขอบสัญญาณที่โฮสต์ขับ */
  check(t: number) {
    for (const d of this.devs.values()) {
      if (d instanceof Ds18b20) {
        const pw = this.supplyOk(d.spec.vdd, d.spec.gnd, d.spec.vMin, d.spec.vMax);
        if (pw && !d.powered) d.powerUp(t); else if (!pw && d.powered) d.powerDown();
        if (!d.powered) continue;
        const low = this.drive?.(d.spec.dq) === false;
        if (low && d.fall < 0) d.onFall(t);
        else if (!low && d.fall >= 0) d.onRise(t);
      } else if (d instanceof Hx711) {
        const pw = this.supplyOk(d.spec.vcc, d.spec.gnd, d.spec.vMin, d.spec.vMax);
        if (pw && !d.powered) d.powerUp(t); else if (!pw && d.powered) d.powerDown();
        const hi = this.drive?.(d.spec.sck) === true;
        if (!d.powered) { d.sckHigh = hi; continue; }
        if (hi && !d.sckHigh) {
          d.sckRise = t;
          if (!d.pd && (d.ready || d.count > 0)) {
            d.count++;
            if (d.count === 25) { d.reads++; d.ready = false; }
          }
        } else if (!hi && d.sckHigh) {
          if (d.pd) { d.pd = false; d.nextConv = t + d.settle; d.ready = false; d.count = 0; }
        }
        d.sckHigh = hi;
      } else if (d instanceof Max6675) {
        const pw = this.supplyOk(d.spec.vcc, d.spec.gnd, d.spec.vMin, d.spec.vMax);
        if (pw && !d.powered) { d.powered = true; d.csLow = false; d.reg = 0; d.regTemp = NaN; d.convAt = t + MAX_CONV; }
        else if (!pw && d.powered) { d.powered = false; d.convAt = Infinity; }
        const cs = this.drive?.(d.spec.cs) === false, sck = this.drive?.(d.spec.sck) === true;
        if (!d.powered) { d.csLow = cs; d.sckHigh = sck; continue; }
        if (cs && !d.csLow) {
          // CS ลง: หยุดการแปลงที่ยังไม่เสร็จ (ได้ผลครั้งก่อน) แล้วเริ่มส่ง D15
          if (t >= d.convAt - 1e-12) this.maxConvert(d); else d.early = d.convAt < Infinity;
          d.convAt = Infinity; d.word = d.reg; d.pos = 0;
        } else if (!cs && d.csLow) {
          // นับเป็นการอ่านเมื่อมีพัลส์ SCK ระหว่าง CS ต่ำ (CS ต่ำสั้น ๆ ตอนตั้งขาเป็นเอาต์พุตไม่นับ — แต่ก็หยุดการแปลงเหมือนของจริง)
          if (d.pos > 0) { d.reads++; if (d.early) d.aborted++; }
          if (d.pos > 0 && d.pos < 15) d.partial++;
          d.early = false;
          d.convAt = t + MAX_CONV;
        }
        if (cs && d.csLow && !sck && d.sckHigh) d.pos++;
        d.csLow = cs; d.sckHigh = sck;
      } else if (d instanceof Gps) {
        const pw = this.supplyOk(d.spec.vcc, d.spec.gnd, d.spec.vMin, d.spec.vMax);
        // จ่ายไฟ: รอบแรกออกหลัง 1 s (ตัวรับเริ่มทำงาน) แล้วทุก 1 s · ตัดไฟ = หยุดส่ง (บิตที่ค้างอยู่ถูกตัด)
        if (pw && !d.powered) { d.powered = true; d.pwrT = t; d.epoch = 0; d.nextEpoch = t + 1; d.burst = null; d.fixed = false; d.ledAt = -1; }
        else if (!pw && d.powered) { d.powered = false; d.nextEpoch = Infinity; d.burst = null; d.fixed = false; }
      } else if (d instanceof Rc522) {
        this.rcCheck(d, t);
      } else if (d instanceof SdDev) {
        this.sdCheck(d, t);
      } else {
        const pw = this.supplyOk(d.spec.vs, d.spec.gnd, d.spec.vMin, d.spec.vMax);
        if (!pw && d.powered) { d.marks = []; }
        d.powered = pw;
      }
    }
  }

  /** RC522: ไฟเลี้ยง, NRSTPD (ตัวดึงขึ้นบนโมดูล — ลอย = สูง), NSS, SCK (สลับขาเอง: อ่าน MOSI ที่ขอบขึ้น) */
  private rcCheck(d: Rc522, t: number) {
    const sp = d.spec;
    const pw = this.supplyOk(sp.vcc, sp.gnd, sp.vMin, sp.vMax);
    const vcc = this.v(sp.vcc, sp.gnd) ?? 0;
    const rd = this.drive?.(sp.rst);
    const rv = this.v(sp.rst, sp.gnd);
    const run = rd === false ? false : rd === true ? true : rv !== null && rv > 0.5 * vcc;
    if (pw && !d.powered) { d.powered = true; d.chip.reset(); d.run = run; d.readyAt = run ? t + PCD_OSC_T : Infinity; }
    else if (!pw && d.powered) { d.powered = false; d.run = false; d.readyAt = Infinity; d.chip.reset(); }
    if (d.powered) {
      if (run && !d.run) { d.chip.reset(); d.readyAt = t + PCD_OSC_T; } // NRSTPD ขึ้น = รีเซ็ตฮาร์ดแวร์
      else if (!run && d.run) { d.chip.reset(); d.readyAt = Infinity; } // ต่ำ = ปิดเครื่อง (สนามดับ)
      d.run = run;
    }
    const cs = this.drive?.(sp.cs) === false, sck = this.drive?.(sp.sck) === true;
    if (!d.ready(t)) { d.csLow = cs; d.sckHigh = sck; return; }
    if (cs && !d.csLow) { d.chip.frameStart(); d.bit = 0; d.inByte = 0; d.falls = 0; d.outByte = 0; }
    if (cs && d.csLow) {
      if (sck && !d.sckHigh) {
        d.inByte = ((d.inByte << 1) | (this.drive?.(sp.mosi) === true ? 1 : 0)) & 0xff;
        d.bit++;
        if (d.bit === 8) { d.chip.xfer(d.inByte, t); d.bit = 0; d.inByte = 0; d.pendingNext = true; }
      } else if (!sck && d.sckHigh) {
        if (d.pendingNext) { d.pendingNext = false; d.outByte = d.chip.peekOut(); d.falls = 0; } else d.falls++;
      }
    }
    d.csLow = cs; d.sckHigh = sck;
  }

  /** microSD: ไฟของบัตร, CS, SCK (สลับขาเอง: อ่าน MOSI ที่ขอบขึ้น ไบต์ออกเปลี่ยนที่ขอบลงหลังบิตที่ 8) · นาฬิกาขณะ CS สูง = รอบปลุก */
  private sdCheck(d: SdDev, t: number) {
    const sp = d.spec, c = d.card;
    const pw = !!c && this.supplyOk(sp.vcc, sp.gnd, sp.vMin, sp.vMax);
    if (pw && !d.powered) { d.powered = true; c!.powerOff(); d.outByte = 0xff; d.lastByteT = d.lastRise = -1; d.minByteDt = d.minRiseDt = Infinity; d.initTimeless = false; }
    else if (!pw && d.powered) { d.powered = false; c?.powerOff(); }
    const cs = this.drive?.(sp.cs) === false, sck = this.drive?.(sp.sck) === true;
    if (!d.powered || !c) { d.csLow = cs; d.sckHigh = sck; return; }
    if (!cs && d.csLow) c.deselect();
    if (cs && !d.csLow) { d.bit = 0; d.inByte = 0; d.falls = 0; d.pendingNext = false; d.outByte = c.peek(t); }
    if (sck && !d.sckHigh) {
      if (c.spi && c.idle) { if (d.lastRise >= 0) d.minRiseDt = Math.min(d.minRiseDt, t - d.lastRise); d.lastRise = t; }
      if (cs) {
        d.inByte = ((d.inByte << 1) | (this.drive?.(sp.mosi) === true ? 1 : 0)) & 0xff;
        d.bit++;
        if (d.bit === 8) { c.xfer(d.inByte, t); d.bit = 0; d.inByte = 0; d.pendingNext = true; }
      } else c.clocks(1);
    } else if (!sck && d.sckHigh && cs) {
      if (d.pendingNext) { d.pendingNext = false; d.outByte = c.peek(t); d.falls = 0; } else d.falls++;
    }
    d.csLow = cs; d.sckHigh = sck;
  }

  /**
   * บัฟเฟอร์ MISO (74LVC125A) บนโมดูลขับสายต่ำขณะบัตรไม่ได้ขับ — ขาเข้าบัฟเฟอร์ลอย วัดได้ 0 V (Arduino Forum "MicroSD card hardware fault - fixed")
   *   รุ่นเก่า (OE ต่อกราวด์): ตลอดเวลา · รุ่นปกติ (OE ตาม CS): เฉพาะเมื่อ CS ต่ำแต่ไม่มีบัตร/บัตรไม่มีไฟ · ช่องเสียบเปล่า: ไม่มีบัฟเฟอร์ (สายลอย)
   */
  private sdStuck(d: SdDev) {
    const b = d.spec.buffer;
    if (b === 'none' || d.miso() !== null) return false;
    if (b === 'cs' && !d.csLow) return false;
    const v = this.v(d.spec.vio, d.spec.gnd);
    return v !== null && v > 1.6;
  }

  /** เดินเหตุการณ์ตามเวลาถึง t — คืน true ถ้าระดับขาออกของอุปกรณ์เปลี่ยน */
  advance(t: number): boolean {
    this.lastT = t;
    for (const d of this.devs.values()) {
      if (d instanceof Ds18b20) {
        d.hold = d.hold.filter(([, b]) => b > t + 1e-12);
        if (d.convPending && t >= d.busyUntil) d.finish(t);
      } else if (d instanceof Hx711) {
        if (!d.powered) continue;
        if (d.sckHigh && !d.pd && d.sckRise >= 0 && t >= d.sckRise + HX_PD - 1e-12) {
          // PD_SCK สูงนานเกิน 60 µs: ปิดเครื่อง (บิตที่ยังเลื่อนไม่ครบถือว่าถูกตัด)
          // พัลส์เดียวแล้วค้าง = สั่งปิดเครื่องโดยตั้งใจ (power_down()) · เลื่อนไปแล้วหลายบิตแล้วค้าง = การอ่านถูกขัดจังหวะ
          if (d.count > 1 && d.count < 25) d.partial++;
          d.pd = true; d.pdCount++; d.ready = false; d.count = 0; d.nextConv = Infinity;
        }
        while (!d.pd && t >= d.nextConv - 1e-12) {
          const at = d.nextConv;
          if (d.count > 0 && d.count < 25) { d.nextConv = at + d.period; continue; } // กำลังอ่านอยู่: ข้อมูลไม่ถูกเขียนทับ
          if (d.count >= 25) {
            const ns = Math.min(27, d.count);
            d.count = 0;
            if (ns !== d.sel) { d.sel = ns; d.ready = false; d.nextConv = at + d.settle; continue; }
          }
          const { ch, gain } = HX_SEL[d.sel];
          const vd = (ch === 'A' ? this.v(d.spec.ap, d.spec.an) : this.v(d.spec.bp, d.spec.bn)) ?? 0;
          const av = this.v(d.spec.avdd, d.spec.gnd) ?? 0;
          d.lastVd = vd; d.lastAvdd = av;
          d.lastCode = hxCode(vd, gain, av);
          d.data = d.lastCode & 0xffffff;
          d.ready = true; d.convs++;
          d.nextConv = at + d.period;
        }
      } else if (d instanceof Max6675) {
        if (d.powered && !d.csLow && t >= d.convAt - 1e-12) { this.maxConvert(d); d.convAt = Infinity; }
      } else if (d instanceof Gps) {
        if (!d.powered) continue;
        while (t >= d.nextEpoch - 1e-12) {
          const at = d.nextEpoch;
          d.epoch++;
          d.nextEpoch = at + 1;
          const s = d.epoch; // วินาทีหลังจ่ายไฟ
          const fixNow = d.spec.sky && s >= d.spec.ttff;
          d.fixed = fixNow;
          const utc = d.spec.startUtc + s;
          const p = fixNow ? gpsPos(d.spec.fix, s - d.spec.ttff) : null;
          const txt = gpsSentences(p ? { ...d.spec.fix, ...p } : null, utc);
          const prevEnd = d.burst ? d.burst.t0 + d.burst.bytes.length * 10 * d.tb : -Infinity;
          if (d.burst && d.burst.delivered < d.burst.bytes.length && prevEnd > at) continue; // รอบก่อนยังส่งไม่จบ (อัตราบอดต่ำเกิน) → ข้ามรอบนี้เหมือนตัวรับที่บัฟเฟอร์เต็ม
          d.burst = { t0: at + 0.005, bytes: new TextEncoder().encode(txt), delivered: 0 };
          d.bursts++; d.bytesOut += d.burst.bytes.length;
          if (fixNow) { d.fixes++; d.lastLat = p!.lat; d.lastLon = p!.lon; d.ledAt = at; }
          d.lastUtc = utc;
        }
      } else if (d instanceof Rc522) {
        if (d.ready(t)) d.chip.update(t);
      } else if (d instanceof SdDev) {
        continue;
      } else {
        d.marks = d.marks.filter(([, b]) => b > t + 1e-12);
      }
    }
    const k = this.key(t);
    if (k !== this.outKey) { this.outKey = k; return true; }
    return false;
  }

  /** เวลาเหตุการณ์ถัดไปหลังเวลา t (ขอบขาออก, การแปลงค่าเสร็จ, จุดตรวจ PD_SCK ค้าง) — ใช้หยุด CPU ตรงเวลานั้น */
  nextEvent(t: number): number {
    let n = Infinity;
    const at = (x: number) => { if (x > t + 1e-12 && x < n) n = x; };
    const edges = (xs: Array<[number, number]>) => { for (const [a, b] of xs) { at(a); at(b); } };
    for (const d of this.devs.values()) {
      if (d instanceof Ds18b20) { edges(d.hold); if (d.convPending) at(d.busyUntil); }
      else if (d instanceof Hx711) { if (d.powered && !d.pd) { at(d.nextConv); if (d.sckHigh && d.sckRise >= 0) at(d.sckRise + HX_PD); } }
      else if (d instanceof Max6675) { if (d.powered && !d.csLow) at(d.convAt); }
      else if (d instanceof Gps) {
        if (!d.powered) continue;
        at(d.nextEpoch);
        if (d.led(t) || (d.ledAt >= 0 && t < d.ledAt + 0.1)) at(d.ledAt + 0.1);
        const b = d.burst;
        if (b) {
          // ขอบถัดไปของขา TX หรือจุดจบเฟรม (ส่งไบต์ให้ UART ฮาร์ดแวร์) — ไม่เกิน 10 บิตข้างหน้า
          const k0 = Math.max(-1, d.bitIndex(t)), cur = d.bitLevel(k0), nb = b.bytes.length * 10;
          for (let k = k0 + 1; k <= nb; k++) { if (k % 10 === 0 || d.bitLevel(k) !== cur) { at(b.t0 + k * d.tb); break; } }
        }
      }
      else if (d instanceof Rc522) continue; // ไม่มีขาออกที่เปลี่ยนเองตามเวลา (ไม่จำลองขา IRQ) — รีจิสเตอร์อัปเดตเมื่อถูกอ่าน
      else if (d instanceof SdDev) continue; // บัตรเปลี่ยนไบต์ออกเฉพาะเมื่อโฮสต์สร้างนาฬิกา
      else if (d.powered) edges(d.marks);
    }
    return n;
  }

  /** กดปุ่มรีโมต IR: ส่งรหัสต่อจากรหัสที่ยังส่งไม่จบ */
  press(id: string, ps: IrPress[], t: number) {
    const d = this.devs.get(id);
    if (!(d instanceof IrRecv)) return;
    for (const p of ps) {
      if (!d.powered) { d.lost++; continue; }
      const t0 = Math.max(t + 1e-3, d.tEnd + 0.04);
      const { marks, end } = necMarks(p, t0);
      d.marks.push(...marks);
      d.tEnd = end;
      d.frames++; d.repeats += p.repeats ?? 0; d.lastAddr = p.addr; d.lastCmd = p.cmd;
    }
  }

  /** การแปลงค่าของ MAX6675 เสร็จ: อ่าน T+ − T− จากวงจร · T+ ลอย (ถูกดึงขึ้น) = เทอร์โมคัปเปิลขาด */
  private maxConvert(d: Max6675) {
    const vp = this.v(d.spec.tp, d.spec.gnd);
    const open = vp === null || vp > MAX_OPEN_V;
    const r = maxWord(open ? null : this.v(d.spec.tp, d.spec.tm), open, d.spec.ambient);
    d.reg = r.word; d.regTemp = r.temp; d.convs++;
    if (open) d.open++;
  }

  /** SPI ฮาร์ดแวร์: ไบต์ที่ MAX6675 ส่งบนสาย SO=miso ขณะ MCU สร้าง 8 พัลส์ที่ SCK=sck (MSB ก่อน) — null = ไม่มีอุปกรณ์ส่ง */
  spiByte(sck: number, miso: number, mosi = -1, value = 0, t = this.lastT): number | null {
    let out: number | null = null;
    let stuck = false;
    for (const d of this.devs.values()) {
      if (d instanceof SdDev) {
        if (d.spec.sck !== sck || d.spec.miso !== miso) continue;
        const c = d.card;
        if (!d.powered || !c || !d.csLow) {
          if (d.powered && c) c.clocks(8);
          if (this.sdStuck(d)) stuck = true;
          continue;
        }
        if (c.spi && c.idle) { if (d.lastByteT >= 0) { if (t - d.lastByteT <= 1e-12) d.initTimeless = true; else d.minByteDt = Math.min(d.minByteDt, t - d.lastByteT); } d.lastByteT = t; }
        const v = c.xfer(d.spec.mosi === mosi ? value & 0xff : this.drive?.(d.spec.mosi) === true ? 0xff : 0x00, t);
        out = (out ?? 0) | v;
        continue;
      }
      if (d instanceof Rc522) {
        // RC522: MOSI ของชิปต้องอยู่บนสาย TX ของ SPI ตัวนี้ (ไม่อย่างนั้นชิปได้ไบต์ 00h/FFh ตามระดับขา)
        if (d.spec.sck !== sck || d.spec.miso !== miso || !d.ready(t) || !d.csLow) continue;
        const v = d.chip.xfer(d.spec.mosi === mosi ? value & 0xff : this.drive?.(d.spec.mosi) === true ? 0xff : 0x00, t);
        out = (out ?? 0) | v;
        continue;
      }
      if (!(d instanceof Max6675) || d.spec.sck !== sck || d.spec.so !== miso || !d.powered || !d.csLow) continue;
      let v = 0;
      for (let k = 0; k < 8; k++) { const b = d.so(); v = (v << 1) | (b ? 1 : 0); d.pos++; }
      out = (out ?? 0) | v;
    }
    // บัฟเฟอร์ MISO ของโมดูล microSD ขับต่ำ (บัตรไม่ได้ขับ): สายถูกดึงต่ำ (ขัดกับอุปกรณ์อื่นที่ส่งอยู่ — ถือว่าอ่านได้ 0)
    return stuck ? 0x00 : out;
  }

  /** ไบต์ที่ GPS ส่งครบเฟรมแล้วถึงเวลา t (สำหรับ UART ฮาร์ดแวร์ของ MCU ที่ขา RX ต่ออยู่กับ TX ของโมดูล) */
  takeRx(t: number): Array<{ net: number; byte: number; baud: number; id: string }> {
    const out: Array<{ net: number; byte: number; baud: number; id: string }> = [];
    for (const [id, d] of this.devs) {
      if (!(d instanceof Gps) || !d.burst) continue;
      const b = d.burst, fr = 10 * d.tb;
      while (b.delivered < b.bytes.length && b.t0 + (b.delivered + 1) * fr <= t + 1e-9) out.push({ net: d.spec.tx, byte: b.bytes[b.delivered++], baud: d.spec.baud, id });
    }
    return out;
  }

  /** UART ของ MCU ตั้งอัตราบอดไม่ตรงกับโมดูล (ไบต์ไม่ถูกส่งต่อ — ของจริงได้อักขระเพี้ยน) */
  rxMismatch(id: string) { const d = this.devs.get(id); if (d instanceof Gps) d.baudErr++; }

  /** ขาออกของอุปกรณ์ในวงจรที่คำนวณ ณ เวลา t */
  elements(t: number): NetlistElement[] {
    const out: NetlistElement[] = [];
    for (const [id, d] of this.devs) {
      if (d instanceof Ds18b20) { if (d.powered && d.holding(t)) out.push({ type: 'R', id: `${id}#ow`, role: 'module', a: d.spec.dq, b: d.spec.gnd, R: R_LOW }); }
      else if (d instanceof Hx711) { if (d.powered) out.push(d.dout() ? { type: 'R', id: `${id}#doh`, role: 'module', a: d.spec.dout, b: d.spec.vcc, R: R_LOW } : { type: 'R', id: `${id}#dol`, role: 'module', a: d.spec.dout, b: d.spec.gnd, R: R_LOW }); }
      else if (d instanceof Max6675) { const b = d.so(); if (b !== null) out.push(b ? { type: 'R', id: `${id}#soh`, role: 'module', a: d.spec.so, b: d.spec.vcc, R: R_LOW } : { type: 'R', id: `${id}#sol`, role: 'module', a: d.spec.so, b: d.spec.gnd, R: R_LOW }); }
      else if (d instanceof Gps) { if (d.powered) out.push(d.level(t) ? { type: 'R', id: `${id}#txh`, role: 'module', a: d.spec.tx, b: d.spec.vio, R: R_LOW } : { type: 'R', id: `${id}#txl`, role: 'module', a: d.spec.tx, b: d.spec.gnd, R: R_LOW }); }
      else if (d instanceof Rc522) {
        const b = d.miso();
        if (b !== null) out.push(b ? { type: 'R', id: `${id}#misoh`, role: 'module', a: d.spec.miso, b: d.spec.vcc, R: R_LOW } : { type: 'R', id: `${id}#misol`, role: 'module', a: d.spec.miso, b: d.spec.gnd, R: R_LOW });
        // สนามแม่เหล็กเปิด: กระแสขับสายอากาศ (TVDD)
        if (d.powered && d.run && d.chip.fieldOn) out.push({ type: 'MOS', id: `${id}#rf`, d: d.spec.vcc, g: d.spec.gnd, s: d.spec.gnd, pol: 1, vth: -1, kp: 2 * d.spec.fieldCurrent, lambda: 0.003 });
      }
      else if (d instanceof SdDev) {
        const b = d.miso();
        if (b !== null) out.push(b ? { type: 'R', id: `${id}#misoh`, role: 'module', a: d.spec.miso, b: d.spec.vio, R: R_LOW } : { type: 'R', id: `${id}#misol`, role: 'module', a: d.spec.miso, b: d.spec.gnd, R: R_LOW });
        else if (this.sdStuck(d)) out.push({ type: 'R', id: `${id}#misostuck`, role: 'module', a: d.spec.miso, b: d.spec.gnd, R: R_LOW });
        // กระแสบัตร: ระหว่างเริ่มต้น ≈ 1 mA · เริ่มเสร็จแล้วใช้ค่าเฉลี่ยขณะใช้งาน (ค่าประมาณ)
        if (d.powered && d.card) out.push({ type: 'MOS', id: `${id}#card`, d: d.spec.vcc, g: d.spec.gnd, s: d.spec.gnd, pol: 1, vth: -1, kp: 2 * (d.card.ready ? d.spec.cardCurrent : 0.001), lambda: 0.003 });
      }
      else if (d.powered && d.mark(t)) out.push({ type: 'R', id: `${id}#ir`, role: 'module', a: d.spec.out, b: d.spec.gnd, R: R_LOW });
    }
    return out;
  }
  key(t: number): string {
    let k = '';
    for (const d of this.devs.values()) {
      if (d instanceof Ds18b20) k += d.powered && d.hold.some(([a, b]) => t >= a - 1e-12 && t < b - 1e-12) ? 'L' : 'h';
      else if (d instanceof Hx711) k += !d.powered ? 'x' : d.dout() ? 'H' : 'L';
      else if (d instanceof Max6675) { const b = d.so(); k += b === null ? 'z' : b ? 'H' : 'L'; }
      else if (d instanceof Gps) k += !d.powered ? 'x' : (d.level(t) ? 'H' : 'L') + (d.led(t) ? '*' : '');
      else if (d instanceof Rc522) { const b = d.miso(); k += (b === null ? 'z' : b ? 'H' : 'L') + (d.powered && d.run && d.chip.fieldOn ? 'F' : 'f'); }
      else if (d instanceof SdDev) { const b = d.miso(); k += (b === null ? (this.sdStuck(d) ? 'S' : 'z') : b ? 'H' : 'L') + (!d.powered ? 'x' : d.card?.ready ? 'R' : 'i'); }
      else k += d.powered && d.mark(t) ? 'M' : 's';
    }
    return k;
  }

  snapshot(): Record<string, WireDevState> {
    const out: Record<string, WireDevState> = {};
    for (const [id, d] of this.devs) {
      if (d instanceof Ds18b20) {
        out[id] = { dev: 'ds18b20', powered: d.powered, bytes: [...d.spec.rom], s: { resets: d.resets, presences: d.presences, convs: d.convs, spReads: d.spReads, searches: d.searches, lastFunc: d.lastFunc, lastRom: d.lastRom, bits: dsBits(d.sp[4]), reg: d.powered ? dsTempOf(d.sp[0] | (d.sp[1] << 8)) : NaN, th: d.sp[2], tl: d.sp[3], alarm: d.alarm ? 1 : 0, converting: d.convPending ? 1 : 0, badSlots: d.badSlots, earlyReads: d.earlyReads } };
      } else if (d instanceof Hx711) {
        out[id] = { dev: 'hx711', powered: d.powered, s: { pd: d.pd ? 1 : 0, sel: d.sel, gain: HX_SEL[d.sel].gain, chB: HX_SEL[d.sel].ch === 'B' ? 1 : 0, ready: d.ready ? 1 : 0, convs: d.convs, reads: d.reads, partial: d.partial, pdCount: d.pdCount, code: d.lastCode, vd: d.lastVd, avdd: d.lastAvdd } };
      } else if (d instanceof Max6675) {
        out[id] = { dev: 'max6675', powered: d.powered, s: { reg: d.regTemp, word: d.reg, openBit: (d.reg >> 2) & 1, convs: d.convs, reads: d.reads, aborted: d.aborted, partial: d.partial, open: d.open, cs: d.csLow ? 1 : 0 } };
      } else if (d instanceof Rc522) {
        const c = d.chip, card = c.card;
        if (d.ready(this.lastT)) c.update(this.lastT);
        const st: Record<string, number> = { run: d.run ? 1 : 0, ready: d.ready(this.lastT) ? 1 : 0, field: c.fieldOn ? 1 : 0, version: c.regs[0x37], crypto: c.crypto ? 1 : 0, frames: c.frames, timeouts: c.timeouts, crcs: c.crcs, authOk: c.authOk, authBad: c.authBad, reqaCrypto: c.reqaCrypto, softResets: c.softResets, spi: c.spiBytes, card: card ? 1 : 0, cardPowered: card && card.state !== 'off' ? 1 : 0, cardState: card ? ['off', 'idle', 'ready', 'active', 'auth', 'halt', 'ready2'].indexOf(card.state) : -1, pwdOk: card instanceof MifareUltralight ? card.pwdOk : 0, pwdBad: card instanceof MifareUltralight ? card.pwdBad : 0, selects: card?.selects ?? 0, reads: card?.reads ?? 0, writes: card?.writes ?? 0, nacks: card?.nacks ?? 0, denied: card?.denied ?? 0, halts: card?.halts ?? 0, authSector: card?.authSector ?? -1 };
        out[id] = { dev: 'rc522', powered: d.powered, s: st, bytes: [...c.lastUid] };
      } else if (d instanceof SdDev) {
        const c = d.card;
        d.refreshFiles();
        // −1 = วัดไม่ได้ (ไม่มีข้อมูลเวลาระดับไบต์)
        const initHz = d.initTimeless ? -1 : Math.max(d.minRiseDt < Infinity ? 1 / d.minRiseDt : 0, d.minByteDt < Infinity ? 8 / d.minByteDt : 0);
        out[id] = { dev: 'sdcard', powered: d.powered, files: d.files, s: c ? { card: 1, sdhc: c.sdhc ? 1 : 0, spi: c.spi ? 1 : 0, ready: c.ready ? 1 : 0, idle: c.idle ? 1 : 0, hcs: c.hcs ? 1 : 0, v2: c.v2 ? 1 : 0, crcOn: c.crcOn ? 1 : 0, cmds: c.cmds, blocksRead: c.blocksRead, blocksWritten: c.blocksWritten, crcErrors: c.crcErrors, dataCrcErrors: c.dataCrcErrors, illegal: c.illegal, paramErrors: c.paramErrors, lastCmd: c.lastCmd, lastR1: c.lastR1, inits: c.inits, ignoredCmd0: c.ignoredCmd0, wake: c.wake, fat: d.fat, sectors: c.disk.sectors, used: c.disk.blocks.size, initHz } : { card: 0 } };
      } else if (d instanceof Gps) {
        out[id] = { dev: 'gps', powered: d.powered, s: { fix: d.fixed ? 1 : 0, epoch: d.epoch, bursts: d.bursts, fixes: d.fixes, bytes: d.bytesOut, baudErr: d.baudErr, lat: d.lastLat, lon: d.lastLon, utc: d.lastUtc, ttffLeft: d.powered && d.spec.sky ? Math.max(0, d.spec.ttff - d.epoch) : -1, led: d.led(this.lastT) ? 1 : 0 } };
      } else {
        out[id] = { dev: 'irrecv', powered: d.powered, s: { frames: d.frames, repeats: d.repeats, lost: d.lost, addr: d.lastAddr, cmd: d.lastCmd, sending: d.marks.length ? 1 : 0 } };
      }
    }
    return out;
  }
}

function kindOf(d: Dev): WireSpec['dev'] { return d instanceof Ds18b20 ? 'ds18b20' : d instanceof Hx711 ? 'hx711' : d instanceof Max6675 ? 'max6675' : d instanceof Gps ? 'gps' : d instanceof Rc522 ? 'rc522' : d instanceof SdDev ? 'sdcard' : 'irrecv'; }
