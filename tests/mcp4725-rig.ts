import { pinHolesFor } from '../src/model/geometry';
import { Builder, H, P, onBoard, onTable } from './helpers';
import { big, railPicker } from './sensors1-rig';
import { espBase, RES } from './esp32i2c-rig';

/**
 * MCP4725 (รอบ 101) ที่ j{at} บน MB-102 — GND VCC SDA SCL A0 VOUT = 6 คอลัมน์ติดกัน · VOUT → ขา ADC ของบอร์ด
 */
type T = ReturnType<typeof H> | ReturnType<typeof P>;
const NAMES = ['GND', 'VCC', 'SDA', 'SCL', 'A0', 'VOUT'];
export function dacModule(b: Builder, x: { sda: T; scl: T; adc: T; at?: number; bridged?: boolean }, reserved: string[]) {
  const at = x.at ?? 20;
  const pin = (n: string) => H(`i${at + NAMES.indexOf(n)}`);
  const rail = railPicker();
  for (const h of reserved) rail(h.slice(0, 2) as 'bp', Number(h.slice(2)));
  b.part('mcp4725', onBoard(`j${at}`), 'DAC1', {});
  b.wire(pin('GND'), H(rail('bn', at)), 'wg', '#212121').wire(H(rail('bp', at + 1)), pin('VCC'), 'wv', '#e53935');
  b.wire(x.sda, pin('SDA'), 'wsda').wire(x.scl, pin('SCL'), 'wscl').wire(pin('VOUT'), x.adc, 'wout', '#fdd835');
  if (!x.bridged) b.wire(H(rail('tp', 3)), H(rail('bp', 3)), 'wtb', '#e53935').wire(H(rail('tn', 5)), H(rail('bn', 5)), 'wtbn', '#212121');
  return b;
}

export function unoDacRig(code: string, hex: string | null) {
  const b = big().part('uno', onTable(-75, -10), 'UNO1', { code, hex, hexSrc: code });
  b.wire(P('UNO1', '5V'), H('bp4'), 'w5').wire(P('UNO1', 'GND.1'), H('bn4'), 'wug');
  return dacModule(b, { sda: P('UNO1', 'A4'), scl: P('UNO1', 'A5'), adc: P('UNO1', 'A0') }, ['bp4', 'bn4']);
}

/** MicroPython (VCC 3.3 V): scan · สถานะหลังจ่ายไฟ (EEPROM โรงงาน 2048) · Fast Mode · Write DAC · ชุดซ้ำ · ชุดไม่ครบ · คำสั่งสงวน · DAC + EEPROM (PD 100 kΩ) · General Call wake-up / reset · อ่าน VOUT ด้วย ADC */
export const PICO_DAC_CODE = `from machine import Pin, I2C, ADC
import time
i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=400000)
adc = ADC(Pin(26))
A = 0x62
def st():
    b = i2c.readfrom(A, 5)
    return [hex(b[0]), (b[1] << 4) | (b[2] >> 4), (b[3] >> 5) & 3, ((b[3] & 15) << 8) | b[4]]
def mv():
    time.sleep_ms(3)
    return round(adc.read_u16() * 3300 / 65535)
print('SCAN', [hex(a) for a in i2c.scan()])
print('POR', st(), mv())
i2c.writeto(A, bytes([0x0F, 0xFF]))
print('FAST', st()[1], mv())
i2c.writeto(A, bytes([0x40, 0x40, 0x00]))
print('W1024', st()[1], mv())
i2c.writeto(A, bytes([0x02, 0x00, 0x08, 0x00]))
print('REP', st()[1])
i2c.writeto(A, bytes([0x40, 0x10]))
print('PART', st()[1])
i2c.writeto(A, bytes([0xE0, 0x00, 0x00]))
print('RSV', st()[1])
i2c.writeto(A, bytes([0x64, 0xFA, 0x00]))
print('EEW', st())
i2c.writeto(A, bytes([0x0F, 0xFF]))
print('IGN', st()[1])
time.sleep_ms(30)
print('EED', st(), mv())
i2c.writeto(0, b'\\x09')
print('WAKE', st(), mv())
i2c.writeto(0, b'\\x06')
print('RST', st(), mv())
`;
export function picoDacRig() {
  const b = big().part('pico', onBoard('h1'), 'PICO1', { code: PICO_DAC_CODE, autorun: true });
  const col = (p: string) => Number(pinHolesFor(b.doc.parts[0]).find((x) => x.pin === p)!.hole!.slice(1));
  b.wire(H(`b${col('3V3')}`), H(`tp${col('3V3')}`), 'wpv').wire(H(`b${col('GND.23')}`), H(`tn${col('GND.23')}`), 'wpg');
  const gp = (n: number) => H(`j${col(`GP${n}`)}`);
  return dacModule(b, { sda: gp(4), scl: gp(5), adc: H(`b${col('GP26')}`), at: 24 }, [`tp${col('3V3')}`, `tn${col('GND.23')}`]);
}

/** ESP32 DevKitC: โค้ดเดียวกัน — I2C(0) IO21/IO22 · ADC ที่ IO34 */
export const ESP_DAC_CODE = PICO_DAC_CODE.replace('I2C(0, sda=Pin(4), scl=Pin(5), freq=400000)', 'I2C(0, sda=Pin(21), scl=Pin(22), freq=400000)').replace('adc = ADC(Pin(26))', 'adc = ADC(Pin(34))');
export function espDacRig() {
  return dacModule(espBase(ESP_DAC_CODE, onTable(-75, -10)), { sda: P('PICO1', 'IO21'), scl: P('PICO1', 'IO22'), adc: P('PICO1', 'IO34'), bridged: true }, RES);
}
