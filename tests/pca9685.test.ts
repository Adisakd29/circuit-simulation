import { describe, expect, it, afterAll } from 'vitest';
import hex from './fixtures/uno/pca9685.hex?raw';
import src from './fixtures/uno/pca9685.ino?raw';
import { Pca9685, PcaSwReset, PCA_WAKE } from '../src/mcu/pca9685';
import { SimEngine } from '../src/sim/engine';
import { buildNetlist } from '../src/sim/netlist';
import { analyze } from '../src/instruments/measure';
import { setPartParams } from '../src/editor/ops';
import { catalogEntry, internalLinks, pinDefs } from '../src/model/catalog';
import { validateCircuit } from '../src/model/schema';
import { parseProject, serializeProject } from '../src/storage/storage';
import { emptyWork } from '../src/model/types';
import { SUPPORT } from '../src/model/support';
import { setEsp32LinkFactory } from '../src/mcu/esp32-emu';
import { esp32PathsFromEnv, openEsp32Link } from '../server/esp32/link.mjs';
import { P, onTable, type Builder } from './helpers';
import { espPcaRig, picoPcaRig, unoPcaRig } from './pca9685-rig';
import { runEsp } from './esp32i2c-rig';

/**
 * อุปกรณ์ชุด 8 (รอบ 100): PCA9685 — PWM 16 ช่อง 12 บิต
 * 1) ระดับรีจิสเตอร์ตามดาต้าชีต NXP PCA9685 Rev. 4 (คลาสโดยตรง)
 * 2) วงจรโมดูล (ขาออก totem pole + 220 Ω, OE ดึงลง, ราง V+/GND หัวเซอร์โว) · ที่อยู่ตามจัมเปอร์ · คำเตือน
 * 3) โค้ด: Adafruit PWM Servo Driver Library 3.0.3 ต้นฉบับบน Uno (ขับเซอร์โวและ LED) · MicroPython บน Pico และ ESP32 (QEMU — ข้ามเมื่อไม่ได้ตั้งค่า)
 */
const paths = esp32PathsFromEnv();
if (paths) setEsp32LinkFactory(() => openEsp32Link(paths));
afterAll(() => setEsp32LinkFactory(null));

let T = 0;
const now = () => T;
const dev = () => { T = 0; return new Pca9685(now); };
function wr(d: Pca9685, r: number, ...v: number[]) { d.begin(false); const acks = [d.write(r), ...v.map((b) => d.write(b))]; d.end(); return acks; }
function rd(d: Pca9685, r: number, n = 1) { d.begin(false); d.write(r); d.end(); d.begin(true); const b = Array.from({ length: n }, () => d.read()); d.end(); return b; }
const TICK = (p: number) => (p + 1) / 25e6;
/** ตื่น + AI + ตั้ง PRE_SCALE */
function awake(d: Pca9685, pre = 0x1e) { wr(d, 0x00, 0x30); wr(d, 0xfe, pre); wr(d, 0x00, 0x20); T += PCA_WAKE; }

describe('PCA9685: ระดับรีจิสเตอร์', () => {
  it('ค่าเริ่มต้น (ตาราง 4): MODE1 11h MODE2 04h SUBADR E2/E4/E8 ALLCALL E0 · LEDn_OFF_H = 10h (ปิดเต็ม) · PRE_SCALE 1Eh · AI = 0 ตัวชี้ไม่เพิ่ม · AI = 1: 45h → 00h, FEh → 00h · ALL_LED อ่านได้ 0 · บิตสงวนอ่าน 0', () => {
    const d = dev();
    expect([0, 1, 2, 3, 4, 5].map((r) => rd(d, r)[0])).toEqual([0x11, 0x04, 0xe2, 0xe4, 0xe8, 0xe0]);
    expect(rd(d, 0x06, 4)).toEqual([0, 0, 0, 0]); // AI = 0: อ่านซ้ำตัวเดิม
    for (let c = 0; c < 16; c++) expect(rd(d, 0x09 + 4 * c)[0]).toBe(0x10);
    expect(rd(d, 0xfe)[0]).toBe(0x1e);
    wr(d, 0x00, 0x31); // AI + SLEEP + ALLCALL
    expect(rd(d, 0x44, 4)).toEqual([0, 0x10, 0x31, 0x04]);
    expect(rd(d, 0xfc, 4)).toEqual([0, 0, 0x1e, 0x31]);
    wr(d, 0x07, 0xff); expect(rd(d, 0x07)[0]).toBe(0x1f);
    wr(d, 0x01, 0xff); expect(rd(d, 0x01)[0]).toBe(0x1f);
  });

  it('ที่อยู่สงวน 46h–F9h ไม่ตอบ ACK และไบต์ที่ตามมาไม่ถูกเก็บ · TestMode FFh รับแต่ไม่มีผล', () => {
    const d = dev();
    wr(d, 0x00, 0x21);
    expect(wr(d, 0x50, 0x12, 0x34)).toEqual([false, false, false]);
    expect(rd(d, 0x00)[0]).toBe(0x21);
    expect(wr(d, 0xff, 0x55)).toEqual([true, true]);
  });

  it('PRE_SCALE เขียนได้เฉพาะตอน SLEEP ต่ำสุด 3 · ความถี่ = 25 MHz / (4096 × (PRE + 1)) · ออกจาก SLEEP รอออสซิลเลเตอร์ 500 µs · เข้า SLEEP ขณะทำงาน → RESTART = 1 · เขียน RESTART = 1 ล้างบิตและเริ่มตัวนับใหม่', () => {
    const d = dev();
    wr(d, 0xfe, 0x01); expect(d.prescale).toBe(3);
    wr(d, 0xfe, 121); expect(d.freq()).toBeCloseTo(50.0288, 3);
    wr(d, 0x00, 0x20);
    wr(d, 0xfe, 0x40); expect(d.prescale).toBe(121); // ตื่นอยู่ — ไม่รับ
    expect(d.running()).toBe(false);
    T += PCA_WAKE - 1e-6; expect(d.running()).toBe(false);
    T += 2e-6; expect(d.running()).toBe(true);
    expect(rd(d, 0)[0]).toBe(0x20);
    wr(d, 0x00, 0x30); expect(rd(d, 0)[0]).toBe(0xb0); // RESTART ตั้งเอง
    wr(d, 0x00, 0x20); expect(rd(d, 0)[0]).toBe(0xa0); // ตื่น ยังค้าง RESTART
    T += PCA_WAKE;
    wr(d, 0x00, 0xa0); expect(rd(d, 0)[0]).toBe(0x20); expect(d.restarts).toBe(1);
    wr(d, 0x00, 0x60); expect(rd(d, 0)[0]).toBe(0x60); // EXTCLK
    wr(d, 0x00, 0x20); expect(rd(d, 0)[0] & 0x40).toBe(0x40); // ติดค้าง
    expect(d.running()).toBe(false); // ไม่มีสัญญาณที่ขา EXTCLK
  });

  it('PWM: ขึ้นที่ค่า ON ลงที่ OFF · ON > OFF ลงในเฟรมถัดไป · ON = OFF ต่ำ · เปิดเต็ม/ปิดเต็ม (ปิดเต็มก่อน) · เวลาขอบถัดไปตรงขั้นตัวนับ', () => {
    const d = dev(); awake(d, 121);
    const t0 = T, tk = TICK(121);
    wr(d, 0x06, 0x99, 0x01, 0xcc, 0x04); // ON 409, OFF 1228 (ตัวอย่างในดาต้าชีต: หน่วง 10 % ทำงาน 20 %)
    expect(d.duty(0)).toBeCloseTo(819 / 4096, 9);
    const at = (k: number) => { T = t0 + k * tk; return d.pwm(0); };
    expect([at(408.5), at(409), at(1227.5), at(1228), at(4096 + 409)]).toEqual([false, true, true, false, true]);
    T = t0 + 100 * tk;
    expect(d.nextEvent(() => true)).toBeCloseTo(t0 + 409 * tk, 12);
    T = t0 + 409 * tk;
    expect(d.nextEvent(() => true)).toBeCloseTo(t0 + 1228 * tk, 12);
    expect(d.nextEvent(() => false)).toBe(Infinity);
    wr(d, 0x0a, 0x00, 0x08, 0x00, 0x04); // ช่อง 1: ON 2048 OFF 1024
    T = t0 + 1023 * tk; expect(d.pwm(1)).toBe(true);
    T = t0 + 1024 * tk; expect(d.pwm(1)).toBe(false);
    T = t0 + 2048 * tk; expect(d.pwm(1)).toBe(true);
    expect(d.duty(1)).toBeCloseTo(0.75, 9);
    wr(d, 0x0e, 0x10, 0x00, 0x10, 0x00); expect(d.pwm(2)).toBe(false); // ON = OFF
    wr(d, 0x12, 0x00, 0x10, 0x00, 0x00); expect(d.pwm(3)).toBe(true); expect(d.duty(3)).toBe(1);
    wr(d, 0x12, 0x00, 0x10, 0x00, 0x10); expect(d.pwm(3)).toBe(false); // ปิดเต็มก่อน
  });

  it('OCH = 0: ค่า LED มีผลเมื่อ STOP · OCH = 1: มีผลทันที · ALL_LED เขียนทุกช่อง', () => {
    const d = dev(); awake(d);
    d.begin(false); d.write(0x09); d.write(0x00);
    expect(d.fullOff(0)).toBe(true); // ยังไม่ STOP
    d.end(); expect(d.fullOff(0)).toBe(false);
    wr(d, 0x01, 0x0c); // OCH = 1
    d.begin(false); d.write(0x0d); d.write(0x00); expect(d.fullOff(1)).toBe(false); d.end();
    wr(d, 0xfa, 0x00, 0x00, 0x00, 0x08); // ทุกช่อง OFF 2048
    for (let c = 0; c < 16; c++) expect(d.off(c)).toBe(2048);
    expect(rd(d, 0xfa, 4)).toEqual([0, 0, 0, 0]);
  });

  it('MODE2/OE: totem pole H/L · INVRT · open-drain (1 = ลอย) · OE สูง → OUTNE 00 ต่ำ / 01 สูง (totem) หรือลอย (open-drain) / 1x ลอย · SLEEP ค้างระดับปลายรอบ', () => {
    const d = dev(); awake(d);
    wr(d, 0x06, 0, 0x10, 0, 0); // ช่อง 0 เปิดเต็ม
    expect([d.output(0, false), d.output(1, false)]).toEqual(['H', 'L']);
    wr(d, 0x01, 0x14); expect([d.output(0, false), d.output(1, false)]).toEqual(['L', 'H']);
    wr(d, 0x01, 0x00); expect([d.output(0, false), d.output(1, false)]).toEqual(['Z', 'L']);
    wr(d, 0x01, 0x10); expect([d.output(0, false), d.output(1, false)]).toEqual(['L', 'Z']);
    const oe = (m2: number) => { wr(d, 0x01, m2); return d.output(0, true); };
    expect([oe(0x04), oe(0x05), oe(0x06), oe(0x00), oe(0x01), oe(0x02)]).toEqual(['L', 'H', 'Z', 'L', 'Z', 'Z']);
    wr(d, 0x01, 0x04);
    wr(d, 0x0a, 0x00, 0x00, 0x00, 0x08); // ช่อง 1: 0–2048 — ที่ปลายรอบ (4095) ต่ำ
    wr(d, 0x0e, 0x00, 0x08, 0x00, 0x00); // ช่อง 2: 2048–(0) — ที่ปลายรอบสูง
    T += 10 * TICK(0x1e);
    wr(d, 0x00, 0x30);
    T += 1;
    expect([d.output(1, false), d.output(2, false)]).toEqual(['L', 'H']);
  });

  it('ที่อยู่: All Call 0x70 (ปิดได้ด้วยบิต ALLCALL) · Sub Call 1–3 เปิดด้วย SUB1–3 · Software reset รับเฉพาะ 06h', () => {
    const d = dev();
    expect([d.allCall(), d.subAddr(1), d.subAddr(2), d.subAddr(3)]).toEqual([0x70, -1, -1, -1]);
    wr(d, 0x00, 0x1e); expect([d.allCall(), d.subAddr(1), d.subAddr(2), d.subAddr(3)]).toEqual([-1, 0x71, 0x72, 0x74]);
    wr(d, 0x02, 0x90); expect(d.subAddr(1)).toBe(0x48);
    const sw = new PcaSwReset(d);
    expect(sw.ackAddr(true)).toBe(false);
    sw.begin(); expect(sw.write(0x05)).toBe(false); sw.end(); expect(rd(d, 0)[0]).toBe(0x1e);
    sw.begin(); expect(sw.write(0x06)).toBe(true); sw.end(); expect(rd(d, 0)[0]).toBe(0x11);
    expect(d.resets).toBe(1);
  });
});

function run(b: Builder, id: string, seconds: number, ev?: (t: number) => Record<string, Record<string, unknown>> | void) {
  let built = buildNetlist(b.doc);
  const e = new SimEngine();
  let con = '';
  const ang: number[] = [];
  let last: ReturnType<SimEngine['handle']> | null = null;
  for (let k = 0; k < Math.round(seconds / 0.1); k++) {
    const t = +((k + 1) * 0.1).toFixed(6);
    const x = ev?.(t);
    if (x) { for (const [pid, prm] of Object.entries(x)) { const r = setPartParams(b.doc, pid, prm); if (!r.ok) throw new Error(r.errors.join()); b.doc = r.doc; } built = buildNetlist(b.doc); }
    last = e.handle({ seq: k + 1, netlist: built.netlist, advance: 0.1, restart: k === 0, watch: [], budgetMs: 1e9 });
    con += last.mcu?.find((m) => m.id === id)?.console ?? '';
    ang.push(analyze(b.doc, built, last.result, last.tones).parts.SV1?.extra?.angle ?? NaN);
  }
  return { con, ang, an: analyze(b.doc, built, last!.result, last!.tones) };
}
const lines = (s: string, p: string) => s.split('\n').map((l) => l.trim().replace(/^>>> /, '')).filter((l) => l.startsWith(p));
const SCAN = "from machine import Pin, I2C\ni2c = I2C(0, sda=Pin(4), scl=Pin(5))\nprint('SCAN', [hex(a) for a in i2c.scan()])\n";

describe('PCA9685: วงจรโมดูล', () => {
  it('ข้อมูลขา/แคตตาล็อก (วางบนโต๊ะ)/ขาที่ต่อถึงกัน/ไฟล์งาน · ค่าเริ่มต้นหลังจ่ายไฟทุกช่องต่ำ · VCC 7 V = อันตราย', () => {
    expect(catalogEntry('pca9685')?.name).toContain('PCA9685');
    expect(catalogEntry('pca9685')?.mount).toBe('table');
    expect(SUPPORT.pca9685?.tested).toBe('full');
    const b = unoPcaRig('x', null);
    const part = b.doc.parts.find((p) => p.id === 'PWM1')!;
    const names = pinDefs(part).map((d) => d.name);
    expect(names.slice(0, 14)).toEqual(['GND', 'GND.2', 'OE', 'OE.2', 'SCL', 'SCL.2', 'SDA', 'SDA.2', 'VCC', 'VCC.2', 'V+', 'V+.2', 'TB+', 'TB-']);
    expect(names).toHaveLength(14 + 48);
    expect(internalLinks(part)[1]).toContain('V15');
    const errs: string[] = [];
    expect(validateCircuit(JSON.parse(JSON.stringify(b.doc)), errs, []), errs.join()).not.toBeNull();
    expect(parseProject(serializeProject('pca', b.doc, emptyWork())).ok).toBe(true);
    const x = run(b, 'UNO1', 0.2).an;
    const e = x.parts.PWM1.extra!;
    expect(e.vcc).toBeCloseTo(5, 1); expect(e.vplus).toBeCloseTo(5, 1);
    expect(e.v1).toBeLessThan(0.05); // ปิดเต็ม — ขาออกต่ำ
    expect(x.parts.PWM1.current).toBeCloseTo(6e-3, 3);
    expect(x.diagnostics.filter((d) => d.partId === 'PWM1')).toEqual([]);
    const hv = unoPcaRig('x', null);
    hv.part('dcsupply', onTable(-25, 45), 'PS1', { voltage: 7, currentLimit: 1 });
    hv.doc.wires = hv.doc.wires.filter((w) => w.id !== 'wpv');
    hv.wire(P('PS1', 'pos'), P('PWM1', 'VCC.2'), 'wps', '#e53935').wire(P('PS1', 'neg'), P('PWM1', 'GND.2'), 'wpsg', '#212121');
    expect(run(hv, 'UNO1', 0.1).an.diagnostics.some((d) => d.partId === 'PWM1' && d.severity === 'danger' && d.message.includes('6.0 V'))).toBe(true);
  });

  it('ที่อยู่ตามจัมเปอร์ A0–A5: 0x40 + ค่า · All Call 0x70 ตอบด้วยตั้งแต่จ่ายไฟ (i2c.scan ของ MicroPython ไล่ 0x08–0x77)', { timeout: 900000 }, () => {
    const scan = (j: number) => {
      const b = picoPcaRig();
      (b.doc.parts.find((p) => p.id === 'PICO1')!.params as { code: string }).code = SCAN;
      b.doc = (setPartParams(b.doc, 'PWM1', { addrJumpers: j }) as { doc: typeof b.doc }).doc;
      return lines(run(b, 'PICO1', 0.4).con, 'SCAN ')[0];
    };
    expect(scan(0)).toBe("SCAN ['0x40', '0x70']");
    expect(scan(0b100101)).toBe("SCAN ['0x65', '0x70']");
    expect(scan(0b110000)).toBe("SCAN ['0x70']"); // ที่อยู่ของบอร์ด = All Call: ตอบครั้งเดียว (ไม่นับซ้ำ)
  });
});

describe('PCA9685 ร่วมกับโค้ด', () => {
  it('Uno + Adafruit PWM Servo Driver 3.0.3 ต้นฉบับ: setPWMFreq(50) → PRE_SCALE 121 · writeMicroseconds(0, 1000) หมุนเซอร์โว ≈ 47° แล้ว 2000 µs ≈ 142° · LED ช่อง 1 25 % · พัลส์ช่อง 2 (pulseIn) · OE สูงปิดขาออก · setPin เปิดเต็ม/ครึ่ง', { timeout: 900000 }, () => {
    expect(src).toContain('#include <Adafruit_PWMServoDriver.h>');
    const { con, ang, an } = run(unoPcaRig(src, hex), 'UNO1', 3);
    expect(lines(con, 'PRE ')[0], con.slice(0, 300)).toBe('PRE 121');
    expect(lines(con, 'GET ')[0]).toBe('GET 0 307');
    // pulseIn ของ AVR นับรอบลูป — คลาดจากความกว้างจริง 307 × 4.88 µs = 1498 µs ได้ราว 0.5 %
    const pw = Number(lines(con, 'PW2 ')[0].split(' ')[1]);
    expect(pw).toBeGreaterThan(1480); expect(pw).toBeLessThan(1510);
    expect(lines(con, 'OE ')[0]).toBe('OE 0 0');
    expect(lines(con, 'ON ')[0]).toBe('ON 1');
    const half = Number(lines(con, 'HALF ')[0].split(' ')[1]);
    expect(half).toBeGreaterThan(9900); expect(half).toBeLessThan(10050);
    expect(ang[12]).toBeCloseTo(46.9, 0);
    expect(ang.at(-1)!).toBeCloseTo(141.7, 0);
    expect(an.parts.SV1.extra!.pw).toBeCloseTo(409 * 122 / 25e6, 6);
    expect(an.parts.SV1.extra!.period).toBeCloseTo(4096 * 122 / 25e6, 6);
    expect(an.parts.LED1.current).toBeGreaterThan(2.5e-3); expect(an.parts.LED1.current).toBeLessThan(3.2e-3); // ≈ 11.5 mA × 25 %
    expect(an.diagnostics.filter((d) => d.severity === 'danger' || d.severity === 'warn'), JSON.stringify(an.diagnostics)).toEqual([]);
  });

  const PICO_EXPECT = (con: string) => {
    expect(lines(con, 'SCAN ')[0], con.slice(-600)).toBe("SCAN ['0x40', '0x70']");
    expect(lines(con, 'DEF ')[0]).toBe("DEF ['0x11', '0x11', '0x11', '0x11', '0x11', '0x11'] [16] 0x1e");
    expect(lines(con, 'NOAI ')[0]).toBe('NOAI [0, 0, 0]');
    expect(lines(con, 'PRE0 ')[0]).toBe('PRE0 3');
    expect(lines(con, 'AWAKE ')[0]).toBe("AWAKE 0x0 ['0x40']");
    expect(lines(con, 'PRE1 ')[0]).toBe('PRE1 3');
    expect(lines(con, 'MODE ')[0]).toBe('MODE 0xa0 121');
    expect(lines(con, 'CH2 ')[0]).toBe('CH2 [0, 0, 51, 1] [0, 0]');
    const pw = JSON.parse(lines(con, 'PW ')[0].slice(3)) as number[];
    for (const w of pw) { expect(w).toBeGreaterThanOrEqual(1496); expect(w).toBeLessThanOrEqual(1500); } // 307 × 4.88 µs
    expect(lines(con, 'FULLON ')[0]).toBe('FULLON 1 -2');
    expect(lines(con, 'FULLOFF ')[0]).toBe('FULLOFF 0');
    const wrap = Number(lines(con, 'WRAP ')[0].split(' ')[1]);
    expect(wrap).toBeGreaterThanOrEqual(14988); expect(wrap).toBeLessThanOrEqual(14993); // 3072 ขั้น
    expect(lines(con, 'OE ')[0]).toBe('OE 0 -2');
    expect(lines(con, 'SLEEP ')[0]).toBe('SLEEP 0xb0');
    expect(lines(con, 'SWRST ')[0]).toBe("SWRST 0x11 0x4 0x1e ['0x40', '0x70']");
  };

  it('Pico + MicroPython (VCC 3.3 V): scan 0x40 + All Call · ค่าเริ่ม · AI · PRE_SCALE ตอนหลับ · RESTART · พัลส์ 1.498 ms · เปิด/ปิดเต็ม · ON > OFF · OE · General Call reset', { timeout: 900000 }, () => {
    const { con, an } = run(picoPcaRig(), 'PICO1', 1.5);
    PICO_EXPECT(con);
    expect(an.diagnostics.filter((d) => d.partId === 'PWM1')).toEqual([]);
  });

  it.skipIf(!paths)('ESP32 DevKitC (QEMU) + MicroPython: โค้ดเดียวกับ Pico (I2C0 IO21/IO22, วัดที่ IO25, OE ที่ IO26) ได้ผลเท่ากัน', { timeout: 900000 }, () => {
    const { con, an } = runEsp(espPcaRig(), 6, 0.1);
    PICO_EXPECT(con);
    expect(an.diagnostics.filter((d) => d.severity === 'danger' || d.severity === 'warn'), JSON.stringify(an.diagnostics)).toEqual([]);
  });
});
