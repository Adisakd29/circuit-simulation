/**
 * อุปกรณ์ชุด 7 (รอบ 93): โมดูลการ์ด microSD (SPI) + บัตร SDHC 8 GB (FAT32) / SDSC 1 GB (FAT16)
 * โปรโตคอลบัตรอยู่ใน src/mcu/sdcard.ts · ระบบไฟล์ใน src/mcu/fat.ts · ขา SPI ใน src/mcu/wire-devices.ts
 * โมดูลหัวเข็ม 6 ขา (GND VCC MISO MOSI SCK CS) สามแบบ:
 *   - ldo: ไฟ 5 V → เรกูเลเตอร์ 3.3 V (แบบ LDO แรงดันตกคร่อม ≈ 1.1 V — ค่าที่พบในชิปตระกูล AMS1117, ประมาณ) + บัฟเฟอร์ 74LVC125A
 *     (ขาเข้าทน 5 V, ขาออก 3.3 V) — MISO ปล่อยเมื่อ CS สูง
 *   - ldo-old: เหมือน ldo แต่ขา OE ของบัฟเฟอร์ MISO ต่อลงกราวด์ (รุ่นเก่าของโมดูล Catalex — Arduino Forum "MicroSD card hardware fault - fixed")
 *     MISO ถูกขับตลอด: เมื่อบัตรปล่อยสาย บัฟเฟอร์ขับต่ำ (ตามที่ผู้ตั้งกระทู้วัดได้ 0 V) → ใช้บัส SPI ร่วมกับอุปกรณ์อื่นไม่ได้
 *   - direct: ช่องเสียบบัตรเปล่า ไม่มีเรกูเลเตอร์/บัฟเฟอร์ — ไฟและสัญญาณ 3.3 V เท่านั้น (บัตร 2.7–3.6 V, ขาเข้าไม่เกิน VDD + 0.3 V)
 */
import type { Placement } from './types';
import type { NetlistElement } from '../sim/netlist';
import type { SdFileInit, WireDevState, WireSpec } from '../mcu/wire-devices';
import { valid83 } from '../mcu/fat';
import { SD_SECTORS } from '../mcu/sdcard';

export const SENSOR7_KINDS = ['microsd'] as const;
export type Sensor7Kind = (typeof SENSOR7_KINDS)[number];
export type SdModule = 'ldo' | 'ldo-old' | 'direct';
export interface MicroSdPart {
  id: string; label: string; kind: 'microsd'; placement: Placement;
  params: { inserted: boolean; card: 'sdhc' | 'sdsc'; module: SdModule; files: SdFileInit[]; moduleCurrent: number; cardCurrent: number };
}
export type Sensor7Part = MicroSdPart;
export function isSensor7Kind(k: unknown): k is Sensor7Kind { return (SENSOR7_KINDS as readonly string[]).includes(k as string); }
export function isSensor7(p: { kind: string }): p is Sensor7Part { return isSensor7Kind(p.kind); }

export const SD_VREG = 3.3, SD_LDO_DROP = 1.1;
/** ช่วงไฟเลี้ยงบัตรตาม OCR (2.7–3.6 V) */
export const SD_CARD_VMIN = 2.7, SD_CARD_VMAX = 3.6;
export const SD_MODULES: ReadonlyArray<readonly [SdModule, string]> = [
  ['ldo', 'โมดูล 5 V (เรกูเลเตอร์ 3.3 V + บัฟเฟอร์ 74LVC125A)'],
  ['ldo-old', 'โมดูล 5 V รุ่นเก่า (บัฟเฟอร์ MISO เปิดตลอด)'],
  ['direct', 'ช่องเสียบเปล่า 3.3 V (ไม่มีเรกูเลเตอร์/บัฟเฟอร์)'],
];
export const SD_CARDS: ReadonlyArray<readonly ['sdhc' | 'sdsc', string]> = [['sdhc', 'SDHC 8 GB (FAT32)'], ['sdsc', 'SDSC 1 GB (FAT16)']];
export const SD_MAX_FILES = 8, SD_MAX_TEXT = 4096;

interface PinDef { name: string; label: string; dx: number; dy: number }
export function sensor7PinDefs(p: Sensor7Part): PinDef[] {
  const direct = p.params.module === 'direct';
  return [
    { name: 'GND', label: 'GND กราวด์', dx: 0, dy: 0 },
    { name: 'VCC', label: direct ? 'VCC ไฟเลี้ยงบัตร 2.7–3.6 V (ต่อ 3V3 — ไม่มีเรกูเลเตอร์)' : 'VCC ไฟเลี้ยงโมดูล 4.5–5.5 V (ต่อ 5V — เรกูเลเตอร์ 3.3 V บนโมดูล)', dx: 1, dy: 0 },
    { name: 'MISO', label: p.params.module === 'ldo-old' ? 'MISO ข้อมูลออกจากบัตร (รุ่นนี้ขับสายตลอด แม้ CS สูง)' : 'MISO ข้อมูลออกจากบัตร (ปล่อยสายเมื่อ CS สูง)', dx: 2, dy: 0 },
    { name: 'MOSI', label: 'MOSI ข้อมูลเข้าบัตร (คำสั่ง/ข้อมูลเขียน)', dx: 3, dy: 0 },
    { name: 'SCK', label: 'SCK สัญญาณนาฬิกา SPI โหมด 0 (ช่วงเริ่มต้น ≤ 400 kHz)', dx: 4, dy: 0 },
    { name: 'CS', label: 'CS เลือกบัตร — ต่ำ = เลือก (ต่อขา SS/CS ของบอร์ด)', dx: 5, dy: 0 },
  ];
}

export function sensor7Defaults(_k: Sensor7Kind): Sensor7Part['params'] {
  // กระแส: เรกูเลเตอร์ + บัฟเฟอร์ ≈ 5 mA (ค่านิ่งของ LDO ตระกูล AMS1117) · บัตรขณะใช้งาน ≈ 20 mA เฉลี่ย (ประมาณ — ของจริง 0.1–100 mA ตามงาน)
  return { inserted: true, card: 'sdhc', module: 'ldo', files: [{ name: 'README.TXT', text: 'Circuit Lab 3D microSD\r\n' }], moduleCurrent: 0.005, cardCurrent: 0.02 };
}
export function makeSensor7Part(k: Sensor7Kind, id: string, label: string, placement: Placement): Sensor7Part {
  return { id, label, kind: k, placement, params: sensor7Defaults(k) } as Sensor7Part;
}

export const SENSOR7_CATALOG = [
  {
    kind: 'microsd', name: 'โมดูลการ์ด microSD (SPI) + บัตร SDHC/SDSC', nameEn: 'microSD card module (SPI) with SDHC/SDSC card', labelPrefix: 'U', mount: 'board',
    keywords: ['microsd', 'micro sd', 'sd card', 'sdcard', 'tf card', 'sd', 'การ์ด', 'บัตรความจำ', 'เก็บข้อมูล', 'บันทึกข้อมูล', 'datalogger', 'logger', 'fat32', 'fat16', 'spi', 'sdfat'],
    description: 'หัวเข็ม 6 ขา GND VCC MISO MOSI SCK CS · บัตรในโหมด SPI ตามข้อกำหนด SD (CMD0/8/55/41/58, อ่าน/เขียนบล็อก 512 ไบต์, CRC) · บัตร SDHC 8 GB ฟอร์แมต FAT32 หรือ SDSC 1 GB ฟอร์แมต FAT16 พร้อมไฟล์เริ่มต้น · ไฟล์ที่โปรแกรมเขียนลงบัตรแสดงในแผงผล · เลือกโมดูล 5 V (มีเรกูเลเตอร์) / รุ่นเก่า / ช่องเสียบ 3.3 V · Arduino: SD.h (เขียนใหม่ในแอป ใช้ SdFat) หรือ SdFat · MicroPython: sdcard.py + os.VfsFat',
  },
] as const;

type NumFn = (errors: string[], where: string, v: unknown, min: number, max: number) => number;
export function validateSensor7(_k: Sensor7Kind, p: Record<string, unknown>, where: string, errors: string[], num: NumFn): void {
  if (typeof p.inserted !== 'boolean') errors.push(`${where}.inserted ต้องเป็น true/false`);
  if (p.card !== 'sdhc' && p.card !== 'sdsc') errors.push(`${where}.card ต้องเป็น sdhc หรือ sdsc`);
  if (!SD_MODULES.some(([m]) => m === p.module)) errors.push(`${where}.module ต้องเป็น ldo, ldo-old หรือ direct`);
  if (!Array.isArray(p.files) || p.files.length > SD_MAX_FILES) errors.push(`${where}.files ต้องเป็นรายการไม่เกิน ${SD_MAX_FILES} ไฟล์`);
  else {
    const seen = new Set<string>();
    p.files.forEach((f, i) => {
      const o = f as { name?: unknown; text?: unknown };
      if (typeof o?.name !== 'string' || !valid83(o.name)) errors.push(`${where}.files[${i}].name ต้องเป็นชื่อ 8.3 ตัวพิมพ์ใหญ่ เช่น DATA.TXT`);
      else if (seen.has(o.name)) errors.push(`${where}.files[${i}].name ซ้ำ`);
      else seen.add(o.name);
      if (typeof o?.text !== 'string' || o.text.length > SD_MAX_TEXT) errors.push(`${where}.files[${i}].text ต้องเป็นข้อความไม่เกิน ${SD_MAX_TEXT} อักขระ`);
    });
  }
  num(errors, `${where}.moduleCurrent`, p.moduleCurrent, 0, 0.5); num(errors, `${where}.cardCurrent`, p.cardCurrent, 1e-4, 0.2);
}

export interface Sensor7NetCtx { n: (pin: string) => number; newNode: () => number; el: (e: NetlistElement) => void; wire: (s: WireSpec) => void }
export function buildSensor7Net(part: Sensor7Part, x: Sensor7NetCtx): void {
  const id = part.id, pr = part.params, G = x.n('GND'), VCC = x.n('VCC');
  const R = (k: string, a: number, b: number, r: number) => x.el({ type: 'R', id: `${id}#${k}`, role: 'module', a, b, R: r });
  let v33 = VCC;
  if (pr.module !== 'direct') {
    // เรกูเลเตอร์ 3.3 V (ตามแรงดันอ้างอิง ต่ำกว่า VCC ได้ไม่เกินแรงดันตกคร่อม) + กระแสนิ่งของเรกูเลเตอร์/บัฟเฟอร์จาก VCC
    const ref = x.newNode(), o = x.newNode();
    v33 = x.newNode();
    x.el({ type: 'SUPPLY', id: `${id}#ref`, p: ref, n: G, V: SD_VREG, Rint: 1, Ilim: 1e3 });
    x.el({ type: 'OPAMP', id: `${id}#ldo`, inp: ref, inn: v33, out: o, vp: VCC, vn: G, A: 1e5, Rout: 0.2, headroom: SD_LDO_DROP, Rin: 1e9, Rq: 1e9, gbw: 0, sr: 0 });
    R('ro', o, v33, 0.1);
    x.el({ type: 'MOS', id: `${id}#iq`, d: VCC, g: G, s: G, pol: 1, vth: -1, kp: 2 * pr.moduleCurrent, lambda: 0.003 });
  }
  // โหลดคงที่ที่ไฟของบัตร (1 MΩ — แทนกระแสรั่วขณะพัก; กระแสใช้งานของบัตรเพิ่มโดยตัวจำลองบัสเมื่อบัตรมีไฟ) ใช้วัดแรงดันไฟของบัตรด้วย
  R('bl', v33, G, 1e6);
  for (const pin of ['CS', 'SCK', 'MOSI']) R(`in${pin}`, x.n(pin), G, 1e9);
  x.wire({
    dev: 'sdcard', id, vcc: v33, gnd: G, sck: x.n('SCK'), mosi: x.n('MOSI'), miso: x.n('MISO'), cs: x.n('CS'), vio: v33,
    vMin: SD_CARD_VMIN, vMax: SD_CARD_VMAX, card: pr.inserted ? { kind: pr.card, files: pr.files } : null, buffer: pr.module === 'ldo-old' ? 'always' : pr.module === 'ldo' ? 'cs' : 'none', cardCurrent: pr.cardCurrent,
  });
}

export interface Sensor7MeasureCtx {
  v: (pin: string) => number;
  linked: (pin: string) => boolean;
  el: (id: string) => { current: number } | undefined;
  wire: WireDevState | undefined;
  mcuPins: (pin: string) => string[];
  mcu5v: (pin: string) => string[];
  /** ขาของชิ้นส่วนอื่น (ไม่ใช่บอร์ด MCU) ในเน็ตเดียวกัน */
  others: (pin: string) => string[];
}
type Diag = { severity: 'info' | 'warn' | 'danger'; partId?: string; message: string };
export const sdCmdName = (c: number) => (c < 0 ? '—' : c >= 100 ? `ACMD${c - 100}` : `CMD${c}`);

export function measureSensor7(part: Sensor7Part, x: Sensor7MeasureCtx, diags: Diag[]) {
  const id = part.id, L = part.label, pr = part.params, g = x.v('GND'), vcc = x.v('VCC') - g, s = x.wire?.s ?? {};
  const direct = pr.module === 'direct';
  const cur = (k: string) => Math.abs(x.el(`${id}#${k}`)?.current ?? 0);
  const i = direct ? cur('card') : cur('ro') + cur('iq');
  // ไฟของบัตร (อ่านจากกระแสผ่านโหลด 1 MΩ ที่ต่อคร่อมไฟของบัตร)
  const vcard = (x.el(`${id}#bl`)?.current ?? 0) * 1e6;
  const extra: Record<string, number> = { vcc, vcard, powered: x.wire?.powered ? 1 : 0, inserted: pr.inserted ? 1 : 0, module: ['ldo', 'ldo-old', 'direct'].indexOf(pr.module), ...s };
  const r = { current: i, voltage: vcc, power: vcc * i, overRated: false, extra };
  const sup = x.linked('VCC') && x.linked('GND');
  if (vcc < -0.5) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยงกลับขั้ว — ตรวจขา VCC/GND` }); }
  else if (direct && vcc > SD_CARD_VMAX + 0.3) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยง ${vcc.toFixed(2)} V เกินพิกัดบัตร SD (2.7–3.6 V) — ช่องเสียบแบบนี้ไม่มีเรกูเลเตอร์ ต่อ VCC กับ 3V3` }); }
  else if (!direct && vcc > 6) { r.overRated = true; diags.push({ severity: 'danger', partId: id, message: `${L}: ไฟเลี้ยง ${vcc.toFixed(1)} V สูงเกินสำหรับโมดูล 5 V` }); }
  else if (sup && !direct && vcc < SD_CARD_VMIN + SD_LDO_DROP && vcc > 0.5) diags.push({ severity: 'warn', partId: id, message: `${L}: VCC ${vcc.toFixed(2)} V — โมดูลนี้มีเรกูเลเตอร์ 3.3 V ที่ต้องการแรงดันเข้าสูงกว่าขาออก ≈ ${SD_LDO_DROP} V บัตรจึงได้ไฟ ≈ ${Math.max(0, vcc - SD_LDO_DROP).toFixed(1)} V (ต้อง ≥ 2.7 V) — ต่อ VCC กับ 5V ของบอร์ด (Pico: VBUS/VSYS)` });
  else if (sup && direct && vcc < SD_CARD_VMIN && vcc > 0.5) diags.push({ severity: 'info', partId: id, message: `${L}: ไฟเลี้ยง ${vcc.toFixed(2)} V ต่ำกว่า 2.7 V — บัตรไม่ทำงาน` });
  if (direct) {
    const hi = ['CS', 'SCK', 'MOSI'].filter((pin) => x.mcu5v(pin).length > 0);
    if (vcc > 2 && hi.length) diags.push({ severity: 'warn', partId: id, message: `${L}: ขา ${hi.join(', ')} ต่อกับขาของบอร์ดลอจิก 5 V — เกินพิกัดขาเข้าของบัตร (VDD + 0.3 V) ช่องเสียบแบบนี้ไม่มีบัฟเฟอร์ ใช้โมดูลที่มีตัวแปลงระดับ หรือบอร์ด 3.3 V` });
  }
  if (!pr.inserted) diags.push({ severity: 'info', partId: id, message: `${L}: ยังไม่ได้เสียบบัตร — คำสั่งไม่มีคำตอบ (ไลบรารีแจ้งเริ่มต้นบัตรไม่สำเร็จ)` });
  if (pr.module === 'ldo-old') {
    const o = x.others('MISO');
    if (o.length) diags.push({ severity: 'warn', partId: id, message: `${L}: บัฟเฟอร์ MISO ของโมดูลรุ่นนี้ขับสายตลอด (ขา OE ต่อกราวด์) — ${o.join(', ')} บนสาย MISO เดียวกันส่งข้อมูลไม่ได้ · ใช้โมดูลรุ่นใหม่ แยกสาย SPI หรือแก้ขา OE ของบัฟเฟอร์ไปที่ CS` });
  }
  if (x.wire?.powered && x.linked('SCK') && x.mcuPins('MISO').length === 0) diags.push({ severity: 'info', partId: id, message: `${L}: ขา MISO ยังไม่ต่อกับขาของบอร์ด — อ่านคำตอบของบัตรไม่ได้` });
  if (x.wire?.powered && !x.linked('CS')) diags.push({ severity: 'info', partId: id, message: `${L}: ขา CS ไม่ได้ต่อ — บัตรไม่ถูกเลือก (ต่อกับขา CS/SS ที่ตั้งในโค้ด)` });
  if ((s.ignoredCmd0 ?? 0) > 0 && !s.spi) diags.push({ severity: 'info', partId: id, message: `${L}: ได้ CMD0 ก่อนนาฬิกาปลุกบัตรครบ 74 รอบ (ขณะ CS สูง) — บัตรยังไม่เข้าโหมด SPI · ส่ง 0xFF อย่างน้อย 10 ไบต์ขณะ CS สูงก่อน` });
  if (s.spi && s.idle && s.sdhc && (s.cmds ?? 0) > 20 && (!s.v2 || !s.hcs)) diags.push({ severity: 'info', partId: id, message: `${L}: บัตร SDHC ค้างสถานะว่าง — ต้องส่ง CMD8 และ ACMD41 พร้อมบิต HCS (0x40000000) ตามข้อกำหนด SD 2.0` });
  if ((s.crcErrors ?? 0) > 0) diags.push({ severity: 'info', partId: id, message: `${L}: คำสั่งมี CRC ผิด ${s.crcErrors} ครั้ง — CMD0/CMD8 ต้องมี CRC7 ที่ถูกต้องเสมอ (CMD0 = 0x95, CMD8 อาร์กิวเมนต์ 0x1AA = 0x87)` });
  if ((s.dataCrcErrors ?? 0) > 0) diags.push({ severity: 'info', partId: id, message: `${L}: บล็อกข้อมูลเขียนมี CRC16 ผิด ${s.dataCrcErrors} ครั้ง (เปิดตรวจ CRC ด้วย CMD59) — บัตรปฏิเสธการเขียน` });
  if ((s.initHz ?? 0) > 450e3 && (s.inits ?? 0) > 0) diags.push({ severity: 'info', partId: id, message: `${L}: นาฬิกาช่วงเริ่มต้นบัตรประมาณ ${(s.initHz / 1e3).toFixed(0)} kHz — ข้อกำหนด SD ให้ไม่เกิน 400 kHz จนกว่าเริ่มเสร็จ (บัตรหลายรุ่นทนได้ แต่ไม่รับรอง)` });
  return r;
}

export const SENSOR7_SUPPORT_NOTE: Record<Sensor7Kind, string> = {
  microsd: `microSD: บัตรในโหมด SPI ตามข้อกำหนด SD Physical Layer บทที่ 7 — ปลุกด้วยนาฬิกา ≥ 74 รอบ, CMD0 (CRC), CMD8/R7, CMD55+ACMD41 (HCS), CMD58/OCR, CMD59 เปิด/ปิด CRC, CMD9/10 CSD/CID, CMD16, CMD17/18 + CMD12, CMD24/25 (โทเคน FE/FC/FD, ตอบรับข้อมูล, ช่วงไม่ว่าง), CMD13, CMD32/33/38, CMD6, ACMD13/22/23/42/51 · SDHC ${SD_SECTORS.sdhc} เซกเตอร์ (ที่อยู่เป็นบล็อก) และ SDSC ${SD_SECTORS.sdsc} เซกเตอร์ (ที่อยู่เป็นไบต์) · ฟอร์แมต FAT32/FAT16 พร้อมไฟล์เริ่มต้น (ตรวจกับ fsck.fat/mtools แล้ว) · แผงแสดงไฟล์บนบัตร (ชื่อ 8.3 และชื่อยาว) · ถอด/เสียบบัตร (ข้อมูลยังอยู่จนกว่าจะเริ่มจำลองใหม่หรือเปลี่ยนไฟล์เริ่มต้น) · โมดูล 5 V (LDO 3.3 V + บัฟเฟอร์ — บัตรไม่ได้ขับ MISO แต่ CS ต่ำ = อ่านได้ 00h), รุ่นเก่าที่บัฟเฟอร์ MISO เปิดตลอด, ช่องเสียบ 3.3 V (MISO ลอย) · เวลาเริ่มต้นบัตร 60 ms, NAC 0.2 ms, เขียนบล็อก 1 ms เป็นค่าตัวอย่าง (บัตรจริงต่างกันมาก) · ไม่จำลอง: โหมด SD 4 บิต, CMD42 ล็อกบัตร, ป้องกันการเขียน, ความเร็วนาฬิกาสูงสุดของบัตร, การสึกหรอ/เสียหายของแฟลช, ไฟตกระหว่างเขียน, ช่องตรวจบัตร (card detect), exFAT (บัตร SDXC), ข้อมูลบนบัตรไม่บันทึกลงไฟล์โปรเจกต์`,
};
