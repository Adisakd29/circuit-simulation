import { describe, expect, it } from 'vitest';
import { Builder, H, P, onBoard, onTable, simulate } from './helpers';
import { BOARD_SPECS, allGroups, allHoles, groupHoles, groupLabel, holeInfo, holeOnBoard, xrayStrips } from '../src/model/breadboard';
import { addPart, setBoardModel } from '../src/editor/ops';
import { computeConnectivity, describeNet, netOfTerminal } from '../src/connectivity/connectivity';
import { checkPlacement, pinHolesFor } from '../src/model/geometry';
import { parseProject, serializeProject } from '../src/storage/storage';
import { emptyWork, type CircuitDoc } from '../src/model/types';
import { SimEngine, type EngineResponse } from '../src/sim/engine';
import { buildNetlist } from '../src/sim/netlist';

/**
 * รอบ 106: เบรดบอร์ด Mini 170 จุด และ 830 จุดรางไฟแยกครึ่ง
 *   Mini 170: Core Electronics BB170 (45.7 × 35.6 × 9.4 mm, 17 แถว × 2 ฝั่ง × 5 รู = 34 แถบ, ไม่มีรางไฟ) · Pololu 170-Point (47 × 35 mm)
 *   รางแยกครึ่ง: Adafruit Learn "Breadboards for Beginners" (เส้นรางขาดตรงกลาง = รางไม่ต่อเนื่อง ต่อสายข้ามเอง) · SparkFun "How to Use a Breadboard"
 */
const as = (model: 'MINI-170' | 'MB-102-SPLIT' | 'MB-102') => {
  const b = new Builder();
  const r = setBoardModel(b.doc, 'bb1', model);
  if (!r.ok) throw new Error(r.errors.join());
  b.doc = r.doc;
  return b;
};

class Run {
  e = new SimEngine(); nl; t = 0; console = ''; last!: EngineResponse;
  constructor(doc: CircuitDoc) { this.nl = buildNetlist(doc).netlist; this.step(0, true); }
  step(dt: number, restart = false) {
    this.last = this.e.handle({ seq: 1, netlist: this.nl, advance: dt, restart, watch: [], budgetMs: 1e9 });
    this.t = this.last.t;
    for (const m of this.last.mcu ?? []) this.console += m.console;
    return this.last;
  }
  until(pred: () => boolean, maxS = 6, dt = 0.05) { for (let k = 0; k < maxS / dt && !pred(); k++) this.step(dt); return pred(); }
}
const ledI = (r: Run) => Math.abs(r.last.result.elements['LED1']?.current ?? 0);
/** MicroPython: GP15 สูงค้าง แล้วพิมพ์ READY */
const PICO_ON = 'from machine import Pin\nPin(15, Pin.OUT).value(1)\nprint("READY")\n';

describe('เบรดบอร์ด Mini 170 จุด', () => {
  it('170 จุด = 17 คอลัมน์ × a–j · 34 กลุ่มละ 5 รู · ไม่มีรางไฟ · ขนาดตาม BB170', () => {
    const h = allHoles('MINI-170');
    expect(h.length).toBe(170);
    expect(h.every((x) => /^[a-j]\d+$/.test(x.name))).toBe(true);
    const g = allGroups('MINI-170');
    expect(g.length).toBe(34);
    expect(g.every((k) => groupHoles(k, 'MINI-170').length === 5)).toBe(true);
    expect(holeOnBoard('a17', 'MINI-170')).toBe(true);
    expect(holeOnBoard('a18', 'MINI-170')).toBe(false);
    expect(holeOnBoard('tp2', 'MINI-170')).toBe(false);
    expect(BOARD_SPECS['MINI-170'].mm).toEqual({ w: 45.7, h: 35.6, t: 9.4 });
    const xs = xrayStrips('MINI-170');
    expect(xs.length).toBe(34);
    expect(xs.every((s) => s.kind === 'col' && s.holes === 5 && s.x0 === s.x1)).toBe(true);
  });

  it('เปลี่ยนเป็น Mini ไม่ได้ถ้ามีสายที่รางไฟหรืออุปกรณ์เลยคอลัมน์ 17 — บอกเหตุผล · วางอุปกรณ์ที่คอลัมน์ 18 ไม่ได้', () => {
    const b = new Builder().part('dcsupply', onTable(-40, 0), 'PS1', { voltage: 5 }).wire(P('PS1', 'pos'), H('tp2'), 'w1');
    const r = setBoardModel(b.doc, 'bb1', 'MINI-170');
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.errors.join()).toContain('ไม่มีรางไฟ');
    const c = new Builder().part('resistor', onBoard('a20'), 'R1');
    expect(setBoardModel(c.doc, 'bb1', 'MINI-170').ok).toBe(false);
    const m = as('MINI-170');
    expect(addPart(m.doc, 'resistor', onBoard('a15'), 'R1').ok).toBe(false); // a15–a19: ขาที่ a19 อยู่นอกบอร์ด
    expect(addPart(m.doc, 'resistor', onBoard('a13'), 'R1').ok).toBe(true);  // a13–a17
  });

  it('วงจรจริง: แหล่งจ่าย 5 V → R 1 kΩ → LED บน Mini — กระแสเท่ากับวงจรเดียวกันบน CL-400 · LED ข้ามร่องกลางไม่ลัดวงจร', () => {
    const mk = (b: Builder) => b.part('dcsupply', onTable(-40, 0), 'PS1', { voltage: 5 })
      .part('resistor', onBoard('a3'), 'R1', { resistance: 1000 }) // a3–a7
      .part('led', onBoard('c7'), 'LED1') // A c7 · K c8
      .wire(P('PS1', 'pos'), H('b3'), 'w1').wire(P('PS1', 'neg'), H('d8'), 'w2');
    const onMini = simulate(mk(as('MINI-170')).doc).analysis.parts.LED1.current;
    const onCl = simulate(mk(new Builder()).doc).analysis.parts.LED1.current;
    expect(onMini).toBeGreaterThan(2.5e-3);
    expect(onMini).toBeLessThan(3.5e-3);
    expect(onMini).toBeCloseTo(onCl, 12);
    // กลุ่ม a–e กับ f–j ของคอลัมน์เดียวกันไม่เชื่อมกัน (ร่องกลาง)
    const c = computeConnectivity(mk(as('MINI-170')).doc);
    expect(netOfTerminal(c, H('e8'))).not.toBe(netOfTerminal(c, H('f8')));
  });

  it('Pico (MicroPython จริง) วางบนโต๊ะ ต่อสายเข้า Mini: GP15 → 220 Ω → LED → GND ได้กระแส 3–6 mA', () => {
    const b = as('MINI-170').part('pico', onTable(-60, 10), 'PICO1', { code: PICO_ON, autorun: true })
      .part('resistor', onBoard('a3'), 'R1', { resistance: 220 }) // a3–a7
      .part('led', onBoard('c7'), 'LED1')
      .wire(P('PICO1', 'GP15'), H('b3'), 'w1').wire(P('PICO1', 'GND.18'), H('d8'), 'w2');
    const r = new Run(b.doc);
    expect(r.until(() => r.console.includes('READY'))).toBe(true);
    r.step(0.05);
    expect(ledI(r)).toBeGreaterThan(3e-3);
    expect(ledI(r)).toBeLessThan(6e-3);
  });
});

describe('เบรดบอร์ด 830 จุด รางไฟแยกครึ่ง (MB-102-SPLIT)', () => {
  it('830 จุดเหมือน MB-102 · รางแต่ละเส้นเป็นสองกลุ่ม 25 รู (2–30 | 32–60) · พื้นที่หลักเหมือนเดิม', () => {
    expect(allHoles('MB-102-SPLIT').length).toBe(830);
    expect(allGroups('MB-102-SPLIT').length).toBe(63 * 2 + 8);
    for (const p of ['tp', 'tn', 'bn', 'bp']) {
      const a = groupHoles(`rail-${p}-0`, 'MB-102-SPLIT'), z = groupHoles(`rail-${p}-1`, 'MB-102-SPLIT');
      expect(a.length).toBe(25); expect(z.length).toBe(25);
      expect(Math.max(...a.map((n) => holeInfo(n)!.x))).toBe(30);
      expect(Math.min(...z.map((n) => holeInfo(n)!.x))).toBe(32);
    }
    expect(allHoles('MB-102-SPLIT').find((h) => h.name === 'bp60')!.group).toBe('rail-bp-1');
    expect(holeInfo('tp30', 'MB-102-SPLIT')!.group).toBe('rail-tp-0');
    expect(holeInfo('tp32', 'MB-102-SPLIT')!.group).toBe('rail-tp-1');
    // MB-102 ต่อเนื่องเหมือนเดิม และไม่ถูกแคชของรุ่นแยกกระทบ
    expect(holeInfo('tp32', 'MB-102')!.group).toBe('rail-tp-0');
    expect(groupHoles('rail-tp-0', 'MB-102').length).toBe(50);
    expect(groupHoles('col40-top', 'MB-102-SPLIT')).toEqual(groupHoles('col40-top', 'MB-102'));
    expect(groupLabel('rail-tp-1', 'MB-102-SPLIT')).toBe('รางไฟ T+ ครึ่งขวา (ช่อง 32–60)');
    expect(groupLabel('rail-tp-0', 'MB-102')).toBe('รางไฟ T+');
  });

  it('X-Ray: แถบรางไฟ 8 แถบ (ครึ่งละ 25 รู) มีช่องว่างที่คอลัมน์ 31 · ตรงกับกลุ่มที่ใช้คำนวณวงจร', () => {
    const rails = xrayStrips('MB-102-SPLIT').filter((s) => s.kind !== 'col');
    expect(rails.length).toBe(8);
    expect(rails.every((s) => s.holes === 25)).toBe(true);
    expect(rails.filter((s) => s.x1 === 30).length).toBe(4);
    expect(rails.filter((s) => s.x0 === 32).length).toBe(4);
    expect(xrayStrips('MB-102').filter((s) => s.kind !== 'col').every((s) => s.holes === 50)).toBe(true);
  });

  it('วงจรจริง: ไฟเข้ารางครึ่งซ้าย LED อยู่ครึ่งขวา → ไม่ติด (ไม่มีกระแส) · ต่อสายข้ามช่องว่าง tp30–tp32 / tn30–tn32 → ติด กระแสเท่า MB-102', () => {
    const mk = (b: Builder, bridge: boolean) => {
      b.part('dcsupply', onTable(-80, 0), 'PS1', { voltage: 5 })
        .part('resistor', onBoard('a45'), 'R1', { resistance: 1000 }) // a45–a49
        .part('led', onBoard('c49'), 'LED1') // A c49 K c50
        .wire(P('PS1', 'pos'), H('tp2'), 'w1').wire(P('PS1', 'neg'), H('tn2'), 'w2')
        .wire(H('b45'), H('tp45'), 'w3').wire(H('d50'), H('tn50'), 'w4');
      if (bridge) b.wire(H('tp30'), H('tp32'), 'wb1').wire(H('tn30'), H('tn32'), 'wb2');
      return b.doc;
    };
    const split = simulate(mk(as('MB-102-SPLIT'), false));
    expect(Math.abs(split.analysis.parts.LED1.current)).toBeLessThan(1e-9);
    const bridged = simulate(mk(as('MB-102-SPLIT'), true)).analysis.parts.LED1.current;
    const cont = simulate(mk(as('MB-102'), false)).analysis.parts.LED1.current;
    expect(bridged).toBeGreaterThan(2.5e-3);
    expect(bridged).toBeCloseTo(cont, 12);
    // คำอธิบายเน็ตบอกครึ่งของราง
    const d = mk(as('MB-102-SPLIT'), false), c = computeConnectivity(d);
    expect(describeNet(c, d, netOfTerminal(c, H('tp45'))!)).toContain('ครึ่งขวา');
  });

  it('จ่ายไฟสองระดับ: ครึ่งซ้าย 5 V ครึ่งขวา 3.3 V บนราง T+ เส้นเดียวกัน วัดได้แยกกัน (ใช้งานที่ SparkFun ระบุ)', () => {
    const b = as('MB-102-SPLIT')
      .part('dcsupply', onTable(-80, 0), 'PS1', { voltage: 5 }).part('dcsupply', onTable(-80, 30), 'PS2', { voltage: 3.3 })
      .part('resistor', onBoard('a10'), 'R1', { resistance: 1000 }).part('resistor', onBoard('a40'), 'R2', { resistance: 1000 })
      .wire(P('PS1', 'pos'), H('tp2'), 'w1').wire(P('PS1', 'neg'), H('tn2'), 'w2')
      .wire(P('PS2', 'pos'), H('tp60'), 'w3').wire(P('PS2', 'neg'), H('tn60'), 'w4').wire(H('tn30'), H('tn32'), 'wg')
      .wire(H('b10'), H('tp10'), 'w5').wire(H('b14'), H('tn14'), 'w6').wire(H('b40'), H('tp40'), 'w7').wire(H('b44'), H('tn44'), 'w8');
    const s = simulate(b.doc);
    expect(s.analysis.parts.R1.current).toBeCloseTo(5e-3, 6);
    expect(s.analysis.parts.R2.current).toBeCloseTo(3.3e-3, 6);
  });

  it('Pico (MicroPython จริง): GND ของบอร์ดเข้าราง B− ครึ่งซ้าย LED คืนกราวด์ที่ครึ่งขวา → ไม่ติด · ต่อสาย bn30–bn32 → ติด', () => {
    const mk = (bridge: boolean) => {
      const b = as('MB-102-SPLIT').part('pico', onBoard('h5'), 'PICO1', { code: PICO_ON, autorun: true });
      const pc = (pin: string) => Number(pinHolesFor(b.doc.parts[0], 'MB-102-SPLIT').find((x) => x.pin === pin)!.hole!.slice(1));
      b.wire(H(`j${pc('GP15')}`), H('a40'), 'w1')
        .part('resistor', onBoard('b40'), 'R1', { resistance: 220 }) // b40–b44
        .part('led', onBoard('c44'), 'LED1') // A c44 K c45
        .wire(H('d45'), H('bn45'), 'w2').wire(H(`j${pc('GND.18')}`), H('bn22'), 'w3');
      if (bridge) b.wire(H('bn30'), H('bn32'), 'wb');
      expect(checkPlacement(b.doc, b.doc.parts[0]).ok).toBe(true);
      return b.doc;
    };
    for (const bridge of [false, true]) {
      const r = new Run(mk(bridge));
      expect(r.until(() => r.console.includes('READY'))).toBe(true);
      r.step(0.05);
      if (bridge) { expect(ledI(r)).toBeGreaterThan(3e-3); expect(ledI(r)).toBeLessThan(6e-3); }
      else expect(ledI(r)).toBeLessThan(1e-6);
    }
  });

  it('เปลี่ยน MB-102 → รุ่นแยกครึ่ง: ถ้าใช้รางเดียวกันทั้งสองครึ่ง แอปเตือนพร้อมชื่อราง · ไม่ใช้ครึ่งขวา → ไม่เตือน', () => {
    const b = as('MB-102').part('dcsupply', onTable(-80, 0), 'PS1', { voltage: 5 })
      .wire(P('PS1', 'pos'), H('tp2'), 'w1').wire(H('tp45'), H('a45'), 'w2');
    const r = setBoardModel(b.doc, 'bb1', 'MB-102-SPLIT');
    expect(r.ok).toBe(true);
    expect(r.ok ? r.warnings.join() : '').toContain('T+');
    expect(r.ok ? r.warnings.join() : '').toContain('ต่อสายข้ามช่องว่าง');
    const c = as('MB-102').part('dcsupply', onTable(-80, 0), 'PS1', { voltage: 5 }).wire(P('PS1', 'pos'), H('tp2'), 'w1');
    const r2 = setBoardModel(c.doc, 'bb1', 'MB-102-SPLIT');
    expect(r2.ok && r2.warnings.length).toBe(0);
  });

  it('บันทึก/เปิดไฟล์รุ่นใหม่ทั้งสองได้ครบ · รุ่นที่ไม่รู้จักถูกปฏิเสธ', () => {
    for (const m of ['MINI-170', 'MB-102-SPLIT'] as const) {
      const d = as(m).part('resistor', onBoard('a5'), 'R1').doc;
      const back = parseProject(serializeProject('t', d, emptyWork()));
      expect(back.ok).toBe(true);
      expect(back.file!.circuit).toEqual(d);
    }
    const bad = JSON.parse(serializeProject('t', as('MINI-170').doc, emptyWork()));
    bad.circuit.breadboards[0].model = 'MINI-999';
    const res = parseProject(JSON.stringify(bad));
    expect(res.ok).toBe(false);
    expect(res.errors.join()).toContain('MINI-170');
  });
});
