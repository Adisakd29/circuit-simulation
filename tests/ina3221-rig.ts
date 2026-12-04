import { pinHolesFor } from '../src/model/geometry';
import { Builder, H, P, onBoard, onTable } from './helpers';
import { big, railPicker } from './sensors1-rig';

/**
 * INA3221 ที่ j24 บน MB-102 — ขา VIN1+ … TC = คอลัมน์ 24–38
 * แหล่งจ่าย PS1 12 V (จำกัด 1 A) → VIN1+ และ VIN3+ · VIN1− → R1 100 Ω 2 W → GND (120 mA) · VIN3− → R3 (ค่าเริ่ม 470 Ω ≈ 25 mA, พิกัด 5 W) → GND
 * ไฟลอจิก (5 V ของ Uno หรือ 3V3 ของ Pico) → VIN2+ · VIN2− → R2 1 kΩ → GND · VCC/VPU ← ไฟลอจิก
 */
type T = ReturnType<typeof H> | ReturnType<typeof P>;
const COL: Record<string, number> = { 'VIN1+': 24, 'VIN1-': 25, 'VIN2+': 26, 'VIN2-': 27, 'VIN3+': 28, 'VIN3-': 29, VCC: 30, GND: 31, SCL: 32, SDA: 33, VPU: 34, VALID: 35, WRN: 36, CRI: 37, TC: 38 };
const pin = (n: string) => H(`i${COL[n]}`);
export function inaModule(b: Builder, x: { sda: T; scl: T; cri?: T; wrn?: T; valid?: T; r3?: number }, reserved: string[]) {
  const rail = railPicker();
  for (const h of reserved) rail(h.slice(0, 2) as 'bp', Number(h.slice(2)));
  b.part('ina3221', onBoard('j24'), 'PM1', {});
  b.part('dcsupply', onTable(-25, 40), 'PS1', { voltage: 12, currentLimit: 1 });
  b.part('resistor', onBoard('c42'), 'R1', { resistance: 100, span: 4, powerRating: 2 });
  b.part('resistor', onBoard('c49'), 'R2', { resistance: 1000, span: 4 });
  b.part('resistor', onBoard('c56'), 'R3', { resistance: x.r3 ?? 470, span: 4, powerRating: 5 });
  const g = (k: number) => H(rail('bn', k)), v = (k: number) => H(rail('bp', k));
  b.wire(P('PS1', 'neg'), g(62), 'wpsn', '#212121').wire(P('PS1', 'pos'), pin('VIN1+'), 'wps1', '#e53935').wire(H('h24'), H('h28'), 'wps3', '#e53935');
  b.wire(pin('VIN1-'), H('a42'), 'w1').wire(H('a46'), g(46), 'w1g', '#212121');
  b.wire(v(26), pin('VIN2+'), 'w2p').wire(pin('VIN2-'), H('a49'), 'w2').wire(H('a53'), g(53), 'w2g', '#212121');
  b.wire(pin('VIN3-'), H('a56'), 'w3').wire(H('a60'), g(60), 'w3g', '#212121');
  b.wire(v(30), pin('VCC'), 'wv').wire(pin('GND'), g(31), 'wg', '#212121').wire(x.scl, pin('SCL'), 'wscl').wire(x.sda, pin('SDA'), 'wsda').wire(v(34), pin('VPU'), 'wvpu');
  if (x.cri) b.wire(pin('CRI'), x.cri, 'wcri');
  if (x.wrn) b.wire(pin('WRN'), x.wrn, 'wwrn');
  if (x.valid) b.wire(pin('VALID'), x.valid, 'wval');
  return b;
}

export function unoInaRig(code: string, hex: string | null, r3?: number) {
  const b = big().part('uno', onTable(-75, -10), 'UNO1', { code, hex, hexSrc: code });
  b.wire(P('UNO1', '5V'), H('bp4'), 'w5').wire(P('UNO1', 'GND.1'), H('bn4'), 'wug');
  return inaModule(b, { sda: P('UNO1', 'A4'), scl: P('UNO1', 'A5'), cri: P('UNO1', 'D2'), wrn: P('UNO1', 'D5'), valid: P('UNO1', 'D4'), r3 }, ['bp4', 'bn4']);
}

/** MicroPython บน Pico: ID · single-shot + รอ CVRF (จับเวลา) · ค่าเฉลี่ย · ผลรวม shunt + CRI (แลตช์) · power-down · รีเซ็ต */
export const PICO_INA_CODE = `from machine import Pin, I2C
import time
i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=400000)
A = 0x40
cri = Pin(6, Pin.IN, Pin.PULL_UP)
def rd(r):
    b = i2c.readfrom_mem(A, r, 2)
    v = (b[0] << 8) | b[1]
    return v - 65536 if v & 0x8000 else v
def wr(r, v):
    i2c.writeto_mem(A, r, bytes([(v >> 8) & 255, v & 255]))
print('SCAN', [hex(a) for a in i2c.scan()])
print('ID', hex(rd(0xFE)), hex(rd(0xFF)), hex(rd(0)), hex(rd(0x0F)))
rd(0x0F)
wr(0, 0x7123)
t0 = time.ticks_us()
while not (rd(0x0F) & 1):
    pass
dt = time.ticks_diff(time.ticks_us(), t0)
print('SS', dt // 100, [rd(2 + c * 2) >> 3 for c in range(3)], [rd(1 + c * 2) >> 3 for c in range(3)])
time.sleep_ms(20)
print('HOLD', rd(0x0F) & 1, [rd(1 + c * 2) >> 3 for c in range(3)])
wr(0x0E, 150 << 1)
wr(0x0F, 0x5000 | 0x0400)
wr(0, 0x7127)
time.sleep_ms(30)
print('SUM', rd(0x0D) >> 1, 'CRI', cri.value())
wr(0x0E, 0x7FFE)
time.sleep_ms(30)
print('LATCH CRI', cri.value())
m = rd(0x0F)
time.sleep_ms(30)
print('MASK', hex(m & 0x7FFF), 'CRI', cri.value(), hex(rd(0x0F) & 0x7FFF))
wr(0, 0x7120)
time.sleep_ms(30)
b0 = rd(2)
print('PD', rd(0x0F) & 1, b0 >> 3)
wr(0, 0x8000)
print('RST', hex(rd(0)), hex(rd(0x0E)), hex(rd(0x0F)))
`;
export function picoInaRig(code = PICO_INA_CODE) {
  const b = big().part('pico', onBoard('h1'), 'PICO1', { code, autorun: true });
  const col = (p: string) => Number(pinHolesFor(b.doc.parts[0]).find((x) => x.pin === p)!.hole!.slice(1));
  b.wire(H(`b${col('3V3')}`), H(`tp${col('3V3')}`), 'wpv').wire(H(`b${col('GND.23')}`), H(`tn${col('GND.23')}`), 'wpg').wire(H('tp2'), H('bp2'), 'wvv').wire(H('tn3'), H('bn3'), 'wgg');
  const gp = (n: number) => H(`j${col(`GP${n}`)}`);
  return inaModule(b, { sda: gp(4), scl: gp(5), cri: gp(6) }, ['tp2', 'bp2', 'tn3', 'bn3', `tp${col('3V3')}`, `tn${col('GND.23')}`]);
}
