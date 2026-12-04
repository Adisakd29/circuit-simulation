import { pinHolesFor } from '../src/model/geometry';
import { Builder, H, P, onBoard, onTable } from './helpers';
import { big, railPicker } from './sensors1-rig';

/**
 * MicroPython บน Pico: MAX6675 ทาง SPI(1) ฮาร์ดแวร์ (SCK GP10, MISO GP12, CS GP13) · ACS712 ผ่านตัวแบ่ง 10 k/20 k เข้า ADC0 (GP26)
 * · GPS ทาง UART(1) 9600 (RX GP5) — พิมพ์ประโยค RMC/GGA ที่ได้ และหนึ่งบรรทัดผลทุกรอบ
 */
export const PICO_S4_CODE = `from machine import Pin, SPI, UART, ADC
import time
spi = SPI(1, baudrate=1000000, polarity=0, phase=0, sck=Pin(10), mosi=Pin(11), miso=Pin(12))
cs = Pin(13, Pin.OUT, value=1)
u = UART(1, 9600, tx=Pin(4), rx=Pin(5))
adc = ADC(26)
def tc():
    cs.value(0)
    b = spi.read(2)
    cs.value(1)
    v = (b[0] << 8) | b[1]
    return 'open' if v & 4 else '%.2f' % ((v >> 3) * 0.25)
buf = b''
time.sleep_ms(300)
while True:
    n = u.any()
    if n:
        buf += u.read(n)
    while b'\\r\\n' in buf:
        i = buf.index(b'\\r\\n')
        l = buf[:i]
        buf = buf[i + 2:]
        if l[3:6] == b'RMC' or l[3:6] == b'GGA':
            print('N', l.decode())
    a = adc.read_u16()
    print('T', tc(), 'A', a)
    time.sleep_ms(250)
`;

export interface S4Pins { sck: TermFn; cs: TermFn; so: TermFn; adc: TermFn; gpsTx: TermFn; gpsRx?: TermFn; v5: TermFn }
type TermFn = () => ReturnType<typeof H> | ReturnType<typeof P>;

/**
 * MB-102: ราง b = ไฟเลี้ยงโมดูล (3.3 V บน Pico / 5 V บน Uno) · GND ร่วม
 * MAX6675 j24 (GND VCC SCK CS SO) · หัววัด TC1 บนโต๊ะ → T+ T−
 * ACS712 j34 (VCC OUT GND) VCC ← 5 V · OUT → ตัวแบ่ง R1 10 k (f35–f39) + R2 20 k (h39–h43 → GND) · คอลัมน์ 39 → ADC (divider = false: OUT → ADC ตรง)
 *   IP+ ← แหล่งจ่าย PS1 5 V · IP− → ตัวต้านทานโหลด RL 3.3 Ω 10 W (a56–a60 — พ้นแผ่น GPS) → PS1 ขั้วลบ (≈ 1.5 A, 7.6 W)
 * GPS j46 (VCC RX TX GND) · TX → RX ของบอร์ด
 */
export function s4Modules(b: Builder, pin: S4Pins, reserved: string[], divider = true) {
  const rail = railPicker();
  for (const h of reserved) rail(h.slice(0, 2) as 'bp', Number(h.slice(2)));
  b.part('max6675', onBoard('j24'), 'MAX1', {}).part('thermocouple', onTable(-2, -27), 'TC1', { temperature: 200 });
  b.wire(H('i24'), H(rail('bn', 24)), 'mg').wire(H('i25'), H(rail('bp', 25)), 'mv').wire(pin.sck(), H('i26'), 'msck').wire(pin.cs(), H('i27'), 'mcs').wire(pin.so(), H('i28'), 'mso');
  b.wire(P('TC1', '+'), P('MAX1', 'T+'), 'tcp').wire(P('TC1', '-'), P('MAX1', 'T-'), 'tcm');
  b.part('acs712', onBoard('j34'), 'ACS1', {});
  b.wire(pin.v5(), H('i34'), 'av').wire(H('i36'), H(rail('bn', 36)), 'ag');
  if (divider) {
    b.part('resistor', onBoard('f35'), 'RD1', { resistance: 10000, span: 4 }).part('resistor', onBoard('h39'), 'RD2', { resistance: 20000, span: 4 });
    b.wire(H('i43'), H(rail('bn', 43)), 'rdg').wire(pin.adc(), H('i39'), 'aadc');
  } else b.wire(pin.adc(), H('i35'), 'aadc');
  b.part('dcsupply', onTable(-20, 46), 'PS1', { voltage: 5, currentLimit: 3 });
  b.part('resistor', onBoard('a56'), 'RL', { resistance: 3.3, span: 4, powerRating: 10 });
  b.wire(P('PS1', 'pos'), P('ACS1', 'IP+'), 'ip1').wire(P('ACS1', 'IP-'), H('b56'), 'ip2').wire(H('b60'), P('PS1', 'neg'), 'ip3');
  b.part('gps', onBoard('j46'), 'GPS1', {});
  b.wire(H('i46'), H(rail('bp', 46)), 'gv').wire(H('i49'), H(rail('bn', 49)), 'gg').wire(H('i48'), pin.gpsTx(), 'gtx');
  if (pin.gpsRx) b.wire(H('i47'), pin.gpsRx(), 'grx');
  return b;
}

export function picoS4Rig(code = PICO_S4_CODE) {
  const b = big().part('pico', onBoard('h1'), 'PICO1', { code, autorun: true });
  const col = (pin: string) => Number(pinHolesFor(b.doc.parts[0]).find((x) => x.pin === pin)!.hole!.slice(1));
  const gp = (n: number) => H(n <= 15 ? `j${col(`GP${n}`)}` : `a${col(`GP${n}`)}`);
  b.wire(H(`b${col('3V3')}`), H(`tp${col('3V3')}`), 'wv').wire(H(`b${col('GND.23')}`), H(`tn${col('GND.23')}`), 'wg').wire(H('tp2'), H('bp2'), 'wvv').wire(H('tn3'), H('bn3'), 'wgg');
  return s4Modules(b, { sck: () => gp(10), cs: () => gp(13), so: () => gp(12), adc: () => gp(26), gpsTx: () => gp(5), gpsRx: () => gp(4), v5: () => H(`b${col('VBUS')}`) }, ['tp2', 'bp2', 'tn3', 'bn3', `tp${col('3V3')}`, `tn${col('GND.23')}`]);
}

/** Uno (ไฟโมดูล 5 V): ไลบรารี max6675 สลับขาเอง SCK D6 CS D7 SO D8 · GPS TX → D4 (SoftwareSerial) · ACS712 OUT → A0 ตรง */
export function unoS4Rig(code: string, hex: string | null) {
  const b = big().part('uno', onTable(-75, -10), 'UNO1', { code, hex, hexSrc: code });
  b.wire(P('UNO1', '5V'), H('bp4'), 'w5').wire(P('UNO1', 'GND.1'), H('bn4'), 'wg');
  const u = (p: string) => () => P('UNO1', p);
  return s4Modules(b, { sck: u('D6'), cs: u('D7'), so: u('D8'), adc: u('A0'), gpsTx: u('D4'), v5: () => H('bp33') }, ['bp4', 'bn4', 'bp33'], false);
}

/** Uno ฮาร์ดแวร์: SPI.h (SCK D13, MISO D12, CS D10) · GPS TX → D0 (Serial ฮาร์ดแวร์) */
export function unoS4HwRig(code: string, hex: string | null) {
  const b = big().part('uno', onTable(-75, -10), 'UNO1', { code, hex, hexSrc: code });
  b.wire(P('UNO1', '5V'), H('bp4'), 'w5').wire(P('UNO1', 'GND.1'), H('bn4'), 'wg');
  const u = (p: string) => () => P('UNO1', p);
  return s4Modules(b, { sck: u('D13'), cs: u('D10'), so: u('D12'), adc: u('A0'), gpsTx: u('D0'), v5: () => H('bp33') }, ['bp4', 'bn4', 'bp33'], false);
}
