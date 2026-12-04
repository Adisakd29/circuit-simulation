import { setBoardModel, setPartParams } from '../src/editor/ops';
import { SimEngine } from '../src/sim/engine';
import { buildNetlist } from '../src/sim/netlist';
import { analyze } from '../src/instruments/measure';
import { Builder, H, P, onTable } from './helpers';
import { PICO_I2C2_CODE, i2c2Modules } from './sensors2-rig';
import { PICO_S5_CODE, s5Modules } from './sensors5-rig';
import { PICO_S6_CODE, s6Module } from './sensors6-rig';
import { PICO_WIRE_CODE, wireModules } from './sensors3-rig';
import { s4Modules } from './sensors4-rig';
import { PICO_RTC_CODE, rtcModule } from './rtc1307-rig';
import { PICO_INA_CODE, inaModule } from './ina3221-rig';
import type { Ds1307Part } from '../src/model/sensors8';

/**
 * ESP32-DevKitC V4 (QEMU) + เซนเซอร์ชุด 2/5/6 (รอบ 96) — ใช้โค้ด MicroPython และวงจรโมดูลชุดเดียวกับที่ทดสอบบน Pico
 * เปลี่ยนเฉพาะขา: I2C(0) SDA IO21 / SCL IO22 · VSPI IO18/23/19 · CS IO5 · RST IO4
 * MB-102 · บอร์ดบนโต๊ะ ต่อสายที่ขา · 3V3 → bp3 · GND.1 → bn4 · tp2–bp2 · tn5–bn5
 */
export const RES = ['bp3', 'bn4', 'tp2', 'bp2', 'tn5', 'bn5'];
export function espBase(code: string, at = onTable(10, 40)) {
  const b = new Builder();
  const r = setBoardModel(b.doc, 'bb1', 'MB-102');
  if (!r.ok) throw new Error(r.errors.join());
  b.doc = r.doc;
  b.part('esp32devkitc', at, 'PICO1', { code, autorun: true });
  b.wire(P('PICO1', '3V3'), H('bp3'), 'wv', '#e53935').wire(P('PICO1', 'GND.1'), H('bn4'), 'wg1', '#212121').wire(H('tp2'), H('bp2'), 'wvv').wire(H('tn5'), H('bn5'), 'wgg', '#212121');
  return b;
}
const E = (pin: string) => () => P('PICO1', pin);

/** โค้ดของ Pico → ESP32: แทนบรรทัดสร้างบัส/ขาตามคู่ที่ให้ (ต้องพบทุกคู่) */
export function port(code: string, pairs: [string, string][]) {
  let s = code;
  for (const [a, b] of pairs) { if (!s.includes(a)) throw new Error('ไม่พบในโค้ด: ' + a); s = s.replace(a, b); }
  return s;
}

export const ESP_I2C2_CODE = port(PICO_I2C2_CODE, [['i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=100000)', 'i2c = I2C(0, sda=Pin(21), scl=Pin(22), freq=100000)']]);
/** ชุด 2: AHT20 · SHT31 · BME280 · ADXL345 · QMC5883L · TCS34725 บน I2C(0) */
export function espI2c2Rig() {
  return i2c2Modules(espBase(ESP_I2C2_CODE), P('PICO1', 'IO21'), P('PICO1', 'IO22'), RES);
}

export const ESP_S5_CODE = port(PICO_S5_CODE, [
  ['spi = SPI(0, baudrate=1000000, polarity=0, phase=0, sck=Pin(18), mosi=Pin(19), miso=Pin(16))', 'spi = SPI(2, baudrate=1000000, polarity=0, phase=0, sck=Pin(18), mosi=Pin(23), miso=Pin(19))'],
  ['cs = Pin(17, Pin.OUT, value=1)', 'cs = Pin(5, Pin.OUT, value=1)'],
  ['rst = Pin(20, Pin.OUT, value=0)', 'rst = Pin(4, Pin.OUT, value=0)'],
  ['i2c = I2C(1, sda=Pin(14), scl=Pin(15), freq=400000)', 'i2c = I2C(0, sda=Pin(21), scl=Pin(22), freq=400000)'],
]);
/** ชุด 5: RC522 (VSPI) + MAX30102 (I2C(0)) ในโปรแกรมเดียว · ไฟ 3.3 V จากราง bp */
export function espS5Rig() {
  return s5Modules(espBase(ESP_S5_CODE), { cs: E('IO5'), sck: E('IO18'), mosi: E('IO23'), miso: E('IO19'), rst: E('IO4'), sda: E('IO21'), scl: E('IO22'), v33: () => H('bp32'), vppg: () => H('bp42') }, [...RES, 'bp32', 'bp42']);
}

export const ESP_S6_CODE = port(PICO_S6_CODE, [
  ['shdn = Pin(22, Pin.OUT, value=0)', 'shdn = Pin(4, Pin.OUT, value=0)'],
  ['gp1 = Pin(21, Pin.IN)', 'gp1 = Pin(5, Pin.IN)'],
  ['i2c = I2C(1, sda=Pin(14), scl=Pin(15), freq=400000)', 'i2c = I2C(0, sda=Pin(21), scl=Pin(22), freq=400000)'],
]);
/** ชุด 6: VL6180X (ดัชนี 16 บิต) · SHDN ← IO4 · GPIO1 → IO5 */
export function espS6Rig() {
  return s6Module(espBase(ESP_S6_CODE), { sda: E('IO21'), scl: E('IO22'), gpio1: E('IO5'), shdn: E('IO4'), vin: () => H('bp30') }, [...RES, 'bp30']);
}

/** รันพร้อมเปลี่ยนค่าระหว่างจำลอง (marks = ตำแหน่งใน console ตอนเปลี่ยน) */
type IrEv = Record<string, Array<{ addr: number; cmd: number; repeats?: number }>>;
/** ev คืน { ชื่อชิ้น: พารามิเตอร์ } หรือ { params, ir } (ir = ส่งรหัสรีโมต NEC) */
export function runEsp(b: Builder, seconds: number, dt: number, ev?: (t: number) => Record<string, Record<string, unknown>> | { params?: Record<string, Record<string, unknown>>; ir?: IrEv } | void) {
  let built = buildNetlist(b.doc);
  const e = new SimEngine();
  let con = '';
  const marks: number[] = [];
  let last: ReturnType<SimEngine['handle']> | null = null;
  for (let k = 0; k < Math.round(seconds / dt); k++) {
    const t = +((k + 1) * dt).toFixed(6);
    const y = ev?.(t);
    const ir = y && 'ir' in y ? (y.ir as IrEv) : undefined;
    const x = y && ('ir' in y || 'params' in y) ? (y.params as Record<string, Record<string, unknown>> | undefined) : (y as Record<string, Record<string, unknown>> | undefined);
    if (x) {
      for (const [pid, prm] of Object.entries(x)) { const r = setPartParams(b.doc, pid, prm); if (!r.ok) throw new Error(r.errors.join()); b.doc = r.doc; }
      built = buildNetlist(b.doc);
      marks.push(con.length);
    }
    last = e.handle({ seq: k + 1, netlist: built.netlist, advance: dt, restart: k === 0, watch: [], budgetMs: 1e9, ...(ir ? { ir } : {}) });
    con += last.mcu?.find((m) => m.id === 'PICO1')?.console ?? '';
  }
  return { con, marks, an: analyze(b.doc, built, last!.result, last!.tones) };
}
export const lines = (s: string, p: string) => s.split('\n').map((l) => l.trim().replace(/^>>> /, '')).filter((l) => l.startsWith(p));
export const field = (l: string, k: string) => { const t = l.split(/\s+/); return t[t.indexOf(k) + 1]; };

export const ESP_WIRE_CODE = port(PICO_WIRE_CODE, [
  ['ds = ds18x20.DS18X20(onewire.OneWire(Pin(15)))', 'ds = ds18x20.DS18X20(onewire.OneWire(Pin(13)))'],
  ['dt = Pin(16, Pin.IN)', 'dt = Pin(16, Pin.IN)'],
  ['sck = Pin(17, Pin.OUT, value=0)', 'sck = Pin(17, Pin.OUT, value=0)'],
  ['ir = Pin(18, Pin.IN)', 'ir = Pin(25, Pin.IN)'],
  // MicroPython v1.24.1 พอร์ต ESP32: Pin.irq() ไม่รับ hard= (TypeError: extra keyword arguments given — ตรวจพบในรอบ 96) → ใช้ soft IRQ
  ['ir.irq(trigger=Pin.IRQ_FALLING, handler=fe, hard=True)', 'ir.irq(trigger=Pin.IRQ_FALLING, handler=fe)'],
]);
/** ชุด 3: DS18B20 ×2 (1-Wire IO13) · HX711 (DT IO16, SCK IO17) · ตัวรับ IR (IO25) */
/** ชุด 3 ไม่มีส่วน DS18B20 (บน ESP32 ใน QEMU พัลส์รีเซ็ต 1-Wire ของ MicroPython ออกมา ≈ 475 µs < 480 µs ตามดาต้าชีต — ดู REPORT §96) */
export const ESP_HXIR_CODE = port(ESP_WIRE_CODE, [
  ['ds = ds18x20.DS18X20(onewire.OneWire(Pin(13)))\nroms = ds.scan()', 'roms = []'],
  ['    ds.convert_temp()\n    time.sleep_ms(750)\n    t = \' \'.join(\'%.4f\' % ds.read_temp(r) for r in roms)', "    time.sleep_ms(750)\n    t = '-'"],
]);
export function espWireRig(code = ESP_WIRE_CODE) {
  const map: Record<number, string> = { 15: 'IO13', 16: 'IO16', 17: 'IO17', 18: 'IO25' };
  return wireModules(espBase(code, onTable(-75, -10)), (n) => P('PICO1', map[n]), RES);
}

/** ชุด 4 บน ESP32: MAX6675 (VSPI SCK IO18, MISO IO19, CS IO5) · ACS712 ผ่านตัวแบ่ง 10 k/20 k เข้า ADC1 IO34 · ไม่มี GPS (UART1/2 ของ ESP32 ยังไม่ต่อกับวงจร) */
export const ESP_S4_CODE = `from machine import Pin, SPI, ADC
import time
spi = SPI(2, baudrate=1000000, polarity=0, phase=0, sck=Pin(18), mosi=Pin(23), miso=Pin(19))
cs = Pin(5, Pin.OUT, value=1)
adc = ADC(Pin(34), atten=ADC.ATTN_11DB)
def tc():
    cs.value(0)
    b = spi.read(2)
    cs.value(1)
    v = (b[0] << 8) | b[1]
    return 'open' if v & 4 else '%.2f' % ((v >> 3) * 0.25)
time.sleep_ms(300)
while True:
    print('T', tc(), 'A', adc.read_u16())
    time.sleep_ms(250)
`;
export function espS4Rig() {
  const b = s4Modules(espBase(ESP_S4_CODE, onTable(-75, -10)), { sck: E('IO18'), cs: E('IO5'), so: E('IO19'), adc: E('IO34'), gpsTx: E('IO16'), v5: E('5V') }, RES);
  b.doc.parts = b.doc.parts.filter((p) => p.id !== 'GPS1');
  b.doc.wires = b.doc.wires.filter((w) => !['gv', 'gg', 'gtx', 'grx'].includes(w.id));
  return b;
}

/* ===== รอบ 99: อุปกรณ์ชุด 8 บน ESP32 — โค้ดชุดเดียวกับ Pico เปลี่ยนเฉพาะขา (I2C(0) IO21/IO22) ===== */
export const ESP_RTC_CODE = port(PICO_RTC_CODE, [
  ['i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=100000)', 'i2c = I2C(0, sda=Pin(21), scl=Pin(22), freq=100000)'],
  ['Pin(6, Pin.IN).irq(', 'Pin(25, Pin.IN).irq('],
]);
/** ESP32 (3.3 V) + Tiny RTC: VCC ← 3V3 (ราง bp) · SQ → IO25 */
export function espRtcRig(params: Partial<Ds1307Part['params']> = {}) {
  return rtcModule(espBase(ESP_RTC_CODE, onTable(-75, -10)), { vcc: H('bp24'), sda: P('PICO1', 'IO21'), scl: P('PICO1', 'IO22'), sq: P('PICO1', 'IO25') }, [...RES, 'bp24'], params);
}
export const ESP_INA_CODE = port(PICO_INA_CODE, [
  ['i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=400000)', 'i2c = I2C(0, sda=Pin(21), scl=Pin(22), freq=400000)'],
  // IO26 เป็นขา RTC: ตัวดึงขึ้นอยู่ในรีจิสเตอร์ RTC_IO (รอบ 99 — ก่อนแก้ Pin.PULL_UP ที่ขา RTC ไม่มีผล ขาถูกเตือนว่าลอย)
  ['cri = Pin(6, Pin.IN, Pin.PULL_UP)', 'cri = Pin(26, Pin.IN, Pin.PULL_UP)'],
]);
/** ESP32 (3.3 V) + INA3221: VCC/VPU/VIN2+ ← 3V3 · CRI → IO26 (ขา RTC + ตัวดึงขึ้นภายใน) */
export function espInaRig() {
  return inaModule(espBase(ESP_INA_CODE, onTable(-75, -10)), { sda: P('PICO1', 'IO21'), scl: P('PICO1', 'IO22'), cri: P('PICO1', 'IO26') }, RES);
}
