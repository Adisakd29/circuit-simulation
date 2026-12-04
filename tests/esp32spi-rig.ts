import { setBoardModel } from '../src/editor/ops';
import { Builder, H, P, onBoard, onTable } from './helpers';
import { PICO_RF7_CODE } from './rfid7-rig';
import { PICO_S7_CODE } from './sensors7-rig';

/**
 * ESP32-DevKitC V4 (QEMU) + อุปกรณ์ SPI (รอบ 95) — MB-102 · บอร์ดบนโต๊ะ ต่อสายที่ขา · 3V3 → bp3 · GND.1 → bn4 · 5V → tp6 (โมดูล microSD)
 * ขา SPI: VSPI ขาประจำ IO_MUX (SCK IO18, MOSI IO23, MISO IO19) หรือ HSPI ผ่าน GPIO matrix (SCK IO25, MOSI IO26, MISO IO27)
 * RC522 j25 (SDA SCK MOSI MISO IRQ GND RST 3.3V = คอลัมน์ 25–32) · CS IO5 · RST IO4
 * microSD j40 (GND VCC MISO MOSI SCK CS = คอลัมน์ 40–45) · CS IO15
 */
export type EspSpiBus = 'vspi' | 'hspi-matrix';
const PINS: Record<EspSpiBus, { id: number; sck: number; mosi: number; miso: number }> = {
  vspi: { id: 2, sck: 18, mosi: 23, miso: 19 },
  'hspi-matrix': { id: 1, sck: 25, mosi: 26, miso: 27 },
};

/** โค้ด RC522 ของ Pico (รอบ 94) ปรับเป็นขา/SPI ของ ESP32 */
export function espRfCode(bus: EspSpiBus) {
  const p = PINS[bus];
  return PICO_RF7_CODE
    .replace('spi = SPI(0, baudrate=1000000, polarity=0, phase=0, sck=Pin(18), mosi=Pin(19), miso=Pin(16))', `spi = SPI(${p.id}, baudrate=1000000, polarity=0, phase=0, sck=Pin(${p.sck}), mosi=Pin(${p.mosi}), miso=Pin(${p.miso}))`)
    .replace('cs = Pin(17, Pin.OUT, value=1)', 'cs = Pin(5, Pin.OUT, value=1)')
    .replace('rst = Pin(20, Pin.OUT, value=0)', 'rst = Pin(4, Pin.OUT, value=0)');
}

export function espSpiRig(code: string, bus: EspSpiBus, opts: { rc522?: Record<string, unknown> | false; sd?: Record<string, unknown> | false } = {}) {
  const p = PINS[bus];
  const b = new Builder();
  const r = setBoardModel(b.doc, 'bb1', 'MB-102');
  if (!r.ok) throw new Error(r.errors.join());
  b.doc = r.doc;
  b.part('esp32devkitc', onTable(10, 40), 'PICO1', { code, autorun: true });
  const E = (pin: string) => P('PICO1', pin);
  b.wire(E('3V3'), H('bp3'), 'wv', '#e53935').wire(E('GND.1'), H('bn4'), 'wg1', '#212121').wire(H('tn5'), H('bn5'), 'wgg', '#212121');
  const io = (g: number) => E(`IO${g}`);
  if (opts.rc522 !== false) {
    b.part('rc522', onBoard('j25'), 'RF1', { card: 'card', ...(opts.rc522 ?? {}) });
    b.wire(io(5), H('i25'), 'rcs').wire(io(p.sck), H('i26'), 'rsck').wire(io(p.mosi), H('i27'), 'rmosi').wire(H('i28'), io(p.miso), 'rmiso');
    b.wire(H('i30'), H('bn30'), 'rg').wire(io(4), H('i31'), 'rrst').wire(H('i32'), H('bp32'), 'rv');
  }
  if (opts.sd) {
    b.wire(E('5V'), H('tp6'), 'w5', '#e53935');
    b.part('microsd', onBoard('j40'), 'SD1', opts.sd);
    b.wire(H('i40'), H('tn40'), 'sg').wire(H('tp41'), H('i41'), 'sv').wire(H('h42'), io(p.miso), 'smiso').wire(io(p.mosi), H('h43'), 'smosi').wire(io(p.sck), H('h44'), 'ssck').wire(io(15), H('i45'), 'scs');
  }
  return b;
}

/** โค้ด microSD ของ Pico (sdcard.py) ปรับเป็นขาของ ESP32 · ไดรเวอร์ sdcard.py ไม่มีในเฟิร์มแวร์ ESP32 จึงเขียนไฟล์ลงระบบไฟล์ก่อน import */
export function espSdCode(bus: EspSpiBus, driver: string) {
  const p = PINS[bus];
  const head = `f = open('sdcard.py', 'w')\nf.write(${JSON.stringify(driver)})\nf.close()\n`;
  return head + PICO_S7_CODE
    .replace('spi = SPI(0, baudrate=1000000, polarity=0, phase=0, sck=Pin(18), mosi=Pin(19), miso=Pin(16))', `spi = SPI(${p.id}, baudrate=1000000, polarity=0, phase=0, sck=Pin(${p.sck}), mosi=Pin(${p.mosi}), miso=Pin(${p.miso}))`)
    .replace('cs = Pin(17, Pin.OUT, value=1)', 'cs = Pin(15, Pin.OUT, value=1)');
}
