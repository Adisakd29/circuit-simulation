import { describe, expect, it, afterAll } from 'vitest';
import hex from './fixtures/uno/tca9548a.hex?raw';
import src from './fixtures/uno/tca9548a.ino?raw';
import { Tca9548a } from '../src/mcu/tca9548a';
import { I2cHub } from '../src/mcu/i2c-bus';
import { SimEngine } from '../src/sim/engine';
import { buildNetlist } from '../src/sim/netlist';
import { analyze } from '../src/instruments/measure';
import { catalogEntry, pinDefs } from '../src/model/catalog';
import { validateCircuit } from '../src/model/schema';
import { parseProject, serializeProject } from '../src/storage/storage';
import { emptyWork } from '../src/model/types';
import { SUPPORT } from '../src/model/support';
import { setEsp32LinkFactory } from '../src/mcu/esp32-emu';
import { esp32PathsFromEnv, openEsp32Link } from '../server/esp32/link.mjs';
import { H, type Builder } from './helpers';
import { espMuxRig, picoMuxRig, unoMuxRig } from './tca9548a-rig';
import { runEsp } from './esp32i2c-rig';

/**
 * อุปกรณ์ชุด 8 (รอบ 104): TCA9548A — สวิตช์ I²C 1 → 8 ช่อง
 * 1) รีจิสเตอร์ควบคุมตามดาต้าชีต TI SCPS207H · 2) บัส: อุปกรณ์ในช่องที่เปิดเท่านั้นที่ตอบ, ที่อยู่ซ้ำ, ต่อสายในวงจรผ่านสวิตช์, ที่อยู่ตามขา A, RST
 * 3) โค้ด: Uno (Wire + tcaselect แบบคู่มือ Adafruit + Adafruit MCP4725) · MicroPython บน Pico และ ESP32 (QEMU — ข้ามเมื่อไม่ได้ตั้งค่า)
 * ชุดทดสอบใช้ MCP4725 สองตัวที่อยู่เดียวกัน (0x62) ต่อคนละช่อง EEPROM 1000 / 3000
 */
const paths = esp32PathsFromEnv();
if (paths) setEsp32LinkFactory(() => openEsp32Link(paths));
afterAll(() => setEsp32LinkFactory(null));

describe('TCA9548A: รีจิสเตอร์ควบคุม', () => {
  it('ค่าเริ่ม 00h · เปิดหลายช่องได้ · มีผลหลัง STOP · หลายไบต์ใช้ไบต์สุดท้าย · อ่านกลับได้ · reset ปิดทุกช่อง · ความต้านทานสวิตช์ตามช่วง VCC', () => {
    const m = new Tca9548a();
    expect(m.reg).toBe(0);
    m.begin(false); m.write(0x05); expect(m.reg).toBe(0); m.end(); expect(m.reg).toBe(0x05);
    m.begin(false); m.write(0x80); m.write(0x40); m.write(0x03); m.end(); expect(m.reg).toBe(0x03);
    m.begin(true); expect(m.read()).toBe(0x03); m.end();
    m.reset(); expect(m.reg).toBe(0);
    expect([5, 3.3, 2.5, 1.8].map((v) => I2cHub.muxRon(v))).toEqual([10, 12, 15, 25]);
  });
});

function run(b: Builder, id: string, seconds: number) {
  const built = buildNetlist(b.doc);
  const e = new SimEngine();
  let con = '';
  let last: ReturnType<SimEngine['handle']> | null = null;
  for (let k = 0; k < Math.round(seconds / 0.1); k++) {
    last = e.handle({ seq: k + 1, netlist: built.netlist, advance: 0.1, restart: k === 0, watch: [], budgetMs: 1e9 });
    con += last.mcu?.find((m) => m.id === id)?.console ?? '';
  }
  return { con, an: analyze(b.doc, built, last!.result, last!.tones) };
}
const lines = (s: string, p: string) => s.split('\n').map((l) => l.trim().replace(/^>>> /, '')).filter((l) => l.startsWith(p));
const SCAN = "from machine import Pin, I2C\ni2c = I2C(0, sda=Pin(4), scl=Pin(5))\nprint('SCAN', [hex(a) for a in i2c.scan()])\ni2c.writeto(0x70 | ADDR, b'\\\\x01')\nprint('SCAN1', [hex(a) for a in i2c.scan()])\n";

describe('TCA9548A: วงจร', () => {
  it('ข้อมูลขา/แคตตาล็อก/ไฟล์งาน · ตัวดึงขึ้นบนโมดูล · ช่องปิดตอนเริ่ม: SD0 ไม่ต่อกับ SDA', () => {
    expect(catalogEntry('tca9548a')?.name).toContain('TCA9548A');
    expect(SUPPORT.tca9548a?.tested).toBe('full');
    const b = unoMuxRig('x', null);
    const part = b.doc.parts.find((p) => p.id === 'MUX1')!;
    expect(pinDefs(part).map((d) => d.name).slice(0, 10)).toEqual(['VIN', 'GND', 'SDA', 'SCL', 'RST', 'A0', 'A1', 'A2', 'SD0', 'SC0']);
    expect(pinDefs(part)).toHaveLength(24);
    const errs: string[] = [];
    expect(validateCircuit(JSON.parse(JSON.stringify(b.doc)), errs, []), errs.join()).not.toBeNull();
    expect(parseProject(serializeProject('mux', b.doc, emptyWork())).ok).toBe(true);
    const an = run(b, 'UNO1', 0.1).an;
    expect(an.parts.MUX1.extra!.reg).toBe(0);
    expect(an.diagnostics.filter((d) => d.partId === 'MUX1')).toEqual([]);
  });

  it('ที่อยู่ตามขา A0–A2 (A0 + A2 ต่อ VIN → 0x75) · อุปกรณ์ในช่องปิดไม่ตอบ · เปิดช่อง 0 แล้วเห็น', { timeout: 900000 }, () => {
    const b = picoMuxRig();
    (b.doc.parts.find((p) => p.id === 'PICO1')!.params as { code: string }).code = SCAN.replace('ADDR', '5');
    b.wire(H('h26'), H('h21'), 'wa0h', '#e53935').wire(H('g28'), H('g21'), 'wa2h', '#e53935');
    const c = run(b, 'PICO1', 0.5).con;
    expect(lines(c, 'SCAN ')[0], c.slice(-300)).toBe("SCAN ['0x75']");
    expect(lines(c, 'SCAN1 ')[0]).toBe("SCAN1 ['0x62', '0x75']");
  });
});

describe('TCA9548A ร่วมกับโค้ด', () => {
  it('Uno (tcaselect + Adafruit MCP4725): ก่อนเลือกช่องเห็นแค่ 0x70 · ช่อง 0 → DAC1 (EEPROM 1000) · ช่อง 1 → DAC2 (3000) · ตั้ง DAC แยกกัน analogRead 256/768 · เปิดสองช่องที่อยู่ซ้ำ → wired-AND 936', { timeout: 900000 }, () => {
    expect(src).toContain('void tcaselect(uint8_t i)');
    const { con, an } = run(unoMuxRig(src, hex), 'UNO1', 0.8);
    const want = ['S 0x70', 'S0 0x62 0x70', 'E0 1000', 'E1 3000', 'REG 2', 'A 256 768', 'BOTH 936'];
    expect(want.map((w) => lines(con, `${w.split(' ')[0]} `)[0]), con).toEqual(want);
    expect(an.parts.DAC1.extra!.vout).toBeCloseTo(1.25, 2);
    expect(an.parts.DAC2.extra!.vout).toBeCloseTo(3.75, 2);
    expect(an.parts.MUX1.extra!.reg).toBe(3);
    expect(an.diagnostics.filter((d) => d.severity === 'danger' || d.severity === 'warn'), JSON.stringify(an.diagnostics)).toEqual([]);
  });

  const PICO_EXPECT = (con: string) => {
    const want = ["SCAN0 ['0x70']", "CH0 ['0x62', '0x70'] 1000", 'CH1 3000 2', 'OUT 825 2475', 'LAST 1 1000', 'BOTH 936', "RST ['0x70'] 0"];
    expect(want.map((w) => lines(con, `${w.split(' ')[0]} `)[0]), con.slice(-500)).toEqual(want);
  };
  it('Pico + MicroPython (VCC 3.3 V): ช่องแยกที่อยู่ซ้ำ · อ่านรีจิสเตอร์ · หลายไบต์ใช้ไบต์สุดท้าย · เปิดสองช่อง wired-AND · RST ต่ำปิดทุกช่อง', { timeout: 900000 }, () => {
    const { con, an } = run(picoMuxRig(), 'PICO1', 1);
    PICO_EXPECT(con);
    expect(an.diagnostics.filter((d) => d.severity === 'danger' || d.severity === 'warn')).toEqual([]);
  });

  it.skipIf(!paths)('ESP32 DevKitC (QEMU) + MicroPython: โค้ดเดียวกับ Pico (I2C0 IO21/IO22, RST จาก IO25, ADC IO34/IO35) ได้ผลเท่ากัน', { timeout: 900000 }, () => {
    const { con, an } = runEsp(espMuxRig(), 5, 0.1);
    PICO_EXPECT(con);
    expect(an.diagnostics.filter((d) => d.severity === 'danger' || d.severity === 'warn'), JSON.stringify(an.diagnostics)).toEqual([]);
  });
});
