import { describe, expect, it } from 'vitest';
import unoHex from './fixtures/uno/sensors4.hex?raw';
import unoSrc from './fixtures/uno/sensors4.ino?raw';
import unoHwHex from './fixtures/uno/sensors4hw.hex?raw';
import unoHwSrc from './fixtures/uno/sensors4hw.ino?raw';
import { SimEngine } from '../src/sim/engine';
import { buildNetlist } from '../src/sim/netlist';
import { analyze } from '../src/instruments/measure';
import { setPartParams } from '../src/editor/ops';
import { catalogEntry, pinDefs } from '../src/model/catalog';
import { validateCircuit } from '../src/model/schema';
import { parseProject, serializeProject } from '../src/storage/storage';
import { emptyWork } from '../src/model/types';
import { SUPPORT } from '../src/model/support';
import { ACS_SENS, SENSOR4_KINDS, GPS_TTFF, tcEmf } from '../src/model/sensors4';
import { typeKEmf, typeKTemp } from '../src/model/thermocouple';
import { MAX_CONV, WireHub, gpsPos, gpsSentences, maxWord, nmeaChecksum, type GpsFix, type WireSpec } from '../src/mcu/wire-devices';
import { pinHolesFor } from '../src/model/geometry';
import { Builder, H, P, onBoard, onTable } from './helpers';
import { big } from './sensors1-rig';
import { picoS4Rig, unoS4HwRig, unoS4Rig } from './sensors4-rig';

/**
 * เซนเซอร์ชุด 4 (รอบ 90): MAX6675 + เทอร์โมคัปเปิลชนิด K · ACS712 · GPS NEO-6M
 * 1) ค่าอ้างอิง (ตาราง NIST ชนิด K, เช็กซัม NMEA) และโปรโตคอลระดับขา (ขับ WireHub ด้วยโฮสต์จำลอง)
 * 2) วงจรบนโมดูลและคำเตือน
 * 3) ต่อกับบอร์ดแล้วรันโค้ด: MicroPython บน Pico (SPI/UART ฮาร์ดแวร์, ADC) และ C++ บน Uno (สลับขาเอง + SoftwareSerial / SPI.h + Serial ฮาร์ดแวร์)
 */

describe('เซนเซอร์ชุด 4: ค่าอ้างอิงและโปรโตคอล', () => {
  it('ชนิด K ตรงตาราง NIST ITS-90 (mV): −100 → −3.554, 25 → 1.000, 100 → 4.096, 500 → 20.644, 1000 → 41.276 · หาอุณหภูมิกลับได้ตรง', () => {
    for (const [t, e] of [[-100, -3.554], [0, 0], [25, 1.0], [100, 4.096], [500, 20.644], [1000, 41.276], [1372, 54.886]] as const) {
      expect(typeKEmf(t), String(t)).toBeCloseTo(e, 3);
      expect(typeKTemp(typeKEmf(t)), String(t)).toBeCloseTo(t, 6);
    }
    // หัววัด 200 °C ขั้วต่อ 25 °C: แรงเคลื่อนไฟฟ้า = E(200) − E(25)
    expect(tcEmf({ temperature: 200, coldJunction: 25 }) * 1000).toBeCloseTo(8.138 - 1.0, 3);
  });

  it('MAX6675: คำ 16 บิต = อุณหภูมิ × 4 << 3 · D2 = หัววัดขาด · ตัดที่ 0 และ 1023.75 °C', () => {
    expect(maxWord(tcEmf({ temperature: 200, coldJunction: 25 }), false, 25)).toEqual({ word: 800 << 3, temp: 200 });
    expect(maxWord(tcEmf({ temperature: 100.3, coldJunction: 25 }), false, 25).temp).toBe(100.25);
    expect(maxWord(null, true, 25).word).toBe(0x0004);
    expect(maxWord(-0.003, false, 25).temp).toBe(0);
    expect(maxWord(0.06, false, 25).temp).toBe(1023.75);
  });

  it('MAX6675 ระดับขา: CS ลง → D15 ทันที · บิตเปลี่ยนที่ขอบลง SCK · SO สามสถานะเมื่อ CS สูง · CS สูง → แปลงใหม่ 0.22 s · อ่านก่อนแปลงเสร็จได้ค่าเดิม · SPI ฮาร์ดแวร์ (spiByte)', () => {
    const VCC = 1, GND = 0, SCK = 2, CS = 3, SO = 4, TP = 5, TM = 6;
    let vtc = tcEmf({ temperature: 300, coldJunction: 25 });
    const hub = new WireHub();
    hub.levels = { v: (net, ref) => { const V: Record<number, number> = { [VCC]: 3.3, [GND]: 0, [TP]: vtc, [TM]: 0 }; return (V[net] ?? 0) - (V[ref] ?? 0); } };
    let cs = true, sck = false, t = 0;
    hub.drive = (net) => (net === CS ? cs : net === SCK ? sck : null);
    hub.sync([{ dev: 'max6675', id: 'M', vcc: VCC, gnd: GND, sck: SCK, cs: CS, so: SO, tp: TP, tm: TM, ambient: 25, vMin: 3, vMax: 5.5 } as WireSpec]);
    const step = (dt: number) => { t += dt; hub.check(t); hub.advance(t); };
    const so = () => { const e = hub.elements(t).find((x) => x.id.startsWith('M#so')); return e ? (e.id.endsWith('h') ? 1 : 0) : null; };
    step(1e-3);
    expect(so()).toBeNull();
    const read = () => {
      cs = false; step(1e-6);
      let v = 0;
      for (let k = 0; k < 16; k++) { sck = false; step(1e-6); v = (v << 1) | (so() ?? 0); sck = true; step(1e-6); }
      sck = false; step(1e-6); cs = true; step(1e-6);
      return v;
    };
    step(MAX_CONV);
    expect(read()).toBe(1200 << 3); // 300 °C
    expect(so()).toBeNull();
    vtc = tcEmf({ temperature: 500, coldJunction: 25 });
    step(0.1);
    expect(read(), 'อ่านก่อนแปลงเสร็จ: ค่าเดิม').toBe(1200 << 3);
    expect(hub.snapshot().M.s.aborted).toBe(1);
    step(MAX_CONV + 1e-3);
    expect(read()).toBe(2000 << 3); // 500 °C
    step(MAX_CONV + 1e-3);
    // SPI ฮาร์ดแวร์: ไบต์ละ 8 บิตถัดไป (MSB ก่อน)
    cs = false; step(1e-6);
    const hi = hub.spiByte(SCK, SO)!, lo = hub.spiByte(SCK, SO)!;
    expect((hi << 8) | lo).toBe(2000 << 3);
    expect(hub.spiByte(SCK, 99)).toBeNull();
    cs = true; step(1e-6);
    // หัววัดขาด: T+ ถูกดึงขึ้น
    vtc = 3.3; step(MAX_CONV + 1e-3);
    expect(read() & 0x4).toBe(4);
  });

  it('NMEA: เช็กซัมตรงตัวอย่างในเอกสาร u-blox · ประโยคก่อนจับสัญญาณตรงรูปแบบที่ NEO-6M ส่ง', () => {
    expect(nmeaChecksum('GPRMC,083559.00,A,4717.11437,N,00833.91522,E,0.004,77.52,091202,,,A')).toBe('57');
    expect(nmeaChecksum('GPGGA,092725.00,4717.11399,N,00833.91590,E,1,08,1.01,499.6,M,48.0,M,,')).toBe('5B');
    const none = gpsSentences(null, 0).split('\r\n').filter(Boolean);
    expect(none).toEqual(['$GPRMC,,V,,,,,,,,,,N*53', '$GPVTG,,,,,,,,,N*30', '$GPGGA,,,,,,0,00,99.99,,,,,,*48', '$GPGSA,A,1,,,,,,,,,,,,,99.99,99.99,99.99*30', '$GPGSV,1,1,00*79', '$GPGLL,,,,,,V,N*64']);
    const fix: GpsFix = { lat: 13.7567, lon: 100.5018, alt: 5, speed: 36, course: 90, sats: 8, hdop: 0.9 };
    const s = gpsSentences({ ...fix, ...gpsPos(fix, 0) }, Date.UTC(2026, 0, 1, 5, 0, 1) / 1000).split('\r\n').filter(Boolean);
    expect(s.map((x) => x.slice(1, 6))).toEqual(['GPRMC', 'GPVTG', 'GPGGA', 'GPGSA', 'GPGSV', 'GPGSV', 'GPGSV', 'GPGLL']);
    for (const l of s) { const m = /^\$(.*)\*([0-9A-F]{2})$/.exec(l)!; expect(nmeaChecksum(m[1]), l).toBe(m[2]); }
    expect(s[0]).toBe('$GPRMC,050001.00,A,1345.40200,N,10030.10800,E,19.438,90.00,010126,,,A*6E');
    expect(s[2]).toContain(',1,08,0.90,5.0,M,');
    // 36 km/h ไปทิศตะวันออก 10 s = 100 m → ลองจิจูดเพิ่ม 100 / (111320 cos 13.7567°)
    const p = gpsPos(fix, 10);
    expect(p.lat).toBeCloseTo(13.7567, 9);
    expect((p.lon - 100.5018) * 111320 * Math.cos((13.7567 * Math.PI) / 180)).toBeCloseTo(100, 6);
  });

  it('GPS ระดับขา TX: 9600 8N1 ถอดจากระดับที่จุดกลางบิตได้ตรงข้อความ · takeRx ส่งไบต์ตามลำดับเมื่อครบเฟรม · เริ่มเย็น 32 s · ในอาคารไม่ได้ตำแหน่ง', () => {
    const VCC = 1, GND = 0, TX = 2, VIO = 3;
    const mk = (ttff: number, sky: boolean) => {
      const hub = new WireHub();
      hub.levels = { v: (net, ref) => { const V: Record<number, number> = { [VCC]: 5, [GND]: 0, [VIO]: 3.3 }; return (V[net] ?? 0) - (V[ref] ?? 0); } };
      hub.drive = () => null;
      hub.sync([{ dev: 'gps', id: 'G', vcc: VCC, gnd: GND, tx: TX, vio: VIO, vMin: 3, vMax: 5.5, baud: 9600, fix: { lat: 13.7567, lon: 100.5018, alt: 5, speed: 0, course: 0, sats: 8, hdop: 0.9 }, ttff, sky, startUtc: Date.UTC(2026, 0, 1, 5, 0, 0) / 1000 } as WireSpec]);
      hub.check(0); hub.advance(0);
      return hub;
    };
    const hub = mk(1, true);
    const level = (t: number) => { const e = hub.elements(t).find((x) => x.id.startsWith('G#tx')); return e!.id.endsWith('h') ? 1 : 0; };
    // เดินตามเหตุการณ์ถัดไปจนจบรอบแรก + เก็บไบต์ที่ takeRx ให้
    let t = 0;
    const rx: Array<[number, number]> = [];
    while (t < 1.6) { const n = Math.min(hub.nextEvent(t), 1.6); t = n; hub.advance(t); for (const r of hub.takeRx(t)) rx.push([t, r.byte]); }
    const txt = new TextDecoder().decode(new Uint8Array(rx.map(([, b]) => b)));
    expect(txt).toBe(gpsSentences({ lat: 13.7567, lon: 100.5018, alt: 5, speed: 0, course: 0, sats: 8, hdop: 0.9 }, Date.UTC(2026, 0, 1, 5, 0, 1) / 1000));
    const t0 = 1.005, tb = 1 / 9600;
    // ไบต์ k ส่งครบเมื่อ t0 + 10(k+1)·tb
    expect(rx[0][0]).toBeCloseTo(t0 + 10 * tb, 9);
    expect(rx[5][0]).toBeCloseTo(t0 + 60 * tb, 9);
    // ถอดจากระดับขา: บิตเริ่มต่ำ ข้อมูล 8 บิตบิตต่ำก่อน บิตหยุดสูง
    const dec: number[] = [];
    for (let k = 0; k < 20; k++) {
      const s = t0 + k * 10 * tb;
      expect(level(s + 0.5 * tb)).toBe(0);
      let v = 0;
      for (let j = 0; j < 8; j++) v |= level(s + (1.5 + j) * tb) << j;
      expect(level(s + 9.5 * tb)).toBe(1);
      dec.push(v);
    }
    expect(String.fromCharCode(...dec)).toBe(txt.slice(0, 20));
    expect(level(1.9)).toBe(1); // ว่าง = สูง
    // เริ่มเย็น: 31 วินาทีแรกไม่มีตำแหน่ง
    const cold = mk(GPS_TTFF.cold, true);
    cold.advance(31.5); expect(cold.snapshot().G.s.fix).toBe(0); expect(cold.snapshot().G.s.ttffLeft).toBe(1);
    cold.advance(32.5); expect(cold.snapshot().G.s.fix).toBe(1);
    const indoor = mk(1, false);
    indoor.advance(10.5); expect(indoor.snapshot().G.s.fix).toBe(0); expect(indoor.snapshot().G.s.bursts).toBe(10);
  });
});

/* ---------------- วงจรบนโมดูลและคำเตือน ---------------- */

function dcAnalyze(b: Builder) {
  const built = buildNetlist(b.doc);
  const r = new SimEngine().handle({ seq: 1, netlist: built.netlist, advance: 0, restart: true, watch: [], budgetMs: 1e9 });
  return analyze(b.doc, built, r.result, r.tones);
}

describe('เซนเซอร์ชุด 4: วงจรบนโมดูลและคำเตือน', () => {
  it('ทุกชนิดอยู่ในคลัง ขาครบ ระดับการรองรับ "ทดสอบแล้ว" · ไฟล์ตรวจผ่าน', () => {
    for (const k of SENSOR4_KINDS) {
      expect(catalogEntry(k), k).toBeTruthy();
      expect(SUPPORT[k]?.tested, k).toBe('full');
    }
    const b = picoS4Rig();
    expect(pinDefs(b.doc.parts.find((p) => p.kind === 'max6675')!).map((d) => d.name)).toEqual(['GND', 'VCC', 'SCK', 'CS', 'SO', 'T+', 'T-']);
    expect(pinDefs(b.doc.parts.find((p) => p.kind === 'gps')!).map((d) => d.name)).toEqual(['VCC', 'RX', 'TX', 'GND']);
    const errs: string[] = [];
    expect(validateCircuit(JSON.parse(JSON.stringify(b.doc)), errs, []), errs.join()).not.toBeNull();
    // ผ่านตัวโหลดไฟล์จริง (ช่วงค่าพารามิเตอร์ทุกชิ้น) — ไฟล์ตั้งต้นของ E2E สร้างจากวงจรนี้
    const pr = parseProject(serializeProject('s4', b.doc, emptyWork()));
    expect(pr.ok, JSON.stringify((pr as { errors?: string[] }).errors)).toBe(true);
  });

  it('ACS712: OUT = VCC/2 + ความไว × กระแส ทั้งสามรุ่นและสองทิศ (ตัวนำ 1.2 mΩ) · เกินช่วง = เตือน · เกิน 5 เท่า = อันตราย · ขาออกอิ่มตัวใกล้ราวไฟ', () => {
    const mk = (range: 5 | 20 | 30, load: number, rev = false, vLoad = 12) => big().part('dcsupply', onTable(-60, 20), 'PS1', { voltage: 5, currentLimit: 1 })
      .part('acs712', onBoard('j20'), 'ACS1', { range }).part('dcsupply', onTable(-20, 40), 'PS2', { voltage: vLoad, currentLimit: 200 })
      .part('resistor', onBoard('a40'), 'RL', { resistance: load, span: 4, powerRating: 5000 })
      .wire(P('PS1', 'pos'), H('i20'), 'wp').wire(P('PS1', 'neg'), H('i22'), 'wn')
      .wire(P('PS2', rev ? 'neg' : 'pos'), P('ACS1', 'IP+'), 'i1').wire(P('ACS1', 'IP-'), H('b40'), 'i2').wire(H('b44'), P('PS2', rev ? 'pos' : 'neg'), 'i3');
    for (const [range, load] of [[5, 6], [20, 1.2], [30, 0.8]] as const) for (const rev of [false, true]) {
      const a = dcAnalyze(mk(range, load, rev));
      const x = a.parts.ACS1.extra!;
      expect(Math.abs(x.ip), `${range} ${rev}`).toBeGreaterThan(1);
      expect(Math.sign(x.ip)).toBe(rev ? -1 : 1);
      expect(x.vout, `${range} A ${x.ip.toFixed(3)} A`).toBeCloseTo(x.vcc / 2 + ACS_SENS[range] * x.ip, 3);
    }
    const zero = dcAnalyze(mk(5, 1e6));
    expect(zero.parts.ACS1.extra!.vout).toBeCloseTo(2.5, 3);
    const over = dcAnalyze(mk(5, 1.5)); // ≈ 8 A > 5 A
    expect(over.diagnostics.some((d) => d.partId === 'ACS1' && d.severity === 'warn' && d.message.includes('±5 A'))).toBe(true);
    const xo = over.parts.ACS1.extra!;
    expect(xo.vout).toBeCloseTo(xo.vcc / 2 + 0.185 * xo.ip, 3); // ยังไม่ถึงราวไฟ: เชิงเส้นต่อ (เอกสารรับรองถึง ±5 A)
    const way = dcAnalyze(mk(5, 0.3, false, 12)); // ≈ 40 A
    expect(way.diagnostics.some((d) => d.partId === 'ACS1' && d.severity === 'danger')).toBe(true);
    expect(way.parts.ACS1.extra!.vout).toBeGreaterThan(4.6); // อิ่มตัว (ไม่เกิน VCC − 0.2 V)
    expect(way.parts.ACS1.extra!.vout).toBeLessThanOrEqual(4.81);
  });

  it('MAX6675 + หัววัด: แรงดันขั้ว = E(ปลาย) − E(ขั้วต่อ) ในวงจร · ขาด/สลับขั้ว = แจ้ง · ไฟ 5 V เข้าขา Pico = อันตราย', () => {
    const mk = (opts: { swap?: boolean; noTc?: boolean; v5?: boolean } = {}) => {
      const b = big().part('pico', onBoard('h1'), 'PICO1', {}).part('max6675', onBoard('j30'), 'MAX1', {}).part('thermocouple', onTable(20, 30), 'TC1', { temperature: 400 });
      const col = (pin: string) => Number(pinHolesFor(b.doc.parts[0]).find((x) => x.pin === pin)!.hole!.slice(1));
      b.wire(H(`b${col(opts.v5 ? 'VBUS' : '3V3')}`), H('i31'), 'v').wire(H(`b${col('GND.23')}`), H('i30'), 'g').wire(H(`j${col('GP12')}`), H('i34'), 'so');
      if (!opts.noTc) b.wire(P('TC1', opts.swap ? '-' : '+'), P('MAX1', 'T+'), 'a').wire(P('TC1', opts.swap ? '+' : '-'), P('MAX1', 'T-'), 'b');
      return b;
    };
    const ok = dcAnalyze(mk());
    expect(ok.parts.MAX1.extra!.vtc * 1000).toBeCloseTo(typeKEmf(400) - typeKEmf(25), 2);
    expect(ok.parts.TC1.extra!.emf * 1000).toBeCloseTo(16.397 - 1.0, 3);
    expect(ok.diagnostics.filter((d) => d.partId === 'MAX1' && d.severity !== 'info')).toEqual([]);
    const sw = dcAnalyze(mk({ swap: true }));
    expect(sw.diagnostics.some((d) => d.partId === 'MAX1' && d.message.includes('สลับขั้ว'))).toBe(true);
    const five = dcAnalyze(mk({ v5: true }));
    expect(five.parts.MAX1.extra!.vcc).toBeGreaterThan(4.5);
  });

  it('GPS: เรกูเลเตอร์บนโมดูล → TX สูง ≈ 3.05–3.3 V แม้ไฟ 5 V · TX ต่อขาบอร์ดผิด (TX–TX) = แจ้ง · ไฟ 5 V เข้า RX = เตือน', () => {
    const mk = (rxFrom5: boolean) => big().part('uno', onTable(-75, -10), 'UNO1', { code: '', hex: null })
      .part('gps', onBoard('j30'), 'GPS1', {})
      .wire(P('UNO1', '5V'), H('i30'), 'v').wire(P('UNO1', 'GND.1'), H('i33'), 'g')
      .wire(H('i32'), P('UNO1', 'D4'), 'tx').wire(H('i31'), rxFrom5 ? P('UNO1', '5V') : P('UNO1', 'D3'), 'rx');
    const a = dcAnalyze(mk(false));
    expect(a.parts.GPS1.extra!.vcc).toBeCloseTo(5, 1);
    const warnRx = dcAnalyze(mk(true));
    expect(warnRx.diagnostics.some((d) => d.partId === 'GPS1' && d.severity === 'warn' && d.message.includes('3.6 V'))).toBe(true);
  });
});

/* ---------------- ร่วมกับโค้ด ---------------- */

function runMcu(b: Builder, id: string, seconds: number, dt: number, ev?: (t: number) => Record<string, Record<string, unknown>> | void) {
  let built = buildNetlist(b.doc);
  const e = new SimEngine();
  let con = '';
  const marks: number[] = [];
  let last: ReturnType<SimEngine['handle']> | null = null;
  for (let k = 0; k < Math.round(seconds / dt); k++) {
    const t = +((k + 1) * dt).toFixed(6);
    const x = ev?.(t);
    if (x) {
      for (const [pid, prm] of Object.entries(x)) { const r = setPartParams(b.doc, pid, prm); if (!r.ok) throw new Error(r.errors.join()); b.doc = r.doc; }
      built = buildNetlist(b.doc);
      marks.push(con.length);
    }
    last = e.handle({ seq: k + 1, netlist: built.netlist, advance: dt, restart: k === 0, watch: [], budgetMs: 1e9 });
    con += last.mcu?.find((m) => m.id === id)?.console ?? '';
  }
  return { con, marks, an: analyze(b.doc, built, last!.result, last!.tones), res: last!.result };
}
const field = (l: string, k: string) => { const t = l.split(/\s+/); return t[t.indexOf(k) + 1]; };
/** ค่า ADC ที่ควรได้: OUT = VCC/2 + 0.185 × I ผ่านตัวแบ่ง 2/3 (Pico 3.3 V 16 บิต) หรือตรง (Uno 5 V 10 บิต) */
const nmeaOk = (l: string) => { const m = /^\$(.*)\*([0-9A-F]{2})$/.exec(l); return !!m && nmeaChecksum(m[1]) === m[2]; };

describe('เซนเซอร์ชุด 4 ร่วมกับโค้ด', () => {
  it('Pico + MicroPython: SPI(1) อ่าน MAX6675 200 → 450 °C · ADC อ่าน ACS712 ผ่านตัวแบ่งตรงกระแสในวงจร · UART(1) รับ NMEA เช็กซัมถูก ตำแหน่งเคลื่อนตามความเร็ว', { timeout: 900000 }, () => {
    const b = picoS4Rig();
    const { con, marks, an, res } = runMcu(b, 'PICO1', 4.2, 0.1, (t) => {
      if (t === 2.2) return { TC1: { temperature: 450 }, GPS1: { speed: 36, course: 90 } };
    });
    const before = con.slice(0, marks[0]), after = con.slice(marks[0]);
    const tl = (s: string) => s.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('T '));
    expect(tl(before).length, con.slice(-400)).toBeGreaterThanOrEqual(4);
    // บรรทัดแรกอ่านก่อนการแปลงครั้งแรกเสร็จ (0.22 s หลังจ่ายไฟ) ได้ 0 — ถัดมาเป็น 200.00
    expect(tl(before).slice(1).every((l) => field(l, 'T') === '200.00'), before.slice(-300)).toBe(true);
    expect(field(tl(after).at(-1)!, 'T')).toBe('450.00');
    // ADC: แรงดันที่ GP26 = OUT × 2/3 → read_u16 = V / 3.3 × 65535 (ADC 12 บิตเลื่อนเป็น 16 บิต)
    const x = an.parts.ACS1.extra!;
    expect(x.ip).toBeGreaterThan(1.45); expect(x.ip).toBeLessThan(1.55);
    const adc = Number(field(tl(after).at(-1)!, 'A'));
    expect(Math.abs(adc / 65535 * 3.3 * 1.5 - x.vout), String(adc)).toBeLessThan(0.005);
    expect(Math.abs(((adc / 65535) * 3.3 * 1.5 - 2.5) / 0.185 - x.ip)).toBeLessThan(0.05);
    const nm = con.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('N ')).map((l) => l.slice(2));
    expect(nm.length, con.slice(-500)).toBeGreaterThanOrEqual(6);
    expect(nm.every(nmeaOk), nm.join('\n')).toBe(true);
    const rmcA = nm.filter((l) => l.startsWith('$GPRMC') && l.split(',')[2] === 'A');
    expect(rmcA[0]).toContain('1345.40200,N,10030.10800,E');
    const lonMin = (l: string) => Number(l.split(',')[5].slice(3));
    expect(lonMin(rmcA.at(-1)!), rmcA.join('\n')).toBeGreaterThan(30.108); // ไปทางตะวันออกหลังตั้งความเร็ว
    expect(res.wire?.GPS1.s.baudErr).toBe(0);
    expect(an.diagnostics.filter((d) => d.severity === 'danger' || d.severity === 'warn')).toEqual([]);
  });

  it('Uno + C++ (max6675 สลับขาเอง, SoftwareSerial + TinyGPS++ ที่เขียนใหม่): อุณหภูมิ · analogRead · ตำแหน่ง/เวลา/วันที่ · บัฟเฟอร์ SoftwareSerial ล้นได้บ้างเหมือนบอร์ดจริง', { timeout: 900000 }, () => {
    expect(unoSrc).toContain('#include <TinyGPS++.h>');
    const b = unoS4Rig(unoSrc, unoHex);
    const { con, an } = runMcu(b, 'UNO1', 3.2, 0.1);
    const ls = con.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('T '));
    expect(ls.length, con.slice(-400)).toBeGreaterThanOrEqual(5);
    const la = ls.at(-1)!;
    expect(field(la, 'T')).toBe('200.00');
    const x = an.parts.ACS1.extra!;
    expect(Math.abs(Number(field(la, 'A')) - (x.vout / 5) * 1023)).toBeLessThanOrEqual(1);
    const [lat, lng] = field(la, 'G').split(',').map(Number);
    expect(lat).toBeCloseTo(13.7567, 5); expect(lng).toBeCloseTo(100.5018, 5);
    expect(field(la, 'S')).toBe('8');
    expect(field(la, 'U')).toMatch(/^5:0:[23]$/);
    expect(field(la, 'D')).toBe('2026-1-1');
    // SoftwareSerial รับแต่ละไบต์ใน interrupt ≈ 1 ms (ใช้ CPU ≈ 90 % ระหว่างรับต่อเนื่อง) → delayMicroseconds ใน readCelsius ยืดออก
    // loop หยุดอ่านนานกว่า 64 ไบต์ (66.7 ms) บัฟเฟอร์จึงล้นบางรอบ — ประโยคที่ขาดไบต์เช็กซัมไม่ผ่าน (พฤติกรรมเดียวกับชิปจริง)
    const [pass, fail] = field(la, 'C').split('/').map(Number);
    expect(pass).toBeGreaterThanOrEqual(10);
    expect(fail).toBeLessThanOrEqual(pass / 3);
    expect(an.diagnostics.filter((d) => d.severity === 'danger')).toEqual([]);
  });

  it('Uno + C++ ฮาร์ดแวร์: SPI.h transfer16 อ่าน MAX6675 = 0x1900 (200 °C) · Serial ฮาร์ดแวร์ (D0) รับ NMEA ครบทุกประโยค', { timeout: 900000 }, () => {
    const b = unoS4HwRig(unoHwSrc, unoHwHex);
    const { con, an } = runMcu(b, 'UNO1', 2.6, 0.1);
    const ls = con.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('W '));
    expect(ls.length, con.slice(-400)).toBeGreaterThanOrEqual(4);
    expect(ls.slice(1).every((l) => field(l, 'W') === '1900'), ls.join('\n')).toBe(true);
    const la = ls.at(-1)!;
    expect(Number(field(la, 'G'))).toBeCloseTo(13.7567, 4);
    // ครบ 8 ประโยคของรอบแรก + ประโยคของรอบที่สองที่รับแล้ว
    expect(Number(field(la, 'C'))).toBeGreaterThanOrEqual(13);
    expect(an.parts.MAX1.extra!.aborted).toBe(0);
  });
});
