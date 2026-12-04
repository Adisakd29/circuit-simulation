import { describe, expect, it } from 'vitest';
import { allGroups, allHoles, boardSpec, holeInfo, xrayStrips, type BoardModel } from '../src/model/breadboard';
import { QUALITY_LEVELS } from '../src/render/scene';

/**
 * โต๊ะทำงาน ระยะที่ 1 (รอบ 105): แถบโลหะของมุมมอง X-Ray สร้างจากกลุ่มการเชื่อมต่อเดียวกับที่ใช้คำนวณวงจร · ระดับคุณภาพภาพ
 */
describe('X-Ray: แถบโลหะของเบรดบอร์ด', () => {
  for (const model of ['CL-400', 'MB-102'] as BoardModel[]) {
    it(`${model}: หนึ่งแถบต่อหนึ่งกลุ่ม · รูรวมทุกแถบ = จำนวนจุด (${boardSpec(model).tie}) · ทุกรูอยู่ในกรอบของแถบกลุ่มตัวเองเท่านั้น`, () => {
      const s = xrayStrips(model);
      expect(s.map((x) => x.group)).toEqual(allGroups(model));
      expect(s.reduce((a, x) => a + x.holes, 0)).toBe(boardSpec(model).tie);
      expect(allHoles(model)).toHaveLength(boardSpec(model).tie);
      const inside = (h: { x: number; y: number }, x: (typeof s)[0]) => h.x >= x.x0 && h.x <= x.x1 && h.y >= x.y0 && h.y <= x.y1;
      for (const h of allHoles(model)) {
        const own = s.filter((x) => inside(h, x));
        expect(own.map((x) => x.group), h.name).toEqual([h.group]);
      }
    });
  }
  it('ชนิดแถบ: คอลัมน์ 5 รูเป็นแนวตั้ง (x คงที่) · รางไฟเป็นแนวนอน (y คงที่) ขั้ว + / − ตามรางจริง (tp2 อยู่บนแถบ rail+)', () => {
    const s = xrayStrips('MB-102');
    const cols = s.filter((x) => x.kind === 'col');
    expect(cols).toHaveLength(126);
    expect(cols.every((x) => x.holes === 5 && x.x0 === x.x1 && x.y1 - x.y0 === 4)).toBe(true);
    const rails = s.filter((x) => x.kind !== 'col');
    expect(rails.map((x) => x.kind).sort()).toEqual(['rail+', 'rail+', 'rail-', 'rail-']);
    expect(rails.every((x) => x.y0 === x.y1 && x.holes === 50)).toBe(true);
    expect(holeInfo('tp2', 'MB-102')?.group).toBe(rails.find((x) => x.kind === 'rail+' && x.y0 === holeInfo('tp2')!.y)?.group);
  });
});

describe('คุณภาพภาพ 4 ระดับ (+ อัตโนมัติ)', () => {
  it('ต่ำ → สูงสุด: pixel ratio และแผนที่เงาไม่ลดลง · ต่ำไม่มีเงา/แสงสะท้อน · สูงขึ้นไปมีเงา', () => {
    const L = ['low', 'medium', 'high', 'ultra'] as const;
    for (let i = 1; i < L.length; i++) {
      expect(QUALITY_LEVELS[L[i]].pixelRatio).toBeGreaterThan(QUALITY_LEVELS[L[i - 1]].pixelRatio);
      expect(QUALITY_LEVELS[L[i]].shadowMap).toBeGreaterThanOrEqual(QUALITY_LEVELS[L[i - 1]].shadowMap);
    }
    expect([QUALITY_LEVELS.low.env, QUALITY_LEVELS.low.shadows, QUALITY_LEVELS.medium.shadows, QUALITY_LEVELS.high.shadows, QUALITY_LEVELS.ultra.shadowMap]).toEqual([false, false, false, true, 4096]);
  });
});
