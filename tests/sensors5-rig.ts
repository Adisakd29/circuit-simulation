import { pinHolesFor } from '../src/model/geometry';
import { Builder, H, P, onBoard, onTable } from './helpers';
import { big, railPicker } from './sensors1-rig';

/**
 * MicroPython บน Pico: ไดรเวอร์ MFRC522 เขียนเองด้วย machine.SPI(0) (SCK GP18, MOSI GP19, MISO GP16, CS GP17, RST GP20)
 * — ค้นหาบัตร (REQA), อ่าน UID (ANTICOLLISION + BCC), เลือกบัตร (SELECT + CRC จากชิป), ยืนยันคีย์ A ค่าโรงงาน เซกเตอร์ 1,
 *   อ่านบล็อก 4 → เพิ่มตัวนับไบต์แรก → เขียนกลับ → อ่านยืนยัน, HLTA, ปิด Crypto1
 * MAX30102 ทาง I2C(1) (SDA GP14, SCL GP15): Part ID, โหมด SpO2 100 sps เฉลี่ย 4 (25 ตัวอย่าง/วินาที) อ่าน FIFO 100 ตัวอย่าง
 *   → ชีพจรจากช่วงห่างของยอด IR · SpO2 จากอัตราส่วน R ด้วยสูตรเดียวกับอัลกอริทึมตัวอย่างของ Maxim · อุณหภูมิตัวชิป
 */
export const PICO_S5_CODE = `from machine import Pin, SPI, I2C
import time
spi = SPI(0, baudrate=1000000, polarity=0, phase=0, sck=Pin(18), mosi=Pin(19), miso=Pin(16))
cs = Pin(17, Pin.OUT, value=1)
rst = Pin(20, Pin.OUT, value=0)
def wr(r, v):
    cs.value(0)
    spi.write(bytes([(r << 1) & 0x7E, v]))
    cs.value(1)
def rd(r):
    cs.value(0)
    spi.write(bytes([((r << 1) & 0x7E) | 0x80]))
    v = spi.read(1)[0]
    cs.value(1)
    return v
def setb(r, m):
    wr(r, rd(r) | m)
def clrb(r, m):
    wr(r, rd(r) & ~m)
def comm(cmd, data, bits=0):
    wr(0x01, 0)
    wr(0x04, 0x7F)
    setb(0x0A, 0x80)
    for b in data:
        wr(0x09, b)
    wr(0x0D, bits)
    wr(0x01, cmd)
    if cmd == 0x0C:
        setb(0x0D, 0x80)
    t0 = time.ticks_ms()
    while True:
        n = rd(0x04)
        if n & 0x30:
            break
        if n & 0x01 or time.ticks_diff(time.ticks_ms(), t0) > 40:
            return None
    clrb(0x0D, 0x80)
    if rd(0x06) & 0x13:
        return None
    n = rd(0x0A)
    return [rd(0x09) for _ in range(n)], rd(0x0C) & 7
def crc(data):
    wr(0x01, 0)
    wr(0x05, 0x04)
    setb(0x0A, 0x80)
    for b in data:
        wr(0x09, b)
    wr(0x01, 0x03)
    for _ in range(100):
        if rd(0x05) & 0x04:
            break
    wr(0x01, 0)
    return [rd(0x22), rd(0x21)]
def tx(d):
    return comm(0x0C, d + crc(d))
def ok4(r):
    return r is not None and r[1] == 4 and (r[0][0] & 0x0F) == 0x0A
rst.value(1)
time.sleep_ms(50)
for r, v in ((0x2A, 0x80), (0x2B, 0xA9), (0x2C, 0x03), (0x2D, 0xE8), (0x15, 0x40), (0x11, 0x3D)):
    wr(r, v)
setb(0x14, 0x03)
print('V', hex(rd(0x37)))
i2c = I2C(1, sda=Pin(14), scl=Pin(15), freq=400000)
A = 0x57
def pw(r, v):
    i2c.writeto_mem(A, r, bytes([v]))
def pr(r, n=1):
    return i2c.readfrom_mem(A, r, n)
print('ID', hex(pr(0xFF)[0]))
pw(0x09, 0x40)
time.sleep_ms(5)
pw(0x08, 0x50)
pw(0x0A, 0x27)
pw(0x0C, 0x24)
pw(0x0D, 0x24)
pw(0x09, 0x03)
for r in (0x04, 0x05, 0x06):
    pw(r, 0)
def card():
    r = comm(0x0C, [0x26], 7)
    if r is None or len(r[0]) != 2:
        return
    r = comm(0x0C, [0x93, 0x20])
    if r is None or len(r[0]) != 5:
        print('E anticoll')
        return
    u = r[0]
    if u[0] ^ u[1] ^ u[2] ^ u[3] != u[4]:
        print('E bcc')
        return
    r = tx([0x93, 0x70] + u)
    if r is None or r[0][0] != 0x08:
        print('E select')
        return
    uid = ' '.join('%02X' % b for b in u[:4])
    if comm(0x0E, [0x60, 4] + [0xFF] * 6 + u[:4]) is None or not rd(0x08) & 0x08:
        print('E auth', uid)
        return
    r = tx([0x30, 4])
    if r is None or len(r[0]) != 18:
        print('E read')
        return
    d = r[0][:16]
    d[0] = (d[0] + 1) & 0xFF
    if not ok4(tx([0xA0, 4])) or not ok4(tx(d)):
        print('E write')
        return
    r = tx([0x30, 4])
    print('U', uid, 'C', r[0][0] if r else -1)
    tx([0x50, 0])
    clrb(0x08, 0x08)
def ppg():
    red = []
    ir = []
    while len(ir) < 100:
        n = (pr(0x04)[0] - pr(0x06)[0]) & 31
        if n:
            d = pr(0x07, 6 * n)
            for k in range(n):
                red.append(((d[6*k] << 16) | (d[6*k+1] << 8) | d[6*k+2]) & 0x3FFFF)
                ir.append(((d[6*k+3] << 16) | (d[6*k+4] << 8) | d[6*k+5]) & 0x3FFFF)
        time.sleep_ms(30)
    m = sum(ir) / len(ir)
    mr = sum(red) / len(red)
    beats = []
    up = False
    for i in range(len(ir)):
        a = (m - ir[i]) / m
        if not up and a > 0.002:
            up = True
            beats.append(i)
        elif up and a < -0.0008:
            up = False
    pw(0x21, 1)
    time.sleep_ms(40)
    tmp = pr(0x1F)[0]
    tmp = (tmp - 256 if tmp > 127 else tmp) + pr(0x20)[0] * 0.0625
    if m < 50000 or len(beats) < 2:
        print('P none IR', int(m), 'D', tmp)
        return
    bpm = 60 * 25 * (len(beats) - 1) / (beats[-1] - beats[0])
    R = ((max(red) - min(red)) / mr) / ((max(ir) - min(ir)) / m)
    s = -45.060 * R * R + 30.354 * R + 94.845
    print('P H %.1f S %.1f IR %d D %.4f' % (bpm, s, m, tmp))
while True:
    card()
    ppg()
`;

/**
 * MB-102: Pico ที่ h1 · ราง bp/bn = 3V3/GND ของ Pico
 * RC522 j25 (SDA SCK MOSI MISO IRQ GND RST 3.3V = คอลัมน์ 25–32) · MAX30102 j42 (VIN SCL SDA INT IRD RD GND = คอลัมน์ 42–48)
 */
export interface S5Pins { cs: TermFn; sck: TermFn; mosi: TermFn; miso: TermFn; rst?: TermFn; sda: TermFn; scl: TermFn; int?: TermFn; v33: TermFn; vppg: TermFn }
type TermFn = () => ReturnType<typeof H> | ReturnType<typeof P>;
export function s5Modules(b: Builder, pin: S5Pins, reserved: string[]) {
  const rail = railPicker();
  for (const h of reserved) rail(h.slice(0, 2) as 'bp', Number(h.slice(2)));
  b.part('rc522', onBoard('j25'), 'RF1', { card: 'card' });
  b.wire(pin.cs(), H('i25'), 'rcs').wire(pin.sck(), H('i26'), 'rsck').wire(pin.mosi(), H('i27'), 'rmosi').wire(H('i28'), pin.miso(), 'rmiso');
  b.wire(H('i30'), H(rail('bn', 30)), 'rg').wire(pin.v33(), H('i32'), 'rv');
  if (pin.rst) b.wire(pin.rst(), H('i31'), 'rrst');
  b.part('max30102', onBoard('j42'), 'HR1', {});
  b.wire(pin.vppg(), H('i42'), 'hv').wire(pin.scl(), H('i43'), 'hscl').wire(pin.sda(), H('i44'), 'hsda').wire(H('i48'), H(rail('bn', 48)), 'hg');
  if (pin.int) b.wire(H('i45'), pin.int(), 'hint');
  return b;
}

export function picoS5Rig(code = PICO_S5_CODE) {
  const b = big().part('pico', onBoard('h1'), 'PICO1', { code, autorun: true });
  const col = (pin: string) => Number(pinHolesFor(b.doc.parts[0]).find((x) => x.pin === pin)!.hole!.slice(1));
  const gp = (n: number) => H(n <= 15 ? `j${col(`GP${n}`)}` : `a${col(`GP${n}`)}`);
  b.wire(H(`b${col('3V3')}`), H(`tp${col('3V3')}`), 'wv').wire(H(`b${col('GND.23')}`), H(`tn${col('GND.23')}`), 'wg').wire(H('tp2'), H('bp2'), 'wvv').wire(H('tn3'), H('bn3'), 'wgg');
  const rail = railPicker();
  for (const h of ['tp2', 'bp2', 'tn3', 'bn3']) rail(h.slice(0, 2) as 'bp', Number(h.slice(2)));
  const v1 = rail('bp', 32), v2 = rail('bp', 42);
  return s5Modules(b, { cs: () => gp(17), sck: () => gp(18), mosi: () => gp(19), miso: () => gp(16), rst: () => gp(20), sda: () => gp(14), scl: () => gp(15), int: () => gp(21), v33: () => H(v1), vppg: () => H(v2) }, ['tp2', 'bp2', 'tn3', 'bn3', v1, v2, `tp${col('3V3')}`, `tn${col('GND.23')}`]);
}

/** Uno: SPI ฮาร์ดแวร์ D13 SCK, D11 MOSI, D12 MISO, SS D10, RST D9 · I²C A4 SDA, A5 SCL · RC522 จาก 3.3V ของ Uno · MAX30102 VIN จาก 5V */
export function unoS5Rig(code: string, hex: string | null, which: 'rfid' | 'ppg' | 'both' = 'both') {
  const b = big().part('uno', { kind: 'table', x: -75, z: -10, rotation: 0 } as never, 'UNO1', { code, hex, hexSrc: code });
  b.wire(P('UNO1', '5V'), H('bp4'), 'w5').wire(P('UNO1', 'GND.1'), H('bn4'), 'wg');
  const u = (p: string) => () => P('UNO1', p);
  s5Modules(b, { cs: u('D10'), sck: u('D13'), mosi: u('D11'), miso: u('D12'), rst: u('D9'), sda: u('A4'), scl: u('A5'), v33: u('3V3'), vppg: () => H('bp40') }, ['bp4', 'bn4', 'bp40']);
  if (which === 'ppg') { b.doc.parts = b.doc.parts.filter((p) => p.id !== 'RF1'); b.doc.wires = b.doc.wires.filter((w) => !['rcs', 'rsck', 'rmosi', 'rmiso', 'rg', 'rv', 'rrst'].includes(w.id)); }
  if (which === 'rfid') { b.doc.parts = b.doc.parts.filter((p) => p.id !== 'HR1'); b.doc.wires = b.doc.wires.filter((w) => !['hv', 'hscl', 'hsda', 'hg', 'hint'].includes(w.id)); }
  return b;
}

/** Mega 2560: MAX30102 ที่ I²C D20 SDA / D21 SCL · VIN จาก 5V (ไม่มี RC522) */
export function megaS5Rig(code: string, hex: string | null) {
  const b = big().part('mega', onTable(-90, -10), 'MEGA1', { code, hex, hexSrc: code });
  b.wire(P('MEGA1', '5V'), H('bp4'), 'w5').wire(P('MEGA1', 'GND.1'), H('bn4'), 'wg');
  const rail = railPicker();
  for (const h of ['bp4', 'bn4']) rail(h.slice(0, 2) as 'bp', Number(h.slice(2)));
  b.part('max30102', onBoard('j42'), 'HR1', {});
  b.wire(H('bp40'), H('i42'), 'hv').wire(P('MEGA1', 'D21'), H('i43'), 'hscl').wire(P('MEGA1', 'D20'), H('i44'), 'hsda').wire(H('i48'), H(rail('bn', 48)), 'hg');
  return b;
}
