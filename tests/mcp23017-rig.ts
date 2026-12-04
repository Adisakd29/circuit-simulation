import { pinHolesFor } from '../src/model/geometry';
import { Builder, H, P, onBoard, onTable } from './helpers';
import { big, railPicker } from './sensors1-rig';
import { espBase, RES } from './esp32i2c-rig';

/**
 * MCP23017 (รอบ 102) PDIP-28 ที่ f30 คร่อมร่องกลางของ MB-102:
 *   แถว f คอลัมน์ 30–43 = ขา 1–14 (GPB0–GPB7, VDD 38, VSS 39, NC, SCL 41, SDA 42, NC) · แถว e คอลัมน์ 30–43 = ขา 28–15 (ต่อสายที่แถว a–d ของคอลัมน์เดียวกัน) (GPA7 30 … GPA0 37, INTA 38, INTB 39, RESET 40, A2 41, A1 42, A0 43)
 * VDD/VSS → ราง bp/bn · A0–A2 → ราง tn (0x20) · RESET → ราง tp · ตัวดึงขึ้น 4.7 kΩ ที่ SCL (g41–g45) และ SDA (i42–i46)
 * GPA0 → ตัวต้านทาน 1 kΩ (c50–c54) → LED1 (d54/d55) → tn · GPB0 ← ขาของบอร์ด (in) · INTA → ขาของบอร์ด (int)
 */
type T = ReturnType<typeof H> | ReturnType<typeof P>;
export function gpxModule(b: Builder, x: { sda: T; scl: T; input: T; int: T; bridged?: boolean; a0?: 'vdd' | 'gnd' }, reserved: string[]) {
  const rail = railPicker();
  for (const h of reserved) rail(h.slice(0, 2) as 'bp', Number(h.slice(2)));
  b.part('mcp23017', onBoard('f30'), 'U1', {});
  b.wire(H('j38'), H(rail('bp', 38)), 'wvdd', '#e53935').wire(H('j39'), H(rail('bn', 39)), 'wvss', '#212121');
  b.wire(H('a41'), H(rail('tn', 41)), 'wa2', '#212121').wire(H('a42'), H(rail('tn', 42)), 'wa1', '#212121');
  b.wire(H('a43'), H(rail(x.a0 === 'vdd' ? 'tp' : 'tn', 43)), 'wa0', x.a0 === 'vdd' ? '#e53935' : '#212121');
  b.wire(H('a40'), H(rail('tp', 40)), 'wrst', '#e53935');
  b.part('resistor', onBoard('g41'), 'R1', { resistance: 4700, span: 4 }).wire(H('j45'), H(rail('bp', 45)), 'wp1', '#e53935');
  b.part('resistor', onBoard('i42'), 'R2', { resistance: 4700, span: 4 }).wire(H('j46'), H(rail('bp', 46)), 'wp2', '#e53935');
  b.wire(x.scl, H('h41'), 'wscl').wire(x.sda, H('h42'), 'wsda');
  b.wire(H('b37'), H('a50'), 'wled', '#43a047').part('resistor', onBoard('c50'), 'R3', { resistance: 1000, span: 4 }).part('led', onBoard('d54'), 'LED1').wire(H('e55'), H(rail('tn', 55)), 'wlk', '#212121');
  b.wire(x.input, H('g30'), 'win', '#8e24aa').wire(H('b38'), x.int, 'wint', '#00897b');
  if (!x.bridged) b.wire(H(rail('tp', 3)), H(rail('bp', 3)), 'wtb', '#e53935').wire(H(rail('tn', 5)), H(rail('bn', 5)), 'wtbn', '#212121');
  return b;
}

export function unoGpxRig(code: string, hex: string | null) {
  const b = big().part('uno', onTable(-75, -10), 'UNO1', { code, hex, hexSrc: code });
  b.wire(P('UNO1', '5V'), H('bp4'), 'w5').wire(P('UNO1', 'GND.1'), H('bn4'), 'wug');
  return gpxModule(b, { sda: P('UNO1', 'A4'), scl: P('UNO1', 'A5'), input: P('UNO1', 'D7'), int: P('UNO1', 'D2') }, ['bp4', 'bn4']);
}

/**
 * MicroPython (VDD 3.3 V): ค่า POR ทั้ง 22 รีจิสเตอร์ (อ่านต่อเนื่อง) · byte mode สลับ GPIOA/GPIOB · BANK = 1 แล้วกลับ · ขาออก GPA0 (LED) · ขาเข้า GPB0 ← GP6 + IPOL ·
 * ดึงขึ้น GPB1 (ลอย) · interrupt เทียบค่าก่อนหน้า (INTA → GP7, INTCAP, ล้างเมื่ออ่าน) · แบบ DEFVAL เกิดใหม่จนเงื่อนไขหาย · INTPOL/ODR
 */
export const PICO_GPX_CODE = `from machine import Pin, I2C
import time
i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=400000)
A = 0x20
drv = Pin(6, Pin.OUT, value=1)
intp = Pin(7, Pin.IN, Pin.PULL_UP)
def rd(r, n=1):
    return list(i2c.readfrom_mem(A, r, n))
def wr(r, *v):
    i2c.writeto_mem(A, r, bytes(v))
print('SCAN', [hex(a) for a in i2c.scan()])
print('POR', rd(0x00, 22))
wr(0x0A, 0x20)
print('BYTE', rd(0x12, 4))
wr(0x0A, 0x80)
wr(0x11, 0x55)
print('BANK1', rd(0x05), rd(0x11), rd(0x00))
wr(0x05, 0x00)
print('BANK0', rd(0x0A), rd(0x03))
wr(0x03, 0x00)
wr(0x01, 0x7F)
wr(0x00, 0x7E)
wr(0x14, 0x01)
time.sleep_ms(2)
print('OUT', rd(0x12), rd(0x14))
wr(0x0D, 0x02)
time.sleep_ms(2)
print('IN', rd(0x13)[0] & 3)
drv.value(0)
time.sleep_ms(2)
print('IN0', rd(0x13)[0] & 3)
wr(0x03, 0x01)
print('IPOL', rd(0x13)[0] & 3)
wr(0x03, 0x00)
wr(0x0A, 0x40)
wr(0x05, 0x01)
rd(0x13)
print('INT0', intp.value())
drv.value(1)
time.sleep_ms(2)
print('INT1', intp.value(), rd(0x0F), rd(0x11), intp.value())
drv.value(0)
time.sleep_ms(2)
print('INT2', intp.value(), rd(0x13)[0] & 1, intp.value())
wr(0x07, 0x01)
wr(0x09, 0x01)
time.sleep_ms(2)
print('DEF', intp.value(), rd(0x11)[0] & 1, intp.value())
time.sleep_ms(2)
print('DEF2', intp.value())
drv.value(1)
time.sleep_ms(2)
rd(0x11)
time.sleep_ms(2)
print('DEF3', intp.value())
wr(0x05, 0x00)
wr(0x0A, 0x42)
drv.value(0)
time.sleep_ms(2)
wr(0x05, 0x01)
wr(0x09, 0x00)
drv.value(1)
time.sleep_ms(2)
print('POL', intp.value(), rd(0x13)[0] & 1, intp.value())
wr(0x0A, 0x44)
drv.value(0)
time.sleep_ms(2)
print('ODR', intp.value(), rd(0x13)[0] & 1, intp.value())
`;
export function picoGpxRig() {
  const b = big().part('pico', onBoard('h1'), 'PICO1', { code: PICO_GPX_CODE, autorun: true });
  const col = (p: string) => Number(pinHolesFor(b.doc.parts[0]).find((x) => x.pin === p)!.hole!.slice(1));
  b.wire(H(`b${col('3V3')}`), H(`tp${col('3V3')}`), 'wpv').wire(H(`b${col('GND.23')}`), H(`tn${col('GND.23')}`), 'wpg');
  const gp = (n: number) => H(`j${col(`GP${n}`)}`);
  return gpxModule(b, { sda: gp(4), scl: gp(5), input: gp(6), int: gp(7) }, [`tp${col('3V3')}`, `tn${col('GND.23')}`]);
}

/** ESP32 DevKitC: โค้ดเดียวกัน — I2C(0) IO21/IO22 · ขับ GPB0 จาก IO25 · INTA → IO26 */
export const ESP_GPX_CODE = PICO_GPX_CODE.replace('I2C(0, sda=Pin(4), scl=Pin(5), freq=400000)', 'I2C(0, sda=Pin(21), scl=Pin(22), freq=400000)').replace('drv = Pin(6, Pin.OUT, value=1)', 'drv = Pin(25, Pin.OUT, value=1)').replace('intp = Pin(7, Pin.IN, Pin.PULL_UP)', 'intp = Pin(26, Pin.IN, Pin.PULL_UP)');
export function espGpxRig() {
  return gpxModule(espBase(ESP_GPX_CODE, onTable(-75, -10)), { sda: P('PICO1', 'IO21'), scl: P('PICO1', 'IO22'), input: P('PICO1', 'IO25'), int: P('PICO1', 'IO26'), bridged: true }, RES);
}
