import { describe, expect, it, afterAll } from 'vitest';
import hex from './fixtures/uno/mcp23017.hex?raw';
import src from './fixtures/uno/mcp23017.ino?raw';
import { Mcp23017 } from '../src/mcu/mcp23017';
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
import { espGpxRig, picoGpxRig, unoGpxRig } from './mcp23017-rig';
import { runEsp } from './esp32i2c-rig';
import { big } from './sensors1-rig';

/**
 * อุปกรณ์ชุด 8 (รอบ 102): MCP23017 — ตัวขยาย GPIO 16 ขา (PDIP-28)
 * 1) ระดับรีจิสเตอร์ตามดาต้าชีต Microchip DS20001952E (คลาสโดยตรง)
 * 2) วงจร: ขาออก/ขาเข้า/ตัวดึงขึ้น/INT ในวงจร · ที่อยู่ตามขา A0–A2 · RESET · คำเตือน (ขาลอย, GPA7/GPB7 เป็นขาเข้า)
 * 3) โค้ด: Adafruit MCP23017 Arduino Library 2.3.2 ต้นฉบับบน Uno · MicroPython บน Pico และ ESP32 (QEMU — ข้ามเมื่อไม่ได้ตั้งค่า)
 */
const paths = esp32PathsFromEnv();
if (paths) setEsp32LinkFactory(() => openEsp32Link(paths));
afterAll(() => setEsp32LinkFactory(null));

const PINS: [number, number] = [0, 0];
const dev = () => { PINS[0] = 0; PINS[1] = 0; return new Mcp23017((p) => PINS[p]); };
function wr(d: Mcp23017, r: number, ...v: number[]) { d.begin(false); d.write(r); for (const b of v) d.write(b); d.end(); }
function rd(d: Mcp23017, r: number, n = 1) { d.begin(false); d.write(r); d.end(); d.begin(true); const b = Array.from({ length: n }, () => d.read()); d.end(); return b; }

describe('MCP23017: ระดับรีจิสเตอร์', () => {
  it('ค่า POR (ตาราง 3-5): IODIR FFh อื่น 00h · อ่านต่อเนื่องวนกลับ 00h หลัง 15h · IOCON ที่ 0Ah = 0Bh · เขียน GPIO = OLAT · อ่าน GPIO = ระดับขา (IPOL กลับเฉพาะขาเข้า)', () => {
    const d = dev();
    expect(rd(d, 0x00, 24)).toEqual([0xff, 0xff, ...new Array(20).fill(0), 0xff, 0xff]);
    wr(d, 0x0b, 0x22); expect(rd(d, 0x0a)[0]).toBe(0x22); wr(d, 0x0a, 0x00);
    wr(d, 0x00, 0xf0); wr(d, 0x12, 0x5a);
    expect(rd(d, 0x14)[0]).toBe(0x5a);
    PINS[0] = 0x3a;
    wr(d, 0x02, 0xff);
    expect(rd(d, 0x12)[0]).toBe(0x3a ^ 0xf0); // IPOL มีผลเฉพาะบิตที่เป็นขาเข้า (IODIR = 1)
    wr(d, 0x0e, 0xff); wr(d, 0x10, 0xff); expect(rd(d, 0x0e, 3)).toEqual([0, 0, 0]); // INTF/INTCAP อ่านอย่างเดียว
  });

  it('byte mode (SEQOP = 1): BANK = 0 สลับคู่ A/B · BANK = 1 คงที่ · BANK = 1: A 00h–0Ah, B 10h–1Ah, IOCON 05h/15h', () => {
    const d = dev();
    PINS[0] = 0x11; PINS[1] = 0x22;
    wr(d, 0x0a, 0x20); expect(rd(d, 0x12, 4)).toEqual([0x11, 0x22, 0x11, 0x22]);
    wr(d, 0x0a, 0xa0); expect(rd(d, 0x19, 3)).toEqual([0x22, 0x22, 0x22]);
    wr(d, 0x05, 0x80);
    expect([rd(d, 0x00)[0], rd(d, 0x10)[0], rd(d, 0x09)[0], rd(d, 0x15)[0]]).toEqual([0xff, 0xff, 0x11, 0x80]);
    expect(rd(d, 0x08, 4)).toEqual([0, 0x11, 0, 0]); // INTCAPA GPIOA OLATA แล้วที่อยู่ 0Bh (ไม่มีรีจิสเตอร์)
    wr(d, 0x15, 0x00); expect(rd(d, 0x13)[0]).toBe(0x22);
  });

  it('interrupt เทียบค่าก่อนหน้า: INTF + INTCAP ตอนเกิด · ค้างจนอ่าน GPIO หรือ INTCAP ของพอร์ตนั้น · ขาออกไม่ทำให้เกิด interrupt · INT push-pull active low / INTPOL / ODR / MIRROR', () => {
    const d = dev();
    wr(d, 0x04, 0x03); d.sample();
    expect(d.intOut(0)).toBe('H');
    PINS[0] = 0x01; d.sample();
    expect([rd(d, 0x0e)[0], d.intOut(0), d.intOut(1)]).toEqual([0x01, 'L', 'H']);
    PINS[0] = 0x03; d.sample();
    expect(rd(d, 0x0e)[0]).toBe(0x01); // ค้างตามครั้งแรก
    expect(rd(d, 0x10)[0]).toBe(0x01);
    expect(d.intOut(0)).toBe('H');
    wr(d, 0x00, 0xfe); PINS[0] = 0x02; d.sample(); expect(rd(d, 0x0e)[0]).toBe(0x00); // GPA0 เป็นขาออก
    PINS[0] = 0x00; d.sample();
    expect(d.intOut(0)).toBe('L');
    wr(d, 0x0a, 0x02); expect(d.intOut(0)).toBe('H'); // active high
    wr(d, 0x0a, 0x46); expect([d.intOut(0), d.intOut(1)]).toEqual(['L', 'L']); // ODR + MIRROR
    rd(d, 0x12); expect([d.intOut(0), d.intOut(1)]).toEqual(['Z', 'Z']);
  });

  it('interrupt เทียบ DEFVAL: เกิดเมื่อขา ≠ DEFVAL · อ่านแล้วถ้าเงื่อนไขยังอยู่เกิดใหม่ · ขากลับเท่า DEFVAL แล้วล้างได้', () => {
    const d = dev();
    wr(d, 0x07, 0x01); wr(d, 0x09, 0x01); wr(d, 0x05, 0x01);
    PINS[1] = 0x01; d.sample(); expect(d.intActive()[1]).toBe(false);
    PINS[1] = 0x00; d.sample(); expect(d.intActive()[1]).toBe(true);
    rd(d, 0x11); expect(d.intActive()[1]).toBe(false);
    d.sample(); expect(d.intActive()[1]).toBe(true);
    PINS[1] = 0x01; d.sample(); expect(d.intActive()[1]).toBe(true);
    rd(d, 0x13); d.sample(); expect(d.intActive()[1]).toBe(false);
    expect(d.ints).toBe(2);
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

describe('MCP23017: วงจร', () => {
  it('ข้อมูลขา PDIP-28 (ตาราง 2-1) คร่อมร่อง · แคตตาล็อก/ไฟล์งาน · ขาลอย A0–A2/RESET และ SDA/SCL ไม่ต่อ = เตือน', () => {
    expect(catalogEntry('mcp23017')?.name).toContain('MCP23017');
    expect(SUPPORT.mcp23017?.tested).toBe('full');
    const b = unoGpxRig('x', null);
    const part = b.doc.parts.find((p) => p.id === 'U1')!;
    const holes = Object.fromEntries(pinHolesFor(part).map((x) => [x.pin, x.hole]));
    expect([holes.GPB0, holes.VDD, holes.VSS, holes.SDA, holes.A0, holes.RESET, holes.INTA, holes.GPA0, holes.GPA7]).toEqual(['f30', 'f38', 'f39', 'f42', 'e43', 'e40', 'e38', 'e37', 'e30']);
    expect(pinDefs(part)).toHaveLength(28);
    const errs: string[] = [];
    expect(validateCircuit(JSON.parse(JSON.stringify(b.doc)), errs, []), errs.join()).not.toBeNull();
    expect(parseProject(serializeProject('gpx', b.doc, emptyWork())).ok).toBe(true);
    expect(run(b, 'UNO1', 0.1).an.diagnostics.filter((d) => d.partId === 'U1')).toEqual([]);
    // ไอซีเปล่าที่ต่อแค่ไฟเลี้ยง
    const bare = big().part('mcp23017', onBoard('f30'), 'U1', {}).part('dcsupply', onTable(-25, 45), 'PS1', { voltage: 5, currentLimit: 1 });
    bare.wire(H('j38'), H('bp38'), 'wv', '#e53935').wire(H('j39'), H('bn39'), 'wg', '#212121');
    bare.wire(P('PS1', 'pos'), H('bp40'), 'wp', '#e53935').wire(P('PS1', 'neg'), H('bn40'), 'wn', '#212121');
    const dg = run(bare, 'none', 0.1).an.diagnostics.filter((d) => d.partId === 'U1').map((d) => d.message);
    expect(dg.some((m) => m.includes('A0, A1, A2, RESET ลอย'))).toBe(true);
    expect(dg.some((m) => m.includes('ตัวดึงขึ้น'))).toBe(true);
  });

  it('ที่อยู่ตามขา A0 (ต่อ VDD → 0x21) · RESET ต่ำค้าง = ไม่ตอบ', { timeout: 900000 }, () => {
    const scan = (f: (b: Builder) => void) => {
      const b = picoGpxRig();
      (b.doc.parts.find((p) => p.id === 'PICO1')!.params as { code: string }).code = SCAN;
      f(b);
      return lines(run(b, 'PICO1', 0.4).con, 'SCAN ')[0];
    };
    expect(scan(() => {})).toBe("SCAN ['0x20']");
    expect(scan((b) => { b.doc.wires = b.doc.wires.filter((w) => w.id !== 'wa0'); b.wire(H('a43'), H('tp44'), 'wa0h', '#e53935'); })).toBe("SCAN ['0x21']");
    expect(scan((b) => { b.doc.wires = b.doc.wires.filter((w) => w.id !== 'wrst'); b.wire(H('a40'), H('tn40'), 'wrl', '#212121'); })).toBe('SCAN []');
  });
});

describe('MCP23017 ร่วมกับโค้ด', () => {
  it('Uno + Adafruit MCP23017 2.3.2 ต้นฉบับ: ขาออก GPA0 → LED กะพริบ · ขาเข้า GPB0 (จาก D7) + ดึงขึ้น GPB1 · interrupt MIRROR → INTA → INT0 · getLastInterruptPin 8 · INTCAP 0x0200 · writeGPIOAB/readGPIOAB', { timeout: 900000 }, () => {
    expect(src).toContain('#include <Adafruit_MCP23X17.h>');
    const { con, led, an } = run(unoGpxRig(src, hex), 'UNO1', 2);
    const want = ['OK', 'A0 1', 'B 1 1', 'I0 1', 'I1 1 0 8 200', 'I2 1', 'I3 2 8', 'AB 8301'];
    expect(want.map((w) => lines(con, w.split(' ')[0] === 'OK' ? 'OK' : `${w.split(' ')[0]} `)[0]), con.slice(0, 300)).toEqual(want);
    const ls = lines(con, 'L ');
    expect(ls.length).toBeGreaterThanOrEqual(5);
    expect(ls.slice(0, 4)).toEqual(['L 0', 'L 1', 'L 0', 'L 1']);
    // LED ติด (5 V − Vf) / (1 kΩ + ขาออก ≤ 233 Ω) ≈ 2.5 mA สลับดับทุก 250 ms
    expect(Math.max(...led)).toBeGreaterThan(2.2e-3); expect(Math.max(...led)).toBeLessThan(2.8e-3);
    expect(Math.min(...led.slice(1))).toBeLessThan(1e-4);
    expect(an.diagnostics.filter((d) => d.severity === 'danger' || d.severity === 'warn'), JSON.stringify(an.diagnostics)).toEqual([]);
  });

  const PICO_EXPECT = (con: string) => {
    const want = ["SCAN ['0x20']", 'POR [255, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0]', 'BYTE [0, 1, 0, 1]', 'BANK1 [128] [85] [255]', 'BANK0 [0] [85]', 'OUT [1] [1]',
      'IN 3', 'IN0 2', 'IPOL 3', 'INT0 1', 'INT1 0 [1] [3] 1', 'INT2 0 0 1', 'DEF 0 0 0', 'DEF2 0', 'DEF3 1', 'POL 1 1 0', 'ODR 0 0 1'];
    expect(want.map((w) => lines(con, `${w.split(' ')[0]} `)[0]), con.slice(-700)).toEqual(want);
  };
  it('Pico + MicroPython (VDD 3.3 V): POR ทั้ง 22 รีจิสเตอร์ · byte mode · BANK 1 · ขาออก/ขาเข้า/ดึงขึ้น/IPOL · interrupt เทียบค่าก่อนหน้าและ DEFVAL · INTPOL · ODR', { timeout: 900000 }, () => {
    const { con, an } = run(picoGpxRig(), 'PICO1', 1);
    PICO_EXPECT(con);
    expect(an.diagnostics.filter((d) => d.partId === 'U1')).toEqual([]);
  });

  it('GPA7/GPB7 ตั้งเป็นขาเข้า → เตือน (ดาต้าชีต: ขาออกเท่านั้น)', { timeout: 900000 }, () => {
    const b = picoGpxRig();
    (b.doc.parts.find((p) => p.id === 'PICO1')!.params as { code: string }).code = "from machine import Pin, I2C\ni2c = I2C(0, sda=Pin(4), scl=Pin(5))\ni2c.writeto_mem(0x20, 0, bytes([0x80, 0x7F]))\nprint('DONE')\n";
    const dg = run(b, 'PICO1', 0.4).an.diagnostics.filter((d) => d.partId === 'U1');
    expect(dg.some((d) => d.severity === 'warn' && d.message.includes('GPA7') && !d.message.includes('GPB7'))).toBe(true);
  });

  it.skipIf(!paths)('ESP32 DevKitC (QEMU) + MicroPython: โค้ดเดียวกับ Pico (I2C0 IO21/IO22, ขับ GPB0 จาก IO25, INTA → IO26) ได้ผลเท่ากัน', { timeout: 900000 }, () => {
    const { con, an } = runEsp(espGpxRig(), 5, 0.1);
    PICO_EXPECT(con);
    expect(an.diagnostics.filter((d) => d.severity === 'danger' || d.severity === 'warn'), JSON.stringify(an.diagnostics)).toEqual([]);
  });
});
