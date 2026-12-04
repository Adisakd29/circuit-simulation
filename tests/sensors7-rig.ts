import { pinHolesFor } from '../src/model/geometry';
import { Builder, H, P, onBoard, onTable } from './helpers';
import { big, railPicker } from './sensors1-rig';

/**
 * MicroPython บน Pico: sdcard.py (micropython-lib, อยู่ในระบบไฟล์ของ Pico ที่จำลอง) ผ่าน SPI(0) SCK GP18 / MOSI GP19 / MISO GP16 · CS GP17
 * — เริ่มบัตร (จำนวนเซกเตอร์ + เวลา) · mount ด้วย os.VfsFat · อ่านไฟล์เริ่มต้น · เขียน/ต่อท้าย log.csv · ไดเรกทอรีย่อย + ชื่อยาว · umount
 */
export const PICO_S7_CODE = `from machine import Pin, SPI
import os, time, sdcard
spi = SPI(0, baudrate=1000000, polarity=0, phase=0, sck=Pin(18), mosi=Pin(19), miso=Pin(16))
cs = Pin(17, Pin.OUT, value=1)
t0 = time.ticks_ms()
try:
    sd = sdcard.SDCard(spi, cs)
except OSError as e:
    print('ERR', e)
    raise SystemExit
print('SECT', sd.sectors, 'T', time.ticks_diff(time.ticks_ms(), t0))
os.mount(os.VfsFat(sd), '/sd')
print('LS', sorted(os.listdir('/sd')))
print('README', open('/sd/README.TXT').read().strip())
with open('/sd/log.csv', 'a') as f:
    for i in range(5):
        f.write('%d,%d\\n' % (i, i * i))
print('LOG', open('/sd/log.csv').read().replace('\\n', ';'))
os.mkdir('/sd/data')
with open('/sd/data/long_file_name.txt', 'w') as f:
    f.write('x' * 1500)
print('STAT', os.stat('/sd/log.csv')[6], os.stat('/sd/data/long_file_name.txt')[6])
print('LS2', sorted(os.listdir('/sd/data')))
os.umount('/sd')
print('DONE')
`;

/**
 * บันทึก log.csv ทุก 0.3 s แบบทนการถอดบัตร: mount → ต่อท้าย → umount ทุกรอบ (แคชของ FatFs ถูกล้าง ทุกรอบต้องอ่านบัตร)
 * — sdcard.py ไม่แจ้งข้อผิดพลาดตอนเขียนเมื่อบัตรหาย (ตอบรับข้อมูลผิดแต่ write() คืนเฉย ๆ) จึงต้องอาศัยการอ่านตอน mount ตรวจ
 * ผิดพลาด → พิมพ์ ERR แล้วเริ่มไดรเวอร์ใหม่รอบถัดไป (บัตรที่เสียบกลับอยู่ในโหมด SD ต้องเริ่มใหม่) · ไฟล์ตั้งต้นของ E2E sensors7_ui
 */
export const PICO_S7_LOGGER = `from machine import Pin, SPI
import os, time, sdcard
spi = SPI(0, baudrate=1000000, polarity=0, phase=0, sck=Pin(18), mosi=Pin(19), miso=Pin(16))
cs = Pin(17, Pin.OUT, value=1)
sd = None
n = 0
while True:
    try:
        fresh = sd is None
        if fresh:
            sd = sdcard.SDCard(spi, cs)
        os.mount(os.VfsFat(sd), '/sd')
        if fresh:
            print('MOUNT', sorted(os.listdir('/sd')))
        with open('/sd/log.csv', 'a') as f:
            f.write('%d,%d\\n' % (n, time.ticks_ms()))
        os.umount('/sd')
        print('N', n)
        n += 1
    except OSError as e:
        print('ERR', e)
        try:
            os.umount('/sd')
        except OSError:
            pass
        sd = None
    time.sleep_ms(300)
`;

type TermFn = () => ReturnType<typeof H> | ReturnType<typeof P>;
export interface S7Pins { sck: TermFn; mosi: TermFn; miso: TermFn; cs: TermFn; vcc: TermFn }

/** โมดูล microSD ที่ j30 (GND VCC MISO MOSI SCK CS = คอลัมน์ 30–35) */
export function s7Module(b: Builder, pin: S7Pins, reserved: string[], params: Record<string, unknown> = {}) {
  const rail = railPicker();
  for (const h of reserved) rail(h.slice(0, 2) as 'bp', Number(h.slice(2)));
  b.part('microsd', onBoard('j30'), 'SD1', params);
  b.wire(H('i30'), H(rail('bn', 30)), 'sg').wire(pin.vcc(), H('i31'), 'sv').wire(H('i32'), pin.miso(), 'smiso').wire(pin.mosi(), H('i33'), 'smosi').wire(pin.sck(), H('i34'), 'ssck').wire(pin.cs(), H('i35'), 'scs');
  return b;
}

/** Pico: VCC ← VBUS (5 V) สำหรับโมดูลที่มีเรกูเลเตอร์ หรือ 3V3 (vcc33 = true) */
export function picoS7Rig(code = PICO_S7_CODE, params: Record<string, unknown> = {}, vcc33 = false) {
  const b = big().part('pico', onBoard('h1'), 'PICO1', { code, autorun: true });
  const col = (pin: string) => Number(pinHolesFor(b.doc.parts[0]).find((x) => x.pin === pin)!.hole!.slice(1));
  const gp = (n: number) => H(n <= 15 ? `j${col(`GP${n}`)}` : `a${col(`GP${n}`)}`);
  b.wire(H(`b${col('3V3')}`), H(`tp${col('3V3')}`), 'wv').wire(H(`b${col('GND.23')}`), H(`tn${col('GND.23')}`), 'wg').wire(H('tn3'), H('bn3'), 'wgg');
  const reserved = ['tn3', 'bn3', `tp${col('3V3')}`, `tn${col('GND.23')}`];
  let vcc = () => H(`b${col('VBUS')}`);
  if (vcc33) {
    // 3V3 ของ Pico อยู่บนราง tp → ต่อลงราง bp แล้วจ่าย VCC ของโมดูลจากราง bp
    const rail = railPicker();
    for (const h of reserved) rail(h.slice(0, 2) as 'bp', Number(h.slice(2)));
    const tp = rail('tp', 2), bp = rail('bp', 2), v = rail('bp', 30);
    b.wire(H(tp), H(bp), 'w33');
    reserved.push(tp, bp, v);
    vcc = () => H(v);
  }
  return s7Module(b, { sck: () => gp(18), mosi: () => gp(19), miso: () => gp(16), cs: () => gp(17), vcc }, reserved, params);
}

/** Uno: SPI ฮาร์ดแวร์ D13 SCK / D12 MISO / D11 MOSI · CS D10 · VCC ← 5V */
export function unoS7Rig(code: string, hex: string | null, params: Record<string, unknown> = {}) {
  const b = big().part('uno', onTable(-75, -10), 'UNO1', { code, hex, hexSrc: code });
  b.wire(P('UNO1', '5V'), H('bp4'), 'w5').wire(P('UNO1', 'GND.1'), H('bn4'), 'wg');
  return s7Module(b, { sck: () => P('UNO1', 'D13'), mosi: () => P('UNO1', 'D11'), miso: () => P('UNO1', 'D12'), cs: () => P('UNO1', 'D10'), vcc: () => H('bp30') }, ['bp4', 'bn4', 'bp30'], params);
}
