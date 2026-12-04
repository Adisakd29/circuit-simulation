import { pinHolesFor } from '../src/model/geometry';
import { Builder, H, P, onBoard, onTable } from './helpers';
import { big, railPicker } from './sensors1-rig';

/**
 * MicroPython บน Pico: DS18B20 สองตัว (GP15, ไดรเวอร์ onewire + ds18x20 ในเฟิร์มแวร์) · HX711 (DT GP16, SCK GP17 — อ่าน 24 บิตเอง)
 * · ตัวรับ IR (GP18 — จับเวลาขอบลงด้วย Pin.irq แล้วถอดรหัส NEC เอง) — พิมพ์หนึ่งบรรทัดทุกรอบ
 */
export const PICO_WIRE_CODE = `from machine import Pin
import onewire, ds18x20, time, machine, array
ds = ds18x20.DS18X20(onewire.OneWire(Pin(15)))
roms = ds.scan()
print('ROMS', len(roms), ' '.join(''.join('%02X' % b for b in r) for r in roms))
dt = Pin(16, Pin.IN)
sck = Pin(17, Pin.OUT, value=0)
def hx_read():
    t0 = time.ticks_ms()
    while dt.value():
        if time.ticks_diff(time.ticks_ms(), t0) > 500:
            return None
    v = 0
    for i in range(24):
        sck.value(1)
        v = (v << 1) | dt.value()
        sck.value(0)
    sck.value(1)
    sck.value(0)
    if v & 0x800000:
        v -= 0x1000000
    return v
# จับเวลาขอบลงใน hard IRQ (ไม่จองหน่วยความจำ) — soft IRQ อาจถูกหน่วงระหว่างคำสั่ง C ยาว ๆ เช่น onewire จนถอดรหัสผิด
buf = array.array('i', [0] * 160)
n = 0
def fe(p):
    global n
    if n < 160:
        buf[n] = time.ticks_us()
        n += 1
ir = Pin(18, Pin.IN)
ir.irq(trigger=Pin.IRQ_FALLING, handler=fe, hard=True)
def nec(f):
    out = []
    i = 0
    while i + 1 < len(f):
        d = time.ticks_diff(f[i + 1], f[i])
        if 12500 < d < 14500 and i + 33 < len(f):
            v = 0
            for k in range(32):
                if time.ticks_diff(f[i + 2 + k], f[i + 1 + k]) > 1700:
                    v |= 1 << k
            a, na, c, nc = v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >> 24) & 255
            out.append('%02X:%02X:%d' % (a, c, int(a ^ na == 255 and c ^ nc == 255)))
            i += 33
        elif 10500 < d < 12000:
            out.append('R')
            i += 1
        else:
            i += 1
    return out
codes = []
while True:
    ds.convert_temp()
    time.sleep_ms(750)
    t = ' '.join('%.4f' % ds.read_temp(r) for r in roms)
    w = hx_read()
    st = machine.disable_irq()
    idle = n > 0 and time.ticks_diff(time.ticks_us(), buf[n - 1]) > 120000
    f = list(buf[:n]) if idle else []
    if idle:
        n = 0
    machine.enable_irq(st)
    codes += nec(f)
    print('T', t, 'W', w, 'IR', ','.join(codes) or '-')
`;

/**
 * MB-102: Pico h1 · ราง 3.3 V
 * DS18B20 สองตัว j24 (GND DQ VDD) และ j28 · DQ ต่อรวมที่คอลัมน์ 34 → GP15 · ตัวต้านทานดึงขึ้น 4.7 kΩ f34–f38 · คอลัมน์ 38 → ราง 3.3 V
 * HX711 j44 (GND DT SCK VCC) · DT → GP16, SCK → GP17 · VCC 3.3 V · โหลดเซลล์บนโต๊ะ ต่อสาย E+ E− A+ A− กับหัวเข็มด้านบนของ HX711
 * ตัวรับ IR j52 (OUT GND VS) · OUT → GP18 · VS 3.3 V
 */
export function wireModules(b: Builder, gp: (n: number) => ReturnType<typeof H> | ReturnType<typeof P>, reserved: string[], vRail: 'bp' = 'bp') {
  const rail = railPicker();
  for (const h of reserved) rail(h.slice(0, 2) as 'bp', Number(h.slice(2)));
  b.part('ds18b20', onBoard('j24'), 'DS1', { temperature: 28 }).part('ds18b20', onBoard('j28'), 'DS2', { temperature: -10.125 });
  b.wire(H('i24'), H(rail('bn', 24)), 'dg1').wire(H('i26'), H(rail(vRail, 26)), 'dv1').wire(H('i28'), H(rail('bn', 28)), 'dg2').wire(H('i30'), H(rail(vRail, 30)), 'dv2');
  b.wire(H('h25'), H('g34'), 'dq1').wire(H('h29'), H('h34'), 'dq2');
  b.part('resistor', onBoard('f34'), 'R1', { resistance: 4700 }).wire(H('i38'), H(rail(vRail, 38)), 'rv');
  b.wire(gp(15), H('j34'), 'dqm');
  b.part('hx711', onBoard('j44'), 'HX1', {});
  b.wire(H('i44'), H(rail('bn', 44)), 'hg').wire(H('i47'), H(rail(vRail, 47)), 'hv').wire(gp(16), H('i45'), 'hdt').wire(gp(17), H('i46'), 'hsck');
  b.part('loadcell', onTable(42, 32), 'LC1', {});
  for (const p of ['E+', 'E-', 'A+', 'A-']) b.wire(P('LC1', p), P('HX1', p), `lc${p}`);
  b.part('irrecv', onBoard('j52'), 'IR1', {});
  b.wire(H('i53'), H(rail('bn', 53)), 'ig').wire(H('i54'), H(rail(vRail, 54)), 'iv').wire(gp(18), H('i52'), 'iout');
  return b;
}

export function picoWireRig(code = PICO_WIRE_CODE) {
  const b = big().part('pico', onBoard('h1'), 'PICO1', { code, autorun: true });
  const col = (pin: string) => Number(pinHolesFor(b.doc.parts[0]).find((x) => x.pin === pin)!.hole!.slice(1));
  const gp = (n: number) => H(n <= 15 ? `j${col(`GP${n}`)}` : `a${col(`GP${n}`)}`);
  b.wire(H(`b${col('3V3')}`), H(`tp${col('3V3')}`), 'wv').wire(H(`b${col('GND.23')}`), H(`tn${col('GND.23')}`), 'wg').wire(H('tp2'), H('bp2'), 'wvv').wire(H('tn3'), H('bn3'), 'wgg');
  return wireModules(b, gp, ['tp2', 'bp2', 'tn3', 'bn3', `tp${col('3V3')}`, `tn${col('GND.23')}`]);
}

/** Uno: โมดูลใช้ไฟ 5 V · DS18B20 DQ → D2 · HX711 DT → D3, SCK → D4 · IR OUT → D5 */
export function unoWireRig(code: string, hex: string | null) {
  const b = big().part('uno', onTable(-75, -10), 'UNO1', { code, hex, hexSrc: code });
  b.wire(P('UNO1', '5V'), H('bp4'), 'w5').wire(P('UNO1', 'GND.1'), H('bn4'), 'wg');
  const map: Record<number, string> = { 15: 'D2', 16: 'D3', 17: 'D4', 18: 'D5' };
  return wireModules(b, (n) => P('UNO1', map[n]), ['bp4', 'bn4']);
}
