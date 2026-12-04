/**
 * แผงคุณสมบัติและค่าที่อ่านได้ของเซนเซอร์ชุด 1 (รอบ 87)
 * สภาพแวดล้อม (เปลวไฟ เสียง น้ำ แก๊ส พื้น แรงกด แม่เหล็ก มุมเอียง) ตั้งได้ในแผง → สร้าง netlist ใหม่ · ปุ่มชั่วขณะ (ปรบมือ เคาะ แตะ) คืนค่าเองหลังเวลาที่ระบุ
 */
import { setPartParams } from '../editor/ops';
import type { I2cSensorPart, Part, Sensor4Part, Sensor5Part, Sensor6Part, Sensor7Part, Sensor8Part, SensorPart, WireSensorPart } from '../model/types';
import { RTC_BATTERIES } from '../model/sensors8';
import { SD_CARDS, SD_MAX_FILES, SD_MAX_TEXT, SD_MODULES, sdCmdName } from '../model/sensors7';
import { valid83 } from '../mcu/fat';
import type { WireDevState } from '../mcu/wire-devices';
import { TOF_TARGETS, rangeErrText } from '../model/sensors6';
import { RFID_CARDS, fmtUid, parseUid } from '../model/sensors5';
import { ACS_SENS, GPS_TTFF, tcEmf } from '../model/sensors4';
import { IR_REMOTE_KEYS, hxAvddSet, romHex } from '../model/sensors3';
import { dsRomFor } from '../mcu/wire-devices';
import { formatSI } from '../model/units';
import { fsrResistance, hallOn, magnetGauss, micPeak, mq2Ratio, reedClosed, tiltClosed, waterRatio } from '../model/sensors';
import type { App } from './app';
import { h } from './dom';

type NumField = (app: App, part: Part, key: string, label: string, unit: string, help?: string) => HTMLElement;
const help = (t: string) => h('p', { class: 'help', style: 'font-size:13px;color:var(--ink-2)' }, t);

function slider(app: App, part: SensorPart, key: string, label: string, min: number, max: number, step: number, fmt: (v: number) => string, extra: (v: number) => Record<string, unknown> = () => ({})) {
  const v = (part.params as unknown as Record<string, number>)[key];
  const out = h('output', { id: `f-${key}-out`, for: `f-${key}` }, fmt(v));
  const sl = h('input', { type: 'range', id: `f-${key}`, min: String(min), max: String(max), step: String(step), value: String(v), 'aria-label': label, style: 'width:100%' }) as HTMLInputElement;
  sl.addEventListener('input', () => { out.textContent = fmt(Number(sl.value)); });
  sl.addEventListener('change', () => {
    const q = Number(sl.value);
    const cur = app.doc.parts.find((p) => p.id === part.id)?.params as unknown as Record<string, number> | undefined;
    if (cur && q !== cur[key]) app.apply(setPartParams(app.doc, part.id, { [key]: q, ...extra(q) }), `ตั้ง${label} ${part.label} = ${fmt(q)}`, { amend: true });
  });
  return h('div', { class: 'field' }, h('label', { for: `f-${key}` }, `${label} `), out, sl);
}
function check(app: App, part: SensorPart, key: string, label: string, on: string, off: string, extra: (v: boolean) => Record<string, unknown> = () => ({})) {
  const cb = h('input', { type: 'checkbox', checked: !!(part.params as unknown as Record<string, boolean>)[key], id: `f-${key}` }) as HTMLInputElement;
  cb.addEventListener('change', () => app.apply(setPartParams(app.doc, part.id, { [key]: cb.checked, ...extra(cb.checked) }), `${cb.checked ? on : off} ${part.label}`));
  return h('label', { class: 'toggle field' }, cb, label);
}
/** ปุ่มชั่วขณะ: ตั้งค่า on แล้วคืน off หลัง ms (ถ้ายังเป็นค่าที่ตั้งไว้) */
function momentary(app: App, part: SensorPart, id: string, text: string, on: Record<string, unknown>, off: Record<string, unknown>, ms: number, msg: string) {
  return h('button', { class: 'btn', id, style: 'width:100%;min-height:44px', onclick: () => {
    app.apply(setPartParams(app.doc, part.id, on), `${msg} ${part.label}`);
    setTimeout(() => {
      const cur = app.doc.parts.find((p) => p.id === part.id)?.params as unknown as Record<string, unknown> | undefined;
      if (cur && Object.entries(on).every(([k, v]) => cur[k] === v)) app.apply(setPartParams(app.doc, part.id, off), `จบ${msg} ${part.label}`);
    }, ms);
  } }, text);
}
function thresholdField(app: App, part: SensorPart, fine = false) {
  return slider(app, part, 'threshold', 'จุดตัด (ทริมพอต) — สัดส่วนของ VCC', fine ? 0.45 : 0.02, fine ? 0.6 : 0.98, fine ? 0.001 : 0.01, (v) => `${(v * 100).toFixed(fine ? 1 : 0)}% (${(v * 5).toFixed(fine ? 3 : 2)} V ที่ 5 V · ${(v * 3.3).toFixed(fine ? 3 : 2)} V ที่ 3.3 V)`);
}

export function sensorControls(app: App, part: SensorPart, numField: NumField): Node[] {
  const nodes: Node[] = [];
  switch (part.kind) {
    case 'flame': {
      const pr = part.params;
      nodes.push(check(app, part, 'flame', 'มีเปลวไฟหน้าเซนเซอร์', 'จุดไฟหน้า', 'ดับไฟหน้า'));
      nodes.push(slider(app, part, 'distance', 'ระยะเปลวไฟ', 5, 200, 1, (v) => `${v} cm → AO ≈ ${(100 / (1 + ((pr.flame ? (pr.refDistance / v) ** 2 : 0) + (pr.sunlight ? 4 : 0)))).toFixed(0)}% ของ VCC`));
      nodes.push(check(app, part, 'sunlight', 'แดดจัดส่องเซนเซอร์ (มีอินฟราเรดมาก — ของจริงตรวจผิดได้)', 'มีแดดส่อง', 'ไม่มีแดดส่อง'));
      nodes.push(thresholdField(app, part));
      nodes.push(numField(app, part, 'refDistance', 'ระยะอ้างอิง (AO = VCC/2) — ขึ้นกับขนาดเปลวไฟ', 'cm'));
      nodes.push(help('ขา VCC GND DO AO · ไม่มีไฟ: AO ≈ VCC, DO สูง · ไฟใกล้: AO ลดลง เมื่อต่ำกว่าจุดตัด DO ต่ำและ LED บนโมดูลติด · แบบจำลองเพื่อการสอน: รังสี ∝ 1/ระยะ² — ระยะอ้างอิงเป็นค่าตั้ง ไม่ใช่ค่าจากเอกสาร'));
      break;
    }
    case 'soundsensor': {
      const pr = part.params;
      nodes.push(momentary(app, part, 'f-clap', 'ปรบมือ (เสียงดัง 0.4 วินาที)', { sound: true }, { sound: false }, 400, 'ปรบมือหน้า'));
      nodes.push(check(app, part, 'sound', 'มีเสียงต่อเนื่อง', 'เปิดเสียงหน้า', 'ปิดเสียงหน้า'));
      nodes.push(slider(app, part, 'level', 'ระดับเสียงที่ไมค์', 60, 120, 1, (v) => `${v} dB SPL → ยอดคลื่น ≈ ${(micPeak({ level: v, sensitivity: pr.sensitivity }) * 1000).toFixed(1)} mV`));
      nodes.push(slider(app, part, 'frequency', 'ความถี่เสียง', 100, 2000, 50, (v) => `${v} Hz`));
      nodes.push(thresholdField(app, part, true));
      nodes.push(help('AO = ไบแอส VCC/2 + สัญญาณไมค์ (ไม่มีวงขยาย จึงมีขนาดเพียงมิลลิโวลต์) · DO ต่ำเฉพาะช่วงที่ยอดคลื่นสูงกว่าจุดตัด — กระพริบตามความถี่เสียง โค้ดควรจับขอบ (IRQ) หรืออ่านถี่ๆ แล้วนับ · ตั้งจุดตัดให้สูงกว่าไบแอสเล็กน้อย (ทริมพอตหลายรอบ) · ในแอปเสียงเป็นคลื่นไซน์ความถี่เดียว'));
      break;
    }
    case 'rainsensor': {
      nodes.push(slider(app, part, 'wet', 'ความเปียกของแผ่นตรวจ', 0, 100, 1, (v) => (v === 0 ? 'แห้ง' : `${v}%`)));
      nodes.push(h('div', { class: 'chips', role: 'group', 'aria-label': 'สภาพตัวอย่าง' }, ...([[0, 'แห้ง'], [10, 'ฝนปรอย'], [60, 'ฝนตก'], [100, 'เปียกทั้งแผ่น']] as const).map(([w, t]) =>
        h('button', { class: 'chip', id: `f-rain-${w}`, 'aria-pressed': String(part.params.wet === w), onclick: () => app.apply(setPartParams(app.doc, part.id, { wet: w }), `ตั้ง${t}ที่ ${part.label}`) }, t))));
      nodes.push(thresholdField(app, part));
      nodes.push(help('ขา VCC GND DO AO ของโมดูล (แผ่นตรวจต่อด้วยสายสองเส้น ไม่มีขั้ว) · แห้ง: AO ≈ VCC DO สูง · เปียก: AO ลดลง DO ต่ำ · แบบจำลอง: แผ่นเปียกเต็ม ≈ 2 kΩ (ค่าประมาณ) · ของจริงลายทองแดงกัดกร่อนเมื่อจ่ายไฟตลอด'));
      break;
    }
    case 'mq2': {
      const pr = part.params;
      const gs = h('select', { id: 'f-gas' }, ...([['lpg', 'LPG (แก๊สหุงต้ม)'], ['smoke', 'ควัน'], ['co', 'คาร์บอนมอนอกไซด์ CO']] as const).map(([v, t]) => h('option', { value: v, selected: pr.gas === v }, t)));
      gs.addEventListener('change', () => app.apply(setPartParams(app.doc, part.id, { gas: gs.value }), `ตั้งชนิดแก๊สที่ ${part.label}`));
      nodes.push(h('div', { class: 'field' }, h('label', { for: 'f-gas' }, 'ชนิดแก๊สในอากาศ'), h('div', { class: 'row' }, gs)));
      nodes.push(slider(app, part, 'ppm', 'ความเข้มข้น', 0, 10000, 50, (v) => (v === 0 ? 'อากาศสะอาด (Rs/Ro = 9.83)' : `${v} ppm (Rs/Ro = ${mq2Ratio(pr.gas, v).toFixed(2)})`)));
      nodes.push(h('div', { class: 'chips', role: 'group', 'aria-label': 'ความเข้มข้นตัวอย่าง' }, ...([[0, 'อากาศสะอาด'], [500, '500 ppm'], [2000, '2,000 ppm'], [8000, '8,000 ppm']] as const).map(([v, t]) =>
        h('button', { class: 'chip', id: `f-ppm-${v}`, 'aria-pressed': String(pr.ppm === v), onclick: () => app.apply(setPartParams(app.doc, part.id, { ppm: v }), `ตั้งแก๊ส ${t} ที่ ${part.label}`) }, t))));
      nodes.push(thresholdField(app, part));
      nodes.push(numField(app, part, 'ro', 'Ro (ความต้านทานตัวรับรู้ในอากาศสะอาด ÷ 9.83)', 'Ω'));
      nodes.push(help('ใช้ไฟ 5 V (ฮีตเตอร์ ≈ 170 mA — ต่อกับ 5V/VBUS ไม่ใช่ 3V3) · AO = VCC·RL/(RL + Rs) สูงขึ้นตามแก๊ส · DO ต่ำเมื่อ AO เกินจุดตัด — DO ถูกดึงขึ้นถึง 5 V ห้ามต่อตรงกับขา 3.3 V · ของจริงต้องอุ่นเครื่องและปรับเทียบ Ro (แอปไม่จำลองการอุ่นเครื่อง)'));
      break;
    }
    case 'linetrack': {
      const pr = part.params;
      const sf = h('select', { id: 'f-surface' }, ...([['white', 'พื้นขาว (สะท้อนมาก)'], ['black', 'เส้นดำ (ดูดกลืน)'], ['none', 'ยกขึ้น ไม่มีพื้น']] as const).map(([v, t]) => h('option', { value: v, selected: pr.surface === v }, t)));
      sf.addEventListener('change', () => app.apply(setPartParams(app.doc, part.id, { surface: sf.value }), `ตั้งพื้นใต้ ${part.label}`));
      nodes.push(h('div', { class: 'field' }, h('label', { for: 'f-surface' }, 'พื้นใต้เซนเซอร์'), h('div', { class: 'row' }, sf)));
      nodes.push(slider(app, part, 'height', 'ความสูงจากพื้น', 0.5, 20, 0.5, (v) => `${v} mm${v > 8 ? ' (เกินระยะใช้งาน 1–8 mm)' : ''}`));
      nodes.push(thresholdField(app, part));
      nodes.push(help('ขา VCC GND DO AO · ผิวขาว: แสงสะท้อนมาก AO ต่ำ DO ต่ำ LED ติด · เส้นดำ: DO สูง · ระยะใช้งาน 1–8 mm (โฟกัส 2.5 mm) · แบบจำลองเพื่อการสอน: ค่าการสะท้อน ขาว 0.9 ดำ 0.05'));
      break;
    }
    case 'vibsensor':
      nodes.push(momentary(app, part, 'f-knock', 'เคาะโต๊ะ (สั่น 0.5 วินาที)', { vibrating: true }, { vibrating: false }, 500, 'เคาะ'));
      nodes.push(check(app, part, 'vibrating', 'กำลังสั่นต่อเนื่อง', 'เริ่มสั่น', 'หยุดสั่น'));
      nodes.push(thresholdField(app, part));
      nodes.push(help('ขา VCC GND DO · SW-420 ปกติปิด: นิ่ง = DO ต่ำ (LED ติด) · สั่น = DO สูง · แบบจำลอง: ขณะสั่นหน้าสัมผัสเปิดค้าง (ของจริงเป็นพัลส์สั้นหลายครั้ง)'));
      break;
    case 'touch': {
      const pr = part.params;
      const tap = h('button', { class: 'btn', id: 'f-tap', style: 'width:100%;min-height:44px', onclick: () => {
        const cur = app.doc.parts.find((p) => p.id === part.id);
        if (cur?.kind !== 'touch') return;
        app.apply(setPartParams(app.doc, part.id, { touched: true, ...(cur.params.toggleMode ? { toggled: !cur.params.toggled } : {}) }), `แตะ ${part.label}`);
        setTimeout(() => { const c2 = app.doc.parts.find((p) => p.id === part.id); if (c2?.kind === 'touch' && c2.params.touched) app.apply(setPartParams(app.doc, part.id, { touched: false }), `ปล่อยนิ้วจาก ${part.label}`); }, 400);
      } }, 'แตะหนึ่งครั้ง (0.4 วินาที)');
      nodes.push(h('div', { class: 'field' }, tap));
      nodes.push(check(app, part, 'touched', 'แตะค้างไว้', 'แตะค้าง', 'ปล่อยนิ้วจาก', (v) => (v && pr.toggleMode ? { toggled: !pr.toggled } : {})));
      nodes.push(check(app, part, 'activeLow', 'จัมเปอร์ "ขาออก active-low" (แตะแล้วขาออกต่ำ)', 'บัดกรีจัมเปอร์ active-low ที่', 'ถอดจัมเปอร์ active-low ที่'));
      nodes.push(check(app, part, 'toggleMode', 'จัมเปอร์ "โหมดสลับ" (แตะหนึ่งครั้ง สถานะค้างจนแตะครั้งถัดไป)', 'บัดกรีจัมเปอร์โหมดสลับที่', 'ถอดจัมเปอร์โหมดสลับที่', () => ({ toggled: false })));
      nodes.push(help('ขา GND VCC I/O (2.0–5.5 V) · ขาออก CMOS ระดับเท่าไฟเลี้ยง — ต่อกับ Pico ใช้ไฟ 3V3 · ไม่ต้องมีตัวต้านทานดึงขึ้น/ลง · ตัวอักษร A/B ของจัมเปอร์ต่างกันตามผู้ผลิต ดูเอกสารของแผ่นที่ใช้ · ของจริงตอบสนองช้า ≈ 60–220 ms และปรับเทียบตัวเองตอนจ่ายไฟ (อย่าแตะขณะเสียบไฟ)'));
      break;
    }
    case 'hall': {
      const pr = part.params;
      const upd = (q: Record<string, unknown>) => { const np = { ...pr, ...q } as typeof pr; return { ...q, on: hallOn(np) }; };
      nodes.push(check(app, part, 'magnet', 'มีแม่เหล็ก Ø10 × 3 mm หน้าเซนเซอร์', 'วางแม่เหล็กหน้า', 'เอาแม่เหล็กออกจาก', (v) => upd({ magnet: v })));
      nodes.push(slider(app, part, 'distance', 'ระยะแม่เหล็กถึงหน้าเซนเซอร์', 0, 40, 0.5, (v) => `${v} mm → ${magnetGauss(v, pr.pole).toFixed(0)} G`, (v) => upd({ distance: v })));
      const pl = h('select', { id: 'f-pole' }, h('option', { value: 'S', selected: pr.pole === 'S' }, 'ขั้วใต้ (S) หันเข้าหน้ามีตัวอักษร'), h('option', { value: 'N', selected: pr.pole === 'N' }, 'ขั้วเหนือ (N) หันเข้า'));
      pl.addEventListener('change', () => app.apply(setPartParams(app.doc, part.id, upd({ pole: pl.value })), `กลับขั้วแม่เหล็กหน้า ${part.label}`));
      nodes.push(h('div', { class: 'field' }, h('label', { for: 'f-pole' }, 'ขั้วแม่เหล็ก'), h('div', { class: 'row' }, pl)));
      nodes.push(numField(app, part, 'bop', 'จุดทำงาน BOP (เอกสาร 70–350)', 'G'), numField(app, part, 'brp', 'จุดปล่อย BRP (เอกสาร 50–330)', 'G'));
      nodes.push(help('มองด้านมีตัวอักษร ขาลง: 1 VCC (4.5–24 V) · 2 GND · 3 OUT · ขาออก open-collector: ต่อตัวต้านทานดึงขึ้น 10 kΩ ไป 3.3 V/5 V หรือใช้ Pin.PULL_UP / INPUT_PULLUP · ขั้วใต้ใกล้พอ → OUT ต่ำ · ห่างจนสนาม < BRP → ปล่อย (ระหว่างนั้นคงสถานะเดิม)'));
      break;
    }
    case 'reed': {
      const pr = part.params;
      const upd = (q: Record<string, unknown>) => { const np = { ...pr, ...q } as typeof pr; return { ...q, closed: reedClosed(np) }; };
      nodes.push(check(app, part, 'magnet', 'มีแม่เหล็กใกล้หลอด (เช่น แม่เหล็กติดบานประตู)', 'วางแม่เหล็กใกล้', 'เอาแม่เหล็กออกจาก', (v) => upd({ magnet: v })));
      nodes.push(slider(app, part, 'distance', 'ระยะแม่เหล็ก', 0, 40, 0.5, (v) => `${v} mm`, (v) => upd({ distance: v })));
      nodes.push(h('div', { class: 'chips', role: 'group', 'aria-label': 'ประตู' },
        h('button', { class: 'chip', id: 'f-door-close', onclick: () => app.apply(setPartParams(app.doc, part.id, upd({ magnet: true, distance: 3 })), `ปิดประตู (แม่เหล็กชิด ${part.label})`) }, 'ปิดประตู (3 mm)'),
        h('button', { class: 'chip', id: 'f-door-open', onclick: () => app.apply(setPartParams(app.doc, part.id, upd({ magnet: true, distance: 40 })), `เปิดประตู (แม่เหล็กห่าง ${part.label})`) }, 'เปิดประตู (40 mm)')));
      nodes.push(numField(app, part, 'operate', 'ระยะทำงาน (ต่อกันเมื่อใกล้กว่านี้)', 'mm'), numField(app, part, 'release', 'ระยะปล่อย (เปิดเมื่อห่างกว่านี้)', 'mm'));
      nodes.push(help('สวิตช์ 2 ขา ไม่มีขั้ว ปกติเปิด · ใช้แบบสวิตช์ปุ่มกด: ขาหนึ่งเข้าขา GPIO (PULL_UP) อีกขาลง GND → ปิดประตู = อ่านได้ 0 · ระยะทำงาน/ปล่อยขึ้นกับแม่เหล็ก ค่าเริ่มต้นเป็นค่าตั้งเพื่อการสอน'));
      break;
    }
    case 'tilt': {
      nodes.push(slider(app, part, 'angle', 'มุมเอียงจากแนวตั้ง (ขาชี้ลง = 0°)', 0, 180, 5, (v) => `${v}° → ${tiltClosed({ angle: v, onAngle: part.params.onAngle }) ? 'ต่อกัน' : 'เปิด'}`));
      nodes.push(h('div', { class: 'chips', role: 'group', 'aria-label': 'ท่าทาง' }, ...([[0, 'ตั้งตรง'], [60, 'เอียง 60°'], [90, 'ตะแคง'], [180, 'คว่ำ']] as const).map(([a, t]) =>
        h('button', { class: 'chip', id: `f-tilt-${a}`, 'aria-pressed': String(part.params.angle === a), onclick: () => app.apply(setPartParams(app.doc, part.id, { angle: a }), `${t} ${part.label}`) }, t))));
      nodes.push(help('2 ขา ไม่มีขั้ว · ตั้งตรง (ขาชี้ลง) ลูกบอลแตะสองขา = ต่อกัน · เอียงเกิน ≈ 45° หรือคว่ำ = เปิด · ต่อแบบสวิตช์: ขา GPIO (PULL_UP) + GND · ของจริงหน้าสัมผัสเด้ง ควรหน่วงเวลาในโค้ด'));
      break;
    }
    case 'waterlevel': {
      const pr = part.params;
      nodes.push(slider(app, part, 'level', 'ความลึกที่จุ่มน้ำ (สัดส่วนของลายทองแดง 40 mm)', 0, 100, 1, (v) => `${v}% (${(v * 0.4).toFixed(0)} mm) → S ≈ ${(waterRatio({ level: v, fullRatio: pr.fullRatio }) * 100).toFixed(0)}% ของ VCC`));
      nodes.push(help('ขา S + − · แห้ง S ≈ 0 · จุ่มลึกขึ้น S สูงขึ้น จุ่มเต็ม ≈ ครึ่งหนึ่งของไฟเลี้ยง · ค่าขึ้นกับน้ำ (ประปา/น้ำฝน/น้ำเกลือ) ต้องปรับเทียบในน้ำจริง · ต่อ + กับขาดิจิทัลแล้วจ่ายไฟเฉพาะตอนอ่าน ลดการกัดกร่อน'));
      break;
    }
    case 'fsr': {
      nodes.push(slider(app, part, 'force', 'แรงกดบนแผ่น', 0, 100, 0.1, (v) => (v < 0.1 ? 'ไม่กด (เปิดวงจร)' : `${v} N (≈ ${(v / 9.81 * 1000).toFixed(0)} g) → ${formatSI(fsrResistance(v), 'Ω', 3)}`)));
      nodes.push(h('div', { class: 'chips', role: 'group', 'aria-label': 'แรงกดตัวอย่าง' }, ...([[0, 'ไม่กด'], [1, 'แตะเบา 1 N'], [10, 'กดนิ้ว 10 N'], [50, 'กดแรง 50 N']] as const).map(([f, t]) =>
        h('button', { class: 'chip', id: `f-force-${f}`, 'aria-pressed': String(part.params.force === f), onclick: () => app.apply(setPartParams(app.doc, part.id, { force: f }), `${t} ที่ ${part.label}`) }, t))));
      nodes.push(help('2 ขา ไม่มีขั้ว · ต่อเป็นตัวแบ่งแรงดัน: VCC → FSR → ขา ADC → 10 kΩ → GND (กดแรงขึ้น แรงดันสูงขึ้น) · ค่า R จากตารางค่าทั่วไป (0.2 N 30 kΩ, 1 N 6 kΩ, 10 N 1 kΩ, 100 N 250 Ω)'));
      break;
    }
  }
  return nodes;
}

/** แถว "ค่าจากการจำลอง" */
export function sensorReadingRows(part: SensorPart, x: Record<string, number>): Array<[string, string]> {
  const V = (v: number) => formatSI(v, 'V', 3);
  const lm = (): Array<[string, string]> => [['ไฟเลี้ยง VCC', V(x.vcc)], ['ขา DO', !x.powered ? 'ไม่มีไฟเลี้ยง' : `${V(x.vdo)} (${x.low ? 'ต่ำ — LED ติด' : 'สูง'})`], ['จุดตัด (ทริมพอต)', V(x.vth)]];
  switch (part.kind) {
    case 'flame': return [...lm(), ['ขา AO', V(x.vao)], ['ความเข้มรังสี (สัมพัทธ์)', x.irr.toFixed(2)]];
    case 'soundsensor': return [...lm(), ['ขา AO ขณะนี้', V(x.vao)], ['ยอดคลื่นจากไมค์', x.peak > 0 ? formatSI(x.peak, 'V', 3) : 'เงียบ']];
    case 'rainsensor': return [...lm(), ['ขา AO', V(x.vao)], ['ความต้านทานแผ่นตรวจ', x.rs >= 1e8 ? 'เปิดวงจร (แห้ง)' : formatSI(x.rs, 'Ω', 3)]];
    case 'mq2': return [...lm(), ['ขา AO', V(x.vao)], ['Rs / Rs÷Ro', `${formatSI(x.rs, 'Ω', 3)} / ${x.ratio.toFixed(2)}`], ['กระแสฮีตเตอร์', formatSI(x.heater, 'A', 3)]];
    case 'linetrack': return [...lm(), ['ขา AO', V(x.vao)], ['กระแส LED อินฟราเรด', formatSI(x.ledIr, 'A', 3)]];
    case 'vibsensor': return lm();
    case 'touch': return [['ไฟเลี้ยง VCC', V(x.vcc)], ['ขา I/O', `${V(x.vout)} (${x.high ? 'สูง' : 'ต่ำ'})`], ['สถานะ', x.active ? 'กำลังแตะ/สลับเปิด' : 'ไม่แตะ']];
    case 'hall': return [['ไฟเลี้ยง VCC', V(x.vcc)], ['สนามแม่เหล็ก', `${x.gauss.toFixed(0)} G`], ['ขา OUT', `${V(x.vout)} (${x.sinking ? 'นำลงกราวด์' : x.on ? 'สนามถึงแต่ไฟเลี้ยงไม่พอ' : 'ปล่อย'})`]];
    case 'reed': return [['หน้าสัมผัส', x.closed ? 'ต่อกัน' : 'เปิด'], ['แม่เหล็ก', x.magnet ? `${x.distance} mm` : 'ไม่มี']];
    case 'tilt': return [['หน้าสัมผัส', x.closed ? 'ต่อกัน' : 'เปิด'], ['มุมเอียง', `${x.angle}°`]];
    case 'waterlevel': return [['ไฟเลี้ยง', V(x.vcc)], ['ขา S', V(x.vs)], ['ระดับน้ำที่ตั้ง', `${x.level}%`]];
    case 'fsr': return [['แรงกด', x.force < 0.1 ? 'ไม่กด' : `${x.force} N`], ['ความต้านทาน', x.r >= 1e8 ? 'เปิดวงจร' : formatSI(x.r, 'Ω', 3)]];
  }
}

/* ======================= เซนเซอร์ I²C ชุด 2 (รอบ 88) ======================= */

export function i2cSensorControls(app: App, part: I2cSensorPart): Node[] {
  const nodes: Node[] = [];
  const sl = (key: string, label: string, min: number, max: number, step: number, fmt: (v: number) => string) => slider(app, part as unknown as SensorPart, key, label, min, max, step, fmt);
  const temp = () => sl('temperature', 'อุณหภูมิอากาศ', -20, 60, 0.5, (v) => `${v} °C`);
  const hum = () => sl('humidity', 'ความชื้นสัมพัทธ์', 0, 100, 1, (v) => `${v} %RH`);
  switch (part.kind) {
    case 'aht20':
      nodes.push(temp(), hum(), help('ที่อยู่ 0x38 · หลังจ่ายไฟรอ 40 ms · อ่านสถานะ 0x71 (บิต 3 = สอบเทียบแล้ว ถ้าไม่ใช่ส่ง 0xBE 0x08 0x00) · สั่งวัด 0xAC 0x33 0x00 → รอ 80 ms → อ่าน 7 ไบต์ ตรวจบิต 7 (busy) = 0 และ CRC'));
      break;
    case 'sht31':
      nodes.push(temp(), hum(), help('ที่อยู่ 0x44 (ADR → VIN = 0x45) · เขียน 0x24 0x00 → รอ ≥ 15 ms → อ่าน 6 ไบต์ · อ่านก่อนวัดเสร็จ ชิปไม่ตอบ (NACK → OSError ใน MicroPython) · ตรวจ CRC ทุกคำ'));
      break;
    case 'bme280':
      nodes.push(temp(), hum(), sl('pressure', 'ความกดอากาศ', 900, 1080, 0.5, (v) => `${v} hPa`), help('ใช้ไฟ 3.3 V เท่านั้น · chip id 0x60 · เขียน ctrl_hum (0xF2) ก่อน ctrl_meas (0xF4) · อ่าน 0xF7–0xFE (8 ไบต์) แล้วชดเชยด้วยค่าปรับเทียบ 0x88–0xA1 และ 0xE1–0xE7'));
      break;
    case 'adxl345':
      nodes.push(sl('pitch', 'มุมก้ม/เงย (หมุนรอบแกน Y)', -90, 90, 1, (v) => `${v}°`), sl('roll', 'มุมเอียงซ้าย/ขวา (หมุนรอบแกน X)', -180, 180, 1, (v) => `${v}°`));
      nodes.push(h('div', { class: 'chips', role: 'group', 'aria-label': 'ท่าทาง' }, ...([[0, 0, 'วางราบ'], [0, 90, 'ตะแคงขวา'], [45, 0, 'ก้ม 45°'], [0, 180, 'คว่ำ']] as const).map(([p, r, t]) =>
        h('button', { class: 'chip', id: `f-pose-${p}-${r}`, onclick: () => app.apply(setPartParams(app.doc, part.id, { pitch: p, roll: r }), `${t} ${part.label}`) }, t))));
      nodes.push(help('ที่อยู่ 0x53 · ตั้ง POWER_CTL (0x2D) = 0x08 ก่อนวัด · DATA_FORMAT (0x31) = 0x08 → ±2 g ความละเอียดเต็ม 256 LSB/g · อ่าน 6 ไบต์จาก 0x32 (X Y Z ไบต์ต่ำก่อน) · วางราบ: Z ≈ +256'));
      break;
    case 'qmc5883l':
      nodes.push(sl('heading', 'ทิศที่แกน +X ของโมดูลหันไป (จากทิศเหนือแม่เหล็ก ตามเข็มนาฬิกา)', 0, 359, 1, (v) => `${v}°`));
      nodes.push(h('div', { class: 'chips', role: 'group', 'aria-label': 'ทิศ' }, ...([[0, 'เหนือ'], [90, 'ตะวันออก'], [180, 'ใต้'], [270, 'ตะวันตก']] as const).map(([d, t]) =>
        h('button', { class: 'chip', id: `f-head-${d}`, onclick: () => app.apply(setPartParams(app.doc, part.id, { heading: d }), `หัน ${part.label} ไปทิศ${t}`) }, t))));
      nodes.push(sl('fieldUT', 'ความเข้มสนามแม่เหล็กโลก', 20, 70, 1, (v) => `${v} µT (${(v / 100).toFixed(2)} G)`), sl('incl', 'มุมก้มของสนาม (inclination)', -90, 90, 1, (v) => `${v}°`));
      nodes.push(help('ที่อยู่ 0x0D · เขียน 0x0B = 0x01 แล้ว 0x09 = 0x0D (ต่อเนื่อง 200 Hz ±2 G) · อ่าน 6 ไบต์จาก 0x00 · ทิศ = atan2(−Y, X) · ค่าเริ่มต้นใกล้ประเทศไทย (≈ 41 µT, ก้ม ≈ 16°) — ตรวจค่าของพื้นที่จริงจากแบบจำลอง WMM'));
      break;
    case 'tcs34725': {
      const pr = part.params;
      const hex = '#' + [pr.red, pr.green, pr.blue].map((v) => v.toString(16).padStart(2, '0')).join('');
      const pick = h('input', { type: 'color', id: 'f-objcolor', value: hex, 'aria-label': 'สีวัตถุ' }) as HTMLInputElement;
      pick.addEventListener('change', () => { const v = pick.value; app.apply(setPartParams(app.doc, part.id, { red: parseInt(v.slice(1, 3), 16), green: parseInt(v.slice(3, 5), 16), blue: parseInt(v.slice(5, 7), 16) }), `ตั้งสีวัตถุหน้า ${part.label}`); });
      nodes.push(h('div', { class: 'field' }, h('label', { for: 'f-objcolor' }, 'สีวัตถุหน้าเซนเซอร์ '), pick));
      nodes.push(h('div', { class: 'chips', role: 'group', 'aria-label': 'สีตัวอย่าง' }, ...([['red', 'แดง', 200, 40, 40], ['green', 'เขียว', 40, 180, 60], ['blue', 'น้ำเงิน', 40, 60, 200], ['yellow', 'เหลือง', 220, 200, 40], ['white', 'ขาว', 240, 240, 240], ['black', 'ดำ', 20, 20, 20]] as const).map(([k, t, r, g, b]) =>
        h('button', { class: 'chip', id: `f-col-${k}`, onclick: () => app.apply(setPartParams(app.doc, part.id, { red: r, green: g, blue: b }), `วางวัตถุสี${t}หน้า ${part.label}`) }, t))));
      nodes.push(sl('lux', 'แสงรอบข้าง', 0, 2000, 10, (v) => `${v} lx`), sl('ledLux', 'แสงจาก LED บนโมดูลที่ตกบนวัตถุ', 0, 1000, 10, (v) => `${v} lx`));
      nodes.push(help('ที่อยู่ 0x29 · ไบต์คำสั่ง 0x80 | ที่อยู่ (0xA0 = อ่านต่อเนื่อง) · ENABLE = 0x03 · ATIME 0xC0 = 154 ms · อ่าน 8 ไบต์จาก 0x14: C R G B · สัดส่วน R/C, G/C, B/C บอกสี · จำนวนนับเป็นแบบจำลองเพื่อการสอน'));
      break;
    }
  }
  return nodes;
}

export function i2cSensorReadingRows(part: I2cSensorPart, x: Record<string, number>): Array<[string, string]> {
  const rows: Array<[string, string]> = [['ไฟเลี้ยง', formatSI(x.vcc, 'V', 3)], ['บัส I²C', x.powered ? `ที่อยู่ 0x${x.addr.toString(16)} · ตอบแล้ว ${x.acks} ครั้ง` : 'ไม่มีไฟ/ไม่ตอบ']];
  switch (part.kind) {
    case 'aht20': rows.push(['การวัด', `${x.meas ?? 0} ครั้ง · สอบเทียบ ${x.cal ? 'แล้ว' : 'ยัง'}`]); break;
    case 'sht31': rows.push(['การวัด', `${x.meas ?? 0} ครั้ง · NACK ระหว่างวัด ${x.nacks ?? 0} ครั้ง · ฮีตเตอร์ ${x.heater ? 'เปิด' : 'ปิด'}`]); break;
    case 'bme280': rows.push(['ความชื้น', x.osH ? `เปิด (oversampling ${[0, 1, 2, 4, 8, 16, 16, 16][x.osH]}×)` : 'ยังไม่เปิด (ctrl_hum = 0)']); break;
    case 'adxl345': rows.push(['สถานะ', x.measuring ? 'กำลังวัด' : 'โหมดพัก'], ['ค่าดิบ X Y Z', `${x.x ?? 0} ${x.y ?? 0} ${x.z ?? 0}`]); break;
    case 'qmc5883l': rows.push(['สถานะ', x.cont ? 'วัดต่อเนื่อง' : 'โหมดพัก'], ['ค่าดิบ X Y Z', `${x.x ?? 0} ${x.y ?? 0} ${x.z ?? 0}`]); break;
    case 'tcs34725': rows.push(['สถานะ', x.on ? 'เปิด (PON + AEN)' : 'ปิด'], ['LED บนโมดูล', x.led ? 'ติด' : 'ดับ'], ['C R G B', `${x.c ?? 0} ${x.r ?? 0} ${x.g ?? 0} ${x.b ?? 0}`]); break;
  }
  return rows;
}

/* ======================= เซนเซอร์ชุด 3 (รอบ 89) ======================= */

export function wireSensorControls(app: App, part: WireSensorPart): Node[] {
  const nodes: Node[] = [];
  const sl = (key: string, label: string, min: number, max: number, step: number, fmt: (v: number) => string) => slider(app, part as unknown as SensorPart, key, label, min, max, step, fmt);
  switch (part.kind) {
    case 'ds18b20':
      nodes.push(sl('temperature', 'อุณหภูมิที่ตัวเซนเซอร์', -55, 125, 0.25, (v) => `${v} °C`));
      nodes.push(h('div', { class: 'chips', role: 'group', 'aria-label': 'อุณหภูมิตัวอย่าง' }, ...([[4, 'ตู้เย็น'], [28, 'ห้อง'], [37, 'ร่างกาย'], [100, 'น้ำเดือด'], [-10, '−10 °C']] as const).map(([t, s]) =>
        h('button', { class: 'chip', id: `f-ds-${t}`, onclick: () => app.apply(setPartParams(app.doc, part.id, { temperature: t }), `ตั้งอุณหภูมิ ${part.label} = ${t} °C`) }, s))));
      nodes.push(h('p', { class: 'help mono', id: 'f-ds-rom', style: 'font-size:13px' }, `ROM: ${romHex(dsRomFor(part.id))}`));
      nodes.push(help('ต่อ 4.7 kΩ จาก DQ ไป VDD · หลายตัวต่อขนานบนสาย DQ เดียวกันได้ (แต่ละตัวมี ROM ไม่ซ้ำ) · MicroPython: ds18x20.DS18X20(onewire.OneWire(Pin(n))) → scan() → convert_temp() → sleep 750 ms → read_temp(rom) · ไม่จำลองแบบใช้ไฟจากสาย DQ (parasite)'));
      break;
    case 'hx711': {
      const sel = h('select', { id: 'f-hxrate' }, h('option', { value: '10', selected: part.params.rate === 10 }, '10 ครั้ง/วินาที (ขา RATE ต่อ GND — ค่าเดิมของโมดูล)'), h('option', { value: '80', selected: part.params.rate === 80 }, '80 ครั้ง/วินาที (ขา RATE ต่อ DVDD)')) as HTMLSelectElement;
      sel.addEventListener('change', () => app.apply(setPartParams(app.doc, part.id, { rate: Number(sel.value) as 10 | 80 }), `ตั้งอัตราแปลงค่า ${part.label} = ${sel.value} SPS`));
      nodes.push(h('div', { class: 'field' }, h('label', { for: 'f-hxrate' }, 'อัตราแปลงค่า'), h('div', { class: 'row' }, sel)));
      nodes.push(help(`ต่อสายโหลดเซลล์กับหัวเข็มด้านบน: แดง → E+, ดำ → E−, ขาว → A−, เขียว → A+ · E+ ≈ ${hxAvddSet(part.params).toFixed(2)} V จากเรกูเลเตอร์บนโมดูล (ไฟ 5 V) · รอ DT ต่ำ → ส่งพัลส์ SCK 25 ครั้ง (สูง/ต่ำครั้งละไม่กี่ µs) อ่าน 24 บิต · ค่า = (ค่าดิบ − tare) ÷ ค่าสอบเทียบ`));
      break;
    }
    case 'loadcell': {
      const cap = part.params.capacity;
      nodes.push(sl('load', 'น้ำหนักบนจาน', 0, cap * 1200, cap >= 10 ? 10 : 1, (v) => (v >= 1000 ? `${(v / 1000).toFixed(v % 1000 ? 3 : 1)} kg` : `${v} g`)));
      nodes.push(h('div', { class: 'chips', role: 'group', 'aria-label': 'ตุ้มน้ำหนัก' }, ...([[0, 'ว่าง'], [100, '100 g'], [500, '500 g'], [1000, '1 kg'], [2000, '2 kg']] as const).map(([w, s]) =>
        h('button', { class: 'chip', id: `f-lc-${w}`, onclick: () => app.apply(setPartParams(app.doc, part.id, { load: w }), `วาง ${s} บน ${part.label}`) }, s))));
      const cs = h('select', { id: 'f-lccap' }, ...[1, 5, 10, 20].map((c) => h('option', { value: String(c), selected: cap === c }, `${c} kg`))) as HTMLSelectElement;
      cs.addEventListener('change', () => app.apply(setPartParams(app.doc, part.id, { capacity: Number(cs.value) }), `เปลี่ยนพิกัด ${part.label} = ${cs.value} kg`));
      nodes.push(h('div', { class: 'field' }, h('label', { for: 'f-lccap' }, 'พิกัดโหลดเซลล์'), h('div', { class: 'row' }, cs)));
      nodes.push(sl('zeroBalance', 'ค่าศูนย์ไม่สมดุล (ตัวนี้)', -0.2, 0.2, 0.01, (v) => `${v} mV/V`));
      nodes.push(help(`เอาต์พุตพิกัด ${part.params.ratedOutput} mV/V: ไฟกระตุ้น 4.3 V + น้ำหนักเต็มพิกัด = ${(4.3 * part.params.ratedOutput).toFixed(1)} mV · จานว่างยังมีค่าไม่เป็นศูนย์ (ค่าศูนย์ไม่สมดุล) จึงต้อง tare ก่อนชั่ง`));
      break;
    }
    case 'irrecv': {
      const hold = h('input', { type: 'checkbox', id: 'f-irhold' }) as HTMLInputElement;
      const addr = part.params.remoteAddr;
      const grid = h('div', { class: 'ir-remote', role: 'group', 'aria-label': 'รีโมตอินฟราเรด', style: 'display:grid;grid-template-columns:repeat(3,1fr);gap:6px;max-width:260px' },
        ...IR_REMOTE_KEYS.map(([t, cmd]) => h('button', { class: 'btn', id: `f-ir-${cmd.toString(16)}`, style: 'min-height:44px', 'aria-label': `ปุ่ม ${t} (คำสั่ง 0x${cmd.toString(16).toUpperCase().padStart(2, '0')})`, onclick: () => app.pressIr(part.id, addr, cmd, hold.checked ? 5 : 0, t) }, t)));
      nodes.push(grid, h('label', { class: 'toggle field' }, hold, 'กดค้าง ≈ 0.6 s (ส่งรหัสซ้ำ 5 ครั้ง ทุก 108 ms)'));
      nodes.push(help(`รีโมต 21 ปุ่ม รหัส NEC ที่อยู่ 0x${addr.toString(16).toUpperCase().padStart(2, '0')} · OUT ต่ำขณะได้รับแสง IR: ต่ำ 9 ms / สูง 4.5 ms / 32 บิต (บิต 1 ช่องสูง 1.69 ms, บิต 0 ช่องสูง 0.56 ms) · กดขณะ Run เท่านั้น`));
      break;
    }
  }
  return nodes;
}

export function wireSensorReadingRows(part: WireSensorPart, x: Record<string, number>): Array<[string, string]> {
  switch (part.kind) {
    case 'ds18b20': {
      const rows: Array<[string, string]> = [['ไฟเลี้ยง VDD', formatSI(x.vdd, 'V', 3)], ['ตัวดึงขึ้น DQ', x.pull ? formatSI(x.pull, 'Ω', 2) : 'ไม่พบ']];
      if (!x.powered) { rows.push(['สถานะ', 'ไม่มีไฟเลี้ยง — ไม่ตอบบนบัส']); return rows; }
      rows.push(['อุณหภูมิที่ตั้ง', `${x.set} °C`], ['ค่าใน scratchpad', `${Number.isFinite(x.reg) ? x.reg.toFixed(4).replace(/0+$/, '').replace(/\.$/, '') : '—'} °C (${x.bits} บิต)${x.converting ? ' · กำลังแปลง' : ''}`], ['บัส 1-Wire', `รีเซ็ต ${x.resets ?? 0} · แปลงค่า ${x.convs ?? 0} · อ่าน ${x.spReads ?? 0} · ค้นหา ${x.searches ?? 0}`], ['เตือน (TH/TL)', `${x.alarm ? 'เตือน' : 'ปกติ'} · TH ${(x.th ?? 0) > 127 ? x.th - 256 : x.th} °C · TL ${(x.tl ?? 0) > 127 ? x.tl - 256 : x.tl} °C`]);
      return rows;
    }
    case 'hx711': {
      const rows: Array<[string, string]> = [['ไฟเลี้ยง VCC', formatSI(x.vcc, 'V', 3)], ['E+ (AVDD)', formatSI(x.avdd, 'V', 3)], ['ผลต่าง A+ − A−', formatSI(x.va, 'V', 4)]];
      if (!x.powered) { rows.push(['สถานะ', 'ไม่มีไฟเลี้ยง']); return rows; }
      rows.push(['ช่อง/อัตราขยาย', `${x.chB ? 'B' : 'A'} × ${x.gain}`], ['สถานะ', x.pd ? 'ปิดเครื่อง (SCK สูง)' : x.ready ? 'ข้อมูลพร้อม (DT ต่ำ)' : 'กำลังแปลง (DT สูง)'], ['ค่าดิบล่าสุด', `${x.code ?? 0}`], ['แปลง/อ่าน', `${x.convs ?? 0} / ${x.reads ?? 0} ครั้ง`]);
      return rows;
    }
    case 'loadcell': return [['ไฟกระตุ้น', formatSI(x.ve, 'V', 3)], ['สัญญาณออก', formatSI(x.vo, 'V', 4)], ['น้ำหนัก', x.load >= 1000 ? `${(x.load / 1000).toFixed(3)} kg` : `${x.load} g`], ['สัดส่วน (mV/V)', (x.ratio * 1000).toFixed(4)]];
    case 'irrecv': {
      const rows: Array<[string, string]> = [['ไฟเลี้ยง VS', formatSI(x.vs, 'V', 3)], ['ขา OUT', `${formatSI(x.vout, 'V', 3)} ${x.sending ? '(กำลังรับรหัส)' : ''}`]];
      rows.push(['รหัสที่ส่ง', x.frames ? `${x.frames} ครั้ง · ล่าสุด ที่อยู่ 0x${(x.addr ?? 0).toString(16).toUpperCase().padStart(2, '0')} คำสั่ง 0x${(x.cmd ?? 0).toString(16).toUpperCase().padStart(2, '0')}` : 'ยังไม่กดรีโมต']);
      return rows;
    }
  }
}

/* ======================= เซนเซอร์ชุด 4 (รอบ 90) ======================= */

/** ช่องตัวเลขพร้อมช่วงที่ยอมรับ (ค่านอกช่วงไม่ถูกบันทึก) */
function rangedNum(app: App, part: Part, key: string, label: string, min: number, max: number, unit: string) {
  const v = (part.params as unknown as Record<string, number>)[key];
  const input = h('input', { type: 'text', inputmode: 'decimal', value: String(v), id: `f-${key}`, 'aria-label': label }) as HTMLInputElement;
  const commit = () => {
    const q = Number(input.value.trim());
    if (!Number.isFinite(q) || q < min || q > max) { input.classList.add('invalid'); app.status(`${label}: ต้องเป็นตัวเลขช่วง ${min} ถึง ${max} ${unit}`, 'err'); return; }
    input.classList.remove('invalid');
    const cur = app.doc.parts.find((p) => p.id === part.id)?.params as unknown as Record<string, number> | undefined;
    if (cur && q !== cur[key]) app.apply(setPartParams(app.doc, part.id, { [key]: q }), `ตั้ง${label} ${part.label} = ${q} ${unit}`);
  };
  input.addEventListener('change', commit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } });
  return h('div', { class: 'field' }, h('label', { for: `f-${key}` }, label), h('div', { class: 'row' }, input, h('span', { class: 'unit' }, unit)));
}

export function sensor4Controls(app: App, part: Sensor4Part): Node[] {
  const nodes: Node[] = [];
  const sl = (key: string, label: string, min: number, max: number, step: number, fmt: (v: number) => string) => slider(app, part as unknown as SensorPart, key, label, min, max, step, fmt);
  switch (part.kind) {
    case 'max6675':
      nodes.push(sl('ambient', 'อุณหภูมิตัวชิป (ขั้วต่อเย็น)', -20, 85, 0.5, (v) => `${v} °C`));
      nodes.push(help('ต่อหัววัดชนิด K ที่ขั้ว T+ T− (T− ต่อ GND บนโมดูล) · CS ต่ำ → อ่าน 16 บิตจาก SO (บิตเปลี่ยนที่ขอบลงของ SCK) → CS สูงเพื่อเริ่มแปลงใหม่ · อ่านห่างกัน ≥ 0.22 s · ค่า = (คำ >> 3) × 0.25 °C · บิต 2 = 1 เมื่อหัววัดขาด'));
      break;
    case 'thermocouple': {
      nodes.push(sl('temperature', 'อุณหภูมิปลายหัววัด', 0, 1000, 1, (v) => `${v} °C → ${((tcEmf({ temperature: v, coldJunction: part.params.coldJunction })) * 1000).toFixed(3)} mV`));
      nodes.push(h('div', { class: 'chips', role: 'group', 'aria-label': 'อุณหภูมิตัวอย่าง' }, ...([[25, 'ห้อง'], [100, 'น้ำเดือด'], [180, 'เตาอบ'], [450, 'หัวแร้ง'], [800, 'เตาเผา']] as const).map(([t, s]) =>
        h('button', { class: 'chip', id: `f-tc-${t}`, onclick: () => app.apply(setPartParams(app.doc, part.id, { temperature: t }), `ตั้งอุณหภูมิ ${part.label} = ${t} °C`) }, s))));
      nodes.push(sl('coldJunction', 'อุณหภูมิที่ขั้วต่อสาย (ขั้วต่อเย็น)', -20, 60, 0.5, (v) => `${v} °C`));
      nodes.push(help('แรงเคลื่อนไฟฟ้าเกิดจากผลต่างอุณหภูมิปลายร้อนกับขั้วต่อ (ตาราง NIST ชนิด K) · MAX6675 ชดเชยด้วยอุณหภูมิตัวชิป — ถ้าขั้วต่อกับชิปอุณหภูมิไม่เท่ากัน ค่าที่อ่านคลาดตามผลต่างนั้น (เหมือนของจริง)'));
      break;
    }
    case 'acs712': {
      const sel = h('select', { id: 'f-acsrange' }, ...([5, 20, 30] as const).map((r) => h('option', { value: String(r), selected: part.params.range === r }, `±${r} A (${ACS_SENS[r] * 1000} mV/A)`))) as HTMLSelectElement;
      sel.addEventListener('change', () => app.apply(setPartParams(app.doc, part.id, { range: Number(sel.value) as 5 | 20 | 30 }), `เปลี่ยนรุ่น ${part.label} = ±${sel.value} A`));
      nodes.push(h('div', { class: 'field' }, h('label', { for: 'f-acsrange' }, 'รุ่น (ช่วงวัด)'), h('div', { class: 'row' }, sel)));
      nodes.push(help(`ต่อขั้ว IP+ IP− อนุกรมกับโหลด (กระแสจริงจากวงจรที่คำนวณ) · OUT = VCC/2 + ${ACS_SENS[part.params.range] * 1000} mV/A × กระแส · ไม่มีกระแส ≈ 2.5 V ที่ 5 V · บอร์ด 3.3 V ต้องลดแรงดันด้วยตัวแบ่งก่อนเข้า ADC`));
      break;
    }
    case 'gps': {
      const pr = part.params;
      const sky = h('input', { type: 'checkbox', checked: pr.sky, id: 'f-sky' }) as HTMLInputElement;
      sky.addEventListener('change', () => app.apply(setPartParams(app.doc, part.id, { sky: sky.checked }), `${sky.checked ? 'ย้ายออกที่โล่ง' : 'ย้ายเข้าอาคาร'} ${part.label}`));
      nodes.push(h('label', { class: 'toggle field' }, sky, 'มองเห็นท้องฟ้า (ที่โล่ง) — ปิด = ในอาคาร ไม่ได้ตำแหน่ง'));
      const st = h('select', { id: 'f-gpsstart' }, h('option', { value: 'hot', selected: pr.start === 'hot' }, `เริ่มร้อน (มีข้อมูลดาวเทียมล่าสุด) ≈ ${GPS_TTFF.hot} s`), h('option', { value: 'cold', selected: pr.start === 'cold' }, `เริ่มเย็น (เปิดครั้งแรก) ${GPS_TTFF.cold} s`)) as HTMLSelectElement;
      st.addEventListener('change', () => app.apply(setPartParams(app.doc, part.id, { start: st.value as 'hot' | 'cold' }), `ตั้งการเริ่มทำงาน ${part.label}`));
      nodes.push(h('div', { class: 'field' }, h('label', { for: 'f-gpsstart' }, 'เวลาจับสัญญาณครั้งแรกหลังจ่ายไฟ'), h('div', { class: 'row' }, st)));
      nodes.push(h('div', { class: 'chips', role: 'group', 'aria-label': 'ตำแหน่งตัวอย่าง' }, ...([['bkk', 'กรุงเทพฯ', 13.7567, 100.5018, 5], ['cnx', 'เชียงใหม่', 18.7883, 98.9853, 310], ['hkt', 'ภูเก็ต', 7.8804, 98.3923, 10]] as const).map(([k, s, lat, lon, alt]) =>
        h('button', { class: 'chip', id: `f-gps-${k}`, onclick: () => app.apply(setPartParams(app.doc, part.id, { lat, lon, alt }), `ย้าย ${part.label} ไป${s}`) }, s))));
      nodes.push(rangedNum(app, part, 'lat', 'ละติจูด (เหนือ +, ใต้ −)', -90, 90, '°'), rangedNum(app, part, 'lon', 'ลองจิจูด (ตะวันออก +, ตะวันตก −)', -180, 180, '°'), rangedNum(app, part, 'alt', 'ความสูงเหนือระดับทะเล', -500, 20000, 'm'));
      nodes.push(sl('speed', 'ความเร็ว', 0, 120, 1, (v) => `${v} km/h`), sl('course', 'ทิศทาง (จากทิศเหนือ ตามเข็ม)', 0, 359, 1, (v) => `${v}°`), sl('sats', 'จำนวนดาวเทียมที่ใช้', 3, 12, 1, (v) => `${v} ดวง`));
      const utc = h('input', { type: 'text', id: 'f-utc', value: pr.utc, 'aria-label': 'เวลา UTC ตอนจ่ายไฟ' }) as HTMLInputElement;
      utc.addEventListener('change', () => { const v = utc.value.trim(); if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}$/.test(v)) { utc.classList.remove('invalid'); app.apply(setPartParams(app.doc, part.id, { utc: v.replace(' ', 'T') }), `ตั้งเวลา UTC ${part.label}`); } else { utc.classList.add('invalid'); app.status('เวลา UTC: ใช้รูปแบบ YYYY-MM-DDTHH:MM:SS', 'err'); } });
      nodes.push(h('div', { class: 'field' }, h('label', { for: 'f-utc' }, 'เวลา UTC ตอนจ่ายไฟ (เวลาไทย = UTC + 7 ชม.)'), h('div', { class: 'row' }, utc)));
      nodes.push(help('TX ของ GPS → RX ของบอร์ด (ข้ามกัน) · 9600 บอด · ประโยคทุก 1 วินาที: $GPRMC (เวลา สถานะ A/V ตำแหน่ง ความเร็ว) $GPGGA (ตำแหน่ง จำนวนดาวเทียม ความสูง) และอื่น ๆ · ตำแหน่งเปลี่ยนตามความเร็วและทิศที่ตั้ง'));
      nodes.push(help('Uno + SoftwareSerial: รับแต่ละไบต์ใน interrupt นาน ≈ 1 ms (ใช้ CPU ≈ 90 % ระหว่าง GPS ส่ง) — งานที่หน่วงเวลาใน loop ทำให้บัฟเฟอร์ 64 ไบต์ล้น ประโยคเสีย (failedChecksum เพิ่ม) เหมือนบอร์ดจริง · ใช้ Serial ฮาร์ดแวร์ (Mega Serial1 / Pico UART) หรือเรียก gps.encode ให้ถี่'));
      break;
    }
  }
  return nodes;
}

export function sensor4ReadingRows(part: Sensor4Part, x: Record<string, number>): Array<[string, string]> {
  switch (part.kind) {
    case 'max6675': {
      const rows: Array<[string, string]> = [['ไฟเลี้ยง VCC', formatSI(x.vcc, 'V', 3)], ['แรงดัน T+ − T−', formatSI(x.vtc, 'V', 4)]];
      if (!x.powered) { rows.push(['สถานะ', 'ไม่มีไฟเลี้ยง']); return rows; }
      rows.push(['ผลแปลงล่าสุด', x.openBit ? 'หัววัดขาด (บิต D2 = 1)' : Number.isFinite(x.reg) ? `${x.reg.toFixed(2)} °C (คำ 0x${(x.word ?? 0).toString(16).toUpperCase().padStart(4, '0')})` : 'ยังไม่มี'], ['อุณหภูมิตัวชิป', `${x.ambient} °C`], ['แปลง/อ่าน', `${x.convs ?? 0} / ${x.reads ?? 0} ครั้ง${x.aborted ? ` · ถูกหยุดกลางคัน ${x.aborted}` : ''}`]);
      return rows;
    }
    case 'thermocouple': return [['อุณหภูมิปลายหัววัด', `${x.temperature} °C`], ['ขั้วต่อเย็น', `${x.cold} °C`], ['แรงเคลื่อนไฟฟ้า', formatSI(x.emf, 'V', 4)], ['แรงดันที่ขั้วสาย', formatSI(x.vterm, 'V', 4)]];
    case 'acs712': return [['ไฟเลี้ยง VCC', formatSI(x.vcc, 'V', 3)], ['กระแส IP+ → IP−', formatSI(x.ip, 'A', 4)], ['ขา OUT', formatSI(x.vout, 'V', 4)], ['ความไว', `${(x.sens * 1000).toFixed(0)} mV/A (รุ่น ±${x.range} A)`], ['ความร้อนที่ตัวนำ IP', formatSI(x.pdiss, 'W', 3)]];
    case 'gps': {
      const rows: Array<[string, string]> = [['ไฟเลี้ยง VCC', formatSI(x.vcc, 'V', 3)], ['ขา TX', formatSI(x.vtx, 'V', 3)]];
      if (!x.powered) { rows.push(['สถานะ', 'ไม่มีไฟเลี้ยง']); return rows; }
      rows.push(['สถานะ', x.fix ? 'จับตำแหน่งได้ (LED กะพริบ)' : !x.sky ? 'ในอาคาร — ไม่ได้ตำแหน่ง' : x.ttffLeft > 0 ? `กำลังค้นหาดาวเทียม (อีก ≈ ${x.ttffLeft} s)` : 'กำลังค้นหาดาวเทียม']);
      if (x.fix) rows.push(['ตำแหน่งล่าสุด', `${x.lat.toFixed(6)}, ${x.lon.toFixed(6)}`]);
      if (x.utc) { const d = new Date(x.utc * 1000); rows.push(['เวลา UTC', d.toISOString().replace('T', ' ').slice(0, 19)]); }
      rows.push(['ส่งแล้ว', `${x.bursts ?? 0} รอบ · ${x.bytes ?? 0} ไบต์`]);
      return rows;
    }
  }
}

/* ======================= เซนเซอร์ชุด 5 (รอบ 91) ======================= */

const CARD_STATE = ['ไม่มีไฟ (นอกสนาม)', 'IDLE รอคำสั่ง', 'READY (ตอบ REQA แล้ว)', 'ACTIVE (ถูกเลือกแล้ว)', 'ยืนยันตัวตนแล้ว', 'HALT', 'READY 2 (เลือกระดับ 1 แล้ว รอ UID ระดับ 2)'];
const CARD_NAME = ['', 'บัตรขาว (MIFARE Classic 1K)', 'พวงกุญแจ (MIFARE Classic 1K)', 'บัตร Ultralight (64 ไบต์)', 'สติกเกอร์ NTAG213 (180 ไบต์)'];

export function sensor5Controls(app: App, part: Sensor5Part): Node[] {
  const nodes: Node[] = [];
  const sl = (key: string, label: string, min: number, max: number, step: number, fmt: (v: number) => string) => slider(app, part as unknown as SensorPart, key, label, min, max, step, fmt);
  switch (part.kind) {
    case 'rc522': {
      const pr = part.params;
      nodes.push(h('div', { class: 'chips', role: 'group', 'aria-label': 'บัตรบนเครื่องอ่าน' }, ...RFID_CARDS.map(([k, s]) =>
        h('button', { class: 'chip', id: `f-rf-${k}`, 'aria-pressed': String(pr.card === k), onclick: () => app.apply(setPartParams(app.doc, part.id, { card: k }), k === 'none' ? `เอาบัตรออกจาก ${part.label}` : `${s}ที่ ${part.label}`) }, s))));
      const uidField = (key: 'uidCard' | 'uidFob' | 'uidUl' | 'uidNtag', label: string) => {
        const n = key === 'uidUl' || key === 'uidNtag' ? 7 : 4;
        const input = h('input', { type: 'text', id: `f-${key}`, value: pr[key], 'aria-label': label, autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
        input.addEventListener('change', () => {
          const b = parseUid(input.value, n);
          if (!b) { input.classList.add('invalid'); app.status(`${label}: ใช้เลขฐานสิบหก ${n} ไบต์ เช่น ${n === 4 ? '93 4A 1C 7E' : '04 A2 3C 1A 5B 6E 80'} (ไบต์แรกห้ามเป็น 88)`, 'err'); return; }
          input.classList.remove('invalid');
          const v = fmtUid(b);
          input.value = v;
          if (v !== pr[key]) app.apply(setPartParams(app.doc, part.id, { [key]: v }), `ตั้ง${label} ${part.label} = ${v}`);
        });
        return h('div', { class: 'field' }, h('label', { for: `f-${key}` }, label), h('div', { class: 'row' }, input));
      };
      nodes.push(uidField('uidCard', 'UID บัตรขาว'), uidField('uidFob', 'UID พวงกุญแจ'), uidField('uidUl', 'UID บัตร Ultralight (7 ไบต์)'), uidField('uidNtag', 'UID สติกเกอร์ NTAG213 (7 ไบต์)'));
      nodes.push(help('ต่อ SPI: SDA → ขา CS (เช่น D10 / GP17) · SCK MOSI MISO → ขา SPI ของบอร์ด · RST → ขา GPIO (เช่น D9 / GP20) · 3.3V → 3V3 (ห้ามต่อ 5V) · บัตร MIFARE Classic 1K ค่าโรงงาน: คีย์ A = คีย์ B = FF FF FF FF FF FF, บล็อก 0 = UID + ข้อมูลผู้ผลิต (เขียนไม่ได้), บล็อก 3, 7, 11 … = คีย์และบิตควบคุมของเซกเตอร์'));
      nodes.push(help('บัตร Ultralight / NTAG213: UID 7 ไบต์ (เลือกบัตร 2 ระดับ) ไม่ใช้คีย์ MIFARE — อ่าน 16 ไบต์ (4 หน้า) ด้วย MIFARE_Read · เขียนทีละหน้า 4 ไบต์ด้วย MIFARE_Ultralight_Write · หน้า 0–1 = UID (เขียนไม่ได้), หน้า 2 = ไบต์ล็อก, หน้า 3 = OTP/CC (เขียนแบบ OR ย้อนไม่ได้), Ultralight หน้า 4–15 / NTAG213 หน้า 4–39 = ข้อมูลผู้ใช้'));
      nodes.push(help('ข้อมูลที่เขียนลงบัตรคงอยู่ระหว่างหยุด/รันใหม่จนกว่าจะรีโหลดหน้า (ไม่บันทึกลงไฟล์) · ระวัง: เขียนบล็อกท้ายเซกเตอร์ผิด หรือเขียนไบต์ล็อก/OTP ของ Ultralight อาจล็อกถาวร (เหมือนบัตรจริง)'));
      break;
    }
    case 'max30102': {
      const pr = part.params;
      const f = h('input', { type: 'checkbox', checked: pr.finger, id: 'f-finger' }) as HTMLInputElement;
      f.addEventListener('change', () => app.apply(setPartParams(app.doc, part.id, { finger: f.checked }), `${f.checked ? 'วางนิ้วบน' : 'เอานิ้วออกจาก'} ${part.label}`));
      nodes.push(h('label', { class: 'toggle field' }, f, 'วางนิ้วบนเซนเซอร์'));
      nodes.push(sl('bpm', 'ชีพจร', 40, 180, 1, (v) => `${v} ครั้ง/นาที`), sl('spo2', 'ออกซิเจนในเลือด (SpO2)', 80, 100, 0.5, (v) => `${v} %`), sl('pi', 'ดัชนีการไหลเวียน (ส่วนที่เต้น / ส่วนคงที่ ของ IR)', 0.2, 5, 0.1, (v) => `${v} %`));
      nodes.push(h('div', { class: 'chips', role: 'group', 'aria-label': 'สภาวะตัวอย่าง' }, ...([['rest', 'พัก', 66, 98], ['run', 'หลังวิ่ง', 132, 97], ['low', 'ออกซิเจนต่ำ', 92, 88]] as const).map(([k, s, bpm, spo2]) =>
        h('button', { class: 'chip', id: `f-ppg-${k}`, onclick: () => app.apply(setPartParams(app.doc, part.id, { bpm, spo2, finger: true }), `ตั้ง ${part.label}: ${s}`) }, s))));
      nodes.push(sl('temperature', 'อุณหภูมิตัวชิป', 10, 45, 0.5, (v) => `${v} °C`));
      nodes.push(help('ต่อ I²C: SDA SCL → ขา I²C ของบอร์ด (A4/A5 บน Uno · เช่น GP14 SDA / GP15 SCL ของ I2C1 บน Pico) · VIN → 3V3 หรือ 5V · ที่อยู่ 0x57 · สัญญาณเป็นแบบจำลองเพื่อการเรียนรู้ ไม่ใช่การวัดทางการแพทย์ — ค่า SpO2 ที่โค้ดคำนวณได้ขึ้นกับอัลกอริทึม (อาจคลาดจากค่าที่ตั้ง)'));
      break;
    }
  }
  return nodes;
}

export function sensor5ReadingRows(part: Sensor5Part, x: Record<string, number>): Array<[string, string]> {
  switch (part.kind) {
    case 'rc522': {
      const rows: Array<[string, string]> = [['ไฟเลี้ยง 3.3V', formatSI(x.vcc, 'V', 3)]];
      if (!x.powered) { rows.push(['สถานะ', 'ไม่มีไฟเลี้ยง']); return rows; }
      if (!x.run) { rows.push(['สถานะ', 'RST ต่ำ — ปิดเครื่อง']); return rows; }
      rows.push(['ชิป', `MFRC522 เวอร์ชัน 0x${(x.version ?? 0).toString(16).toUpperCase()} · SPI ${x.spi ?? 0} ไบต์`], ['สนามแม่เหล็ก', x.field ? 'เปิด (เสาอากาศทำงาน)' : 'ปิด']);
      rows.push(['บัตร', x.cardSel <= 0 ? 'ไม่มีบัตรบนเครื่องอ่าน' : `${CARD_NAME[x.cardSel] ?? ''} — ${CARD_STATE[x.cardState ?? -1] ?? '—'}${x.authSector >= 0 && x.cardState === 4 ? ` เซกเตอร์ ${x.authSector}` : ''}`]);
      if (x.uidN) rows.push(['UID ที่อ่านได้ล่าสุด', fmtUid(Array.from({ length: x.uidN }, (_, k) => x[`uid${k}`] ?? 0))]);
      rows.push(['การสื่อสาร', `ส่งเฟรม ${x.frames ?? 0} · หมดเวลา ${x.timeouts ?? 0} · เลือกบัตร ${x.selects ?? 0}`], x.cardSel >= 3 ? ['รหัสผ่าน (PWD_AUTH)', `ผ่าน ${x.pwdOk ?? 0} · ไม่ผ่าน ${x.pwdBad ?? 0}`] : ['ยืนยันคีย์', `ผ่าน ${x.authOk ?? 0} · ไม่ผ่าน ${x.authBad ?? 0}${x.crypto ? ' · Crypto1 เปิด' : ''}`], [x.cardSel >= 3 ? 'อ่าน/เขียน (คำสั่ง)' : 'อ่าน/เขียนบล็อก', `${x.reads ?? 0} / ${x.writes ?? 0}${x.denied ? ` · ถูกปฏิเสธ ${x.denied}` : ''}`]);
      return rows;
    }
    case 'max30102': {
      const rows: Array<[string, string]> = [['ไฟเลี้ยง VIN', formatSI(x.vin, 'V', 3)]];
      if (!x.powered) { rows.push(['สถานะ', 'ไม่มีไฟเลี้ยง — ไม่ตอบบนบัส']); return rows; }
      const mode = x.shdn ? 'ปิดเครื่อง (SHDN)' : x.mode === 2 ? 'ชีพจร (LED แดง)' : x.mode === 3 ? 'SpO2 (แดง + IR)' : x.mode === 7 ? `หลาย LED (${x.slots ?? 0} ช่อง)` : 'ยังไม่ได้ตั้งโหมด';
      rows.push(['โหมด', mode], ['นิ้ว', x.finger ? `วางอยู่ · ชีพจร ${x.bpm} ครั้ง/นาที · SpO2 ${x.spo2} % · PI ${x.pi} %` : 'ไม่มีนิ้ว']);
      if (x.samples) rows.push(['การสุ่ม', `${x.sr} sps เฉลี่ย ${x.ave} · พัลส์ ${x.pw} µs · ช่วง ${x.range} nA · LED แดง ${(x.redmA ?? 0).toFixed(1)} mA IR ${(x.irmA ?? 0).toFixed(1)} mA`], ['ค่าล่าสุด', `IR ${x.ir ?? 0} · แดง ${x.red ?? 0}`], ['FIFO', `สร้าง ${x.samples} ตัวอย่าง · อ่าน ${Math.floor((x.fifoBytes ?? 0) / 3)} ค่า${x.lost ? ` · หาย ${x.lost}` : ''}`]);
      rows.push(['ขา INT', x.int ? 'ต่ำ (มีอินเทอร์รัปต์ค้าง)' : 'สูง']);
      return rows;
    }
  }
}

/* ======================= เซนเซอร์ชุด 6 (รอบ 92) ======================= */

export function sensor6Controls(app: App, part: Sensor6Part): Node[] {
  const pr = part.params, nodes: Node[] = [];
  const sl = (key: string, label: string, min: number, max: number, step: number, fmt: (v: number) => string) => slider(app, part as unknown as SensorPart, key, label, min, max, step, fmt);
  const t = h('input', { type: 'checkbox', checked: pr.target, id: 'f-tof-target' }) as HTMLInputElement;
  t.addEventListener('change', () => app.apply(setPartParams(app.doc, part.id, { target: t.checked }), `${t.checked ? 'วางเป้าหน้า' : 'เอาเป้าออกจากหน้า'} ${part.label}`));
  nodes.push(h('label', { class: 'toggle field' }, t, 'มีเป้าอยู่หน้าเซนเซอร์'));
  nodes.push(sl('distance', 'ระยะถึงเป้า', 0, 300, 1, (v) => `${v} mm`));
  nodes.push(h('div', { class: 'chips', role: 'group', 'aria-label': 'ชนิดเป้า' }, ...TOF_TARGETS.map(([k, s, refl]) =>
    h('button', { class: 'chip', id: `f-tof-${k}`, 'aria-pressed': String(pr.reflectance === refl), onclick: () => app.apply(setPartParams(app.doc, part.id, { reflectance: refl, target: true }), `ตั้งเป้า ${part.label}: ${s} (${refl} %)`) }, `${s} ${refl} %`))));
  nodes.push(sl('reflectance', 'การสะท้อนของเป้า', 1, 100, 1, (v) => `${v} %`), sl('lux', 'แสงแวดล้อม', 0, 20000, 10, (v) => `${v} lx`));
  nodes.push(help('ต่อ I²C: SDA SCL → ขา I²C ของบอร์ด · VIN → 3V3 หรือ 5V · ที่อยู่ 0x29 (ดัชนีรีจิสเตอร์ 16 บิต: MicroPython ใช้ readfrom_mem(…, addrsize=16)) · ระยะที่ผู้ผลิตรับรอง 0–100 mm — เป้าดำหรือไกลมากได้รหัสผิดพลาด 7 (max convergence) ค่า 255 · SHDN ต่ำ = ปิดชิป ใช้ต่อหลายตัวแล้วเปลี่ยนที่อยู่ทีละตัว'));
  return nodes;
}

export function sensor6ReadingRows(_part: Sensor6Part, x: Record<string, number>): Array<[string, string]> {
  const rows: Array<[string, string]> = [['ไฟเลี้ยง VIN', formatSI(x.vin, 'V', 3)]];
  if (!x.powered) { rows.push(['สถานะ', 'ไม่มีไฟเลี้ยง — ไม่ตอบบนบัส']); return rows; }
  if (x.standby) { rows.push(['สถานะ', 'SHDN ต่ำ — hardware standby']); return rows; }
  rows.push(['ชิป', `VL6180X ที่อยู่ 0x${(x.addr ?? 0x29).toString(16)} · สเกล ×${x.scaling ?? 1}${x.fresh ? ' · ยังไม่ได้ตั้งค่า (FRESH_OUT_OF_RESET = 1)' : ''}`]);
  rows.push(['เป้า', x.target ? `ระยะ ${x.distance} mm · สะท้อน ${x.reflectance} %` : 'ไม่มีเป้า'], ['แสงแวดล้อม', `${x.lux} lx`]);
  if (x.ranges) rows.push(['ผลวัดระยะล่าสุด', `${x.range}${x.status ? ` (ผิดพลาด ${rangeErrText(x.status)})` : ` × ${x.scaling ?? 1} mm`} · วัด ${x.ranges} ครั้ง${x.cont ? ' แบบต่อเนื่อง' : ''}`]);
  if (x.als) rows.push(['ALS ล่าสุด', `${x.alsCount} นับ (อัตราขยาย ${x.alsGain}) · วัด ${x.als} ครั้ง`]);
  rows.push(['ขา GPIO1', x.gpio1 ? 'ต่ำ (มีอินเทอร์รัปต์)' : 'สูง']);
  return rows;
}

/* ======================= อุปกรณ์ชุด 7 (รอบ 93): microSD ======================= */

export function sensor7Controls(app: App, part: Sensor7Part): Node[] {
  const pr = part.params, nodes: Node[] = [];
  const set = (patch: Record<string, unknown>, msg: string) => app.apply(setPartParams(app.doc, part.id, patch), `${msg} ${part.label}`);
  const ins = h('input', { type: 'checkbox', checked: pr.inserted, id: 'f-sd-inserted' }) as HTMLInputElement;
  ins.addEventListener('change', () => set({ inserted: ins.checked }, ins.checked ? 'เสียบบัตรเข้า' : 'ถอดบัตรออกจาก'));
  nodes.push(h('label', { class: 'toggle field' }, ins, 'เสียบบัตร microSD'));
  nodes.push(h('div', { class: 'field' }, h('span', {}, 'ชนิดบัตร'), h('div', { class: 'chips', role: 'group', 'aria-label': 'ชนิดบัตร' }, ...SD_CARDS.map(([k, s]) =>
    h('button', { class: 'chip', id: `f-sd-${k}`, 'aria-pressed': String(pr.card === k), onclick: () => { if (pr.card !== k) set({ card: k }, `เปลี่ยนเป็นบัตร ${s} ที่`); } }, s)))));
  nodes.push(h('div', { class: 'field' }, h('span', {}, 'แบบโมดูล'), h('div', { class: 'chips', role: 'group', 'aria-label': 'แบบโมดูล' }, ...SD_MODULES.map(([k, s]) =>
    h('button', { class: 'chip', id: `f-sd-mod-${k}`, 'aria-pressed': String(pr.module === k), onclick: () => { if (pr.module !== k) set({ module: k }, `ตั้งแบบโมดูล ${s}`); } }, s)))));
  // ไฟล์เริ่มต้นบนบัตร (ชื่อ 8.3) — แก้แล้วได้บัตรใหม่ที่ฟอร์แมตพร้อมไฟล์ชุดนี้
  const list = h('ul', { class: 'help', id: 'f-sd-files', style: 'margin:4px 0 8px;padding-left:18px' }, ...pr.files.map((f, i) =>
    h('li', {}, `${f.name} (${new TextEncoder().encode(f.text).length} ไบต์) `, h('button', { class: 'btn', id: `f-sd-del-${i}`, style: 'min-height:32px', onclick: () => set({ files: pr.files.filter((_, j) => j !== i) }, `ลบไฟล์เริ่มต้น ${f.name} ของ`) }, 'ลบ'))));
  const name = h('input', { type: 'text', id: 'f-sd-fname', value: pr.files[0]?.name ?? 'DATA.TXT', 'aria-label': 'ชื่อไฟล์ (8.3)', autocomplete: 'off', spellcheck: 'false', maxlength: '12', style: 'text-transform:uppercase' }) as HTMLInputElement;
  const text = h('textarea', { id: 'f-sd-ftext', rows: '3', 'aria-label': 'เนื้อหาไฟล์', style: 'width:100%;font-family:monospace' }) as HTMLTextAreaElement;
  text.value = pr.files[0]?.text ?? '';
  const save = h('button', { class: 'btn', id: 'f-sd-fsave', style: 'width:100%;min-height:44px', onclick: () => {
    const n = name.value.trim().toUpperCase();
    if (!valid83(n)) { name.classList.add('invalid'); app.status('ชื่อไฟล์ต้องเป็นแบบ 8.3 เช่น DATA.TXT (ชื่อ ≤ 8 ตัว นามสกุล ≤ 3 ตัว ไม่มีช่องว่าง)', 'err'); return; }
    if (text.value.length > SD_MAX_TEXT) { app.status(`เนื้อหาไฟล์ยาวเกิน ${SD_MAX_TEXT} อักขระ`, 'err'); return; }
    const rest = pr.files.filter((f) => f.name !== n);
    if (rest.length >= SD_MAX_FILES) { app.status(`ไฟล์เริ่มต้นได้ไม่เกิน ${SD_MAX_FILES} ไฟล์`, 'err'); return; }
    name.classList.remove('invalid');
    set({ files: [...rest, { name: n, text: text.value.replace(/\r?\n/g, '\r\n') }] }, `บันทึกไฟล์เริ่มต้น ${n} ของ`);
  } }, 'บันทึกไฟล์เริ่มต้น (ได้บัตรใหม่ที่มีไฟล์ชุดนี้)');
  nodes.push(h('div', { class: 'field' }, h('span', {}, 'ไฟล์เริ่มต้นบนบัตร'), list, h('label', { for: 'f-sd-fname' }, 'ชื่อไฟล์ (8.3)'), name, h('label', { for: 'f-sd-ftext' }, 'เนื้อหา'), text, save));
  nodes.push(help('ต่อ SPI: SCK MOSI MISO → ขา SPI ของบอร์ด (Uno D13 D11 D12 · Pico SPI0 GP18 GP19 GP16) · CS → ขาที่ตั้งในโค้ด (เช่น D10 / GP17) · โมดูล 5 V: VCC → 5V (Pico: VBUS) — ต่อ 3V3 แล้วเรกูเลเตอร์ให้บัตรไม่ถึง 2.7 V · ช่องเสียบเปล่า: VCC → 3V3 และใช้กับบอร์ด 3.3 V เท่านั้น · Arduino: #include <SD.h> → SD.begin(10) (ชื่อไฟล์ 8.3) · MicroPython: import sdcard, os → os.mount(os.VfsFat(sdcard.SDCard(spi, cs)), "/sd")'));
  nodes.push(help('ข้อมูลที่โปรแกรมเขียนลงบัตรอยู่ต่อเมื่อหยุด/รันใหม่ หรือถอด/เสียบบัตร จนกว่าจะรีโหลดหน้าหรือแก้ไฟล์เริ่มต้น/ชนิดบัตร (ได้บัตรใหม่) · ไม่บันทึกลงไฟล์โปรเจกต์ · แผงแสดงเนื้อหาไม่เกิน 1 KB ต่อไฟล์'));
  return nodes;
}

export function sensor7ReadingRows(part: Sensor7Part, x: Record<string, number>, st?: WireDevState): Array<[string, string]> {
  const pr = part.params;
  const rows: Array<[string, string]> = [['ไฟเลี้ยง VCC', formatSI(x.vcc, 'V', 3)], ['ไฟของบัตร', formatSI(x.vcard, 'V', 3)], ['โมดูล', SD_MODULES.find(([k]) => k === pr.module)?.[1] ?? pr.module]];
  if (!pr.inserted) { rows.push(['บัตร', 'ไม่ได้เสียบ']); return rows; }
  const kind = SD_CARDS.find(([k]) => k === pr.card)?.[1] ?? pr.card;
  rows.push(['บัตร', `${kind} — ${!x.powered ? 'ไม่มีไฟ (ต้อง 2.7–3.6 V)' : !x.spi ? 'รอเข้าโหมด SPI (นาฬิกา ≥ 74 รอบ แล้ว CMD0)' : x.idle ? 'กำลังเริ่มต้น (idle)' : 'พร้อมใช้งาน (โหมด SPI)'}`]);
  if (x.cmds) {
    rows.push(['คำสั่ง', `${x.cmds} คำสั่ง · ล่าสุด ${sdCmdName(x.lastCmd)} → R1 0x${(x.lastR1 ?? 0xff).toString(16).padStart(2, '0').toUpperCase()}`]);
    rows.push(['บล็อก 512 ไบต์', `อ่าน ${x.blocksRead} · เขียน ${x.blocksWritten}`]);
    const err = [x.crcErrors ? `CRC คำสั่ง ${x.crcErrors}` : '', x.dataCrcErrors ? `CRC ข้อมูล ${x.dataCrcErrors}` : '', x.illegal ? `คำสั่งไม่ถูกต้อง ${x.illegal}` : '', x.paramErrors ? `ที่อยู่/พารามิเตอร์ผิด ${x.paramErrors}` : ''].filter(Boolean);
    if (err.length) rows.push(['ข้อผิดพลาด', err.join(' · ')]);
    if (x.initHz) rows.push(['นาฬิกาช่วงเริ่มต้น (ประมาณ)', x.initHz < 0 ? 'วัดไม่ได้ — บอร์ดนี้ (ESP32 ใน QEMU) ส่งไบต์ SPI ทั้งธุรกรรมในเวลาเดียวกัน ไม่มีเวลาระดับบิต' : `${(x.initHz / 1e3).toFixed(0)} kHz${x.initHz > 450e3 ? ' — เกิน 400 kHz' : ''}`]);
  }
  rows.push(['ระบบไฟล์', x.fat ? `FAT${x.fat}` : 'ไม่พบ (ยังไม่ฟอร์แมต/เสียหาย)']);
  const files = st?.files ?? [];
  rows.push(['ไฟล์บนบัตร', files.length ? `${files.filter((f) => !f.dir).length} ไฟล์ · ${files.filter((f) => f.dir).length} โฟลเดอร์` : 'ไม่มี']);
  for (const f of files.slice(0, 16)) {
    if (f.dir) { rows.push([`📁 ${f.path}`, 'โฟลเดอร์']); continue; }
    const t = f.text === undefined ? '' : f.text.replace(/\r/g, '').replace(/\n/g, '↵').replace(/[\x00-\x08\x0b-\x1f]/g, '·');
    rows.push([`📄 ${f.path}`, `${f.size} ไบต์${t ? ` · ${t.length > 90 ? t.slice(0, 90) + '…' : t}` : ''}`]);
  }
  if (files.length > 16) rows.push(['…', `อีก ${files.length - 16} รายการ`]);
  return rows;
}

/* ======================= อุปกรณ์ชุด 8 (รอบ 97): Tiny RTC (DS1307) ======================= */

export function sensor8Controls(app: App, part: Sensor8Part): Node[] {
  if (part.kind === 'ina3221') return ina3221Controls(app, part);
  if (part.kind === 'ads1115') return [h('div', { class: 'field' }, h('span', {}, 'ตัวดึงลงที่ขา ADDR บนโมดูล (ไม่มีในเอกสาร — ค่าสมมติ)'), h('div', { class: 'chips', role: 'group', 'aria-label': 'ตัวดึงลงที่ขา ADDR' }, ...([[10e3, '10 kΩ'], [0, 'ไม่มี']] as const).map(([v, s]) =>
    h('button', { class: 'chip', id: `f-ads-pd-${v}`, 'aria-pressed': String(part.params.addrPullDown === v), onclick: () => { if (part.params.addrPullDown !== v) app.apply(setPartParams(app.doc, part.id, { addrPullDown: v }), `ตัวดึงลง ADDR ${s} ที่ ${part.label}`); } }, s)))), help('ต่อ: VDD 2.0–5.5 V, GND, SDA/SCL (ดึงขึ้น 10 kΩ บนโมดูล) · ที่อยู่ 0x48 (ADDR ปล่อย/GND) · 0x49 (ADDR→VDD) · 0x4A (ADDR→SDA) · 0x4B (ADDR→SCL) · แรงดันขา A0–A3 ห้ามเกิน VDD + 0.3 V แม้ตั้ง PGA ±6.144 V · รีจิสเตอร์ config 0x01: บิต 15 OS เขียน 1 = เริ่มแปลงครั้งเดียว อ่าน 1 = ว่าง · ผลแปลง 0x00 ค่าเชิงซ้อนสอง 16 บิต (×FSR/32768) · ขา ALRT ไม่มีตัวดึงขึ้นบนโมดูล — ใช้ INPUT_PULLUP / Pin.PULL_UP')];
  if (part.kind === 'tca9548a') {
    const pr = part.params;
    return [h('div', { class: 'field' }, h('span', {}, 'ตัวดึงขึ้น SDA/SCL ฝั่งต้นทางบนโมดูล (ไม่มีในเอกสาร — ค่าสมมติ)'), h('div', { class: 'chips', role: 'group', 'aria-label': 'ตัวดึงขึ้นต้นทาง' }, ...([[10e3, '10 kΩ'], [0, 'ไม่มี']] as const).map(([v, s]) =>
      h('button', { class: 'chip', id: `f-mux-pu-${v}`, 'aria-pressed': String(pr.pullUp === v), onclick: () => { if (pr.pullUp !== v) app.apply(setPartParams(app.doc, part.id, { pullUp: v }), `ตัวดึงขึ้นต้นทาง ${s} ที่ ${part.label}`); } }, s)))),
      help('ใช้เมื่อมีเซนเซอร์ที่อยู่ซ้ำกันหลายตัว: ต่อ VIN/GND/SDA/SCL กับบอร์ด แล้วต่อเซนเซอร์แต่ละตัวที่ SDx/SCx ของช่องต่างกัน · เลือกช่องด้วยการเขียน 1 ไบต์ไปที่ 0x70 (บิต n = ช่อง n เช่น Wire.write(1 << n)) แล้วค่อยคุยกับเซนเซอร์ · เปิดหลายช่องพร้อมกันได้ แต่ถ้าที่อยู่ซ้ำจะชนกัน · ช่องย่อยไม่มีตัวดึงขึ้น (โมดูลเซนเซอร์ส่วนใหญ่มีในตัว) · RST ต่ำ = ปิดทุกช่อง · A0–A2 ต่อ VIN เพื่อเปลี่ยนที่อยู่ 0x71–0x77')];
  }
  if (part.kind === 'pcf8574') {
    const pr = part.params;
    return [h('div', { class: 'field' }, h('span', {}, 'รุ่นชิป'), h('div', { class: 'chips', role: 'group', 'aria-label': 'รุ่นชิป' }, ...(['PCF8574', 'PCF8574A'] as const).map((v) =>
      h('button', { class: 'chip', id: `f-pcf-${v}`, 'aria-pressed': String(pr.variant === v), onclick: () => { if (pr.variant !== v) app.apply(setPartParams(app.doc, part.id, { variant: v }), `รุ่น ${v} ที่ ${part.label}`); } }, `${v} · 0x${v === 'PCF8574' ? '20' : '38'}–0x${v === 'PCF8574' ? '27' : '3f'}`)))),
      help('ไอซีตัวเปล่า DIP-16 วางคร่อมร่องกลาง (ขา 1 = A0 ล่างซ้าย) · ต่อ: ขา 16 VCC, ขา 8 GND · SDA (15)/SCL (14) + ตัวดึงขึ้น 4.7–10 kΩ · A0–A2 (1–3) ต่อ GND/VCC · ขา P0–P7 ไม่มีรีจิสเตอร์ทิศ: เขียน 0 = ขับต่ำ (รับกระแสได้), เขียน 1 = ดึงขึ้นอ่อน ≈ 100 µA ใช้เป็นขาเข้า — LED ต่อแบบ VCC → ตัวต้านทาน → LED → ขา (ติดเมื่อเขียน 0) · INT (13) open-drain ต้องมีตัวดึงขึ้น ต่ำเมื่อขาเข้าเปลี่ยน หายเมื่ออ่านพอร์ต · เขียน 1 ไบต์ต่อครั้ง (ไบต์ถัดไปถูกละเลย)')];
  }
  if (part.kind === 'mcp23017') return [help('ไอซีตัวเปล่า DIP-28 วางคร่อมร่องกลาง (รอยบากอยู่ซ้าย ขา 1 = GPB0 ล่างซ้าย) · ต่อ: ขา 9 VDD, ขา 10 VSS · SDA (13)/SCL (12) + ตัวดึงขึ้น 4.7–10 kΩ ไป VDD · A0–A2 (15–17) ต่อ VSS = 0x20 · RESET (18) ต่อ VDD · ขาเริ่มต้นเป็นขาเข้าทั้งหมด (IODIR = FF) · เขียน IODIRA 0x00/IODIRB 0x01 (0 = ขาออก), GPIOA 0x12/GPIOB 0x13, ดึงขึ้น GPPU 0x0C/0x0D · interrupt: GPINTEN 0x04/0x05, INTCON 0x08/0x09, DEFVAL 0x06/0x07 → อ่าน INTCAP 0x10/0x11 หรือ GPIO เพื่อล้าง · GPA7/GPB7 ใช้เป็นขาออกเท่านั้น · ขาออกละ ≤ 25 mA (LED ต้องมีตัวต้านทาน)')];
  if (part.kind === 'mcp4725') {
    const pr = part.params, set = (patch: Record<string, unknown>, msg: string) => app.apply(setPartParams(app.doc, part.id, patch), `${msg} ${part.label}`);
    const ee = h('input', { type: 'number', id: 'f-dac-ee', min: '0', max: '4095', step: '1', value: String(pr.eeprom), 'aria-label': 'ค่าใน EEPROM ตอนเริ่มจำลอง' }) as HTMLInputElement;
    ee.addEventListener('change', () => { const v = Math.round(Number(ee.value)); if (!(v >= 0 && v <= 4095)) { ee.classList.add('invalid'); return; } ee.classList.remove('invalid'); if (v !== pr.eeprom) set({ eeprom: v }, `EEPROM = ${v} ที่`); });
    return [
      h('div', { class: 'field' }, h('span', {}, 'รุ่นชิป (ที่อยู่จากโรงงาน A2 A1)'), h('div', { class: 'chips', role: 'group', 'aria-label': 'รุ่นชิป' }, ...[0, 1, 2, 3].map((k) =>
        h('button', { class: 'chip', id: `f-dac-v${k}`, 'aria-pressed': String(pr.variant === k), onclick: () => { if (pr.variant !== k) set({ variant: k }, `รุ่น MCP4725A${k} (0x${(0x60 + 2 * k).toString(16)}) ที่`); } }, `A${k} · 0x${(0x60 + 2 * k).toString(16)}`)))),
      h('div', { class: 'field' }, h('span', {}, 'ตัวดึงลงที่ขา A0 บนโมดูล (ไม่มีในเอกสาร — ค่าสมมติ)'), h('div', { class: 'chips', role: 'group', 'aria-label': 'ตัวดึงลงที่ขา A0' }, ...([[10e3, '10 kΩ'], [0, 'ไม่มี']] as const).map(([v, s]) =>
        h('button', { class: 'chip', id: `f-dac-pd-${v}`, 'aria-pressed': String(pr.a0PullDown === v), onclick: () => { if (pr.a0PullDown !== v) set({ a0PullDown: v }, `ตัวดึงลง A0 ${s} ที่`); } }, s)))),
      h('div', { class: 'field' }, h('label', { for: 'f-dac-ee' }, 'ค่าใน EEPROM ตอนเริ่มจำลอง (0–4095 · โรงงาน 2048 = กลางสเกล)'), ee),
      help('ต่อ: VCC 2.7–5.5 V (เป็นแรงดันอ้างอิงด้วย — VOUT = VCC × รหัส / 4096), GND, SDA/SCL (ดึงขึ้น 10 kΩ บนโมดูล) · เขียน 3 ไบต์: 0x40 (DAC) หรือ 0x60 (DAC + EEPROM) แล้ว D11–D4, D3–D0<<4 · Fast Mode 2 ไบต์: (PD<<4)|D11–D8, D7–D0 · อ่าน 5 ไบต์: สถานะ (บิต 7 = พร้อม), DAC, EEPROM · เขียน EEPROM ใช้ 25 ms ระหว่างนั้นคำสั่งเขียนถูกละเลย · VOUT จ่ายกระแสได้น้อย (ลัดวงจร ≈ 15 mA) — ขับโหลดหนักให้ใช้บัฟเฟอร์'),
    ];
  }
  if (part.kind === 'pca9685') {
    const j = part.params.addrJumpers;
    const boxes = [0, 1, 2, 3, 4, 5].map((k) => {
      const cb = h('input', { type: 'checkbox', checked: (j >> k) & 1 ? true : undefined, id: `f-pca-a${k}` }) as HTMLInputElement;
      cb.checked = ((j >> k) & 1) === 1;
      cb.addEventListener('change', () => { const v = cb.checked ? j | (1 << k) : j & ~(1 << k); app.apply(setPartParams(app.doc, part.id, { addrJumpers: v }), `จัมเปอร์ A${k} ${cb.checked ? 'บัดกรี' : 'เปิด'} → ที่อยู่ 0x${(0x40 + v).toString(16)} ที่ ${part.label}`); });
      return h('label', { class: 'toggle' }, cb, `A${k}`);
    });
    return [h('div', { class: 'field' }, h('span', {}, `จัมเปอร์ที่อยู่ (บัดกรี = 1) → 0x${(0x40 + j).toString(16).toUpperCase()}`), h('div', { class: 'chips', role: 'group', 'aria-label': 'จัมเปอร์ที่อยู่ A0–A5' }, ...boxes)),
      help('ต่อ: VCC → 3.3 V หรือ 5 V ของบอร์ด (ระดับขาออก PWM = VCC) · GND ร่วม · SDA/SCL (ดึงขึ้น 10 kΩ บนโมดูล) · ไฟเซอร์โวเข้าขั้วสกรู V+/GND (5–6 V แยกจากบอร์ด — ห้ามต่อ V+ กับ VCC) · เสียบเซอร์โวที่หัว PWM/V+/GND ของช่อง · ค่าเริ่มต้นหลังจ่ายไฟ: MODE1 = 0x11 (หลับ) ทุกช่องปิดเต็ม — ต้องล้างบิต SLEEP ก่อน · ความถี่ = 25 MHz / (4096 × (PRE_SCALE + 1)) ตั้ง PRE_SCALE ได้ตอนหลับเท่านั้น · เซอร์โว: 50 Hz, พัลส์ 0.5–2.5 ms ≈ 102–512 ขั้น · All Call 0x70 ตอบด้วยจนกว่าจะล้างบิต ALLCALL · ออสซิลเลเตอร์ในแอปตรง 25 MHz (บอร์ดจริงคลาดได้)')];
  }
  const pr = part.params, nodes: Node[] = [];
  const set = (patch: Record<string, unknown>, msg: string) => app.apply(setPartParams(app.doc, part.id, patch), `${msg} ${part.label}`);
  const ck = h('input', { type: 'text', id: 'f-clock', value: pr.clock, 'aria-label': 'เวลาในชิปตอนเริ่มจำลอง', placeholder: 'YYYY-MM-DD HH:MM:SS' }) as HTMLInputElement;
  const commit = () => {
    const v = ck.value.trim().replace('T', ' ');
    const full = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(v) ? `${v}:00` : v;
    const y = Number(full.slice(0, 4));
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(full) || y < 2000 || y > 2099) { ck.classList.add('invalid'); app.status('เวลาต้องเป็น YYYY-MM-DD HH:MM:SS ปี 2000–2099', 'err'); return; }
    ck.classList.remove('invalid');
    if (full !== pr.clock) set({ clock: full }, `ตั้งเวลา = ${full}`);
  };
  ck.addEventListener('change', commit);
  ck.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(); });
  const now = () => { const d = new Date(); const p2 = (x: number) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };
  const run = h('input', { type: 'checkbox', checked: pr.running, id: 'f-rtc-running' }) as HTMLInputElement;
  run.addEventListener('change', () => set({ running: run.checked }, run.checked ? 'ตั้งเวลาไว้แล้ว (CH = 0)' : 'ชิปใหม่/ข้อมูลหาย (CH = 1)'));
  nodes.push(h('label', { class: 'toggle field' }, run, 'ตั้งเวลาไว้แล้ว นาฬิกาเดิน (ไม่ติ๊ก = ชิปใหม่/ข้อมูลหาย: CH = 1 เวลา 2000-01-01 00:00:00)'));
  nodes.push(h('div', { class: 'field' }, h('label', { for: 'f-clock' }, 'เวลาในชิปตอนเริ่มจำลอง'), ck,
    h('div', { class: 'btn-row' }, h('button', { class: 'btn', id: 'f-clock-now', onclick: () => { ck.value = now(); commit(); } }, 'ใช้เวลาของเครื่องนี้'))));
  nodes.push(h('div', { class: 'field' }, h('span', {}, 'แบตสำรอง'), h('div', { class: 'chips', role: 'group', 'aria-label': 'แบตสำรอง' }, ...RTC_BATTERIES.map(([k, s, v]) =>
    h('button', { class: 'chip', id: `f-rtc-${k}`, 'aria-pressed': String(pr.battery === k), onclick: () => { if (pr.battery !== k) set({ battery: k, vbat: v }, `เปลี่ยนแบตเป็น ${s} ที่`); } }, s)))));
  if (pr.battery !== 'none') nodes.push(slider(app, part as unknown as SensorPart, 'vbat', 'แรงดันแบต (ไม่มีโหลด)', 2.0, 4.2, 0.05, (v) => `${v.toFixed(2)} V`));
  const dd = h('input', { type: 'checkbox', checked: pr.chargeDiode, id: 'f-rtc-diode' }) as HTMLInputElement;
  dd.addEventListener('change', () => set({ chargeDiode: dd.checked }, dd.checked ? 'ใส่ไดโอดชาร์จ D1 ที่' : 'ถอดไดโอดชาร์จ D1 ออกจาก'));
  nodes.push(h('label', { class: 'toggle field' }, dd, 'ไดโอดชาร์จ D1 (1N4148 + 200 Ω) ยังอยู่บนแผ่น'));
  nodes.push(help('ต่อ I²C: SDA SCL → ขา I²C ของบอร์ด (ใช้ 100 kHz) · VCC → 5V, GND → GND · DS1307 ที่ 0x68: เวลาเป็น BCD ใน 0x00–0x06 (บิต 7 ของ 0x00 = CH ต้องเป็น 0 นาฬิกาจึงเดิน) · RAM 0x08–0x3F · ควบคุม 0x07 (0x10 = SQ 1 Hz) · EEPROM AT24C32 ที่ 0x50 · ตัวดึงขึ้น 4.7 kΩ บนโมดูลต่อกับ VCC 5 V — ถ้าบอร์ดเป็น 3.3 V (Pico/ESP32) สาย SDA/SCL จะถูกดึงถึง 5 V · เวลาเดินตามเวลาจำลอง (หยุดเวลา = หยุดนาฬิกา)'));
  return nodes;
}

function ina3221Controls(app: App, part: Extract<Sensor8Part, { kind: 'ina3221' }>): Node[] {
  const pr = part.params, nodes: Node[] = [];
  const set = (patch: Record<string, unknown>, msg: string) => app.apply(setPartParams(app.doc, part.id, patch), `${msg} ${part.label}`);
  nodes.push(h('div', { class: 'field' }, h('span', {}, 'ที่อยู่ I²C'), h('div', { class: 'chips', role: 'group', 'aria-label': 'ที่อยู่ I²C' }, ...([[0x40, '0x40 (A0 → GND)'], [0x41, '0x41 (บัดกรีจัมเปอร์ A0 → VS)']] as const).map(([a, s]) =>
    h('button', { class: 'chip', id: `f-ina-${a.toString(16)}`, 'aria-pressed': String(pr.addr === a), onclick: () => { if (pr.addr !== a) set({ addr: a }, `ที่อยู่ ${s}`); } }, s)))));
  nodes.push(slider(app, part as unknown as SensorPart, 'shunt', 'shunt ต่อช่อง', 0.01, 1, 0.01, (v) => `${v.toFixed(2)} Ω · วัดได้ ±${(0.1638 / v).toFixed(2)} A · ละเอียด ${(40e-6 / v * 1e3).toFixed(2)} mA`));
  nodes.push(help('ต่อวงจรวัด: แหล่งจ่าย → VINx+ → (shunt บนโมดูล) → VINx− → โหลด → GND (GND ของแหล่งจ่ายต้องต่อร่วมกับ GND ของโมดูล) · VCC 2.7–5.5 V · I²C 0x40: รีจิสเตอร์ 16 บิต ส่งไบต์สูงก่อน — shunt ช่อง 1/2/3 ที่ 0x01/0x03/0x05 (บิต 15–3 × 40 µV), บัส 0x02/0x04/0x06 (บิต 15–3 × 8 mV), Mask/Enable 0x0F (บิต 0 = แปลงเสร็จ) · ขา CRI/WRN ไม่มีตัวดึงขึ้นบนโมดูล — ใช้ Pin.PULL_UP หรือ INPUT_PULLUP · ขา VALID ต้องต่อ VPU กับไฟลอจิกของบอร์ด'));
  return nodes;
}
