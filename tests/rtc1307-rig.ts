import { pinHolesFor } from '../src/model/geometry';
import { setPartParams } from '../src/editor/ops';
import { Builder, H, P, onBoard, onTable } from './helpers';
import { big, railPicker } from './sensors1-rig';
import type { Ds1307Part } from '../src/model/sensors8';

/**
 * Tiny RTC (DS1307) ที่ j20 บน MB-102 — ขา SQ DS SCL SDA VCC GND BAT = คอลัมน์ 20–26
 * Uno (5 V): VCC ← 5V · SDA ← A4 · SCL ← A5 · SQ → D2 (INT0)
 * Pico (3.3 V): VCC ← 3V3 · SDA ← GP4 · SCL ← GP5 (I2C0) · SQ → GP6
 */
type T = ReturnType<typeof H> | ReturnType<typeof P>;
export function rtcModule(b: Builder, pin: { vcc: T; sda: T; scl: T; sq?: T }, reserved: string[], params: Partial<Ds1307Part['params']> = {}) {
  const rail = railPicker();
  for (const h of reserved) rail(h.slice(0, 2) as 'bp', Number(h.slice(2)));
  b.part('ds1307', onBoard('j20'), 'RTC1', {});
  if (Object.keys(params).length) { const r = setPartParams(b.doc, 'RTC1', params); if (!r.ok) throw new Error(r.errors.join()); b.doc = r.doc; }
  b.wire(pin.vcc, H('i24'), 'rv').wire(H('i25'), H(rail('bn', 25)), 'rg').wire(pin.scl, H('i22'), 'rscl').wire(pin.sda, H('i23'), 'rsda');
  if (pin.sq) b.wire(H('i20'), pin.sq, 'rsq');
  return b;
}

export function unoRtcRig(code: string, hex: string | null, params: Partial<Ds1307Part['params']> = {}) {
  const b = big().part('uno', onTable(-75, -10), 'UNO1', { code, hex, hexSrc: code });
  b.wire(P('UNO1', '5V'), H('bp4'), 'w5').wire(P('UNO1', 'GND.1'), H('bn4'), 'wg');
  return rtcModule(b, { vcc: H('bp24'), sda: P('UNO1', 'A4'), scl: P('UNO1', 'A5'), sq: P('UNO1', 'D2') }, ['bp4', 'bn4', 'bp24'], params);
}

/** MicroPython บน Pico: I2C0 100 kHz · scan · ตั้ง/อ่านเวลา (BCD) · RAM · SQ 1 Hz นับด้วย Pin.irq */
export const PICO_RTC_CODE = `from machine import Pin, I2C
import time
i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=100000)
print('SCAN', ' '.join(hex(a) for a in i2c.scan()))
A = 0x68
def b2d(b):
    return (b >> 4) * 10 + (b & 15)
def d2b(d):
    return ((d // 10) << 4) | (d % 10)
try:
    s = i2c.readfrom_mem(A, 0, 1)[0]
except OSError as e:
    print('ERR', e.args[0])
    raise SystemExit
print('CH', s >> 7)
i2c.writeto_mem(A, 0, bytes([d2b(55), d2b(59), d2b(23), 3, d2b(31), d2b(12), d2b(25)]))
i2c.writeto_mem(A, 7, b'\\x10')
i2c.writeto_mem(A, 0x08, b'pico-rtc')
print('RAM', i2c.readfrom_mem(A, 0x08, 8))
n = 0
def fe(p):
    global n
    n += 1
Pin(6, Pin.IN).irq(trigger=Pin.IRQ_FALLING, handler=fe)
while True:
    t = i2c.readfrom_mem(A, 0, 7)
    print('T 20%02d-%02d-%02d %02d:%02d:%02d W %d K %d' % (b2d(t[6]), b2d(t[5] & 0x1f), b2d(t[4] & 0x3f), b2d(t[2] & 0x3f), b2d(t[1]), b2d(t[0] & 0x7f), t[3], n))
    time.sleep_ms(250)
`;
export function picoRtcRig(code = PICO_RTC_CODE, params: Partial<Ds1307Part['params']> = {}) {
  const b = big().part('pico', onBoard('h1'), 'PICO1', { code, autorun: true });
  const col = (pin: string) => Number(pinHolesFor(b.doc.parts[0]).find((x) => x.pin === pin)!.hole!.slice(1));
  b.wire(H(`b${col('3V3')}`), H(`tp${col('3V3')}`), 'wv').wire(H(`b${col('GND.23')}`), H(`tn${col('GND.23')}`), 'wg').wire(H('tp2'), H('bp2'), 'wvv').wire(H('tn3'), H('bn3'), 'wgg');
  const gp = (n: number) => H(`j${col(`GP${n}`)}`);
  return rtcModule(b, { vcc: H('bp24'), sda: gp(4), scl: gp(5), sq: gp(6) }, ['tp2', 'bp2', 'tn3', 'bn3', 'bp24', `tp${col('3V3')}`, `tn${col('GND.23')}`], params);
}
