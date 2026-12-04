import { pinHolesFor } from '../src/model/geometry';
import { Builder, H, P, onBoard, onTable } from './helpers';
import { big } from './sensors1-rig';
import { espBase } from './esp32i2c-rig';

/**
 * PCA9685 (รอบ 100) วางบนโต๊ะหลังเบรดบอร์ด · เซอร์โว SV1 ที่ช่อง 0 (หัว PWM0/V0/G0) · ไฟเซอร์โวจากอะแดปเตอร์ 5 V 3 A เข้าขั้วสกรู TB+/TB−
 * LED1 ที่ช่อง 1: PWM1 → a23 · LED c23 (ขั้วบวก) / c24 · e24 → tn24 (ไม่ต้องมีตัวต้านทานเพิ่ม — มี 220 Ω บนโมดูล)
 * PWM2 → ขาวัดของบอร์ด (วัดความกว้างพัลส์) · OE → ขาควบคุมของบอร์ด (ถ้ากำหนด)
 */
type T = ReturnType<typeof H> | ReturnType<typeof P>;
export function pcaModule(b: Builder, x: { sda: T; scl: T; vcc: T; gnd: T; meas?: T; oe?: T; servo?: boolean; led?: boolean; ledGnd: T }) {
  b.part('pca9685', onTable(5, -48), 'PWM1', {});
  b.wire(x.vcc, P('PWM1', 'VCC'), 'wpv', '#e53935').wire(x.gnd, P('PWM1', 'GND'), 'wpg', '#212121').wire(x.sda, P('PWM1', 'SDA'), 'wsda').wire(x.scl, P('PWM1', 'SCL'), 'wscl');
  if (x.servo !== false) {
    b.part('dcadapter', onTable(70, 45), 'ADP1').part('servo', onTable(75, -50), 'SV1');
    b.wire(P('ADP1', '+'), P('PWM1', 'TB+'), 'wtb', '#e53935').wire(P('ADP1', '-'), P('PWM1', 'TB-'), 'wtbg', '#212121');
    b.wire(P('SV1', 'SIG'), P('PWM1', 'PWM0'), 'wsv', '#fb8c00').wire(P('SV1', 'V'), P('PWM1', 'V0'), 'wsvv', '#e53935').wire(P('SV1', 'GND'), P('PWM1', 'G0'), 'wsvg', '#6d4c41');
  }
  if (x.led !== false) {
    b.wire(P('PWM1', 'PWM1'), H('a23'), 'wled', '#43a047').part('led', onBoard('c23'), 'LED1').wire(H('e24'), H('tn24'), 'wlk', '#212121');
    b.wire(x.ledGnd, H('tn3'), 'wtn', '#212121');
  }
  if (x.meas) b.wire(P('PWM1', 'PWM2'), x.meas, 'wmeas', '#8e24aa');
  if (x.oe) b.wire(x.oe, P('PWM1', 'OE'), 'woe', '#00897b');
  return b;
}

export function unoPcaRig(code: string, hex: string | null) {
  const b = big().part('uno', onTable(-75, -10), 'UNO1', { code, hex, hexSrc: code });
  return pcaModule(b, { sda: P('UNO1', 'A4'), scl: P('UNO1', 'A5'), vcc: P('UNO1', '5V'), gnd: P('UNO1', 'GND.1'), meas: P('UNO1', 'D7'), oe: P('UNO1', 'D8'), ledGnd: P('UNO1', 'GND.2') });
}

/** MicroPython บน Pico (VCC 3.3 V): ค่าเริ่ม · scan (0x40 + All Call 0x70) · AI/ตัวชี้ · ที่อยู่สงวน · PRE_SCALE เฉพาะตอนหลับ · วัดพัลส์ PWM2 ที่ GP6 · OE ที่ GP7 · SWRST */
export const PICO_PCA_CODE = `from machine import Pin, I2C, time_pulse_us
import time
i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=400000)
A = 0x40
meas = Pin(6, Pin.IN)
oe = Pin(7, Pin.OUT, value=0)
def rd(r, n=1):
    return list(i2c.readfrom_mem(A, r, n))
def wr(r, *v):
    i2c.writeto_mem(A, r, bytes(v))
print('SCAN', [hex(a) for a in i2c.scan()])
print('DEF', [hex(v) for v in rd(0, 6)], rd(0x09), hex(rd(0xFE)[0]))
print('NOAI', rd(0x06, 3))
wr(0xFE, 0x03)
print('PRE0', rd(0xFE)[0])
wr(0x00, 0x00)
print('AWAKE', hex(rd(0)[0]), [hex(a) for a in i2c.scan()])
wr(0xFE, 0x10)
print('PRE1', rd(0xFE)[0])
wr(0x00, 0x10)
wr(0xFE, 0x79)
wr(0x00, 0x20)
time.sleep_ms(1)
print('MODE', hex(rd(0)[0]), rd(0xFE)[0])
wr(0x0E, 0x00, 0x00, 0x33, 0x01)
print('CH2', rd(0x0E, 4), rd(0xFA, 2))
time.sleep_ms(30)
w = [time_pulse_us(meas, 1, 50000) for _ in range(3)]
print('PW', w)
wr(0x0E, 0x00, 0x10, 0x00, 0x00)
time.sleep_ms(25)
print('FULLON', meas.value(), time_pulse_us(meas, 0, 30000))
wr(0x0E, 0x00, 0x00, 0x00, 0x10)
time.sleep_ms(25)
print('FULLOFF', meas.value())
wr(0x0E, 0x00, 0x08, 0x00, 0x04)
time.sleep_ms(25)
print('WRAP', time_pulse_us(meas, 1, 50000))
oe.value(1)
time.sleep_ms(25)
print('OE', meas.value(), time_pulse_us(meas, 1, 30000))
oe.value(0)
wr(0x00, 0x30)
time.sleep_ms(1)
print('SLEEP', hex(rd(0)[0]))
i2c.writeto(0x00, b'\\x06')
time.sleep_ms(1)
print('SWRST', hex(rd(0)[0]), hex(rd(1)[0]), hex(rd(0xFE)[0]), [hex(a) for a in i2c.scan()])
`;
export function picoPcaRig() {
  const b = big().part('pico', onBoard('h1'), 'PICO1', { code: PICO_PCA_CODE, autorun: true });
  const col = (p: string) => Number(pinHolesFor(b.doc.parts[0]).find((x) => x.pin === p)!.hole!.slice(1));
  const gp = (n: number) => H(`j${col(`GP${n}`)}`);
  return pcaModule(b, { sda: gp(4), scl: gp(5), vcc: H(`b${col('3V3')}`), gnd: H(`b${col('GND.23')}`), meas: gp(6), oe: gp(7), servo: false, ledGnd: H(`a${col('GND.38')}`) });
}

/** ESP32 DevKitC (MicroPython): โค้ดเดียวกับ Pico — I2C(0) IO21/IO22 · วัดพัลส์ที่ IO25 · OE ที่ IO26 */
export const ESP_PCA_CODE = PICO_PCA_CODE.replace('I2C(0, sda=Pin(4), scl=Pin(5), freq=400000)', 'I2C(0, sda=Pin(21), scl=Pin(22), freq=400000)').replace('meas = Pin(6, Pin.IN)', 'meas = Pin(25, Pin.IN)').replace('oe = Pin(7, Pin.OUT, value=0)', 'oe = Pin(26, Pin.OUT, value=0)');
export function espPcaRig() {
  const b = espBase(ESP_PCA_CODE, onTable(-75, -10));
  return pcaModule(b, { sda: P('PICO1', 'IO21'), scl: P('PICO1', 'IO22'), vcc: P('PICO1', '3V3'), gnd: P('PICO1', 'GND.2'), meas: P('PICO1', 'IO25'), oe: P('PICO1', 'IO26'), servo: false, ledGnd: P('PICO1', 'GND.3') });
}
