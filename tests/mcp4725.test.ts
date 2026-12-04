import { describe, expect, it, afterAll } from 'vitest';
import hex from './fixtures/uno/mcp4725.hex?raw';
import src from './fixtures/uno/mcp4725.ino?raw';
import { Mcp4725, McpGeneralCall, MCP_EE_WRITE } from '../src/mcu/mcp4725';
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
import { H, onBoard, type Builder } from './helpers';
import { espDacRig, picoDacRig, unoDacRig } from './mcp4725-rig';
import { runEsp } from './esp32i2c-rig';

/**
 * อุปกรณ์ชุด 8 (รอบ 101): MCP4725 — DAC 12 บิต + EEPROM
 * 1) ระดับคำสั่งตามดาต้าชีต Microchip DS22039D (คลาสโดยตรง)
 * 2) วงจรโมดูล (VOUT เป็นแหล่งแรงดันในวงจร, โหมดปิด, ที่อยู่ตามรุ่น/ขา A0) และคำเตือน
 * 3) โค้ด: Adafruit MCP4725 2.0.2 ต้นฉบับบน Uno (+ Wire ตรง) · MicroPython บน Pico และ ESP32 (QEMU — ข้ามเมื่อไม่ได้ตั้งค่า)
 */
const paths = esp32PathsFromEnv();
if (paths) setEsp32LinkFactory(() => openEsp32Link(paths));
afterAll(() => setEsp32LinkFactory(null));

let T = 0;
const now = () => T;
const dev = (ee = 0x800, pd = 0) => { T = 0; return new Mcp4725(now, ee, pd); };
function wr(d: Mcp4725, ...b: number[]) { d.begin(false); for (const x of b) d.write(x); d.end(); }
function rd(d: Mcp4725, n = 5) { d.begin(true); const b = Array.from({ length: n }, () => d.read()); d.end(); return b; }

describe('MCP4725: ระดับคำสั่ง', () => {
  it('จ่ายไฟ: โหลด EEPROM เข้า DAC (โรงงาน 800h) · อ่าน 5 ไบต์ RDY/BSY POR PD · DAC D11–D4, D3–D0 · EEPROM X PD1 PD0 X D11–D8, D7–D0 · อ่านเกินวนซ้ำ', () => {
    expect(rd(dev())).toEqual([0xc0, 0x80, 0x00, 0x08, 0x00]);
    const d = dev(0xabc, 3);
    expect([d.code, d.pd]).toEqual([0xabc, 3]);
    expect(rd(d, 7)).toEqual([0xc6, 0xab, 0xc0, 0x6a, 0xbc, 0xc6, 0xab]);
  });

  it('Fast Mode: 0 0 PD1 PD0 D11–D8, D7–D0 · Write DAC (010): C2 C1 C0 X X PD1 PD0 X, D11–D4, D3–D0 xxxx · ชุดซ้ำในธุรกรรมเดียว · ชุดไม่ครบถูกทิ้ง · คำสั่ง 1xx สงวน', () => {
    const d = dev();
    wr(d, 0x2a, 0xbc); expect([d.code, d.pd]).toEqual([0xabc, 2]);
    wr(d, 0x40, 0x12, 0x30); expect([d.code, d.pd]).toEqual([0x123, 0]);
    wr(d, 0x01, 0x00, 0x0f, 0xff); expect(d.code).toBe(0xfff);
    wr(d, 0x40, 0x55, 0x50, 0x40, 0x66); expect(d.code).toBe(0x555); // ชุดที่สองไม่ครบ
    wr(d, 0x40, 0x77); expect(d.code).toBe(0x555);
    wr(d, 0xe0, 0x11, 0x10); expect(d.code).toBe(0x555);
    expect(d.ee).toBe(0x800);
  });

  it('Write DAC + EEPROM (011): DAC เปลี่ยนทันที · RDY/BSY = 0 ราว 25 ms · คำสั่งเขียนระหว่างนั้นถูกละเลย · ครบเวลาแล้ว EEPROM เป็นค่าใหม่', () => {
    const d = dev();
    wr(d, 0x64, 0xfa, 0x00);
    expect([d.code, d.pd, d.ee]).toEqual([4000, 2, 0x800]);
    expect(rd(d)[0]).toBe(0x44);
    wr(d, 0x0f, 0xff); expect(d.code).toBe(4000); expect(d.ignored).toBe(1);
    T += MCP_EE_WRITE - 1e-4; expect(d.busy).toBe(true);
    T += 2e-4;
    expect(rd(d)).toEqual([0xc4, 0xfa, 0x00, 0x4f, 0xa0]);
    wr(d, 0x0f, 0xff); expect(d.code).toBe(0xfff);
  });

  it('General Call: 06h รีเซ็ต (โหลด EEPROM) · 09h ปลุก (PD ของ DAC = 00 · PD ใน EEPROM คงเดิม) · ไบต์อื่นไม่ตอบ ACK', () => {
    const d = dev(1000, 3), gc = new McpGeneralCall(d);
    expect(gc.ackAddr(true)).toBe(false);
    wr(d, 0x10 | 0x0f, 0xff); expect([d.code, d.pd]).toEqual([0xfff, 1]);
    gc.begin(); expect(gc.write(0x09)).toBe(true); gc.end();
    expect([d.code, d.pd, d.eePd]).toEqual([0xfff, 0, 3]);
    gc.begin(); expect(gc.write(0x06)).toBe(true); gc.end();
    expect([d.code, d.pd]).toEqual([1000, 3]);
    gc.begin(); expect(gc.write(0x05)).toBe(false); gc.end();
  });
});

function run(b: Builder, id: string, seconds: number) {
  const built = buildNetlist(b.doc);
  const e = new SimEngine();
  let con = '';
  const vo: number[] = [];
  let last: ReturnType<SimEngine['handle']> | null = null;
  for (let k = 0; k < Math.round(seconds / 0.1); k++) {
    last = e.handle({ seq: k + 1, netlist: built.netlist, advance: 0.1, restart: k === 0, watch: [], budgetMs: 1e9 });
    con += last.mcu?.find((m) => m.id === id)?.console ?? '';
    vo.push(analyze(b.doc, built, last.result, last.tones).parts.DAC1?.extra?.vout ?? NaN);
  }
  return { con, vo, an: analyze(b.doc, built, last!.result, last!.tones) };
}
const lines = (s: string, p: string) => s.split('\n').map((l) => l.trim().replace(/^>>> /, '')).filter((l) => l.startsWith(p));
const SCAN = "from machine import Pin, I2C\ni2c = I2C(0, sda=Pin(4), scl=Pin(5))\nprint('SCAN', [hex(a) for a in i2c.scan()])\n";

describe('MCP4725: วงจรโมดูล', () => {
  it('ข้อมูลขา/แคตตาล็อก/ไฟล์งาน · VOUT ในวงจร = VCC × EEPROM / 4096 · โหลด 220 Ω ดึงกระแสเกินพิกัด → แรงดันตก + เตือน · EEPROM เริ่มต้นตั้งได้', () => {
    expect(catalogEntry('mcp4725')?.name).toContain('MCP4725');
    expect(SUPPORT.mcp4725?.tested).toBe('full');
    const b = unoDacRig('x', null);
    expect(pinDefs(b.doc.parts.find((p) => p.id === 'DAC1')!).map((d) => d.name)).toEqual(['GND', 'VCC', 'SDA', 'SCL', 'A0', 'VOUT']);
    const errs: string[] = [];
    expect(validateCircuit(JSON.parse(JSON.stringify(b.doc)), errs, []), errs.join()).not.toBeNull();
    expect(parseProject(serializeProject('dac', b.doc, emptyWork())).ok).toBe(true);
    const x = run(b, 'UNO1', 0.2).an.parts.DAC1;
    expect(x.extra!.vout).toBeCloseTo(2.5, 2);
    expect(x.current).toBeCloseTo(210e-6, 5);
    const ld = unoDacRig('x', null);
    ld.doc = (setPartParams(ld.doc, 'DAC1', { eeprom: 4095 }) as { doc: typeof ld.doc }).doc;
    ld.part('resistor', onBoard('f25'), 'RL', { resistance: 220, span: 4 }).wire(H('g29'), H('bn29'), 'wrl', '#212121');
    const r = run(ld, 'UNO1', 0.2).an;
    // 5 V / 220 Ω = 22.7 mA > 15 mA: แรงดันตกเหลือ 15 mA × 220 Ω ≈ 3.3 V
    expect(r.parts.DAC1.extra!.vout).toBeCloseTo(15e-3 * 220, 1);
    expect(r.diagnostics.some((d) => d.partId === 'DAC1' && d.severity === 'warn' && d.message.includes('15 mA'))).toBe(true);
  });

  it('ที่อยู่: รุ่น A1 + A0 ปล่อย 0x62 · A0 ต่อ VCC 0x63 · รุ่น A0 0x60 · รุ่น A3 0x66', { timeout: 900000 }, () => {
    const scan = (variant: number, a0High: boolean) => {
      const b = picoDacRig();
      (b.doc.parts.find((p) => p.id === 'PICO1')!.params as { code: string }).code = SCAN;
      b.doc = (setPartParams(b.doc, 'DAC1', { variant }) as { doc: typeof b.doc }).doc;
      if (a0High) b.wire(H('h28'), H('h25'), 'wa0'); // A0 (คอลัมน์ 28) → VCC (คอลัมน์ 25)
      return lines(run(b, 'PICO1', 0.4).con, 'SCAN ')[0];
    };
    expect(scan(1, false)).toBe("SCAN ['0x62']");
    expect(scan(1, true)).toBe("SCAN ['0x63']");
    expect(scan(0, false)).toBe("SCAN ['0x60']");
    expect(scan(3, false)).toBe("SCAN ['0x66']");
  });
});

describe('MCP4725 ร่วมกับโค้ด', () => {
  it('Uno + Adafruit MCP4725 2.0.2 ต้นฉบับ: analogRead ตาม setVoltage (0/1024/2048/4095 → 0/256/512/1023) · setVoltage(3000, true) RDY/BSY = 0 แล้วละเลยคำสั่ง · PD 1 kΩ → 0 V · General Call wake-up / reset · คลื่นสามเหลี่ยมใน loop', { timeout: 900000 }, () => {
    expect(src).toContain('#include <Adafruit_MCP4725.h>');
    const { con, vo, an } = run(unoDacRig(src, hex), 'UNO1', 1.5);
    const want = ['POR C0 2048 0 2048', 'MID 512', 'V0 0', 'V1024 256', 'V2048 512', 'V4095 1023', 'BUSY 40 3000 0 2048', 'IGN 750', 'DONE C0 3000 0 3000', 'PD C2 3000 0 3000', 'PDV 0', 'WAKE 750', 'RST C0 3000 0 3000', 'RSTV 750'];
    expect(want.map((w) => lines(con, `${w.split(' ')[0]} `)[0]), con.slice(0, 400)).toEqual(want);
    // loop: คลื่นสามเหลี่ยมขั้น 512 ทุก 20 ms — ค่าที่แผงวัดเป็นค่าเฉลี่ยตามเวลาในแต่ละก้าว 0.1 s จึงตรวจเพียงว่าแรงดันเปลี่ยนไปมาในช่วง 0–5 V
    const lp = vo.slice(4);
    for (const v of lp) { expect(v).toBeGreaterThanOrEqual(-0.01); expect(v).toBeLessThanOrEqual(5.01); }
    expect(Math.max(...lp) - Math.min(...lp)).toBeGreaterThan(0.5);
    expect(an.diagnostics.filter((d) => d.severity === 'danger' || d.severity === 'warn'), JSON.stringify(an.diagnostics)).toEqual([]);
  });

  const PICO_EXPECT = (con: string) => {
    const want = ["SCAN ['0x62']", "POR ['0xc0', 2048, 0, 2048] 1650", 'FAST 4095 3299', 'W1024 1024 825', 'REP 2048', 'PART 2048', 'RSV 2048', "EEW ['0x44', 4000, 0, 2048]", 'IGN 4000',
      "EED ['0xc4', 4000, 2, 4000] 0", "WAKE ['0xc0', 4000, 2, 4000] 3223", "RST ['0xc4', 4000, 2, 4000] 0"];
    expect(want.map((w) => lines(con, `${w.split(' ')[0]} `)[0]), con.slice(-700)).toEqual(want);
  };
  it('Pico + MicroPython (VCC 3.3 V): สถานะหลังจ่ายไฟ · Fast Mode · Write DAC · ชุดซ้ำ/ไม่ครบ/สงวน · DAC + EEPROM (PD 100 kΩ) · ละเลยระหว่างเขียน · General Call · ADC อ่าน VOUT', { timeout: 900000 }, () => {
    const { con, an } = run(picoDacRig(), 'PICO1', 1);
    PICO_EXPECT(con);
    expect(an.diagnostics.filter((d) => d.partId === 'DAC1')).toEqual([]);
  });

  it.skipIf(!paths)('ESP32 DevKitC (QEMU) + MicroPython: โค้ดเดียวกับ Pico (I2C0 IO21/IO22, ADC IO34) ได้ผลเท่ากัน', { timeout: 900000 }, () => {
    const { con, an } = runEsp(espDacRig(), 5, 0.1);
    PICO_EXPECT(con);
    expect(an.diagnostics.filter((d) => d.severity === 'danger' || d.severity === 'warn'), JSON.stringify(an.diagnostics)).toEqual([]);
  });
});
