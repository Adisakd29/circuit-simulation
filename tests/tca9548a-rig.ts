import { pinHolesFor } from '../src/model/geometry';
import { Builder, H, P, onBoard, onTable } from './helpers';
import { big, railPicker } from './sensors1-rig';
import { espBase, RES } from './esp32i2c-rig';

/**
 * TCA9548A (รอบ 104) ที่ j21 บน MB-102 — VIN 21 · GND 22 · SDA 23 · SCL 24 · RST 25 · A0–A2 26–28 · SD0 29 · SC0 30 · SD1 31 · SC1 32 … SC7 44
 * MCP4725 สองตัวที่อยู่เดียวกัน (0x62): DAC1 ที่ j46 (EEPROM 1000) ต่อช่อง 0 · DAC2 ที่ j54 (EEPROM 3000) ต่อช่อง 1
 * VOUT ของ DAC1/DAC2 → ขาแอนะล็อกของบอร์ด · RST ของ MUX → ขาของบอร์ด (ถ้ากำหนด)
 */
type T = ReturnType<typeof H> | ReturnType<typeof P>;
export function muxModule(b: Builder, x: { sda: T; scl: T; out1: T; out2: T; rst?: T; bridged?: boolean }, reserved: string[]) {
  const rail = railPicker();
  for (const h of reserved) rail(h.slice(0, 2) as 'bp', Number(h.slice(2)));
  b.part('tca9548a', onBoard('j21'), 'MUX1', {});
  b.wire(H('i21'), H(rail('bp', 21)), 'wmv', '#e53935').wire(H('i22'), H(rail('bn', 22)), 'wmg', '#212121');
  b.wire(x.sda, H('i23'), 'wsda').wire(x.scl, H('i24'), 'wscl');
  if (x.rst) b.wire(x.rst, H('i25'), 'wrst', '#00897b');
  b.part('mcp4725', onBoard('j46'), 'DAC1', { eeprom: 1000 }).part('mcp4725', onBoard('j54'), 'DAC2', { eeprom: 3000 });
  for (const [a, k] of [[46, 1], [54, 2]] as const) b.wire(H(`i${a}`), H(rail('bn', a)), `wdg${k}`, '#212121').wire(H(`i${a + 1}`), H(rail('bp', a + 1)), `wdv${k}`, '#e53935');
  b.wire(H('h29'), H('h48'), 'wsd0', '#1e88e5').wire(H('g30'), H('g49'), 'wsc0', '#fdd835');
  b.wire(H('h31'), H('h56'), 'wsd1', '#1e88e5').wire(H('g32'), H('g57'), 'wsc1', '#fdd835');
  b.wire(H('i51'), x.out1, 'wo1', '#fb8c00').wire(H('i59'), x.out2, 'wo2', '#fb8c00');
  if (!x.bridged) b.wire(H(rail('tp', 3)), H(rail('bp', 3)), 'wtb', '#e53935').wire(H(rail('tn', 5)), H(rail('bn', 5)), 'wtbn', '#212121');
  return b;
}

export function unoMuxRig(code: string, hex: string | null) {
  const b = big().part('uno', onTable(-75, -10), 'UNO1', { code, hex, hexSrc: code });
  b.wire(P('UNO1', '5V'), H('bp4'), 'w5').wire(P('UNO1', 'GND.1'), H('bn4'), 'wug');
  return muxModule(b, { sda: P('UNO1', 'A4'), scl: P('UNO1', 'A5'), out1: P('UNO1', 'A0'), out2: P('UNO1', 'A1') }, ['bp4', 'bn4']);
}

/**
 * MicroPython (VCC 3.3 V): scan ก่อนเปิดช่อง (เห็นเฉพาะ 0x70) · เปิดช่อง 0/1 ทีละช่อง อ่าน EEPROM ของ DAC แต่ละตัว · ตั้ง DAC แยกกัน · อ่านรีจิสเตอร์กลับ ·
 * หลายไบต์ใช้ไบต์สุดท้าย · เปิดสองช่องพร้อมกัน (ที่อยู่ซ้ำ ข้อมูลแบบ wired-AND) · RST ต่ำปิดทุกช่อง
 */
export const PICO_MUX_CODE = `from machine import Pin, I2C, ADC
import time
i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=100000)
rst = Pin(6, Pin.OUT, value=1)
a1 = ADC(Pin(26))
a2 = ADC(Pin(27))
M = 0x70
D = 0x62
def sel(v):
    i2c.writeto(M, bytes([v]))
def ee():
    b = i2c.readfrom(D, 5)
    return ((b[3] & 15) << 8) | b[4]
def mv(a):
    time.sleep_ms(3)
    return round(a.read_u16() * 3300 / 65535)
print('SCAN0', [hex(a) for a in i2c.scan()])
sel(0x01)
print('CH0', [hex(a) for a in i2c.scan()], ee())
i2c.writeto(D, bytes([0x04, 0x00]))
sel(0x02)
print('CH1', ee(), i2c.readfrom(M, 1)[0])
i2c.writeto(D, bytes([0x0C, 0x00]))
print('OUT', mv(a1), mv(a2))
i2c.writeto(M, bytes([0x80, 0x40, 0x01]))
print('LAST', i2c.readfrom(M, 1)[0], ee())
sel(0x03)
print('BOTH', ee())
rst.value(0)
time.sleep_ms(1)
rst.value(1)
print('RST', [hex(a) for a in i2c.scan()], i2c.readfrom(M, 1)[0])
`;
export function picoMuxRig() {
  const b = big().part('pico', onBoard('h1'), 'PICO1', { code: PICO_MUX_CODE, autorun: true });
  const col = (p: string) => Number(pinHolesFor(b.doc.parts[0]).find((x) => x.pin === p)!.hole!.slice(1));
  b.wire(H(`b${col('3V3')}`), H(`tp${col('3V3')}`), 'wpv').wire(H(`b${col('GND.23')}`), H(`tn${col('GND.23')}`), 'wpg');
  const gp = (n: number, row = 'j') => H(`${row}${col(`GP${n}`)}`);
  return muxModule(b, { sda: gp(4), scl: gp(5), rst: gp(6), out1: gp(26, 'b'), out2: gp(27, 'b') }, [`tp${col('3V3')}`, `tn${col('GND.23')}`]);
}

/** ESP32 DevKitC: โค้ดเดียวกัน — I2C(0) IO21/IO22 · RST จาก IO25 · ADC IO34/IO35 */
export const ESP_MUX_CODE = PICO_MUX_CODE.replace('I2C(0, sda=Pin(4), scl=Pin(5), freq=100000)', 'I2C(0, sda=Pin(21), scl=Pin(22), freq=100000)').replace('rst = Pin(6, Pin.OUT, value=1)', 'rst = Pin(25, Pin.OUT, value=1)').replace('a1 = ADC(Pin(26))', 'a1 = ADC(Pin(34))').replace('a2 = ADC(Pin(27))', 'a2 = ADC(Pin(35))');
export function espMuxRig() {
  return muxModule(espBase(ESP_MUX_CODE, onTable(-75, -10)), { sda: P('PICO1', 'IO21'), scl: P('PICO1', 'IO22'), rst: P('PICO1', 'IO25'), out1: P('PICO1', 'IO34'), out2: P('PICO1', 'IO35'), bridged: true }, RES);
}
