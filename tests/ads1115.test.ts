import { describe, expect, it, afterAll } from 'vitest';
import hex from './fixtures/uno/ads1115.hex?raw';
import src from './fixtures/uno/ads1115.ino?raw';
import { Ads1115, ADS_DR, ADS_FSR } from '../src/mcu/ads1115';
import { SimEngine } from '../src/sim/engine';
import { buildNetlist } from '../src/sim/netlist';
import { analyze } from '../src/instruments/measure';
import { setPartParams } from '../src/editor/ops';
import { catalogEntry, pinDefs } from '../src/model/catalog';
import { validateCircuit } from '../src/model/schema';
import { parseProject, serializeProject } from '../src/storage/storage';
import { emptyWork } from '../src/model/types';
import { SUPPORT } from '../src/model/support';
import { setEsp32LinkFactory } from '../src/mcu/esp32-emu';
import { esp32PathsFromEnv, openEsp32Link } from '../server/esp32/link.mjs';
import { H, type Builder } from './helpers';
import { pinHolesFor } from '../src/model/geometry';
import { espAdsRig, picoAdsRig, unoAdsRig } from './ads1115-rig';
import { runEsp } from './esp32i2c-rig';

/**
 * อุปกรณ์ชุด 8 (รอบ 99): ADS1115 — ADC 16 บิต 4 ช่อง
 * 1) ระดับรีจิสเตอร์ตามดาต้าชีต TI SBAS444E (คลาสโดยตรง)
 * 2) วงจรโมดูล (ดึงขึ้น SDA/SCL, ADDR ดึงลง, ALRT open-drain) · ที่อยู่ตามขา ADDR · คำเตือนขาเข้าเกิน VDD + 0.3 V
 * 3) โค้ด: Adafruit_ADS1X15 2.6.2 ต้นฉบับบน Uno · MicroPython (machine.I2C) บน Pico และ ESP32 (QEMU — ข้ามเมื่อไม่ได้ตั้งค่า)
 */
const paths = esp32PathsFromEnv();
if (paths) setEsp32LinkFactory(() => openEsp32Link(paths));
afterAll(() => setEsp32LinkFactory(null));

let T = 0;
const now = () => T;
const VIN = [0, 0, 0, 0];
const dev = () => { T = 0; VIN.fill(0); return new Ads1115((p, n) => VIN[p] - (n < 0 ? 0 : VIN[n]), now); };
function wr(d: Ads1115, r: number, v: number) { d.begin(false); d.write(r); d.write((v >> 8) & 0xff); d.write(v & 0xff); d.end(); }
function rd(d: Ads1115, r: number) { d.begin(false); d.write(r); d.end(); d.begin(true); const v = (d.read() << 8) | d.read(); d.end(); return v; }
const s16 = (v: number) => (v << 16) >> 16;
const step = (d: Ads1115, dt: number) => { T += dt; d.poll(); };
/** config: mux, pga, mode (1 = ครั้งเดียว), dr, comp bits [mode, pol, lat, que] */
const cfg = (o: { os?: number; mux?: number; pga?: number; single?: boolean; dr?: number; win?: boolean; pol?: boolean; lat?: boolean; que?: number }) =>
  ((o.os ?? 0) << 15) | ((o.mux ?? 4) << 12) | ((o.pga ?? 1) << 9) | ((o.single ?? true) ? 0x100 : 0) | ((o.dr ?? 4) << 5) | (o.win ? 0x10 : 0) | (o.pol ? 0x8 : 0) | (o.lat ? 0x4 : 0) | (o.que ?? 3);

describe('ADS1115: ระดับรีจิสเตอร์', () => {
  it('ค่าเริ่มต้น 0000h/8583h/8000h/7FFFh (ตัวชี้ P[1:0]) · ครั้งเดียว: OS = 0 ระหว่างแปลง 1/DR แล้วกลับเป็น 1 · ค่าเขียน OS = 1 ระหว่างแปลงไม่เริ่มใหม่', () => {
    const d = dev();
    expect([0, 1, 2, 3].map((r) => rd(d, r))).toEqual([0x0000, 0x8583, 0x8000, 0x7fff]);
    expect(rd(d, 0x05)).toBe(0x8583); // ใช้เฉพาะ 2 บิตล่างของตัวชี้
    expect(ADS_DR).toEqual([8, 16, 32, 64, 128, 250, 475, 860]);
    VIN[0] = 1.0;
    wr(d, 1, cfg({ os: 1, mux: 4, pga: 1, dr: 4 }));
    expect(rd(d, 1) & 0x8000).toBe(0);
    step(d, 1 / 128 - 1e-5); expect(rd(d, 1) & 0x8000).toBe(0);
    wr(d, 1, cfg({ os: 1, mux: 4, pga: 1, dr: 4 })); // ยังแปลงอยู่ — ไม่เริ่มนับใหม่
    step(d, 2e-5); expect(rd(d, 1) & 0x8000).toBe(0x8000);
    expect(s16(rd(d, 0))).toBe(8000); // 1.0 / 4.096 × 32768
    expect(d.conversions).toBe(1);
    step(d, 0.1); expect(d.conversions).toBe(1); // power-down หลังแปลงครั้งเดียว
  });

  it('PGA 6 ช่วง ±6.144…±0.256 V · ผลแปลงเชิงซ้อนสอง ตันที่ 7FFFh/8000h · MUX ปลายเดียว/คู่ต่าง 8 แบบ', () => {
    const d = dev();
    expect([...ADS_FSR]).toEqual([6.144, 4.096, 2.048, 1.024, 0.512, 0.256, 0.256, 0.256]);
    const conv = (mux: number, pga: number) => { wr(d, 1, cfg({ os: 1, mux, pga, dr: 7 })); step(d, 1 / 860 + 1e-6); return s16(rd(d, 0)); };
    VIN.splice(0, 4, 2.5, 3.3, 1.0, 0.5);
    expect(conv(4, 0)).toBe(13333); expect(conv(4, 1)).toBe(20000); expect(conv(4, 2)).toBe(32767); expect(conv(6, 5)).toBe(32767);
    expect(conv(6, 4)).toBe(32767); expect(conv(7, 4)).toBe(32000);
    expect(conv(0, 1)).toBe(-6400); // A0 − A1 = −0.8 V
    expect(conv(1, 1)).toBe(16000); // A0 − A3
    expect(conv(2, 1)).toBe(22400); // A1 − A3
    expect(conv(3, 1)).toBe(4000); // A2 − A3
    expect(conv(5, 1)).toBe(26400);
    VIN[1] = 6; VIN[0] = 0; expect(conv(0, 1)).toBe(-32768);
  });

  it('ต่อเนื่อง: แปลงทุก 1/DR · เปลี่ยนเป็นครั้งเดียว (ไม่สั่ง OS) = power-down · เขียน config ในโหมดต่อเนื่องเริ่มรอบใหม่', () => {
    const d = dev();
    VIN[2] = 1.024;
    wr(d, 1, cfg({ single: false, mux: 6, pga: 2, dr: 0 }));
    step(d, 1.01); expect(d.conversions).toBe(8);
    expect(s16(rd(d, 0))).toBe(16384);
    wr(d, 1, cfg({ single: true, mux: 6, pga: 2, dr: 0 }));
    step(d, 1); expect(d.conversions).toBe(8);
    expect(rd(d, 1) & 0x8000).toBe(0x8000);
    wr(d, 1, cfg({ single: false, mux: 6, pga: 2, dr: 7 }));
    step(d, 0.1); expect(d.conversions).toBe(8 + 86);
  });

  it('ตัวเปรียบเทียบแบบดั้งเดิม: คิว 2 ครั้ง · ฮิสเทอรีซิส (คืนเมื่อต่ำกว่า Lo_thresh) · ขั้วกลับ · COMP_QUE = 11 ขาลอย', () => {
    const d = dev();
    wr(d, 3, 16000); wr(d, 2, 8000);
    VIN[3] = 2.5; // 20000
    wr(d, 1, cfg({ single: false, mux: 7, pga: 1, dr: 7, que: 1 }));
    const P = 1 / 860;
    step(d, P); expect(d.pinLow()).toBe(false); // เกินครั้งแรก
    step(d, P); expect(d.pinLow()).toBe(true); // เกินครั้งที่ 2
    VIN[3] = 1.5; step(d, P); expect(d.pinLow()).toBe(true); // 12000 อยู่ระหว่างขีด — ค้าง
    VIN[3] = 0.5; step(d, P); expect(d.pinLow()).toBe(false); // 4000 < Lo
    wr(d, 1, cfg({ single: false, mux: 7, pga: 1, dr: 7, que: 0, pol: true }));
    expect(d.pinLow()).toBe(true); // active high: ไม่เตือน = ดึงลง
    VIN[3] = 2.5; step(d, P); expect(d.pinLow()).toBe(false);
    wr(d, 1, cfg({ single: false, mux: 7, pga: 1, dr: 7, que: 3 }));
    step(d, 5 * P); expect(d.pinLow()).toBe(false);
  });

  it('ตัวเปรียบเทียบแบบหน้าต่าง + แลตช์: เตือนเมื่อนอกช่วง · ค้างจนอ่านรีจิสเตอร์ผลแปลง · ยังนอกช่วงก็เตือนอีกเมื่อแปลงครั้งถัดไป', () => {
    const d = dev();
    wr(d, 3, 12000); wr(d, 2, 4000);
    VIN[3] = 1.0; // 8000 ในหน้าต่าง
    wr(d, 1, cfg({ single: false, mux: 7, pga: 1, dr: 7, win: true, lat: true, que: 0 }));
    const P = 1 / 860;
    step(d, P); expect(d.pinLow()).toBe(false);
    VIN[3] = 0.25; step(d, P); expect(d.pinLow()).toBe(true); // 2000 < Lo
    VIN[3] = 1.0; step(d, 3 * P); expect(d.pinLow()).toBe(true); // แลตช์
    rd(d, 1); expect(d.pinLow()).toBe(true); // อ่าน config ไม่ล้าง
    rd(d, 0); expect(d.pinLow()).toBe(false);
    VIN[3] = 2.0; step(d, P); expect(d.pinLow()).toBe(true); // 16000 > Hi
    rd(d, 0); expect(d.pinLow()).toBe(false);
    step(d, P); expect(d.pinLow()).toBe(true);
  });

  it('conversion-ready (Hi MSB = 1, Lo MSB = 0): ต่อเนื่อง = พัลส์ 8 µs ทุกครั้งที่แปลงเสร็จ · ครั้งเดียว = ขาแอกทีฟเมื่อแปลงเสร็จ คืนเมื่อเริ่มแปลงใหม่ · เรียกช้าก็ยังเห็นพัลส์', () => {
    const d = dev();
    wr(d, 3, 0x8000); wr(d, 2, 0x0000);
    wr(d, 1, cfg({ single: false, dr: 4, que: 0 }));
    expect(d.nextEvent(true)).toBeCloseTo(1 / 128, 9);
    T = 1 / 128; d.poll(); expect(d.pinLow()).toBe(true);
    expect(d.nextEvent(true)).toBeCloseTo(1 / 128 + 8e-6, 9);
    T += 8e-6; d.poll(); expect(d.pinLow()).toBe(false);
    T = 2 / 128 + 1e-4; d.poll(); expect(d.pinLow()).toBe(true); // เรียกช้า 100 µs — พัลส์เริ่มตอนนี้
    T += 8e-6; d.poll(); expect(d.pinLow()).toBe(false);
    expect(d.nextEvent(false)).toBe(Infinity);
    wr(d, 1, cfg({ os: 1, single: true, dr: 7, que: 0 })); // จากต่อเนื่อง + OS = 1: เริ่มแปลงครั้งเดียวใหม่ (ข้อสมมติ)
    expect(d.pinLow()).toBe(false);
    step(d, 1 / 860 + 1e-6); expect(d.pinLow()).toBe(true);
    step(d, 0.01); expect(d.pinLow()).toBe(true);
    wr(d, 1, cfg({ os: 1, single: true, dr: 7, que: 0 })); expect(d.pinLow()).toBe(false);
  });
});

function run(b: Builder, id: string, seconds: number, ev?: (t: number) => Record<string, Record<string, unknown>> | void) {
  let built = buildNetlist(b.doc);
  const e = new SimEngine();
  let con = '';
  const marks: number[] = [];
  let last: ReturnType<SimEngine['handle']> | null = null;
  for (let k = 0; k < Math.round(seconds / 0.1); k++) {
    const t = +((k + 1) * 0.1).toFixed(6);
    const x = ev?.(t);
    if (x) {
      for (const [pid, prm] of Object.entries(x)) { const r = setPartParams(b.doc, pid, prm); if (!r.ok) throw new Error(r.errors.join()); b.doc = r.doc; }
      built = buildNetlist(b.doc);
      marks.push(con.length);
    }
    last = e.handle({ seq: k + 1, netlist: built.netlist, advance: 0.1, restart: k === 0, watch: [], budgetMs: 1e9 });
    con += last.mcu?.find((m) => m.id === id)?.console ?? '';
  }
  return { con, marks, an: analyze(b.doc, built, last!.result, last!.tones) };
}
const lines = (s: string, p: string) => s.split('\n').map((l) => l.trim().replace(/^>>> /, '')).filter((l) => l.startsWith(p));
const SCAN = "from machine import Pin, I2C\ni2c = I2C(0, sda=Pin(4), scl=Pin(5))\nprint('SCAN', [hex(a) for a in i2c.scan()])\n";

describe('ADS1115: วงจรโมดูล', () => {
  it('ข้อมูลขา/แคตตาล็อก/ไฟล์งาน · แรงดันขาเข้าในวงจร · ขาเข้าเกิน VDD + 0.3 V = อันตราย · ผลแปลงตัน = ข้อมูล', () => {
    expect(catalogEntry('ads1115')?.name).toContain('ADS1115');
    expect(SUPPORT.ads1115?.tested).toBe('full');
    const b = unoAdsRig('x', null);
    expect(pinDefs(b.doc.parts.find((p) => p.id === 'ADC1')!).map((d) => d.name)).toEqual(['VDD', 'GND', 'SCL', 'SDA', 'ADDR', 'ALRT', 'A0', 'A1', 'A2', 'A3']);
    const errs: string[] = [];
    expect(validateCircuit(JSON.parse(JSON.stringify(b.doc)), errs, []), errs.join()).not.toBeNull();
    expect(parseProject(serializeProject('ads', b.doc, emptyWork())).ok).toBe(true);
    const x = run(b, 'UNO1', 0.2).an;
    const e = x.parts.ADC1.extra!;
    expect(e.vdd).toBeCloseTo(5, 2); expect(e.a0).toBeCloseTo(2.5, 2); expect(e.a1).toBeCloseTo(3.3, 2); expect(e.a2).toBeCloseTo(5 * 4.7 / 14.7, 2); expect(e.a3).toBeCloseTo(5 / 11, 2);
    expect(x.parts.ADC1.current).toBeCloseTo(150e-6, 5);
    expect(x.diagnostics.filter((d) => d.partId === 'ADC1')).toEqual([]);
    // Pico (VDD 3.3 V): ต่อขา A1 (คอลัมน์ 31) เข้า VBUS 5 V ตรง ๆ = เกิน VDD + 0.3 V
    const hv = picoAdsRig();
    const vb = pinHolesFor(hv.doc.parts[0]).find((x) => x.pin === 'VBUS')!.hole!; // รูของขา VBUS — ใช้รูอื่นในกลุ่ม 5 รูเดียวกัน
    const other = ('abcde'.includes(vb[0]) ? 'abcde' : 'fghij').split('').find((r) => r !== vb[0] && !hv.doc.wires.some((w) => JSON.stringify(w).includes(`"${r}${vb.slice(1)}"`)))!;
    hv.wire(H(`${other}${vb.slice(1)}`), H('h31'), 'wbad');
    const bad = run(hv, 'PICO1', 0.1).an;
    expect(bad.parts.ADC1.extra!.a1).toBeCloseTo(5, 1);
    expect(bad.diagnostics.some((d) => d.partId === 'ADC1' && d.severity === 'danger' && d.message.includes('A1')), JSON.stringify(bad.diagnostics)).toBe(true);
  });

  it('ที่อยู่ตามขา ADDR (ตาราง 7-2): ปล่อย (ดึงลง 10 kΩ บนโมดูล) 0x48 · VDD 0x49 · SDA 0x4A · SCL 0x4B — ขา ADDR อยู่คอลัมน์ 28', { timeout: 900000 }, () => {
    const scan = (to?: string) => {
      const b = picoAdsRig();
      (b.doc.parts.find((p) => p.id === 'PICO1')!.params as { code: string }).code = SCAN;
      if (to) b.wire(H('h28'), H(to), 'wad');
      return lines(run(b, 'PICO1', 0.4).con, 'SCAN ')[0];
    };
    expect(scan()).toBe("SCAN ['0x48']");
    expect(scan('h24')).toBe("SCAN ['0x49']");
    expect(scan('h27')).toBe("SCAN ['0x4a']");
    expect(scan('h26')).toBe("SCAN ['0x4b']");
  });
});

describe('ADS1115 ร่วมกับโค้ด', () => {
  it('Uno + Adafruit_ADS1X15 2.6.2 ต้นฉบับ: ปลายเดียว 4 ช่องตรงวงจร (GAIN_ONE) · คู่ต่าง A0−A1 ติดลบ · GAIN_FOUR ตัน 32767 · ตัวเปรียบเทียบแลตช์บน A3 → INT0 นับเมื่อ R10 = 22 kΩ หยุดเมื่อกลับ 1 kΩ', { timeout: 900000 }, () => {
    expect(src).toContain('#include <Adafruit_ADS1X15.h>');
    const { con, marks, an } = run(unoAdsRig(src, hex), 'UNO1', 2.6, (t) => (t === 1.2 ? { R10: { resistance: 22000 } } : t === 2.0 ? { R10: { resistance: 1000 } } : undefined));
    expect(lines(con, 'S0 ')[0], con.slice(0, 300)).toBe('S0 19999 2.4999');
    expect(lines(con, 'S1 ')[0]).toBe('S1 26400 3.3000');
    expect(lines(con, 'S2 ')[0]).toBe('S2 12789 1.5986');
    expect(lines(con, 'S3 ')[0]).toBe('S3 3636 0.4545');
    expect(lines(con, 'D01 ')[0]).toBe('D01 -6401 -0.8001');
    expect(lines(con, 'CLIP ')[0]).toBe('CLIP 32767');
    const k = (s: string) => lines(s, 'C ').map((l) => Number(l.split(' ').at(-1)));
    const before = lines(con.slice(0, marks[0]), 'C '), mid = lines(con.slice(marks[0], marks[1]), 'C '), after = lines(con.slice(marks[1]), 'C ');
    expect(before.at(-1)).toBe('C 3636 P 1 K 0');
    expect(mid.at(-1)!).toMatch(/^C 27(49[89]|50[01]) P [01] K \d+$/); // 5 V × 22k/32k = 3.4375 V → 27500 (±1 จากแรงดัน 5V ของบอร์ด)
    const km = k(con.slice(marks[0], marks[1]));
    expect(km.at(-1)!).toBeGreaterThanOrEqual(3);
    const ka = k(con.slice(marks[1]));
    expect(after.at(-1)!).toMatch(/^C 3636 P 1 K \d+$/);
    expect(ka.at(-1)! - ka[1]).toBe(0); // กลับต่ำกว่าขีด: ไม่นับเพิ่ม (บรรทัดแรกหลังเปลี่ยนอาจยังเป็นค่าเดิม)
    expect(an.diagnostics.filter((d) => d.severity === 'danger' || d.severity === 'warn'), JSON.stringify(an.diagnostics)).toEqual([]);
  });

  const PICO_EXPECT = (con: string) => {
    expect(lines(con, 'SCAN ')[0], con.slice(-500)).toBe("SCAN ['0x48']");
    expect(lines(con, 'CFG ')[0]).toBe('CFG 0x8583 0x8000 0x7fff');
    // ครั้งเดียว 128 SPS: รอบิต OS ≈ 7.8 ms + เวลา I²C (หน่วย 0.1 ms)
    for (const [c, v] of [[0, 13200], [1, 0], [2, 8441], [3, 18150]]) expect(lines(con, `S${c} `)[0]).toMatch(new RegExp(`^S${c} ${v} (7[89]|8[0-4]) True$`));
    expect(lines(con, 'D01 ')[0]).toBe('D01 13200');
    expect(lines(con, 'CLIP ')[0]).toBe('CLIP 32767');
    expect(Number(lines(con, 'RDY ')[0].split(' ')[1])).toBeGreaterThanOrEqual(126); // 1 s × 128 SPS
    expect(Number(lines(con, 'RDY ')[0].split(' ')[1])).toBeLessThanOrEqual(129);
    expect(lines(con, 'WIN ')[0]).toBe('WIN 0 18150');
    expect(lines(con, 'LATCH ')[0]).toBe('LATCH 0');
  };

  it('Pico + MicroPython: scan 0x48 · ค่าเริ่ม · ครั้งเดียวรอบิต OS ≈ 7.8 ms · ปลายเดียว/คู่ต่าง/ตัน · พัลส์ RDY 128 ครั้งใน 1 s (IRQ ขาลง GP6) · หน้าต่าง + แลตช์', { timeout: 900000 }, () => {
    const { con, an } = run(picoAdsRig(22000), 'PICO1', 2.5);
    PICO_EXPECT(con);
    expect(an.diagnostics.filter((d) => d.partId === 'ADC1')).toEqual([]);
  });

  it.skipIf(!paths)('ESP32 DevKitC (QEMU) + MicroPython: โค้ดเดียวกับ Pico (I2C0 IO21/IO22, ALRT → IO25 ดึงขึ้นภายในขา RTC) ได้ผลเท่ากัน', { timeout: 900000 }, () => {
    const { con, an } = runEsp(espAdsRig(22000), 5, 0.1);
    PICO_EXPECT(con);
    expect(an.diagnostics.filter((d) => d.severity === 'danger' || d.severity === 'warn'), JSON.stringify(an.diagnostics)).toEqual([]);
  });
});
