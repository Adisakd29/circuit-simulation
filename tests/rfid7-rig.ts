import { picoS5Rig } from './sensors5-rig';

/**
 * RC522 + บัตร UID 4/7 ไบต์ (รอบ 94) — MicroPython บน Pico ใช้ไดรเวอร์ machine.SPI(0) เดียวกับ sensors5-rig (เขียนเอง)
 * เลือกบัตรแบบ cascade: SAK บิต 2 (04h) = UID ยังไม่ครบ → CL2 (95h) · SAK 08h = MIFARE Classic (ยืนยันคีย์ → อ่าน/เขียนบล็อก 4)
 * SAK 00h = Ultralight/NTAG: อ่านหน้า 4 → เพิ่มไบต์แรก → WRITE (A2h) → อ่านหน้า 0–3 และ 4 → GET_VERSION (Ultralight ไม่รองรับ → ไม่ตอบ)
 * พิมพ์: U <UID> Q <ATQA> S <SAK> C <ไบต์แรกหน้า/บล็อก 4> W <เขียนสำเร็จ> [P0 <หน้า 0–2>] [V <GET_VERSION>]
 */
export const PICO_RF7_CODE = `from machine import Pin, SPI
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
def hexs(b):
    return ' '.join('%02X' % x for x in b)
def card():
    r = comm(0x0C, [0x26], 7)
    if r is None or len(r[0]) != 2:
        return
    atqa = r[0][0]
    r = comm(0x0C, [0x93, 0x20])
    if r is None or len(r[0]) != 5:
        print('E anticoll')
        return
    c = r[0]
    r = tx([0x93, 0x70] + c)
    if r is None or len(r[0]) != 3:
        print('E select')
        return
    sak = r[0][0]
    uid = c[:4]
    if sak & 0x04:
        if c[0] != 0x88:
            print('E ct')
            return
        r = comm(0x0C, [0x95, 0x20])
        if r is None or len(r[0]) != 5 or r[0][0] ^ r[0][1] ^ r[0][2] ^ r[0][3] != r[0][4]:
            print('E anticoll2')
            return
        c2 = r[0]
        r = tx([0x95, 0x70] + c2)
        if r is None or len(r[0]) != 3:
            print('E select2')
            return
        sak = r[0][0]
        uid = c[1:4] + c2[:4]
    if sak == 0x08:
        if comm(0x0E, [0x60, 4] + [0xFF] * 6 + uid[:4]) is None or not rd(0x08) & 0x08:
            print('E auth')
            return
        r = tx([0x30, 4])
        d = r[0][:16]
        d[0] = (d[0] + 1) & 0xFF
        ok = ok4(tx([0xA0, 4])) and ok4(tx(d))
        r = tx([0x30, 4])
        print('U', hexs(uid), 'Q', '%02X' % atqa, 'S', '%02X' % sak, 'C', r[0][0] if r else -1, 'W', int(ok))
        tx([0x50, 0])
        clrb(0x08, 0x08)
        return
    r = tx([0x30, 4])
    if r is None or len(r[0]) != 18:
        print('E read')
        return
    p = r[0][:4]
    p[0] = (p[0] + 1) & 0xFF
    ok = ok4(tx([0xA2, 4] + p))
    r = tx([0x30, 0])
    pages = r[0][:16] if r else []
    r = tx([0x30, 4])
    c4 = r[0][0] if r else -1
    v = tx([0x60])
    ver = hexs(v[0][:8]) if v and len(v[0]) == 10 else 'none'
    print('U', hexs(uid), 'Q', '%02X' % atqa, 'S', '%02X' % sak, 'C', c4, 'W', int(ok), 'P0', hexs(pages[:12]), 'V', ver)
    tx([0x50, 0])
while True:
    card()
    time.sleep_ms(100)
`;

export function picoRf7Rig(card: 'card' | 'fob' | 'ul' | 'ntag' = 'ul') {
  const b = picoS5Rig(PICO_RF7_CODE);
  const p = b.doc.parts.find((q) => q.id === 'RF1')!;
  (p.params as { card: string }).card = card;
  return b;
}
