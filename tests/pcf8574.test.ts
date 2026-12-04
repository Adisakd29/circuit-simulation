import { describe, expect, it, afterAll } from 'vitest';
import hex from './fixtures/uno/pcf8574.hex?raw';
import src from './fixtures/uno/pcf8574.ino?raw';
import { Pcf8574 } from '../src/mcu/pcf8574';
import { SimEngine } from '../src/sim/engine';
import { buildNetlist } from '../src/sim/netlist';
import { analyze } from '../src/instruments/measure';
import { catalogEntry, pinDefs } from '../src/model/catalog';
import { validateCircuit } from '../src/model/schema';
import { parseProject, serializeProject } from '../src/storage/storage';
import { emptyWork } from '../src/model/types';
import { SUPPORT } from '../src/model/support';
import { pinHolesFor } from '../src/model/geometry';
import { setEsp32LinkFactory } from '../src/mcu/esp32-emu';
import { esp32PathsFromEnv, openEsp32Link } from '../server/esp32/link.mjs';
import { H, P, onBoard, onTable, type Builder } from './helpers';
import { espPcfRig, picoPcfRig, unoPcfRig } from './pcf8574-rig';
import { runEsp } from './esp32i2c-rig';
import { big } from './sensors1-rig';

/**
 * อุปกรณ์ชุด 8 (รอบ 103): PCF8574 / PCF8574A — ตัวขยาย I/O 8 ขาแบบ quasi-bidirectional (PDIP-16)
 * 1) พฤติกรรมชิปตามดาต้าชีต TI SCPS068 (คลาสโดยตรง) · 2) วงจร: ขาในวงจร, ที่อยู่ตามขา A/รุ่น, คำเตือน
 * 3) โค้ด: Adafruit PCF8574 1.1.2 ต้นฉบับบน Uno · MicroPython บน Pico และ ESP32 (QEMU — ข้ามเมื่อไม่ได้ตั้งค่า)
 */
const paths = esp32PathsFromEnv();
if (paths) setEsp32LinkFactory(() => openEsp32Link(paths));
afterAll(() => setEsp32LinkFactory(null));

let PINS = 0xff;
const dev = () => { PINS = 0xff; return new Pcf8574(() => PINS); };
function wr(d: Pcf8574, ...b: number[]) { d.begin(false); for (const x of b) d.write(x); d.end(); }
function rd(d: Pcf8574) { d.begin(true); const v = d.read(); d.end(); return v; }

describe('PCF8574: พฤติกรรมชิป', () => {
  it('จ่ายไฟ: แลตช์ FFh · เขียนรับเฉพาะไบต์แรกของธุรกรรม (TI 7.3.1) · อ่านได้ระดับที่ขา', () => {
    const d = dev();
    expect(d.latch).toBe(0xff);
    wr(d, 0x0f, 0xaa, 0x55);
    expect([d.latch, d.ignored]).toEqual([0x0f, 2]);
    PINS = 0x3c; expect(rd(d)).toBe(0x3c);
  });

  it('INT: ขาเข้า (แลตช์ = 1) เปลี่ยน → ต่ำ · ขากลับค่าเดิม → หาย · อ่านพอร์ต → หาย · ขาออกเปลี่ยนไม่เกิด · เปลี่ยนเป็นขาเข้าขณะถูกดึงต่ำ → เกิด', () => {
    const d = dev();
    wr(d, 0xf0);
    PINS = 0xf0; expect(d.intActive()).toBe(false);
    PINS = 0xe0; expect(d.intActive()).toBe(true);
    PINS = 0xf0; expect(d.intActive()).toBe(false);
    PINS = 0xe0; rd(d); expect(d.intActive()).toBe(false);
    PINS = 0xe5; expect(d.intActive()).toBe(false); // P0/P2 เป็นขาออก
    wr(d, 0xff); expect(d.intActive()).toBe(true); // P1, P3 ถูกดึงต่ำอยู่
  });
});

function run(b: Builder, id: string, seconds: number) {
  const built = buildNetlist(b.doc);
  const e = new SimEngine();
  let con = '';
  const led: number[] = [];
  let last: ReturnType<SimEngine['handle']> | null = null;
  for (let k = 0; k < Math.round(seconds / 0.1); k++) {
    last = e.handle({ seq: k + 1, netlist: built.netlist, advance: 0.1, restart: k === 0, watch: [], budgetMs: 1e9 });
    con += last.mcu?.find((m) => m.id === id)?.console ?? '';
    led.push(analyze(b.doc, built, last.result, last.tones).parts.LED1?.current ?? 0);
  }
  return { con, led, an: analyze(b.doc, built, last!.result, last!.tones) };
}
const lines = (s: string, p: string) => s.split('\n').map((l) => l.trim().replace(/^>>> /, '')).filter((l) => l.startsWith(p));
const SCAN = "from machine import Pin, I2C\ni2c = I2C(0, sda=Pin(4), scl=Pin(5))\nprint('SCAN', [hex(a) for a in i2c.scan()])\n";

describe('PCF8574: วงจร', () => {
  it('ข้อมูลขา PDIP-16 (TI ตาราง 4-1) คร่อมร่อง · แคตตาล็อก/ไฟล์งาน · ขาแลตช์ 1 = ดึงขึ้นอ่อน (ลัดลงกราวด์ ≈ 66 µA ที่ 3.3 V) · ขา A ลอย = เตือน', () => {
    expect(catalogEntry('pcf8574')?.name).toContain('PCF8574');
    expect(SUPPORT.pcf8574?.tested).toBe('full');
    const b = unoPcfRig('x', null);
    const part = b.doc.parts.find((p) => p.id === 'U1')!;
    const holes = Object.fromEntries(pinHolesFor(part).map((x) => [x.pin, x.hole]));
    expect([holes.A0, holes.P0, holes.GND, holes.P4, holes.INT, holes.SDA, holes.VCC]).toEqual(['f30', 'f33', 'f37', 'e37', 'e33', 'e31', 'e30']);
    expect(pinDefs(part)).toHaveLength(16);
    const errs: string[] = [];
    expect(validateCircuit(JSON.parse(JSON.stringify(b.doc)), errs, []), errs.join()).not.toBeNull();
    expect(parseProject(serializeProject('pcf', b.doc, emptyWork())).ok).toBe(true);
    expect(run(b, 'UNO1', 0.1).an.diagnostics.filter((d) => d.partId === 'U1')).toEqual([]);
    const bare = big().part('pcf8574', onBoard('f30'), 'U1', {}).part('dcsupply', onTable(-25, 45), 'PS1', { voltage: 3.3, currentLimit: 1 });
    bare.wire(H('a30'), H('tp30'), 'wv', '#e53935').wire(H('j37'), H('bn38'), 'wg', '#212121').wire(H('tn35'), H('bn35'), 'wb', '#212121');
    bare.wire(P('PS1', 'pos'), H('tp32'), 'wp', '#e53935').wire(P('PS1', 'neg'), H('tn33'), 'wn', '#212121');
    bare.wire(H('g34'), H('bn34'), 'wsh', '#212121'); // P1 ลัดลงกราวด์
    const an = run(bare, 'none', 0.1).an;
    expect(an.parts.U1.extra!.v1).toBeLessThan(0.01);
    const dg = an.diagnostics.filter((d) => d.partId === 'U1').map((d) => d.message);
    expect(dg.some((m) => m.includes('A0, A1, A2 ลอย'))).toBe(true);
    expect(dg.some((m) => m.includes('ตัวดึงขึ้น'))).toBe(true);
  });

  it('ที่อยู่: PCF8574 0x20 · A0 ต่อ VCC 0x21 · PCF8574A 0x38', { timeout: 900000 }, () => {
    const scan = (variant: 'PCF8574' | 'PCF8574A', a0High: boolean) => {
      const b = picoPcfRig(variant);
      (b.doc.parts.find((p) => p.id === 'PICO1')!.params as { code: string }).code = SCAN;
      if (a0High) { b.doc.wires = b.doc.wires.filter((w) => w.id !== 'wa30'); b.wire(H('g30'), H('bp32'), 'wa0h', '#e53935'); }
      return lines(run(b, 'PICO1', 0.4).con, 'SCAN ')[0];
    };
    expect(scan('PCF8574', false)).toBe("SCAN ['0x20']");
    expect(scan('PCF8574', true)).toBe("SCAN ['0x21']");
    expect(scan('PCF8574A', false)).toBe("SCAN ['0x38']");
  });
});

describe('PCF8574 ร่วมกับโค้ด', () => {
  it('Uno + Adafruit PCF8574 1.1.2 ต้นฉบับ: จ่ายไฟอ่าน FF · LED ขับต่ำที่ P0 · P1 จาก D7 → INT → INT0 นับ · อ่านแล้ว INT หาย · LED กะพริบ', { timeout: 900000 }, () => {
    expect(src).toContain('#include <Adafruit_PCF8574.h>');
    const { con, led, an } = run(unoPcfRig(src, hex), 'UNO1', 1.5);
    const want = ['POR FF', 'R FE 1', 'I1 1 0 0 1', 'I2 2 FE'];
    expect(want.map((w) => lines(con, `${w.split(' ')[0]} `)[0]), con.slice(0, 300)).toEqual(want);
    expect(lines(con, 'L ').slice(0, 4)).toEqual(['L 0', 'L 1', 'L 0', 'L 1']);
    // LED ติด: (5 V − Vf) / (1 kΩ + ขาขับต่ำ ≤ 100 Ω) ≈ 2.9 mA · ดับ: แหล่งกระแสอ่อนไม่พอให้ LED ติด
    expect(Math.max(...led)).toBeGreaterThan(2.6e-3); expect(Math.max(...led)).toBeLessThan(3.2e-3);
    expect(Math.min(...led.slice(1))).toBeLessThan(1e-4);
    expect(an.diagnostics.filter((d) => d.severity === 'danger' || d.severity === 'warn'), JSON.stringify(an.diagnostics)).toEqual([]);
  });

  const PICO_EXPECT = (con: string) => {
    const want = ["SCAN ['0x20']", 'POR 0xff 1', 'W 0xfe 1', 'CH 0 0xfc 1', 'BACK 0 1', 'TWO 0xf0', 'FALSE 0 0xfd 1', 'END 0xff 1'];
    expect(want.map((w) => lines(con, `${w.split(' ')[0]} `)[0]), con.slice(-500)).toEqual(want);
  };
  it('Pico + MicroPython (VCC 3.3 V): จ่ายไฟขาสูง · เขียน/อ่าน · INT เมื่อขาเข้าเปลี่ยน หายเมื่ออ่านหรือขากลับค่าเดิม · ไบต์ที่สองถูกละเลย · false interrupt', { timeout: 900000 }, () => {
    const { con, an } = run(picoPcfRig(), 'PICO1', 1);
    PICO_EXPECT(con);
    expect(an.diagnostics.filter((d) => d.partId === 'U1')).toEqual([]);
  });

  it.skipIf(!paths)('ESP32 DevKitC (QEMU) + MicroPython: โค้ดเดียวกับ Pico (I2C0 IO21/IO22, ขับ P1 จาก IO25, INT → IO26) ได้ผลเท่ากัน', { timeout: 900000 }, () => {
    const { con, an } = runEsp(espPcfRig(), 5, 0.1);
    PICO_EXPECT(con);
    expect(an.diagnostics.filter((d) => d.severity === 'danger' || d.severity === 'warn'), JSON.stringify(an.diagnostics)).toEqual([]);
  });
});
