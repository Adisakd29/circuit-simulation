import { pinHolesFor } from '../src/model/geometry';
import { Builder, H, P, onBoard, onTable } from './helpers';
import { big, railPicker } from './sensors1-rig';
import { espBase, RES } from './esp32i2c-rig';

/**
 * ADS1115 ที่ j20 (Pico: j24) บน MB-102 — VDD GND SCL SDA ADDR ALRT A0 A1 A2 A3 = 10 คอลัมน์ติดกัน
 * ตัวแบ่งแรงดันจากไฟลอจิก (ราง tp/tn) ที่แถว a/b: A0 = 10k/10k (คอลัมน์ 39) · A2 = 10k/4.7k (49) · A3 = 10k/R10 (58)
 * A1 ← ขาไฟที่กำหนด (Uno: 3V3)
 */
type T = ReturnType<typeof H> | ReturnType<typeof P>;
const NAMES = ['VDD', 'GND', 'SCL', 'SDA', 'ADDR', 'ALRT', 'A0', 'A1', 'A2', 'A3'];
export function adsModule(b: Builder, x: { sda: T; scl: T; a1?: T; alrt?: T; r10?: number; addr?: T; at?: number; bridged?: boolean }, reserved: string[]) {
  const at = x.at ?? 20;
  const pin = (n: string) => H(`i${at + NAMES.indexOf(n)}`);
  const rail = railPicker();
  for (const h of reserved) rail(h.slice(0, 2) as 'bp', Number(h.slice(2)));
  b.part('ads1115', onBoard(`j${at}`), 'ADC1', {});
  const div = (top: string, bot: string, a: number, rb: number) => {
    b.part('resistor', onBoard(`a${a}`), top, { resistance: 10000, span: 4 });
    b.part('resistor', onBoard(`b${a + 4}`), bot, { resistance: rb, span: 4 });
    b.wire(H(`e${a}`), H(rail('tp', a)), `${top}v`, '#e53935').wire(H(`e${a + 8}`), H(rail('tn', a + 8)), `${bot}g`, '#212121');
  };
  div('R5', 'R6', 35, 10000); div('R7', 'R8', 45, 4700); div('R9', 'R10', 54, x.r10 ?? 1000);
  b.wire(H('d39'), pin('A0'), 'wa0').wire(H('d49'), pin('A2'), 'wa2').wire(H('d58'), pin('A3'), 'wa3');
  b.wire(H(rail('bp', at)), pin('VDD'), 'wv', '#e53935').wire(pin('GND'), H(rail('bn', at + 1)), 'wg', '#212121').wire(x.scl, pin('SCL'), 'wscl').wire(x.sda, pin('SDA'), 'wsda');
  if (!x.bridged) b.wire(H(rail('tp', 3)), H(rail('bp', 3)), 'wtb', '#e53935').wire(H(rail('tn', 5)), H(rail('bn', 5)), 'wtbn', '#212121');
  if (x.a1) b.wire(x.a1, pin('A1'), 'wa1');
  if (x.alrt) b.wire(pin('ALRT'), x.alrt, 'walrt');
  if (x.addr) b.wire(pin('ADDR'), x.addr, 'waddr');
  return b;
}

export function unoAdsRig(code: string, hex: string | null, r10?: number) {
  const b = big().part('uno', onTable(-75, -10), 'UNO1', { code, hex, hexSrc: code });
  b.wire(P('UNO1', '5V'), H('bp4'), 'w5').wire(P('UNO1', 'GND.1'), H('bn4'), 'wug');
  return adsModule(b, { sda: P('UNO1', 'A4'), scl: P('UNO1', 'A5'), a1: P('UNO1', '3V3'), alrt: P('UNO1', 'D2'), r10 }, ['bp4', 'bn4']);
}

/** MicroPython บน Pico (ไฟ 3.3 V): ครั้งเดียว (รอบิต OS) ทุกขา · คู่ต่าง · PGA ตัน · ต่อเนื่อง 128 SPS นับพัลส์ conversion-ready ที่ GP6 · หน้าต่าง + แลตช์ */
export const PICO_ADS_CODE = `from machine import Pin, I2C
import time
i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=400000)
A = 0x48
rdy = Pin(6, Pin.IN, Pin.PULL_UP)
def rd(r):
    b = i2c.readfrom_mem(A, r, 2)
    v = (b[0] << 8) | b[1]
    return v - 65536 if v & 0x8000 else v
def wr(r, v):
    i2c.writeto_mem(A, r, bytes([(v >> 8) & 255, v & 255]))
print('SCAN', [hex(a) for a in i2c.scan()])
print('CFG', hex(rd(1) & 0xFFFF), hex(rd(2) & 0xFFFF), hex(rd(3) & 0xFFFF))
def single(mux, pga=1, dr=4):
    wr(1, 0x8000 | (mux << 12) | (pga << 9) | 0x100 | (dr << 5) | 3)
    t0 = time.ticks_us()
    busy = 0
    while not (rd(1) & 0x8000):
        busy += 1
    return rd(0), time.ticks_diff(time.ticks_us(), t0) // 100, busy > 0
for c in range(4):
    v, t, b = single(4 + c)
    print('S%d' % c, v, t, b)
print('D01', single(0)[0])
print('CLIP', single(4, pga=4)[0])
n = 0
def fe(p):
    global n
    n += 1
rdy.irq(trigger=Pin.IRQ_FALLING, handler=fe)
wr(3, 0x8000)
wr(2, 0x0000)
wr(1, (4 << 12) | (1 << 9) | (4 << 5) | 0)
time.sleep_ms(1000)
print('RDY', n)
wr(3, 12000)
wr(2, 4000)
wr(1, (7 << 12) | (1 << 9) | (7 << 5) | 0x10 | 0x4 | 0)
time.sleep_ms(50)
print('WIN', rdy.value(), rd(0))
time.sleep_ms(20)
print('LATCH', rdy.value())
`;
export function picoAdsRig(r10?: number) {
  const b = big().part('pico', onBoard('h1'), 'PICO1', { code: PICO_ADS_CODE, autorun: true });
  const col = (p: string) => Number(pinHolesFor(b.doc.parts[0]).find((x) => x.pin === p)!.hole!.slice(1));
  b.wire(H(`b${col('3V3')}`), H(`tp${col('3V3')}`), 'wpv').wire(H(`b${col('GND.23')}`), H(`tn${col('GND.23')}`), 'wpg');
  const gp = (n: number) => H(`j${col(`GP${n}`)}`);
  return adsModule(b, { sda: gp(4), scl: gp(5), alrt: gp(6), r10, at: 24 }, [`tp${col('3V3')}`, `tn${col('GND.23')}`]);
}

/** ESP32 DevKitC (MicroPython): โค้ดเดียวกับ Pico แต่ I2C(0) ที่ IO21/IO22 และ ALRT → IO25 (ขา RTC — ตัวดึงขึ้นภายในจำลองแล้วตั้งแต่รอบ 99) */
export const ESP_ADS_CODE = PICO_ADS_CODE.replace('I2C(0, sda=Pin(4), scl=Pin(5), freq=400000)', 'I2C(0, sda=Pin(21), scl=Pin(22), freq=400000)').replace('rdy = Pin(6, Pin.IN, Pin.PULL_UP)', 'rdy = Pin(25, Pin.IN, Pin.PULL_UP)');
export function espAdsRig(r10?: number) {
  return adsModule(espBase(ESP_ADS_CODE, onTable(-75, -10)), { sda: P('PICO1', 'IO21'), scl: P('PICO1', 'IO22'), alrt: P('PICO1', 'IO25'), r10, bridged: true }, RES);
}
