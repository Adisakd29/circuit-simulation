import { Cst816s, Lsm6dsox, Qmi8658, type TouchEvent } from './watch-devices';
import { Bh1750, Bmp280, Ina219, Lcd1602, charLcdView, type CharLcdView } from './i2c-sensors';
import { Adxl345, Aht20, Qmc5883l, Sht31, Tcs34725 } from './i2c-sensors2';
import { Max30102, type PpgSubject } from './ppg';
import { ALS_GAIN, Vl6180x, type TofScene } from './tof';
import { At24c32Gated, Ds1307 } from './rtc1307';
import { Ina3221 } from './ina3221';
import { Ads1115 } from './ads1115';
import { Pca9685, PcaSwReset } from './pca9685';
import { Mcp4725, McpGeneralCall, MCP_PD_R } from './mcp4725';
import { Mcp23017 } from './mcp23017';
import { Pcf8574 } from './pcf8574';
import { Tca9548a } from './tca9548a';
const ALS_GAIN_OF = (r: number) => ALS_GAIN[r & 7];
import type { NetlistElement } from '../sim/netlist';
import { At24c32, Ds3231, Mpu6050, Ssd1306, oledPixels, oledText, parseClock, trueSteps, type I2cTarget, type Motion } from './i2c-devices';

/**
 * บัส I²C ใน co-simulation — อุปกรณ์ตอบเฉพาะธุรกรรมที่ไปถึงจริงทางไฟฟ้า:
 *   - สาย SDA/SCL ของอุปกรณ์ต่อกับขาของไมโครคอนโทรลเลอร์ที่ใช้ทำ I²C (ตรวจจากเน็ตที่ต่อจริง)
 *   - อุปกรณ์มีไฟเลี้ยงอยู่ในช่วงที่ใช้งานได้ และกราวด์ต่อร่วมกับบอร์ด (จากแรงดันที่วงจรคำนวณได้)
 * มาได้ 2 ทาง:
 *   1) ฮาร์ดแวร์ I²C ของ RP2040 (rp2040js RPI2C) — ใช้ตอน writeto/readfrom_mem: ขาต้องตั้งเป็นฟังก์ชัน I²C (FUNCSEL 3) ของ instance เดียวกัน
 *      ขา GPn: I2C((n >> 1) & 1), SDA เมื่อ n คู่, SCL เมื่อ n คี่ (ตาราง GPIO function ของ RP2040)
 *   2) สลับขาเอง (soft I²C / bit-bang) — MicroPython rp2 ใช้ทางนี้ใน i2c.scan() (เขียน 0 ไบต์) และ SoftI2C:
 *      ถอดรหัสจากระดับขาแบบ open-drain: สายต่ำเมื่อมีผู้ดึงลง (ขา MCU เป็นเอาต์พุต LOW หรืออุปกรณ์ตอบ ACK/ส่งบิต 0)
 * ที่อยู่ซ้ำ (เช่น DS3231 กับ MPU6050 ที่ AD0 ต่ำ ใช้ 0x68 ทั้งคู่): ทั้งสองตอบพร้อมกัน — ค่าที่อ่านได้ = AND ของสองตัว (สายแบบ wired-AND)
 */

export interface I2cSpec {
  id: string;
  dev: 'ssd1306' | 'ds3231' | 'mpu6050' | 'cst816s' | 'qmi8658' | 'lcd1602' | 'bmp280' | 'bh1750' | 'ina219' | 'lsm6dsox' | 'aht20' | 'sht31' | 'bme280' | 'adxl345' | 'qmc5883l' | 'tcs34725' | 'max30102' | 'vl6180x' | 'ds1307' | 'ina3221' | 'ads1115' | 'pca9685' | 'mcp4725' | 'mcp23017' | 'pcf8574' | 'tca9548a';
  vcc: number;
  gnd: number;
  sda: number;
  scl: number;
  /** MPU6050: ขา AD0 · QMI8658: ขา SA0 (−1 = ไม่มี) */
  ad0: number;
  /** CST816S: ขารีเซ็ต (active low) และขา INT ที่ชิปขับ (−1 = ไม่มี) */
  rst?: number;
  int?: number;
  /** SSD1306: ที่อยู่ที่เลือกด้วยตัวต้านทานบนโมดูล (0x3C/0x3D) */
  addr: number;
  vMin: number;
  vMax: number;
  /** DS3231: เวลาเริ่มต้น "YYYY-MM-DD HH:MM:SS", อุณหภูมิ · MPU6050: การเคลื่อนไหว, ก้าวต่อนาที, อุณหภูมิ */
  clock?: string;
  temperature?: number;
  motion?: Motion;
  spm?: number;
  /** BMP280: ความกดอากาศ (hPa) · BH1750: ความเข้มแสง (lx) */
  pressure?: number;
  lux?: number;
  /** BH1750: ความไว (count/lx) */
  sensitivity?: number;
  /** INA219: เน็ต VIN+ และ VIN− (ปลายสองข้างของตัวต้านทาน shunt บนโมดูล) */
  vinp?: number;
  vinm?: number;
  /** เซนเซอร์ชุด 2: ความชื้น (%RH) · มุมเอียง ADXL345 · ทิศ/สนาม/มุมก้ม QMC5883L · สีวัตถุ (0–1) และแสงจาก LED บนโมดูล TCS34725 */
  humidity?: number;
  pitch?: number; roll?: number;
  heading?: number; fieldUT?: number; incl?: number;
  color?: [number, number, number]; ledLux?: number;
  /** TCS34725: เน็ตขา LED (สูง = LED ขาวบนโมดูลติด) */
  led?: number;
  /** DS3231: ขา INT/SQW และ 32K (open-drain) */
  sqw?: number;
  /** MAX30102: นิ้วบนเซนเซอร์ ชีพจร SpO2 ดัชนีการไหลเวียน (ขา INT ใช้ช่อง int) */
  ppg?: Omit<PpgSubject, 'temperature'>;
  /** VL6180X: เป้าหน้าเซนเซอร์ + แสงแวดล้อม (ขา GPIO1 ใช้ช่อง int, ขา GPIO0/CE ใช้ช่อง rst) */
  tof?: TofScene;
  k32?: number;
  /** DS1307 (รอบ 97): เน็ตขั้วบวกแบตสำรอง (VBAT ของชิป) · นาฬิกาเดินอยู่แล้ว (false = ชิปใหม่/ข้อมูลหาย: CH = 1) */
  bat?: number;
  rtcRun?: boolean;
  /** INA3221 (รอบ 98): เน็ต IN+/IN− ของช่อง 1–3 [1+,1−,2+,2−,3+,3−] · ขาเตือน open-drain */
  vins?: number[];
  crit?: number; warn?: number; pv?: number;
  /** ADS1115 (รอบ 99): เน็ต A0–A3 · ขา ALERT/RDY · ขา ADDR */
  ain?: number[]; alrt?: number; addrPin?: number;
  /** PCA9685 (รอบ 100): โหนดขาออกของชิป 16 ช่อง (ก่อนตัวต้านทาน 220 Ω บนโมดูล) · เน็ตหัวเข็ม PWM 16 ช่อง · ขา OE */
  pwm?: number[]; pwmPin?: number[]; oe?: number;
  /** MCP4725 (รอบ 101): ขา VOUT · ขา A0 · ค่า EEPROM ตอนเริ่มจำลอง (รหัส 12 บิต, บิต PD) — addr = ที่อยู่เมื่อ A0 ต่ำ */
  vout?: number; a0pin?: number; eeprom?: number; eepromPd?: number;
  /** MCP23017 (รอบ 102): เน็ตขา GPA0–7, GPB0–7 · INTA/INTB · ขา A0–A2 (ขา RESET ใช้ช่อง rst) */
  gpa?: number[]; gpb?: number[]; inta?: number; intb?: number; addrPins?: number[];
  /** PCF8574 (รอบ 103): เน็ตขา P0–P7 (ขา INT ใช้ช่อง int, ขา A0–A2 ใช้ addrPins, addr = ที่อยู่ฐาน 0x20/0x38) */
  pio?: number[];
  /** TCA9548A (รอบ 104): คู่สายช่องย่อย [SDn, SCn] 8 ช่อง (ขา RESET ใช้ช่อง rst, ขา A0–A2 ใช้ addrPins, addr = 0x70) */
  ch?: Array<[number, number]>;
}

/** สถานะอุปกรณ์ที่ส่งให้หน้าเว็บ (แสดงจอ, ค่าที่แผงคุณสมบัติ, ตรวจแลป) */
export interface I2cDevState {
  dev: I2cSpec['dev'];
  /** อุปกรณ์มีไฟและกราวด์ร่วม */
  powered: boolean;
  /** จำนวนครั้งที่ตอบ ACK ที่อยู่ */
  acks: number;
  /** ที่อยู่ปัจจุบัน */
  addr: number;
  /** 1 = ธุรกรรมล่าสุดชนกับอุปกรณ์อื่นที่อยู่เดียวกัน (ที่อยู่ซ้ำอยู่ตอนนี้) */
  conflicts: number;
  /** จำนวนธุรกรรมที่เคยชนทั้งหมด */
  conflictsTotal: number;
  // SSD1306
  ram?: string;
  on?: boolean; pump?: boolean; contrast?: number; invert?: boolean; allOn?: boolean; segRemap?: boolean; comRev?: boolean; startLine?: number; offset?: number; mux?: number; vTop?: number; vRows?: number; vScroll?: number; scrolling?: boolean;
  dataBytes?: number;
  // DS3231
  clock?: number;
  timeReads?: number; tempReads?: number; timeWrites?: number;
  rtcFlags?: number; rtcControl?: number; sqwLow?: boolean; alarms1?: number; alarms2?: number;
  // MPU6050
  asleep?: boolean; steps?: number; dataReads?: number; motion?: Motion; fifoCount?: number; mpuSamples?: number; mpuOverflows?: number; sampleRate?: number;
  // QMI8658
  aEn?: boolean; gEn?: boolean; autoInc?: boolean; bigEndian?: boolean;
  // LCD 16×2 (PCF8574 + HD44780)
  lcd?: CharLcdView; lcdWrites?: number; lcdChars?: number; lcdDropped?: number; lcdReads?: number;
  // BMP280 / BH1750
  bmpMode?: number; measurements?: number; bhOn?: boolean; bhMode?: string | null; bhValue?: number; bhReads?: number;
  // INA219
  inaRegs?: number[]; inaReads?: number;
  // เซนเซอร์ชุด 2: จำนวนการวัด/อ่าน และค่าดิบล่าสุด
  sens?: Record<string, number>;
  // CST816S
  inReset?: boolean; down?: boolean; x?: number; y?: number; gesture?: number; gestures?: number; touches?: number; touchReads?: number; irqCtl?: number; gestureLog?: number[];
}

export interface I2cLevels { v(net: number, ref: number): number | null }

interface Dev {
  spec: I2cSpec;
  targets: Array<{ t: I2cTarget; addr: () => number }>;
  oled?: Ssd1306; rtc?: Ds3231; mpu?: Mpu6050; qmi?: Qmi8658; lsm?: Lsm6dsox; tp?: Cst816s; lcd?: Lcd1602; bmp?: Bmp280; bh?: Bh1750; ina?: Ina219;
  aht?: Aht20; sht?: Sht31; adx?: Adxl345; qmc?: Qmc5883l; tcs?: Tcs34725; ppg?: Max30102; tof?: Vl6180x;
  r1307?: Ds1307; ee1307?: At24c32Gated; i3221?: Ina3221; ads?: Ads1115; pca?: Pca9685; mcp?: Mcp4725; gpx?: Mcp23017; gpxLvl?: [number, number]; pcf?: Pcf8574; pcfLvl?: number; mux?: Tca9548a;
  /** CST816S: ขา RST ต่ำอยู่ (ไม่ตอบบัส) */
  inReset?: boolean;
  acks: number;
  conflicts: number;
  /** ธุรกรรมล่าสุดของอุปกรณ์นี้ชนกับอุปกรณ์อื่นที่อยู่เดียวกัน (แก้สายแล้วหายทันที) */
  lastConflict: boolean;
  key: string;
}

/** ธุรกรรมหนึ่งครั้ง (ส่งถึงเป้าหมายทุกตัวที่ตอบที่อยู่นี้) */
class Txn {
  constructor(readonly targets: I2cTarget[], readonly isRead: boolean, readonly log: number[]) {
    for (const t of targets) t.begin(isRead);
  }
  get ack() { return this.targets.length > 0; }
  write(b: number): boolean { this.log.push(b); let ack = false; for (const t of this.targets) ack = t.write(b) || ack; return ack; }
  read(): number { let v = 0xff; for (const t of this.targets) v &= t.read(); this.log.push(v); return v; }
  close() { for (const t of this.targets) t.end(); }
}

/** ตัวถอดรหัส I²C จากระดับขา (slave หลายตัวบนสายคู่เดียว) */
class SoftBus {
  sclHigh = true;
  sdaHigh = true;
  /** อุปกรณ์กำลังดึง SDA ลง */
  drive = false;
  private state: 'idle' | 'addr' | 'write' | 'read' | 'nack' = 'idle';
  private bits = 0;
  private decided = false;
  private byte = 0;
  private cur = 0;
  private ack = false;
  private rw = false;
  private masterAck = false;
  private txn: Txn | null = null;
  constructor(readonly sda: number, readonly scl: number, private hub: I2cHub, private boardGnd: () => number) {}

  /** ระดับสายใหม่ (หลังรวมผู้ดึงลงทุกตัว) */
  update(sclHigh: boolean, sdaMasterHigh: boolean) {
    const sdaHigh = sdaMasterHigh && !this.drive;
    if (sclHigh !== this.sclHigh) {
      // ขอบ SCL: SDA ระหว่างนี้คงที่
      this.sclHigh = sclHigh;
      this.sdaHigh = sdaHigh;
      if (sclHigh) this.rise(); else this.fall();
      return;
    }
    if (sdaHigh !== this.sdaHigh) {
      this.sdaHigh = sdaHigh;
      if (this.sclHigh && !this.drive) {
        if (!sdaHigh) this.start(); else this.stop();
      }
    }
  }

  private start() {
    this.txn?.close();
    this.txn = null;
    this.state = 'addr'; this.bits = 0; this.byte = 0; this.drive = false; this.decided = false;
  }

  private stop() {
    this.txn?.close();
    this.txn = null;
    this.state = 'idle'; this.drive = false;
  }

  /** ขอบขึ้นของ SCL: ผู้รับอ่านบิต (บิตที่ 1–8 = ข้อมูล, บิตที่ 9 = ACK) */
  private rise() {
    if (this.state === 'addr' || this.state === 'write') {
      if (this.bits < 8) this.byte = ((this.byte << 1) | (this.sdaHigh ? 1 : 0)) & 0xff;
      this.bits++;
    } else if (this.state === 'read') {
      if (this.bits === 8) this.masterAck = !this.sdaHigh;
      this.bits++;
    }
  }

  /** ขอบลงของ SCL: ผู้ส่งเปลี่ยนบิตถัดไป */
  private fall() {
    if (this.state === 'addr' || this.state === 'write') {
      if (this.bits === 8 && !this.decided) {
        // รับครบ 8 บิต: ตอบ ACK (ดึง SDA ลง) ตลอดคล็อกที่ 9
        if (this.state === 'addr') {
          this.rw = (this.byte & 1) === 1;
          this.txn = this.hub.open(this.byte >> 1, this.rw, this.sda, this.scl, this.boardGnd(), 'soft');
          this.ack = this.txn.ack;
        } else this.ack = this.txn ? this.txn.write(this.byte) : false;
        this.drive = this.ack;
        this.decided = true;
      } else if (this.bits >= 9) {
        this.drive = false; this.bits = 0; this.byte = 0; this.decided = false;
        if (!this.ack) { this.state = 'nack'; this.txn?.close(); this.txn = null; }
        else if (this.state === 'addr' && this.rw) { this.state = 'read'; this.cur = this.txn!.read(); this.drive = (this.cur & 0x80) === 0; }
        else if (this.state === 'addr') this.state = 'write';
      }
    } else if (this.state === 'read') {
      if (this.bits >= 1 && this.bits <= 7) this.drive = ((this.cur >> (7 - this.bits)) & 1) === 0;
      else if (this.bits === 8) this.drive = false; // ปล่อยสายให้ master ตอบ ACK/NACK
      else if (this.bits >= 9) {
        this.bits = 0;
        if (this.masterAck) { this.cur = this.txn!.read(); this.drive = (this.cur & 0x80) === 0; }
        else { this.state = 'nack'; this.drive = false; }
      }
    }
  }
}

export class I2cHub {
  private devs = new Map<string, Dev>();
  private soft = new Map<string, SoftBus>();
  levels: I2cLevels | null = null;
  /** ระดับลอจิกของเน็ตที่ขา MCU ขับ (null = ไม่มีขา MCU ขับ/ลอย) */
  drive: ((net: number) => boolean | null) | null = null;
  /** บันทึกธุรกรรมล่าสุด (ส่งให้หน้าเว็บแล้วล้าง) */
  log: string[] = [];
  constructor(private now: () => number) {}

  sync(specs: I2cSpec[]) {
    for (const id of [...this.devs.keys()]) if (!specs.some((s) => s.id === id)) this.devs.delete(id);
    for (const s of specs) {
      const key = `${s.dev}|${s.clock ?? ''}|${s.rtcRun ?? ''}|${s.eeprom ?? ''}|${s.eepromPd ?? ''}`;
      let d = this.devs.get(s.id);
      if (!d || d.key !== key) {
        d = { spec: s, targets: [], acks: 0, conflicts: 0, lastConflict: false, key };
        if (s.dev === 'ssd1306') { d.oled = new Ssd1306(this.now); d.targets.push({ t: d.oled, addr: () => d!.spec.addr }); }
        else if (s.dev === 'ds3231') {
          d.rtc = new Ds3231(this.now, parseClock(s.clock ?? ''));
          d.rtc.onChange = () => this.onOutputChange?.();
          const ee = new At24c32();
          d.targets.push({ t: d.rtc, addr: () => 0x68 }, { t: ee, addr: () => 0x57 });
        } else if (s.dev === 'ds1307') {
          const r = new Ds1307(this.now, parseClock(s.clock ?? ''), s.rtcRun ?? true);
          r.onChange = () => this.onOutputChange?.();
          const ee = new At24c32Gated();
          d.r1307 = r; d.ee1307 = ee;
          // Tiny RTC: ขา A0–A2 ของ EEPROM ต่อกราวด์ → 0x50
          d.targets.push({ t: r, addr: () => 0x68 }, { t: ee, addr: () => 0x50 });
        } else if (s.dev === 'ina3221') {
          const ina = new Ina3221((ch) => {
            const v = d!.spec.vins;
            if (!v) return null;
            const sh = this.v(v[ch * 2], v[ch * 2 + 1]), bus = this.v(v[ch * 2 + 1], d!.spec.gnd);
            return { shunt: sh ?? 0, bus: bus ?? 0 };
          }, this.now);
          ina.onChange = () => this.onOutputChange?.();
          d.i3221 = ina;
          d.targets.push({ t: ina, addr: () => d!.spec.addr });
        } else if (s.dev === 'ads1115') {
          const a = new Ads1115((pos, neg) => {
            const sp = d!.spec, n = sp.ain;
            if (!n) return null;
            return this.v(n[pos], neg < 0 ? sp.gnd : n[neg]);
          }, this.now);
          a.onChange = () => this.onOutputChange?.();
          a.onSchedule = () => this.onOutputChange?.();
          d.ads = a;
          // ที่อยู่ตามขา ADDR (ตาราง 7-2): GND 0x48 · VDD 0x49 · SDA 0x4A · SCL 0x4B — ขาถูกอ่านตลอดเวลา
          d.targets.push({ t: a, addr: () => {
            const sp = d!.spec, ap = sp.addrPin;
            if (ap === undefined || ap < 0) return 0x48;
            if (ap === sp.sda) return 0x4a;
            if (ap === sp.scl) return 0x4b;
            const va = this.v(ap, sp.gnd), vd = this.v(sp.vcc, sp.gnd);
            return va !== null && vd !== null && va > vd / 2 ? 0x49 : 0x48;
          } });
        } else if (s.dev === 'pca9685') {
          const c = new Pca9685(this.now);
          c.onChange = () => this.onOutputChange?.();
          d.pca = c;
          const own = () => d!.spec.addr;
          // ที่อยู่ของโมดูล (0x40 + จัมเปอร์ A0–A5) · LED All Call (ค่าเริ่ม 0x70, เปิดอยู่) · Sub Call 1–3 (ปิดอยู่) · General Call 00h (software reset)
          d.targets.push({ t: c, addr: own });
          const other = (f: () => number) => () => { const a = f(); return a === own() ? -1 : a; };
          d.targets.push({ t: c, addr: other(() => c.allCall()) });
          for (const k of [1, 2, 3] as const) d.targets.push({ t: c, addr: other(() => c.subAddr(k)) });
          d.targets.push({ t: new PcaSwReset(c), addr: () => 0x00 });
        } else if (s.dev === 'mcp4725') {
          const m = new Mcp4725(this.now, s.eeprom ?? 0x800, s.eepromPd ?? 0);
          m.onChange = () => this.onOutputChange?.();
          d.mcp = m;
          // ที่อยู่ 1100 A2 A1 A0: A2/A1 ตามรุ่น (spec.addr) · A0 ตามระดับขา (≥ VDD/2 = 1)
          d.targets.push({ t: m, addr: () => {
            const sp = d!.spec, ap = sp.a0pin;
            if (ap === undefined || ap < 0) return sp.addr;
            const va = this.v(ap, sp.gnd), vd = this.v(sp.vcc, sp.gnd);
            return sp.addr + (va !== null && vd !== null && va > vd / 2 ? 1 : 0);
          } });
          d.targets.push({ t: new McpGeneralCall(m), addr: () => 0x00 });
        } else if (s.dev === 'mcp23017') {
          const g = new Mcp23017((port) => this.gpxPins(d!, port));
          g.onChange = () => this.onOutputChange?.();
          d.gpx = g;
          // ที่อยู่ 0100 A2 A1 A0 ตามระดับขา (≥ VDD/2 = 1) · ขา RESET ต่ำ = ไม่ตอบ
          d.targets.push({ t: g, addr: () => {
            if (d!.inReset) return -1;
            const sp = d!.spec, vd = this.v(sp.vcc, sp.gnd) ?? 0;
            let a = 0x20;
            (sp.addrPins ?? []).forEach((n, k) => { const va = n >= 0 ? this.v(n, sp.gnd) : null; if (va !== null && va > vd / 2) a |= 1 << k; });
            return a;
          } });
        } else if (s.dev === 'pcf8574') {
          const c = new Pcf8574(() => this.pcfPins(d!));
          c.onChange = () => this.onOutputChange?.();
          d.pcf = c;
          d.targets.push({ t: c, addr: () => {
            const sp = d!.spec, vd = this.v(sp.vcc, sp.gnd) ?? 0;
            let a = sp.addr;
            (sp.addrPins ?? []).forEach((n, k) => { const va = n >= 0 ? this.v(n, sp.gnd) : null; if (va !== null && va > vd / 2) a |= 1 << k; });
            return a;
          } });
        } else if (s.dev === 'tca9548a') {
          const m = new Tca9548a();
          m.onChange = () => this.onOutputChange?.();
          d.mux = m;
          d.targets.push({ t: m, addr: () => {
            if (d!.inReset) return -1;
            const sp = d!.spec, vd = this.v(sp.vcc, sp.gnd) ?? 0;
            let a = sp.addr;
            (sp.addrPins ?? []).forEach((n, k) => { const va = n >= 0 ? this.v(n, sp.gnd) : null; if (va !== null && va > vd / 2) a |= 1 << k; });
            return a;
          } });
        } else if (s.dev === 'cst816s') {
          d.tp = new Cst816s(this.now);
          d.targets.push({ t: d.tp, addr: () => (d!.inReset ? -1 : 0x15) });
        } else if (s.dev === 'lcd1602') {
          d.lcd = new Lcd1602(this.now);
          d.targets.push({ t: d.lcd, addr: () => d!.spec.addr });
        } else if (s.dev === 'bmp280' || s.dev === 'bme280') {
          d.bmp = new Bmp280(this.now, s.dev);
          d.targets.push({ t: d.bmp, addr: () => this.pinAddr(d!, 0x76, 0x77) });
        } else if (s.dev === 'aht20') {
          d.aht = new Aht20(this.now);
          d.targets.push({ t: d.aht, addr: () => 0x38 });
        } else if (s.dev === 'sht31') {
          d.sht = new Sht31(this.now);
          d.targets.push({ t: d.sht, addr: () => this.pinAddr(d!, 0x44, 0x45) });
        } else if (s.dev === 'adxl345') {
          d.adx = new Adxl345(this.now);
          // SDO/ALT ADDRESS: สูง → 0x1D, ต่ำ → 0x53 (โมดูลมีตัวต้านทานดึงลง)
          d.targets.push({ t: d.adx, addr: () => this.pinAddr(d!, 0x53, 0x1d) });
        } else if (s.dev === 'qmc5883l') {
          d.qmc = new Qmc5883l(this.now);
          d.targets.push({ t: d.qmc, addr: () => 0x0d });
        } else if (s.dev === 'tcs34725') {
          d.tcs = new Tcs34725(this.now);
          d.tcs.ledOn = () => { const sp = d!.spec; if (sp.led === undefined || sp.led < 0) return true; const v = this.v(sp.led, sp.gnd); return v === null || v > 1.2; };
          d.targets.push({ t: d.tcs, addr: () => 0x29 });
        } else if (s.dev === 'vl6180x') {
          const v = new Vl6180x(this.now);
          v.onChange = () => this.onOutputChange?.();
          d.tof = v;
          d.targets.push({ t: v, addr: () => v.addr });
        } else if (s.dev === 'max30102') {
          d.ppg = new Max30102(this.now);
          d.targets.push({ t: d.ppg, addr: () => 0x57 });
        } else if (s.dev === 'bh1750') {
          d.bh = new Bh1750(this.now);
          d.targets.push({ t: d.bh, addr: () => this.pinAddr(d!, 0x23, 0x5c) });
        } else if (s.dev === 'ina219') {
          d.ina = new Ina219(() => {
            const sp = d!.spec;
            const sh = sp.vinp !== undefined && sp.vinm !== undefined ? this.v(sp.vinp, sp.vinm) : null;
            const bus = sp.vinm !== undefined ? this.v(sp.vinm, sp.gnd) : null;
            return { shunt: sh ?? 0, bus: bus ?? 0 };
          }, this.now);
          d.targets.push({ t: d.ina, addr: () => d!.spec.addr });
        } else if (s.dev === 'lsm6dsox') {
          // IMU บนบอร์ด Nano RP2040 Connect: SDO/SA0 ต่อกราวด์บนบอร์ด → 0x6A
          d.lsm = new Lsm6dsox(this.now);
          d.lsm.motionStart = this.now();
          d.targets.push({ t: d.lsm, addr: () => 0x6a });
        } else if (s.dev === 'qmi8658') {
          d.qmi = new Qmi8658(this.now);
          d.qmi.motionStart = this.now();
          d.targets.push({ t: d.qmi, addr: () => this.qmiAddr(d!) });
        } else {
          d.mpu = new Mpu6050(this.now);
          d.mpu.motionStart = this.now();
          d.mpu.onChange = () => this.onOutputChange?.();
          d.targets.push({ t: d.mpu, addr: () => this.mpuAddr(d!) });
        }
        this.devs.set(s.id, d);
      }
      if (d.mpu && (d.mpu.motion !== (s.motion ?? 'still') || d.mpu.spm !== (s.spm ?? 100))) { d.mpu.motion = s.motion ?? 'still'; d.mpu.spm = s.spm ?? 100; d.mpu.motionStart = this.now(); }
      if (d.mpu) d.mpu.temperature = s.temperature ?? 25;
      if (d.qmi && (d.qmi.motion !== (s.motion ?? 'still') || d.qmi.spm !== (s.spm ?? 100))) { d.qmi.motion = s.motion ?? 'still'; d.qmi.spm = s.spm ?? 100; d.qmi.motionStart = this.now(); }
      if (d.qmi) d.qmi.temperature = s.temperature ?? 25;
      if (d.lsm && (d.lsm.motion !== (s.motion ?? 'still') || d.lsm.spm !== (s.spm ?? 100))) { d.lsm.motion = s.motion ?? 'still'; d.lsm.spm = s.spm ?? 100; d.lsm.motionStart = this.now(); }
      if (d.lsm) d.lsm.temperature = s.temperature ?? 25;
      if (d.bmp) { d.bmp.temperature = s.temperature ?? 25; d.bmp.pressure = s.pressure ?? 1013.25; d.bmp.humidity = s.humidity ?? 50; }
      if (d.aht) { d.aht.temperature = s.temperature ?? 25; d.aht.humidity = s.humidity ?? 50; }
      if (d.sht) { d.sht.temperature = s.temperature ?? 25; d.sht.humidity = s.humidity ?? 50; }
      if (d.adx) { d.adx.pitch = s.pitch ?? 0; d.adx.roll = s.roll ?? 0; }
      if (d.qmc) { d.qmc.heading = s.heading ?? 0; d.qmc.fieldUT = s.fieldUT ?? 41; d.qmc.incl = s.incl ?? 16; d.qmc.temperature = s.temperature ?? 25; }
      if (d.tcs) { d.tcs.lux = s.lux ?? 300; d.tcs.color = s.color ?? [1, 1, 1]; d.tcs.ledLux = s.ledLux ?? 0; }
      if (d.bh) { d.bh.lux = s.lux ?? 300; d.bh.sensitivity = s.sensitivity ?? 1.2; }
      if (d.tof && s.tof) { d.tof.poll(); d.tof.scene = { ...s.tof }; }
      if (d.ppg) { d.ppg.poll(); d.ppg.subject = { ...(s.ppg ?? { finger: true, bpm: 72, spo2: 98, pi: 0.8 }), temperature: s.temperature ?? 30 }; }
      if (d.rtc) d.rtc.temperature = s.temperature ?? 25;
      d.spec = s;
    }
  }

  reset() { this.devs.clear(); this.soft.clear(); this.log = []; }

  private v(net: number, ref: number) { return net < 0 || ref < 0 ? null : (this.levels?.v(net, ref) ?? null); }

  /** MPU6050: AD0 สูงกว่า VDD/2 → 0x69 (โมดูล GY-521 มีตัวต้านทานดึงลง AD0 อยู่แล้ว) */
  private mpuAddr(d: Dev) {
    const v = this.v(d.spec.ad0, d.spec.gnd), vcc = this.v(d.spec.vcc, d.spec.gnd) ?? 3.3;
    return v !== null && v > Math.min(3.3, vcc) / 2 ? 0x69 : 0x68;
  }

  /** QMI8658: SA0 ต่ำ → 0x6B, สูง/ลอย → 0x6A (โมดูลมีตัวต้านทานดึงขึ้น SA0) */
  /** ที่อยู่ตามขาเลือกที่อยู่ (ad0): ต่ำ → lo, สูง → hi (โมดูลมีตัวต้านทานดึงลงที่ขานี้) */
  private pinAddr(d: Dev, lo: number, hi: number) {
    const v = this.v(d.spec.ad0, d.spec.gnd), vcc = this.v(d.spec.vcc, d.spec.gnd) ?? 3.3;
    return v !== null && v > Math.min(3.3, vcc) / 2 ? hi : lo;
  }

  private qmiAddr(d: Dev) {
    const v = this.v(d.spec.ad0, d.spec.gnd), vcc = this.v(d.spec.vcc, d.spec.gnd) ?? 3.3;
    return v !== null && v < Math.min(3.3, vcc) / 2 ? 0x6b : 0x6a;
  }

  /* ---------- ทัชสกรีน (CST816S): ขา RST, ขา INT, เหตุการณ์สัมผัส ---------- */

  /** ตรวจขา RST ของชิปทัช: ต่ำ = รีเซ็ตค้าง (ไม่ตอบบัส, รีจิสเตอร์กลับค่าเริ่ม) · ลอย = สูง (ตัวต้านทานดึงขึ้นบนโมดูล) */
  checkResets() {
    for (const d of this.devs.values()) {
      if (d.tof) {
        // GPIO0/CE: ขับจาก MCU หรือดึงขึ้นบนโมดูล (ลอย = สูง)
        const r = d.spec.rst ?? -1;
        const dv = r >= 0 && this.drive ? this.drive(r) : null;
        const vv = r >= 0 ? this.v(r, d.spec.gnd) : null;
        d.tof.setCe(dv === true || (dv !== false && (vv === null || vv > 0.8)));
        continue;
      }
      if (d.gpx || d.mux) {
        // RESET (active low): MCU ขับ หรือแรงดัน ≤ 0.2 VDD · ขาลอย (ไม่มีอะไรต่อ) ถือว่าไม่รีเซ็ต — แผงเตือนให้ต่อ
        const r = d.spec.rst ?? -1;
        let low = false;
        if (r >= 0 && this.netUsed(r)) {
          const dv = this.drive ? this.drive(r) : null;
          const vv = this.v(r, d.spec.gnd), vd = this.v(d.spec.vcc, d.spec.gnd) ?? 0;
          low = dv === false || (dv === null && vv !== null && vv <= 0.2 * vd);
        }
        if (low && !d.inReset) { d.gpx?.reset(); d.mux?.reset(); this.onOutputChange?.(); }
        if (!low && d.inReset) this.onOutputChange?.();
        d.inReset = low;
        continue;
      }
      if (!d.tp) continue;
      const lvl = d.spec.rst !== undefined && d.spec.rst >= 0 && this.drive ? this.drive(d.spec.rst) : null;
      const low = lvl === false;
      if (low && !d.inReset) d.tp.reset();
      d.inReset = low;
    }
  }

  /** ส่งเหตุการณ์สัมผัสถึงชิปทัชของชิ้นส่วน id */
  touch(id: string, events: TouchEvent[]) {
    const d = this.devs.get(id) ?? this.devs.get(`${id}#tp`);
    if (!d?.tp) return;
    for (const e of events) d.tp.touch(this.now(), e);
  }

  /** เดินเวลาเหตุการณ์ของอุปกรณ์ถึงเวลาปัจจุบัน */
  /** DS1307: แรงดัน VCC/VBAT จากวงจร → โหมดไฟ/การเข้าถึง · EEPROM ตอบเมื่อ VCC ≥ 2.7 V */
  private supply1307(d: Dev) {
    if (!d.r1307) return;
    const vcc = this.v(d.spec.vcc, d.spec.gnd), vb = d.spec.bat !== undefined ? this.v(d.spec.bat, d.spec.gnd) : 0;
    if (vcc === null) return;
    d.r1307.setSupply(vcc, vb ?? 0);
    if (d.ee1307) d.ee1307.ok = vcc >= 2.7;
  }

  advance() { const t = this.now(); for (const d of this.devs.values()) { this.supply1307(d); d.tp?.advance(t); d.rtc?.poll(); d.bmp?.poll(); d.ina?.poll(); d.aht?.poll(); d.ppg?.poll(); d.tof?.poll(); d.i3221?.poll(); d.ads?.poll(); if (d.gpx && !d.inReset && this.powered(d, d.spec.gnd)) d.gpx.sample(); } }

  /* ---------- ขาออก open-drain ของ DS3231 (INT/SQW, 32K) ---------- */

  /** เน็ตที่มีสิ่งอื่นต่ออยู่นอกจากตัวต้านทานดึงขึ้นบนโมดูล (ตั้งจาก co-simulation) — ขาที่ไม่มีใครต่อไม่ต้องหยุด CPU ทุกขอบ */
  netUsed: (net: number) => boolean = () => true;
  /** ขาออกของอุปกรณ์อาจเปลี่ยนจากธุรกรรม (ตั้งจาก co-simulation ให้หยุด CPU คำนวณวงจรใหม่) */
  onOutputChange?: () => void;
  /** ความต้านทานขณะดึงลง: VOL 0.4 V ที่ IOL 3 mA (ค่าสูงสุดในดาต้าชีต) */
  static readonly RON = 0.4 / 3e-3;

  /** MAX30102: ขา INT (open-drain, ตัวดึงขึ้นบนโมดูล) ต่ำ */
  private ppgInt(d: Dev, boardGnd: number) { return !!d.ppg && d.spec.int !== undefined && d.spec.int >= 0 && this.powered(d, boardGnd) && d.ppg.intLow(); }
  /** VL6180X: ขา GPIO1 (open-drain) ต่ำ */
  private tofInt(d: Dev, boardGnd: number) { return !!d.tof && d.spec.int !== undefined && d.spec.int >= 0 && this.powered(d, boardGnd) && d.tof.ackAddr() && d.tof.gpio1Low(); }

  /** INA3221: ขาเตือน open-drain [เน็ต, ดึงลง, ชื่อ] — ต้องมีไฟเลี้ยงและกราวด์ร่วม */
  private alerts3221(d: Dev, boardGnd: number): Array<[number, boolean, string]> {
    const i = d.i3221!, sp = d.spec, out: Array<[number, boolean, string]> = [];
    const on = this.powered(d, boardGnd);
    if (sp.crit !== undefined && sp.crit >= 0) out.push([sp.crit, on && i.critPin, 'cri']);
    if (sp.warn !== undefined && sp.warn >= 0) out.push([sp.warn, on && i.warnPin, 'wrn']);
    if (sp.pv !== undefined && sp.pv >= 0) out.push([sp.pv, on && i.pvPinLow, 'pv']);
    return out;
  }

  /** DS1307: ขา SQW/OUT (open-drain) ต่ำ — ชิปต้องมีกราวด์ร่วม */
  private sqw1307(d: Dev, boardGnd: number) {
    if (!d.r1307 || d.spec.sqw === undefined || d.spec.sqw < 0) return false;
    const g = this.v(d.spec.gnd, boardGnd);
    return g !== null && Math.abs(g) < 0.4 && d.r1307.sqwLow();
  }

  private rtcPins(d: Dev, boardGnd: number) {
    if (!d.rtc || !this.powered(d, boardGnd)) return { sqw: false, k32: false };
    return { sqw: d.spec.sqw !== undefined && d.spec.sqw >= 0 && d.rtc.sqwLow(), k32: d.spec.k32 !== undefined && d.spec.k32 >= 0 && d.rtc.k32Low() };
  }

  /** PCA9685: ขา OE สูง (≥ VDD/2 — VIH 0.7 VDD / VIL 0.3 VDD ในดาต้าชีต) */
  private pcaOe(d: Dev) {
    const sp = d.spec;
    if (sp.oe === undefined || sp.oe < 0) return false;
    const vo = this.v(sp.oe, sp.gnd), vd = this.v(sp.vcc, sp.gnd);
    return vo !== null && vd !== null && vo > vd / 2;
  }
  /** PCA9685: ขาออก 16 ช่อง (H/L/Z) — ไม่มีไฟ = ลอย */
  pcaOutputs(d: Dev, boardGnd: number): string {
    if (!d.pca || !d.spec.pwm) return '';
    if (!this.powered(d, boardGnd)) return 'Z'.repeat(16);
    const oe = this.pcaOe(d), t = this.now();
    let k = '';
    for (let c = 0; c < 16; c++) k += d.pca.output(c, oe, t);
    return k;
  }
  /** ความต้านทานขาออก PCA9685 แบบ totem pole: ขับสูง VOH ≥ 4.0 V ที่ 10 mA (VDD 4.5 V) → ≤ 50 Ω · ขับต่ำ VOL ≤ 0.5 V ที่ 12 mA → ≤ 42 Ω (ค่าแย่สุดในตาราง 14) */
  static readonly PCA_RSRC = 50;
  static readonly PCA_RSNK = 42;

  /** MCP23017: ระดับขาของพอร์ต (บิตละขา) — ขาที่ MCU ขับใช้ระดับที่ขับ · นอกนั้นจากแรงดัน (VIH 0.8 VDD / VIL 0.2 VDD; ระหว่างนั้นคงค่าเดิม) */
  gpxPins(d: Dev, port: 0 | 1): number {
    const sp = d.spec, nets = port ? sp.gpb : sp.gpa;
    if (!nets) return 0;
    const lv = (d.gpxLvl ??= [0, 0]);
    const vd = this.v(sp.vcc, sp.gnd) ?? 0;
    let out = lv[port];
    nets.forEach((n, k) => {
      if (n < 0) return;
      const dv = this.drive ? this.drive(n) : null;
      let hi: boolean | null = dv;
      if (hi === null) { const v = this.v(n, sp.gnd); if (v !== null) hi = v >= 0.8 * vd ? true : v <= 0.2 * vd ? false : null; }
      if (hi !== null) out = hi ? out | (1 << k) : out & ~(1 << k);
    });
    lv[port] = out & 0xff;
    return lv[port];
  }
  /** MCP23017: ขาออก (คีย์และองค์ประกอบ) — 16 ขา GPIO + INTA/INTB: H ขับสูง · L ขับต่ำ · P ตัวดึงขึ้น 100 kΩ · Z */
  gpxOutputs(d: Dev, boardGnd: number): string {
    const g = d.gpx;
    if (!g || !this.powered(d, boardGnd) || d.inReset) return 'Z'.repeat(18);
    let k = '';
    for (const port of [0, 1] as const) {
      const dir = g.reg(port, 'IODIR'), lat = g.reg(port, 'OLAT'), pu = g.reg(port, 'GPPU');
      for (let b = 0; b < 8; b++) k += !(dir >> b & 1) ? (lat >> b & 1 ? 'H' : 'L') : pu >> b & 1 ? 'P' : 'Z';
    }
    return k + g.intOut(0) + g.intOut(1);
  }
  /** PCF8574: ระดับขา P0–P7 (ขาที่ MCU ขับใช้ระดับที่ขับ · นอกนั้น VIH 0.7 VCC / VIL 0.3 VCC, ระหว่างนั้นคงค่าเดิม) */
  pcfPins(d: Dev): number {
    const sp = d.spec, nets = sp.pio;
    if (!nets) return 0xff;
    const vd = this.v(sp.vcc, sp.gnd) ?? 0;
    let out = d.pcfLvl ?? 0xff;
    nets.forEach((n, k) => {
      if (n < 0) return;
      const dv = this.drive ? this.drive(n) : null;
      let hi: boolean | null = dv;
      if (hi === null) { const v = this.v(n, sp.gnd); if (v !== null) hi = v >= 0.7 * vd ? true : v <= 0.3 * vd ? false : null; }
      if (hi !== null) out = hi ? out | (1 << k) : out & ~(1 << k);
    });
    d.pcfLvl = out & 0xff;
    return d.pcfLvl;
  }
  /** PCF8574: ขาออก 8 ขา (L ขับต่ำ / S แหล่งกระแสอ่อน) + INT (L/Z) */
  pcfOutputs(d: Dev, boardGnd: number): string {
    const c = d.pcf;
    if (!c || !this.powered(d, boardGnd)) return 'Z'.repeat(9);
    let k = '';
    for (let b = 0; b < 8; b++) k += c.latch >> b & 1 ? 'S' : 'L';
    return k + (c.intActive() ? 'L' : 'Z');
  }
  /** PCF8574: ขับต่ำ IOL ≥ 10 mA ที่ VOL 1 V (5 V) → ≤ 100 Ω · แหล่งกระแสอ่อน ≈ 100 µA (รูป 7-2; ตาราง 30–310 µA) → 50 kΩ ไป VCC · INT IOL 1.6 mA ที่ 0.4 V → 250 Ω */
  static readonly PCF_RSNK = 100;
  static readonly PCF_RWEAK = 50e3;
  static readonly PCF_RINT = 250;

  /** MCP23017 ขาออก: VOH ≥ VDD − 0.7 V ที่ 3 mA → ≤ 233 Ω · VOL ≤ 0.6 V ที่ 8 mA → ≤ 75 Ω · INT: VOL 0.6 V ที่ 1.6 mA → 375 Ω (ค่าแย่สุดตาราง 1-1) */
  static readonly GPX_RSRC = 0.7 / 3e-3;
  static readonly GPX_RSNK = 0.6 / 8e-3;
  static readonly GPX_RINT = 0.6 / 1.6e-3;
  static readonly GPX_PU = 100e3;

  /** MCP4725: [ไฟเลี้ยงที่ใช้ (V, ปัด 1 mV), รหัส, PD] — null = ไม่มีไฟ */
  private mcpOut(d: Dev, boardGnd: number): [number, number, number] | null {
    if (!d.mcp || d.spec.vout === undefined || d.spec.vout < 0 || !this.powered(d, boardGnd)) return null;
    const vd = this.v(d.spec.vcc, d.spec.gnd) ?? 0;
    return [Math.round(vd * 1000) / 1000, d.mcp.code, d.mcp.pd];
  }
  /** แอมป์ขาออก MCP4725: ความต้านทานขาออก ≈ 1 Ω (typ) · กระแสลัดวงจร 15 mA (typ, VDD 5 V) */
  static readonly MCP_ROUT = 1;
  static readonly MCP_ISC = 15e-3;

  /** ตัวต้านทานดึงลงของขาที่กำลังต่ำ (เพิ่มในวงจรที่คำนวณ) */
  elements(boardGnd: number): NetlistElement[] {
    const out: NetlistElement[] = [];
    for (const d of this.devs.values()) {
      if (this.tofInt(d, boardGnd)) out.push({ type: 'R', id: `${d.spec.id}#gpio1`, role: 'module', a: d.spec.int!, b: d.spec.gnd, R: I2cHub.RON });
      if (this.ppgInt(d, boardGnd)) out.push({ type: 'R', id: `${d.spec.id}#inton`, role: 'module', a: d.spec.int!, b: d.spec.gnd, R: I2cHub.RON });
      if (d.mux) {
        const sp = d.spec, ron = I2cHub.muxRon(this.v(sp.vcc, sp.gnd) ?? 0);
        for (const [x, y] of this.muxOpen(d, boardGnd)) {
          const k = sp.ch!.findIndex((p) => p[0] === x && p[1] === y);
          out.push({ type: 'R', id: `${sp.id}#sw${k}d`, role: 'module', a: sp.sda, b: x, R: ron }, { type: 'R', id: `${sp.id}#sw${k}c`, role: 'module', a: sp.scl, b: y, R: ron });
        }
      }
      if (d.pcf) {
        const o = this.pcfOutputs(d, boardGnd), sp = d.spec;
        (sp.pio ?? []).forEach((n, k) => {
          if (n < 0) return;
          if (o[k] === 'L') out.push({ type: 'R', id: `${sp.id}#p${k}l`, role: 'module', a: n, b: sp.gnd, R: I2cHub.PCF_RSNK });
          else if (o[k] === 'S') out.push({ type: 'R', id: `${sp.id}#p${k}s`, role: 'module', a: n, b: sp.vcc, R: I2cHub.PCF_RWEAK });
        });
        if (o[8] === 'L' && sp.int !== undefined && sp.int >= 0) out.push({ type: 'R', id: `${sp.id}#int`, role: 'module', a: sp.int, b: sp.gnd, R: I2cHub.PCF_RINT });
      }
      if (d.gpx) {
        const o = this.gpxOutputs(d, boardGnd), sp = d.spec;
        const nets = [...(sp.gpa ?? []), ...(sp.gpb ?? []), sp.inta ?? -1, sp.intb ?? -1];
        nets.forEach((n, k) => {
          if (n < 0) return;
          const c = o[k], intPin = k >= 16;
          if (c === 'H') out.push({ type: 'R', id: `${sp.id}#g${k}h`, role: 'module', a: n, b: sp.vcc, R: I2cHub.GPX_RSRC });
          else if (c === 'L') out.push({ type: 'R', id: `${sp.id}#g${k}l`, role: 'module', a: n, b: sp.gnd, R: intPin ? I2cHub.GPX_RINT : I2cHub.GPX_RSNK });
          else if (c === 'P') out.push({ type: 'R', id: `${sp.id}#g${k}p`, role: 'module', a: n, b: sp.vcc, R: I2cHub.GPX_PU });
        });
      }
      if (d.mcp) {
        const o = this.mcpOut(d, boardGnd), sp = d.spec;
        if (o && o[2] === 0) out.push({ type: 'SUPPLY', id: `${sp.id}#dac`, p: sp.vout!, n: sp.gnd, V: (o[0] * o[1]) / 4096, Rint: I2cHub.MCP_ROUT, Ilim: I2cHub.MCP_ISC });
        else if (o) out.push({ type: 'R', id: `${sp.id}#pd`, role: 'module', a: sp.vout!, b: sp.gnd, R: MCP_PD_R[o[2]] });
      }
      if (d.pca && d.spec.pwm) {
        const o = this.pcaOutputs(d, boardGnd), sp = d.spec, pw = d.spec.pwm;
        for (let c = 0; c < 16; c++) {
          if (o[c] === 'H') out.push({ type: 'R', id: `${sp.id}#o${c}h`, role: 'module', a: pw[c], b: sp.vcc, R: I2cHub.PCA_RSRC });
          else if (o[c] === 'L') out.push({ type: 'R', id: `${sp.id}#o${c}l`, role: 'module', a: pw[c], b: sp.gnd, R: I2cHub.PCA_RSNK });
        }
      }
      if (d.ads && d.spec.alrt !== undefined && d.spec.alrt >= 0 && this.powered(d, boardGnd) && d.ads.pinLow()) out.push({ type: 'R', id: `${d.spec.id}#alrton`, role: 'module', a: d.spec.alrt, b: d.spec.gnd, R: I2cHub.RON });
      if (d.i3221) for (const [net, low, k] of this.alerts3221(d, boardGnd)) if (low) out.push({ type: 'R', id: `${d.spec.id}#${k}on`, role: 'module', a: net, b: d.spec.gnd, R: I2cHub.RON });
      if (d.r1307 && this.sqw1307(d, boardGnd)) out.push({ type: 'R', id: `${d.spec.id}#sqwon`, role: 'module', a: d.spec.sqw!, b: d.spec.gnd, R: I2cHub.RON });
      if (!d.rtc) continue;
      const p = this.rtcPins(d, boardGnd);
      if (p.sqw) out.push({ type: 'R', id: `${d.spec.id}#sqwon`, role: 'module', a: d.spec.sqw!, b: d.spec.gnd, R: I2cHub.RON });
      if (p.k32) out.push({ type: 'R', id: `${d.spec.id}#k32on`, role: 'module', a: d.spec.k32!, b: d.spec.gnd, R: I2cHub.RON });
    }
    return out;
  }

  /** สถานะขาออกทั้งหมด (คีย์แคชคำตอบวงจร) */
  pinKey(boardGnd: number): string {
    let k = '';
    for (const d of this.devs.values()) {
      if (d.rtc) { const p = this.rtcPins(d, boardGnd); k += (p.sqw ? 'Q' : 'q') + (p.k32 ? 'K' : 'k'); }
      if (d.r1307) k += this.sqw1307(d, boardGnd) ? 'S' : 's';
      if (d.i3221) for (const [, low] of this.alerts3221(d, boardGnd)) k += low ? 'A' : 'a';
      if (d.ads) k += this.powered(d, boardGnd) && d.ads.pinLow() ? 'R' : 'r';
      if (d.pca) k += this.pcaOutputs(d, boardGnd);
      if (d.mcp) { const o = this.mcpOut(d, boardGnd); k += o ? `D${o.join(':')}` : 'd'; }
      if (d.gpx) k += this.gpxOutputs(d, boardGnd);
      if (d.pcf) k += this.pcfOutputs(d, boardGnd);
      if (d.mux) k += `X${this.muxOpen(d, boardGnd).length ? d.mux.reg : 0}:${I2cHub.muxRon(this.v(d.spec.vcc, d.spec.gnd) ?? 0)}`;
      if (d.ppg) k += this.ppgInt(d, boardGnd) ? 'I' : 'i';
      if (d.tof) k += this.tofInt(d, boardGnd) ? 'G' : 'g';
    }
    return k;
  }

  /** ระดับที่อุปกรณ์ขับให้เน็ต (ขา INT ของชิปทัช) — null = อุปกรณ์ไม่ได้ขับเน็ตนี้ */
  driven(net: number, boardGnd: number): boolean | null {
    if (net < 0) return null;
    for (const d of this.devs.values()) {
      if (d.spec.int !== net) continue;
      if (d.mpu) { if (!this.powered(d, boardGnd)) return false; return d.mpu.intLevel(); }
      if (!d.tp) continue;
      if (!this.powered(d, boardGnd)) return false;
      if (d.inReset) return true;
      return !d.tp.intLow(this.now());
    }
    return null;
  }

  hasDriven(net: number): boolean { for (const d of this.devs.values()) if ((d.tp || d.mpu) && d.spec.int === net && net >= 0) return true; return false; }

  /** เวลา (s) ของเหตุการณ์ถัดไปที่ต้องหยุด CPU (ขอบ INT, การสัมผัสที่ตั้งเวลาไว้) */
  nextEvent(): number {
    const t = this.now();
    let n = Infinity;
    for (const d of this.devs.values()) {
      if (d.tp) n = Math.min(n, d.tp.nextEvent(t));
      if (d.mpu && d.spec.int !== undefined && d.spec.int >= 0 && this.netUsed(d.spec.int)) n = Math.min(n, d.mpu.nextEvent());
      if (d.tof && d.spec.int !== undefined && d.spec.int >= 0 && this.netUsed(d.spec.int)) n = Math.min(n, d.tof.nextEdge());
      if (d.ppg && d.spec.int !== undefined && d.spec.int >= 0 && this.netUsed(d.spec.int)) n = Math.min(n, d.ppg.nextEdge());
      if (d.pca) { const pp = d.spec.pwmPin; n = Math.min(n, d.pca.nextEvent((c) => !!pp && pp[c] >= 0 && this.netUsed(pp[c]))); }
      if (d.ads) n = Math.min(n, d.ads.nextEvent(d.spec.alrt !== undefined && d.spec.alrt >= 0 && this.netUsed(d.spec.alrt)));
      if (d.i3221) { const sp = d.spec; n = Math.min(n, d.i3221.nextEvent([sp.crit, sp.warn, sp.pv].some((x) => x !== undefined && x >= 0 && this.netUsed(x)))); }
      if (d.r1307) n = Math.min(n, d.r1307.nextEdge(d.spec.sqw !== undefined && d.spec.sqw >= 0 && this.netUsed(d.spec.sqw)));
      if (d.rtc) n = Math.min(n, d.rtc.nextEdge(d.spec.sqw !== undefined && d.spec.sqw >= 0 && this.netUsed(d.spec.sqw), d.spec.k32 !== undefined && d.spec.k32 >= 0 && this.netUsed(d.spec.k32)));
    }
    return n;
  }

  powered(d: Dev, boardGnd: number): boolean {
    const vcc = this.v(d.spec.vcc, d.spec.gnd);
    if (vcc === null || vcc < d.spec.vMin || vcc > d.spec.vMax + 0.5) return false;
    const g = this.v(d.spec.gnd, boardGnd);
    return g !== null && Math.abs(g) < 0.4;
  }

  /** TCA9548A: ช่องที่เปิดและส่งผ่านได้อยู่ (มีไฟ ไม่รีเซ็ต) */
  private muxOpen(d: Dev, boardGnd: number): Array<[number, number]> {
    if (!d.mux || !d.spec.ch || d.inReset || !this.powered(d, boardGnd)) return [];
    return d.spec.ch.filter((_, k) => (d.mux!.reg >> k) & 1);
  }
  /** คู่สายทั้งหมดที่ถึงได้จากคู่สายนี้ผ่านสวิตช์ I²C ที่เปิดอยู่ (ต่อซ้อนหลายชั้นได้) */
  reach(sda: number, scl: number, boardGnd: number): Set<string> {
    const seen = new Set([`${sda}/${scl}`]), q: Array<[number, number]> = [[sda, scl]];
    while (q.length) {
      const [a, c] = q.pop()!;
      for (const d of this.devs.values()) {
        if (!d.mux || d.spec.sda !== a || d.spec.scl !== c) continue;
        for (const [x, y] of this.muxOpen(d, boardGnd)) { const k = `${x}/${y}`; if (!seen.has(k)) { seen.add(k); q.push([x, y]); } }
      }
    }
    return seen;
  }
  /** เน็ตที่ต่อถึงกันผ่านสวิตช์ I²C ที่เปิดอยู่ (รวมตัวเอง) */
  private linkedNets(net: number, boardGnd: number): Set<number> {
    const s = new Set([net]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const d of this.devs.values()) {
        if (!d.mux) continue;
        for (const [x, y] of this.muxOpen(d, boardGnd)) for (const [u, w] of [[d.spec.sda, x], [d.spec.scl, y]]) {
          if (s.has(u) && !s.has(w)) { s.add(w); grew = true; } else if (s.has(w) && !s.has(u)) { s.add(u); grew = true; }
        }
      }
    }
    return s;
  }
  /** ความต้านทานสวิตช์ผ่าน (ตาราง 5.5 ค่ากลางของแต่ละช่วง VCC: 10/12/15/25 Ω) */
  static muxRon(vcc: number) { return vcc >= 4.5 ? 10 : vcc >= 3 ? 12 : vcc >= 2.3 ? 15 : 25; }

  /** เปิดธุรกรรมกับอุปกรณ์ที่ต่อกับสายคู่นี้และตอบที่อยู่นี้ */
  open(addr: number, read: boolean, sda: number, scl: number, boardGnd: number, via: 'hw' | 'soft'): Txn {
    const hit: Array<{ d: Dev; t: I2cTarget }> = [];
    const r = this.reach(sda, scl, boardGnd);
    for (const d of this.devs.values()) {
      if (!r.has(`${d.spec.sda}/${d.spec.scl}`) || !this.powered(d, boardGnd)) continue;
      for (const x of d.targets) if (x.addr() === addr && (x.t.ackAddr?.(read) ?? true)) hit.push({ d, t: x.t });
    }
    for (const h of hit) { h.d.acks++; h.d.lastConflict = hit.length > 1; if (hit.length > 1) h.d.conflicts++; }
    const bytes: number[] = [];
    const txn = new Txn(hit.map((h) => h.t), read, bytes);
    const tag = `${via === 'soft' ? 'S' : ''}${read ? 'R' : 'W'} 0x${addr.toString(16).padStart(2, '0')}`;
    const origClose = txn.close.bind(txn);
    txn.close = () => {
      origClose();
      const hex = bytes.slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join(' ') + (bytes.length > 12 ? ` …(${bytes.length})` : '');
      this.push(`${tag} ${txn.ack ? (hit.length > 1 ? 'ACK×' + hit.length + ' (ที่อยู่ซ้ำ)' : 'ACK') : 'NACK'}${bytes.length ? ' [' + hex + ']' : ''}`);
    };
    return txn;
  }

  private push(line: string) {
    // สแกนบัส (NACK ต่อเนื่องหลายที่อยู่) ย่อเป็นบรรทัดเดียว
    const last = this.log[this.log.length - 1];
    const m = /^(S?W) 0x([0-9a-f]{2}) NACK$/.exec(line), lm = last && /^(S?W) 0x([0-9a-f]{2})(?:–0x([0-9a-f]{2}))? NACK$/.exec(last);
    if (m && lm && m[1] === lm[1]) { this.log[this.log.length - 1] = `${lm[1]} 0x${lm[2]}–0x${m[2]} NACK`; return; }
    this.log.push(line);
    if (this.log.length > 200) this.log.splice(0, this.log.length - 200);
  }

  takeLog(): string[] { const l = this.log; this.log = []; return l; }

  /* ---------- soft I²C ---------- */

  /** คู่สาย SDA/SCL ที่มีอุปกรณ์ต่ออยู่ */
  busPairs(): Array<[number, number]> {
    const m = new Map<string, [number, number]>();
    for (const d of this.devs.values()) if (d.spec.sda >= 0 && d.spec.scl >= 0) m.set(`${d.spec.sda}/${d.spec.scl}`, [d.spec.sda, d.spec.scl]);
    return [...m.values()];
  }

  /** อัปเดตตัวถอดรหัสระดับขา: low(net) = มีขา MCU ดึงสายนี้ลง */
  pinLevels(low: (net: number) => boolean, boardGnd: () => number) {
    for (const [sda, scl] of this.busPairs()) {
      const k = `${sda}/${scl}`;
      let b = this.soft.get(k);
      if (!b) { b = new SoftBus(sda, scl, this, boardGnd); this.soft.set(k, b); }
      b.update(!low(scl), !low(sda));
    }
  }

  /** อุปกรณ์กำลังดึงเน็ตนี้ลง (ACK/บิตข้อมูล 0) */
  pulledLow(net: number): boolean {
    for (const b of this.soft.values()) if (b.drive && b.sda === net) return true;
    return false;
  }

  /** สาย I²C สูงได้ไหม: มีโมดูลที่มีไฟเลี้ยงต่ออยู่ (ตัวต้านทานดึงขึ้นบนโมดูลไปยัง VCC ของโมดูล) */
  lineHasPullUp(net: number, boardGnd: number): boolean {
    const nets = this.linkedNets(net, boardGnd);
    for (const d of this.devs.values()) if ((nets.has(d.spec.sda) || nets.has(d.spec.scl)) && this.powered(d, boardGnd)) return true;
    return false;
  }

  hasBusOn(net: number): boolean {
    for (const d of this.devs.values()) if (d.spec.sda === net || d.spec.scl === net) return true;
    return false;
  }

  /* ---------- ส่งออก ---------- */

  snapshot(boardGnd: number): Record<string, I2cDevState> {
    const out: Record<string, I2cDevState> = {};
    for (const [id, d] of this.devs) {
      const st: I2cDevState = { dev: d.spec.dev, powered: this.powered(d, boardGnd), acks: d.acks, addr: d.targets[0].addr(), conflicts: d.lastConflict ? 1 : 0, conflictsTotal: d.conflicts };
      if (d.oled) {
        d.oled.advanceScroll();
        const s = d.oled.s;
        let bin = '';
        for (let i = 0; i < s.ram.length; i++) bin += String.fromCharCode(s.ram[i]);
        Object.assign(st, { ram: btoa(bin), on: s.on, pump: s.pump, contrast: s.contrast, invert: s.invert, allOn: s.allOn, segRemap: s.segRemap, comRev: s.comRev, startLine: s.startLine, offset: s.offset, mux: s.mux, vTop: s.vTop, vRows: s.vRows, vScroll: s.vScroll, scrolling: d.oled.scrolling, dataBytes: d.oled.dataBytes });
        // จอดับเมื่อไม่มีไฟเลี้ยง (GDDRAM หายเมื่อไฟดับ)
        if (!st.powered) { st.on = false; }
      }
      if (d.rtc) Object.assign(st, { clock: d.rtc.clock(), timeReads: d.rtc.timeReads, tempReads: d.rtc.tempReads, timeWrites: d.rtc.timeWrites, rtcFlags: d.rtc.flags, rtcControl: d.rtc.control, sqwLow: this.rtcPins(d, boardGnd).sqw, alarms1: d.rtc.alarms1, alarms2: d.rtc.alarms2 });
      if (d.ads) { const a = d.ads; st.sens = { config: a.config, conv: (a.regs[0] << 16) >> 16, volts: a.volts16(), fsr: a.fsr(), rate: a.rate(), busy: a.busy ? 1 : 0, conversions: a.conversions, alrt: a.pinLow() ? 1 : 0, lo: (a.regs[2] << 16) >> 16, hi: (a.regs[3] << 16) >> 16, reads: a.reads, addr: d.targets[0].addr() }; }
      if (d.mux) st.sens = { reg: d.mux.reg, writes: d.mux.writes, reads: d.mux.reads, reset: d.inReset ? 1 : 0, addr: d.targets[0].addr() };
      if (d.pcf) {
        const c = d.pcf;
        st.sens = { latch: c.latch, pins: this.pcfPins(d), int: this.powered(d, boardGnd) && c.intActive() ? 1 : 0, writes: c.writes, reads: c.reads, ignored: c.ignored, addr: d.targets[0].addr() };
      }
      if (d.gpx) {
        const g = d.gpx, pa = this.gpxPins(d, 0), pb = this.gpxPins(d, 1);
        st.sens = { iocon: g.iocon, iodirA: g.reg(0, 'IODIR'), iodirB: g.reg(1, 'IODIR'), olatA: g.reg(0, 'OLAT'), olatB: g.reg(1, 'OLAT'), gppuA: g.reg(0, 'GPPU'), gppuB: g.reg(1, 'GPPU'),
          pinsA: pa, pinsB: pb, gpintenA: g.reg(0, 'GPINTEN'), gpintenB: g.reg(1, 'GPINTEN'), intfA: g.reg(0, 'INTF'), intfB: g.reg(1, 'INTF'), intcapA: g.reg(0, 'INTCAP'), intcapB: g.reg(1, 'INTCAP'),
          ints: g.ints, writes: g.writes, reads: g.reads, reset: d.inReset ? 1 : 0, addr: d.targets[0].addr(), in7: (g.dirWritten[0] && g.reg(0, 'IODIR') & 0x80 ? 1 : 0) | (g.dirWritten[1] && g.reg(1, 'IODIR') & 0x80 ? 2 : 0) };
      }
      if (d.mcp) {
        const m = d.mcp; m.poll();
        const vd = this.v(d.spec.vcc, d.spec.gnd) ?? 0;
        st.sens = { code: m.code, pd: m.pd, ee: m.ee, eePd: m.eePd, busy: m.busy ? 1 : 0, writes: m.writes, eeWrites: m.eeWrites, reads: m.reads, ignored: m.ignored, resets: m.resets, addr: d.targets[0].addr(), vset: (vd * m.code) / 4096 };
      }
      if (d.pca) {
        const c = d.pca, sp = d.spec, oe = this.pcaOe(d), o = this.pcaOutputs(d, boardGnd);
        st.sens = { mode1: c.mode1, mode2: c.mode2, prescale: c.prescale, freq: c.freq(), running: c.running() ? 1 : 0, oe: oe ? 1 : 0, writes: c.writes, reads: c.reads, restarts: c.restarts, resets: c.resets, allcall: c.allCall(), addr: sp.addr };
        for (let k = 0; k < 16; k++) { st.sens[`d${k}`] = c.duty(k); st.sens[`on${k}`] = c.on(k); st.sens[`off${k}`] = c.off(k); st.sens[`f${k}`] = c.fullOn(k) ? 1 : c.fullOff(k) ? 2 : 0; st.sens[`o${k}`] = 'HLZ'.indexOf(o[k] ?? 'Z'); }
      }
      if (d.i3221) { const i = d.i3221; st.sens = { config: i.config, mask: i.regs[0x0f], cycles: i.cycles, conv: i.conversions, crit: i.critPin ? 1 : 0, warn: i.warnPin ? 1 : 0, pv: i.pvValid ? 1 : 0, sh1: i.shuntV(0), sh2: i.shuntV(1), sh3: i.shuntV(2), bus1: i.busV(0), bus2: i.busV(1), bus3: i.busV(2), reads: i.reads }; }
      if (d.r1307) { const r = d.r1307; Object.assign(st, { clock: r.clock(), timeReads: r.timeReads, timeWrites: r.timeWrites, rtcControl: r.control, sqwLow: this.sqw1307(d, boardGnd) }); st.sens = { ch: r.halted ? 1 : 0, running: r.running ? 1 : 0, battery: r.onBattery ? 1 : 0, access: r.access ? 1 : 0, nacks: r.nacks, lost: r.lostPower, ramWrites: r.ramWrites, ramReads: r.ramReads, h12: r.mode12 ? 1 : 0, eeprom: d.ee1307?.ok ? 1 : 0 }; }
      if (d.aht) st.sens = { meas: d.aht.measurements, reads: d.aht.reads, cal: d.aht.cal ? 1 : 0 };
      if (d.sht) st.sens = { meas: d.sht.measurements, reads: d.sht.reads, nacks: d.sht.nacks, heater: d.sht.heater ? 1 : 0 };
      if (d.adx) { const r = d.adx.raw(); st.sens = { measuring: d.adx.measuring ? 1 : 0, reads: d.adx.reads, x: r[0], y: r[1], z: r[2], fmt: d.adx.regs[0x31] }; }
      if (d.qmc) { const r = d.qmc.raw().xyz; st.sens = { cont: d.qmc.continuous ? 1 : 0, reads: d.qmc.reads, x: r[0], y: r[1], z: r[2], ctrl: d.qmc.regs[9] }; }
      if (d.tcs) { const c = d.tcs.counts(); st.sens = { on: d.tcs.on ? 1 : 0, reads: d.tcs.reads, c: c[0], r: c[1], g: c[2], b: c[3], atime: d.tcs.regs[1], gain: d.tcs.regs[0x0f] & 3 }; }
      if (d.bmp?.chip === 'bme280') st.sens = { osH: d.bmp.regs[0xf2] & 7 };
      if (d.tof) { const q = d.tof; q.poll(); st.sens = { booted: q.booted ? 1 : 0, standby: q.standby ? 1 : 0, addr: q.addr, fresh: q.regs[0x016], scaling: q.scaling, ranges: q.ranges, als: q.alsReads, errors: q.errors, range: q.lastRange, status: q.lastStatus, alsCount: q.lastAls, alsGain: ALS_GAIN_OF(q.regs[0x03f]), cont: q.rangeContinuous ? 1 : 0, maxConv: q.regs[0x01c] & 0x3f, gpio1: this.tofInt(d, boardGnd) ? 1 : 0, boots: q.boots }; }
      if (d.ppg) { const q = d.ppg; q.poll(); st.sens = { mode: q.mode, shdn: q.shdn ? 1 : 0, sr: q.sr, ave: q.ave, pw: q.pw, range: q.range, slots: q.slots().length, redmA: q.regs[0x0c] * 0.2, irmA: q.regs[0x0d] * 0.2, samples: q.samples, lost: q.lost, reads: q.reads, fifoBytes: q.fifoBytes, red: q.lastRed, ir: q.lastIr, tempReads: q.tempReads, badCombo: q.badCombo() ? 1 : 0, resets: q.resets, int: this.ppgInt(d, boardGnd) ? 1 : 0 }; }
      if (d.lcd) Object.assign(st, { lcd: charLcdView(d.lcd), lcdWrites: d.lcd.writes, lcdChars: d.lcd.chars, lcdDropped: d.lcd.dropped, lcdReads: d.lcd.reads });
      if (d.bmp) Object.assign(st, { bmpMode: d.bmp.mode, measurements: d.bmp.measurements, dataReads: d.bmp.dataReads });
      if (d.bh) Object.assign(st, { bhOn: d.bh.on, bhMode: d.bh.mode, bhValue: d.bh.value, bhReads: d.bh.reads });
      if (d.ina) Object.assign(st, { inaRegs: [...d.ina.regs], inaReads: d.ina.reads });
      if (d.lsm) Object.assign(st, { aEn: d.lsm.aOn, gEn: d.lsm.gOn, autoInc: d.lsm.autoInc, dataReads: d.lsm.dataReads, motion: d.lsm.motion });
      if (d.qmi) Object.assign(st, { aEn: d.qmi.aEn, gEn: d.qmi.gEn, autoInc: d.qmi.autoInc, bigEndian: d.qmi.bigEndian, steps: d.qmi.steps(), dataReads: d.qmi.dataReads, motion: d.qmi.motion });
      if (d.tp) Object.assign(st, { addr: 0x15, inReset: !!d.inReset, down: d.tp.down, x: d.tp.x, y: d.tp.y, gesture: d.tp.gesture, gestures: d.tp.gestures, touches: d.tp.touches, touchReads: d.tp.reads, irqCtl: d.tp.irqCtl, gestureLog: [...d.tp.gestureLog] });
      if (d.mpu) { d.mpu.poll(); Object.assign(st, { asleep: d.mpu.asleep, steps: d.mpu.motion === 'walk' ? trueSteps(this.now() - d.mpu.motionStart, d.mpu.spm) : 0, dataReads: d.mpu.dataReads, motion: d.mpu.motion, fifoCount: d.mpu.fifo.length, mpuSamples: d.mpu.samples, mpuOverflows: d.mpu.overflows, sampleRate: d.mpu.sampleRate() }); }
      out[id] = st;
    }
    return out;
  }

  /** ไฟเลี้ยงหายระหว่างจำลอง → อุปกรณ์รีเซ็ต (GDDRAM/รีจิสเตอร์หาย; DS3231 มีแบตสำรองบนโมดูล — เวลาเดินต่อ) */
  powerCheck(boardGnd: number) {
    for (const d of this.devs.values()) {
      const p = this.powered(d, boardGnd);
      const was = (d as Dev & { wasPowered?: boolean }).wasPowered;
      if (was && !p) {
        if (d.oled) { const o = new Ssd1306(this.now); d.oled.s = o.s; d.oled.scrolling = false; }
        if (d.mpu) d.mpu.reset();
        if (d.qmi) d.qmi.reset();
        if (d.lsm) d.lsm.reset();
        if (d.lcd) d.lcd.reset();
        if (d.bmp) d.bmp.reset();
        if (d.bh) d.bh.reset();
        if (d.ina) d.ina.reset();
        if (d.i3221) d.i3221.reset();
        if (d.ads) d.ads.reset();
        if (d.pca) d.pca.reset();
        if (d.gpx) d.gpx.reset();
        if (d.pcf) d.pcf.reset();
        if (d.mux) d.mux.reset();
        if (d.tp) d.tp.reset();
        if (d.ppg) d.ppg.reset();
      }
      if (d.rtc && was !== undefined) d.rtc.setPowered(p);
      this.supply1307(d);
      if (d.lcd && was === false && p) d.lcd.powerUp();
      if (d.mcp && was === false && p) d.mcp.por(); // จ่ายไฟใหม่: โหลด EEPROM เข้า DAC
      (d as Dev & { wasPowered?: boolean }).wasPowered = p;
    }
  }
}

export { oledPixels };

/** พิกเซลที่ตามองเห็นจากสถานะจอที่ส่งออก */
export function screenPixels(s: I2cDevState): Uint8Array | null {
  if (!s.ram) return null;
  const ram = Uint8Array.from(atob(s.ram), (c) => c.charCodeAt(0));
  return oledPixels({ ram, on: !!s.on, pump: !!s.pump, invert: !!s.invert, allOn: !!s.allOn, segRemap: !!s.segRemap, comRev: !!s.comRev, startLine: s.startLine ?? 0, offset: s.offset ?? 0, mux: s.mux ?? 63, vTop: s.vTop ?? 0, vRows: s.vRows ?? 64, vScroll: s.vScroll ?? 0 });
}

/**
 * ข้อความที่อ่านได้บนจอ OLED (ฟอนต์ 8×8 ของ framebuf) จากหน่วยความจำจอที่จำลอง — ใช้ทั้งแผงผลและตัวตรวจแลป
 * จอที่กลับสี (0xA7) ยังอ่านข้อความเดิมได้ (ตัวอักษรดำบนพื้นสว่าง) จึงอ่านจากพิกเซลก่อนกลับสี
 */
export function screenText(s: I2cDevState | undefined): string[] {
  const px = s ? screenPixels({ ...s, invert: false }) : null;
  return px ? oledText(px).map((l) => l.text) : [];
}
