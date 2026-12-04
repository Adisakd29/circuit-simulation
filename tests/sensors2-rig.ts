import { expect } from 'vitest';
import { pinHolesFor } from '../src/model/geometry';
import { Builder, H, P, onBoard, onTable } from './helpers';
import { big, railPicker } from './sensors1-rig';

/** MicroPython บน Pico: อ่านเซนเซอร์ I²C ชุด 2 ทั้ง 6 ตัวบน I2C0 (GP4 SDA, GP5 SCL) ด้วยคำสั่ง/รีจิสเตอร์ตามเอกสารผู้ผลิต — พิมพ์หนึ่งบรรทัดทุกรอบ */
export const PICO_I2C2_CODE = `from machine import I2C, Pin
import time, struct, math
i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=100000)
time.sleep_ms(50)
print('SCAN', ' '.join(hex(a) for a in i2c.scan()))
def crc8(b):
    c = 0xFF
    for x in b:
        c ^= x
        for _ in range(8):
            c = ((c << 1) ^ 0x31) & 0xFF if c & 0x80 else (c << 1) & 0xFF
    return c
def s12(v):
    return v - 4096 if v > 2047 else v
# BME280: ค่าปรับเทียบ
c = i2c.readfrom_mem(0x76, 0x88, 24)
T1, T2, T3 = struct.unpack('<Hhh', c[0:6])
P1, P2, P3, P4, P5, P6, P7, P8, P9 = struct.unpack('<Hhhhhhhhh', c[6:24])
H1 = i2c.readfrom_mem(0x76, 0xA1, 1)[0]
e = i2c.readfrom_mem(0x76, 0xE1, 7)
H2 = struct.unpack('<h', e[0:2])[0]
H3 = e[2]
H4 = s12((e[3] << 4) | (e[4] & 0x0F))
H5 = s12((e[5] << 4) | (e[4] >> 4))
H6 = e[6] - 256 if e[6] > 127 else e[6]
print('ID', hex(i2c.readfrom_mem(0x76, 0xD0, 1)[0]), hex(i2c.readfrom_mem(0x53, 0x00, 1)[0]), hex(i2c.readfrom_mem(0x0D, 0x0D, 1)[0]), hex(i2c.readfrom_mem(0x29, 0x92, 1)[0]))
i2c.writeto_mem(0x76, 0xF2, b'\\x01')
i2c.writeto_mem(0x76, 0xF4, b'\\x27')
i2c.writeto_mem(0x53, 0x31, b'\\x08')
i2c.writeto_mem(0x53, 0x2D, b'\\x08')
i2c.writeto_mem(0x0D, 0x0B, b'\\x01')
i2c.writeto_mem(0x0D, 0x09, b'\\x0D')
i2c.writeto_mem(0x29, 0x81, b'\\xC0')
i2c.writeto_mem(0x29, 0x8F, b'\\x01')
i2c.writeto_mem(0x29, 0x80, b'\\x03')
if not i2c.readfrom(0x38, 1)[0] & 0x08:
    i2c.writeto(0x38, b'\\xbe\\x08\\x00')
    time.sleep_ms(10)
# SHT31 อ่านก่อนวัดเสร็จ → ชิปไม่ตอบ
i2c.writeto(0x44, b'\\x24\\x00')
try:
    i2c.readfrom(0x44, 6)
    print('EARLY OK')
except OSError:
    print('EARLY NACK')
time.sleep_ms(20)
i2c.readfrom(0x44, 6)
time.sleep_ms(200)
while True:
    i2c.writeto(0x38, b'\\xac\\x33\\x00')
    i2c.writeto(0x44, b'\\x24\\x00')
    time.sleep_ms(80)
    d = i2c.readfrom(0x38, 7)
    ok = (d[0] & 0x80) == 0 and crc8(d[:6]) == d[6]
    ha = ((d[1] << 12) | (d[2] << 4) | (d[3] >> 4)) * 100 / 1048576
    ta = (((d[3] & 0x0F) << 16) | (d[4] << 8) | d[5]) * 200 / 1048576 - 50
    s = i2c.readfrom(0x44, 6)
    ok2 = crc8(s[0:2]) == s[2] and crc8(s[3:5]) == s[5]
    ts = -45 + 175 * ((s[0] << 8) | s[1]) / 65535
    hs = 100 * ((s[3] << 8) | s[4]) / 65535
    b = i2c.readfrom_mem(0x76, 0xF7, 8)
    aP = (b[0] << 12) | (b[1] << 4) | (b[2] >> 4)
    aT = (b[3] << 12) | (b[4] << 4) | (b[5] >> 4)
    aH = (b[6] << 8) | b[7]
    v1 = (aT / 16384 - T1 / 1024) * T2
    v2 = (aT / 131072 - T1 / 8192) ** 2 * T3
    tf = v1 + v2
    tb = tf / 5120
    v1 = tf / 2 - 64000
    v2 = v1 * v1 * P6 / 32768 + v1 * P5 * 2
    v2 = v2 / 4 + P4 * 65536
    v1 = (P3 * v1 * v1 / 524288 + P2 * v1) / 524288
    v1 = (1 + v1 / 32768) * P1
    p = 1048576 - aP
    p = (p - v2 / 4096) * 6250 / v1
    p = p + (P9 * p * p / 2147483648 + p * P8 / 32768 + P7) / 16
    h = tf - 76800
    h = (aH - (H4 * 64 + H5 / 16384 * h)) * (H2 / 65536 * (1 + H6 / 67108864 * h * (1 + H3 / 67108864 * h)))
    h = h * (1 - H1 * h / 524288)
    h = min(100, max(0, h))
    x, y, z = struct.unpack('<hhh', i2c.readfrom_mem(0x53, 0x32, 6))
    mx, my, mz = struct.unpack('<hhh', i2c.readfrom_mem(0x0D, 0x00, 6))
    hd = math.degrees(math.atan2(-my, mx)) % 360
    cc, cr, cg, cb = struct.unpack('<HHHH', i2c.readfrom_mem(0x29, 0xB4, 8))
    print('A %d %.2f %.2f S %d %.2f %.2f B %.2f %.1f %.2f X %d %d %d Q %d %d %d %.1f C %d %d %d %d' % (ok, ta, ha, ok2, ts, hs, tb, p / 100, h, x, y, z, mx, my, mz, hd, cc, cr, cg, cb))
    time.sleep_ms(100)
`;

/**
 * MB-102: เซนเซอร์ I²C 6 ตัวใช้ไฟ 3.3 V (รางล่าง bp/bn) · SDA ต่อเป็นสายโซ่ผ่านแถว g→h · SCL ผ่านแถว g→h ของคอลัมน์ SCL
 * แถว j: AHT20 j24 (VCC GND SCL SDA) · SHT31 j30 (VIN GND SCL SDA ADR ALR) · BME280 j38 (VCC GND SCL SDA CSB SDO) · ADXL345 j46 (GND VCC CS INT1 INT2 SDO SDA SCL) · QMC5883L j56 (VCC GND SCL SDA DRDY)
 * ครึ่งบน แถว a: TCS34725 a24 (LED INT SDA SCL 3V3 GND VIN) — VIN/GND ไปราง tp/tn
 * sda/scl: ปลายต้นทางของบัส (ขา MCU)
 */
export function i2c2Modules(b: Builder, sda: ReturnType<typeof H> | ReturnType<typeof P>, scl: ReturnType<typeof H> | ReturnType<typeof P>, reserved: string[] = []) {
  const rail = railPicker();
  for (const h of reserved) rail(h.slice(0, 2) as 'bp', Number(h.slice(2)));
  const pw = (col: number, kind: 'bp' | 'bn', id: string) => b.wire(H(`i${col}`), H(rail(kind, col)), id);
  b.part('aht20', onBoard('j24'), 'AHT1', {}); pw(24, 'bp', 'av'); pw(25, 'bn', 'ag');
  b.part('sht31', onBoard('j30'), 'SHT1', {}); pw(30, 'bp', 'sv'); pw(31, 'bn', 'sg');
  b.part('bme280', onBoard('j38'), 'BME1', {}); pw(38, 'bp', 'bv'); pw(39, 'bn', 'bg');
  b.part('adxl345', onBoard('j46'), 'ADX1', {}); pw(46, 'bn', 'xg'); pw(47, 'bp', 'xv');
  b.part('qmc5883l', onBoard('j56'), 'QMC1', {}); pw(56, 'bp', 'qv'); pw(57, 'bn', 'qg');
  b.part('tcs34725', onBoard('a24'), 'TCS1', {}).wire(H('e30'), H(rail('tp', 30)), 'tv').wire(H('e29'), H(rail('tn', 29)), 'tg');
  // SDA: 27 → 33 → 41 → 52 → 59 → TCS 26 · SCL: 26 → 32 → 40 → 53 → 58 → TCS 27
  b.wire(sda, H('g27'), 'd0').wire(H('h27'), H('g33'), 'd1').wire(H('h33'), H('g41'), 'd2').wire(H('h41'), H('g52'), 'd3').wire(H('h52'), H('g59'), 'd4').wire(H('h59'), H('e26'), 'd5');
  b.wire(scl, H('g26'), 'c0').wire(H('h26'), H('g32'), 'c1').wire(H('h32'), H('g40'), 'c2').wire(H('h40'), H('g53'), 'c3').wire(H('h53'), H('g58'), 'c4').wire(H('h58'), H('e27'), 'c5');
  return b;
}

export function picoI2c2Rig(code = PICO_I2C2_CODE) {
  const b = big().part('pico', onBoard('h1'), 'PICO1', { code, autorun: true });
  const col = (pin: string) => Number(pinHolesFor(b.doc.parts[0]).find((x) => x.pin === pin)!.hole!.slice(1));
  b.wire(H(`b${col('3V3')}`), H(`tp${col('3V3')}`), 'wv').wire(H(`b${col('GND.23')}`), H(`tn${col('GND.23')}`), 'wg').wire(H('tp2'), H('bp2'), 'wvv').wire(H('tn3'), H('bn3'), 'wgg');
  return i2c2Modules(b, H(`j${col('GP4')}`), H(`i${col('GP5')}`), ['tp2', 'bp2', 'tn3', 'bn3', `tp${col('3V3')}`, `tn${col('GND.23')}`]);
}

/** Uno: ไฟ 3.3 V จากขา 3V3 ของ Uno (BME280 ทนได้ 3.6 V — โมดูลอื่นจึงต้องใช้ 3.3 V ด้วย เพราะตัวดึงขึ้นของทุกโมดูลต่อขนานบนสาย I²C) · A4 = SDA, A5 = SCL */
export function unoI2c2Rig(code: string, hex: string | null) {
  const b = big().part('uno', onTable(-75, -10), 'UNO1', { code, hex, hexSrc: code });
  b.wire(P('UNO1', '3V3'), H('bp4'), 'w3').wire(P('UNO1', 'GND.1'), H('bn4'), 'wg').wire(H('bp5'), H('tp5'), 'wtp').wire(H('bn5'), H('tn5'), 'wtn');
  return i2c2Modules(b, P('UNO1', 'A4'), P('UNO1', 'A5'), ['bp4', 'bn4', 'bp5', 'tp5', 'bn5', 'tn5']);
}

export const i2c2Lines = (s: string) => s.split('\n').map((l) => l.trim()).filter((l) => /^A \d/.test(l));
export const f = (l: string, k: string, n: number) => { const t = l.split(/\s+/); const i = t.indexOf(k); return t.slice(i + 1, i + 1 + n).map(Number); };

/** ค่าที่ตั้งใหม่ระหว่างจำลอง (ใช้ร่วมกับ ESP32 ใน tests/esp32sensors.test.ts) */
export const CHANGE = { AHT1: { temperature: 18.5, humidity: 40 }, SHT1: { temperature: 35.2, humidity: 82 }, BME1: { temperature: 22, humidity: 45, pressure: 990 }, ADX1: { pitch: 0, roll: 90 }, QMC1: { heading: 90 }, TCS1: { red: 40, green: 60, blue: 200 } };

/** ตรวจบรรทัดผลของ PICO_I2C2_CODE เทียบค่าที่ตั้ง */
export function checkLine(l: string, o: { ta: number; ha: number; ts: number; hs: number; tb: number; pb: number; hb: number; ax: number[]; hd: number; blue: boolean }, tolP: number) {
  const [okA, ta, ha] = f(l, 'A', 3), [okS, ts, hs] = f(l, 'S', 3), [tb, pb, hb] = f(l, 'B', 3), ax = f(l, 'X', 3), q = f(l, 'Q', 4), c = f(l, 'C', 4);
  expect(okA, l).toBe(1); expect(okS, l).toBe(1);
  expect(Math.abs(ta - o.ta), l).toBeLessThan(0.02); expect(Math.abs(ha - o.ha), l).toBeLessThan(0.02);
  expect(Math.abs(ts - o.ts), l).toBeLessThan(0.02); expect(Math.abs(hs - o.hs), l).toBeLessThan(0.02);
  expect(Math.abs(tb - o.tb), l).toBeLessThan(0.05); expect(Math.abs(pb - o.pb), l).toBeLessThan(tolP); expect(Math.abs(hb - o.hb), l).toBeLessThan(0.1);
  expect(ax, l).toEqual(o.ax);
  expect(Math.abs(((q[3] - o.hd + 540) % 360) - 180), l).toBeLessThan(0.5);
  if (o.blue) { expect(c[3], l).toBeGreaterThan(2 * c[1]); } else { expect(c[1], l).toBeGreaterThan(2 * c[3]); }
}

