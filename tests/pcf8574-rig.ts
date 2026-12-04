import { pinHolesFor } from '../src/model/geometry';
import { Builder, H, P, onBoard, onTable } from './helpers';
import { big, railPicker } from './sensors1-rig';
import { espBase, RES } from './esp32i2c-rig';

/**
 * PCF8574 (รอบ 103) PDIP-16 ที่ f30 คร่อมร่องกลางของ MB-102:
 *   แถว f คอลัมน์ 30–37 = ขา 1–8 (A0 A1 A2 P0 P1 P2 P3 GND) · แถว e คอลัมน์ 30–37 = ขา 16–9 (VCC SDA SCL INT P7 P6 P5 P4)
 * A0–A2 → bn (GND) · GND → bn · VCC → tp · ตัวดึงขึ้น 4.7 kΩ: SDA (c27–c31), SCL (d28–d32) ไป tp
 * P0 ขับ LED แบบขับต่ำ: bp → 1 kΩ (g40–g44) → LED1 (h44 ขั้วบวก / h45) → j45 → g33 (P0) · P1 ← ขาของบอร์ด · INT → ขาของบอร์ด (ดึงขึ้นภายในของบอร์ด)
 */
type T = ReturnType<typeof H> | ReturnType<typeof P>;
export function pcfModule(b: Builder, x: { sda: T; scl: T; input: T; int: T; bridged?: boolean; variant?: 'PCF8574' | 'PCF8574A' }, reserved: string[]) {
  const rail = railPicker();
  for (const h of reserved) rail(h.slice(0, 2) as 'bp', Number(h.slice(2)));
  b.part('pcf8574', onBoard('f30'), 'U1', { variant: x.variant ?? 'PCF8574' });
  for (const c of [30, 31, 32]) b.wire(H(`g${c}`), H(rail('bn', c)), `wa${c}`, '#212121');
  b.wire(H('j37'), H(rail('bn', 37)), 'wgnd', '#212121').wire(H('a30'), H(rail('tp', 30)), 'wvcc', '#e53935');
  b.part('resistor', onBoard('c27'), 'R1', { resistance: 4700, span: 4 }).wire(H('a27'), H(rail('tp', 27)), 'wp1', '#e53935');
  b.part('resistor', onBoard('d28'), 'R2', { resistance: 4700, span: 4 }).wire(H('b28'), H(rail('tp', 28)), 'wp2', '#e53935');
  b.wire(x.sda, H('a31'), 'wsda').wire(x.scl, H('b32'), 'wscl');
  b.part('resistor', onBoard('g40'), 'R3', { resistance: 1000, span: 4 }).wire(H('j40'), H(rail('bp', 40)), 'wr3', '#e53935');
  b.part('led', onBoard('h44'), 'LED1').wire(H('j45'), H('g33'), 'wled', '#43a047');
  b.wire(x.input, H('h34'), 'win', '#8e24aa').wire(H('a33'), x.int, 'wint', '#00897b');
  if (!x.bridged) b.wire(H(rail('tp', 3)), H(rail('bp', 3)), 'wtb', '#e53935').wire(H(rail('tn', 5)), H(rail('bn', 5)), 'wtbn', '#212121');
  return b;
}

export function unoPcfRig(code: string, hex: string | null) {
  const b = big().part('uno', onTable(-75, -10), 'UNO1', { code, hex, hexSrc: code });
  b.wire(P('UNO1', '5V'), H('bp4'), 'w5').wire(P('UNO1', 'GND.1'), H('bn4'), 'wug');
  return pcfModule(b, { sda: P('UNO1', 'A4'), scl: P('UNO1', 'A5'), input: P('UNO1', 'D7'), int: P('UNO1', 'D2') }, ['bp4', 'bn4']);
}

/**
 * MicroPython (VCC 3.3 V): จ่ายไฟขาสูง (อ่าน 0xFF) · เขียน 0xFE (LED P0 ติด) · ขาเข้า P1 จาก GP6 → INT ต่ำ (GP7) → อ่านแล้วหาย ·
 * ขากลับค่าเดิมก่อนอ่าน → INT หายเอง · เขียน 2 ไบต์ (ไบต์ที่สองถูกละเลย) · เปลี่ยนขาออกต่ำเป็นขาเข้าขณะถูกดึงต่ำ → INT
 */
export const PICO_PCF_CODE = `from machine import Pin, I2C
import time
i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=100000)
A = 0x20
drv = Pin(6, Pin.OUT, value=1)
intp = Pin(7, Pin.IN, Pin.PULL_UP)
def rd():
    return hex(i2c.readfrom(A, 1)[0])
def ms(n=2):
    time.sleep_ms(n)
print('SCAN', [hex(a) for a in i2c.scan()])
print('POR', rd(), intp.value())
i2c.writeto(A, b'\\xfe')
ms()
print('W', rd(), intp.value())
drv.value(0)
ms()
print('CH', intp.value(), rd(), intp.value())
drv.value(1)
ms()
a = intp.value()
drv.value(0)
ms()
print('BACK', a, intp.value())
i2c.writeto(A, bytes([0xF0, 0x0F]))
ms()
print('TWO', rd())
i2c.writeto(A, b'\\xff')
ms()
print('FALSE', intp.value(), rd(), intp.value())
drv.value(1)
ms()
print('END', rd(), intp.value())
`;
export function picoPcfRig(variant?: 'PCF8574' | 'PCF8574A') {
  const b = big().part('pico', onBoard('h1'), 'PICO1', { code: PICO_PCF_CODE, autorun: true });
  const col = (p: string) => Number(pinHolesFor(b.doc.parts[0]).find((x) => x.pin === p)!.hole!.slice(1));
  b.wire(H(`b${col('3V3')}`), H(`tp${col('3V3')}`), 'wpv').wire(H(`b${col('GND.23')}`), H(`tn${col('GND.23')}`), 'wpg');
  const gp = (n: number) => H(`j${col(`GP${n}`)}`);
  return pcfModule(b, { sda: gp(4), scl: gp(5), input: gp(6), int: gp(7), variant }, [`tp${col('3V3')}`, `tn${col('GND.23')}`]);
}

/** ESP32 DevKitC: โค้ดเดียวกัน — I2C(0) IO21/IO22 · ขับ P1 จาก IO25 · INT → IO26 */
export const ESP_PCF_CODE = PICO_PCF_CODE.replace('I2C(0, sda=Pin(4), scl=Pin(5), freq=100000)', 'I2C(0, sda=Pin(21), scl=Pin(22), freq=100000)').replace('drv = Pin(6, Pin.OUT, value=1)', 'drv = Pin(25, Pin.OUT, value=1)').replace('intp = Pin(7, Pin.IN, Pin.PULL_UP)', 'intp = Pin(26, Pin.IN, Pin.PULL_UP)');
export function espPcfRig() {
  return pcfModule(espBase(ESP_PCF_CODE, onTable(-75, -10)), { sda: P('PICO1', 'IO21'), scl: P('PICO1', 'IO22'), input: P('PICO1', 'IO25'), int: P('PICO1', 'IO26'), bridged: true }, RES);
}
