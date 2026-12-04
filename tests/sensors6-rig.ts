import { pinHolesFor } from '../src/model/geometry';
import { Builder, H, P, onBoard, onTable } from './helpers';
import { big, railPicker } from './sensors1-rig';

/**
 * MicroPython บน Pico: VL6180X ทาง I2C(1) (SDA GP14, SCL GP15) ดัชนี 16 บิต (addrsize=16) · SHDN ← GP22 · GPIO1 → GP21
 * — ปลุกชิปด้วย SHDN, อ่าน MODEL_ID / FRESH_OUT_OF_RESET, ตั้งค่าตาม AN4545 (บางส่วน) แล้วล้าง FRESH
 * — วัดต่อเนื่อง 5 ครั้งโดยรอขา GPIO1 ลง (อินเทอร์รัปต์ตัวอย่างใหม่) จับคาบ · จากนั้นวัดครั้งเดียว + ALS (อัตราขยาย 1, 100 ms) ทุกรอบ
 */
export const PICO_S6_CODE = `from machine import Pin, I2C
import time
shdn = Pin(22, Pin.OUT, value=0)
gp1 = Pin(21, Pin.IN)
time.sleep_ms(2)
shdn.value(1)
time.sleep_ms(2)
i2c = I2C(1, sda=Pin(14), scl=Pin(15), freq=400000)
A = 0x29
def w(r, v):
    i2c.writeto_mem(A, r, bytes([v]), addrsize=16)
def rd(r, n=1):
    return i2c.readfrom_mem(A, r, n, addrsize=16)
print('ID', hex(rd(0)[0]), 'F', rd(0x16)[0])
if rd(0x16)[0] == 1:
    for r, v in ((0x207, 1), (0x208, 1), (0x096, 0), (0x097, 0xFD), (0x0E3, 0), (0x0E4, 4), (0x0E5, 2), (0x0E6, 1), (0x0E7, 3), (0x0F5, 2), (0x0D9, 5), (0x0DB, 0xCE), (0x0DC, 3), (0x0DD, 0xF8), (0x09F, 0), (0x0A3, 0x3C), (0x0B7, 0), (0x0BB, 0x3C), (0x0B2, 9), (0x0CA, 9), (0x198, 1), (0x1B0, 0x17), (0x1AD, 0), (0x0FF, 5), (0x100, 5), (0x199, 5), (0x1A6, 0x1B), (0x1AC, 0x3E), (0x1A7, 0x1F), (0x030, 0)):
        w(r, v)
    w(0x16, 0)
for r, v in ((0x10A, 0x30), (0x03F, 0x46), (0x031, 0xFF), (0x040, 0), (0x041, 0x63), (0x02E, 1), (0x01B, 0x09), (0x03E, 0x31), (0x014, 0x24), (0x011, 0x10)):
    w(r, v)
print('F', rd(0x16)[0], 'G', gp1.value())
w(0x18, 3)
ts = []
while len(ts) < 5:
    while gp1.value():
        pass
    ts.append(time.ticks_ms())
    v = rd(0x62)[0]
    w(0x15, 7)
w(0x18, 1)
d = [time.ticks_diff(ts[i + 1], ts[i]) for i in range(4)]
print('C', v, 'P', min(d), max(d))
time.sleep_ms(120)
w(0x15, 7)
def rng():
    w(0x18, 1)
    t0 = time.ticks_us()
    while not rd(0x4F)[0] & 4:
        pass
    dt = time.ticks_diff(time.ticks_us(), t0)
    v = rd(0x62)[0]
    s = rd(0x4D)[0] >> 4
    w(0x15, 7)
    return v, s, dt
def als():
    w(0x38, 1)
    while (rd(0x4F)[0] >> 3) & 7 != 4:
        pass
    b = rd(0x50, 2)
    w(0x15, 7)
    return ((b[0] << 8) | b[1]) * 0.32 / 1.01
while True:
    v, s, dt = rng()
    l = als()
    print('R', v, 'S', s, 'T', dt // 100, 'L', '%.1f' % l)
    time.sleep_ms(50)
`;

type TermFn = () => ReturnType<typeof H> | ReturnType<typeof P>;
export interface S6Pins { sda: TermFn; scl: TermFn; gpio1?: TermFn; shdn?: TermFn; vin: TermFn }

/** VL6180X ที่ j30 (VIN GND SCL SDA GPIO1 SHDN = คอลัมน์ 30–35) */
export function s6Module(b: Builder, pin: S6Pins, reserved: string[]) {
  const rail = railPicker();
  for (const h of reserved) rail(h.slice(0, 2) as 'bp', Number(h.slice(2)));
  b.part('vl6180x', onBoard('j30'), 'TOF1', {});
  b.wire(pin.vin(), H('i30'), 'tv').wire(H('i31'), H(rail('bn', 31)), 'tg').wire(pin.scl(), H('i32'), 'tscl').wire(pin.sda(), H('i33'), 'tsda');
  if (pin.gpio1) b.wire(H('i34'), pin.gpio1(), 'tg1');
  if (pin.shdn) b.wire(pin.shdn(), H('i35'), 'tsh');
  return b;
}

export function picoS6Rig(code = PICO_S6_CODE) {
  const b = big().part('pico', onBoard('h1'), 'PICO1', { code, autorun: true });
  const col = (pin: string) => Number(pinHolesFor(b.doc.parts[0]).find((x) => x.pin === pin)!.hole!.slice(1));
  const gp = (n: number) => H(n <= 15 ? `j${col(`GP${n}`)}` : `a${col(`GP${n}`)}`);
  b.wire(H(`b${col('3V3')}`), H(`tp${col('3V3')}`), 'wv').wire(H(`b${col('GND.23')}`), H(`tn${col('GND.23')}`), 'wg').wire(H('tp2'), H('bp2'), 'wvv').wire(H('tn3'), H('bn3'), 'wgg');
  const rail = railPicker();
  for (const h of ['tp2', 'bp2', 'tn3', 'bn3']) rail(h.slice(0, 2) as 'bp', Number(h.slice(2)));
  const v = rail('bp', 30);
  return s6Module(b, { sda: () => gp(14), scl: () => gp(15), gpio1: () => gp(21), shdn: () => gp(22), vin: () => H(v) }, ['tp2', 'bp2', 'tn3', 'bn3', v, `tp${col('3V3')}`, `tn${col('GND.23')}`]);
}

/** Uno: I²C A4 SDA / A5 SCL · VIN ← 5V · GPIO1 → D2 · SHDN ปล่อยลอย (ดึงขึ้นบนโมดูล) */
export function unoS6Rig(code: string, hex: string | null) {
  const b = big().part('uno', onTable(-75, -10), 'UNO1', { code, hex, hexSrc: code });
  b.wire(P('UNO1', '5V'), H('bp4'), 'w5').wire(P('UNO1', 'GND.1'), H('bn4'), 'wg');
  return s6Module(b, { sda: () => P('UNO1', 'A4'), scl: () => P('UNO1', 'A5'), gpio1: () => P('UNO1', 'D2'), vin: () => H('bp30') }, ['bp4', 'bn4', 'bp30']);
}
