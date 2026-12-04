import { beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { closeSync, ftruncateSync, mkdtempSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sdHex from './fixtures/uno/sensors7sd.hex?raw';
import sdSrc from './fixtures/uno/sensors7sd.ino?raw';
import fatHex from './fixtures/uno/sensors7sdfat.hex?raw';
import fatSrc from './fixtures/uno/sensors7sdfat.ino?raw';
import rfHex from './fixtures/uno/sensors5rfid.hex?raw';
import rfSrc from './fixtures/uno/sensors5rfid.ino?raw';
import { SimEngine } from '../src/sim/engine';
import { buildNetlist } from '../src/sim/netlist';
import { analyze } from '../src/instruments/measure';
import { setPartParams } from '../src/editor/ops';
import { catalogEntry, pinDefs } from '../src/model/catalog';
import { validateCircuit } from '../src/model/schema';
import { parseProject, serializeProject } from '../src/storage/storage';
import { emptyWork } from '../src/model/types';
import { SUPPORT } from '../src/model/support';
import { SENSOR7_KINDS } from '../src/model/sensors7';
import { SD_INIT_T, SD_SECTORS, SD_WRITE_T, SdCard, crc16, crc7, makeCid, makeCsd, type SdKind } from '../src/mcu/sdcard';
import { formatCard, listFiles, readFile, readVolume, valid83 } from '../src/mcu/fat';
import { WireHub, sdStoreCards, sdStoreClear, type SdSpec } from '../src/mcu/wire-devices';
import type { Builder } from './helpers';
import { H, P, onBoard } from './helpers';
import { PICO_S7_CODE, PICO_S7_LOGGER, picoS7Rig, unoS7Rig } from './sensors7-rig';
import { unoS5Rig } from './sensors5-rig';

/**
 * อุปกรณ์ชุด 7 (รอบ 93): โมดูล microSD + บัตร SDHC/SDSC
 * 1) บัตรในโหมด SPI ตามข้อกำหนด SD (ปลุกบัตร, CMD0/8/55/41/58/59, CSD/CID, อ่าน/เขียน/หลายบล็อก/ลบ, CRC, ข้อผิดพลาด)
 * 2) ระบบไฟล์ FAT16/FAT32: ฟอร์แมตแล้วอ่านกลับ · ตรวจด้วย fsck.fat / mtools (เครื่องมืออิสระ — ข้ามถ้าเครื่องไม่มี)
 * 3) วงจรบนโมดูลและคำเตือน
 * 4) รันโค้ดจริง: MicroPython sdcard.py + os.VfsFat บน Pico · SD.h (เขียนใหม่บน SdFat) และ SdFat บน Uno · บัส SPI ร่วมกับ RC522
 */

const has = (cmd: string) => { try { execFileSync('sh', ['-c', `command -v ${cmd}`], { stdio: 'ignore' }); return true; } catch { return false; } };
const FSCK = has('fsck.fat'), MTOOLS = has('mdir') && has('mkfs.fat');

/** โฮสต์จำลองระดับไบต์ (เหมือนไดรเวอร์ทั่วไป) */
function host(kind: SdKind) {
  const c = new SdCard(kind);
  let t = 0;
  const x = (b: number) => c.xfer(b, t);
  const frame = (idx: number, arg: number, crc?: number) => {
    const f = [0x40 | idx, (arg >>> 24) & 0xff, (arg >>> 16) & 0xff, (arg >>> 8) & 0xff, arg & 0xff];
    f.push(crc ?? ((crc7(f) << 1) | 1));
    return f;
  };
  const resp = () => { for (let k = 0; k < 9; k++) { const r = x(0xff); if (r !== 0xff) return r; } return 0xff; };
  const cmd = (idx: number, arg = 0, crc?: number) => { for (const b of frame(idx, arg, crc)) x(b); return resp(); };
  const bytes = (n: number) => Array.from({ length: n }, () => x(0xff));
  const token = () => { for (let k = 0; k < 5000; k++) { const r = x(0xff); if (r !== 0xff) return r; t += 1e-6; } return 0xff; };
  const init = () => {
    c.clocks(80);
    expect(cmd(0, 0, 0x95)).toBe(0x01);
    expect(cmd(8, 0x1aa, 0x87)).toBe(0x01);
    bytes(4);
    for (let k = 0; k < 100; k++) { cmd(55); if (cmd(41, 0x40000000) === 0) return k; t += 0.01; }
    throw new Error('init');
  };
  const read = (addr: number) => {
    expect(cmd(17, addr)).toBe(0x00);
    expect(token()).toBe(0xfe);
    const d = bytes(kind === 'sdhc' ? 512 : c.blockLen), r = bytes(2);
    return { d, crc: (r[0] << 8) | r[1] };
  };
  const write = (addr: number, d: number[], crc = crc16(d)) => {
    const r1 = cmd(24, addr);
    if (r1 !== 0) return { r1, resp: -1 };
    x(0xff); x(0xfe); for (const b of d) x(b); x(crc >> 8); x(crc & 0xff);
    const resp = x(0xff) & 0x1f;
    return { r1, resp };
  };
  const waitBusy = () => { let n = 0; while (x(0xff) === 0x00) { t += 1e-5; n++; if (n > 1e6) throw new Error('busy'); } return n; };
  return { c, x, cmd, bytes, token, init, read, write, waitBusy, at: (v: number) => { t = v; }, now: () => t, step: (dt: number) => { t += dt; } };
}
const pattern = (seed: number) => Array.from({ length: 512 }, (_, i) => (i * 7 + seed) & 0xff);

describe('อุปกรณ์ชุด 7: บัตร microSD ในโหมด SPI', () => {
  it('ปลุกบัตร: CMD0 ก่อนนาฬิกาครบ 74 รอบไม่มีคำตอบ · CMD0 CRC ผิดในโหมด SD ไม่ตอบ · ครบแล้วเข้าโหมด SPI ตอบ 01h · CRC7 ของ CMD0/CMD8 ตรงค่าที่รู้ (95h/87h)', () => {
    expect((crc7([0x40, 0, 0, 0, 0]) << 1) | 1).toBe(0x95);
    expect((crc7([0x48, 0, 0, 0x01, 0xaa]) << 1) | 1).toBe(0x87);
    const h = host('sdhc');
    h.c.clocks(64);
    expect(h.cmd(0, 0, 0x95)).toBe(0xff);
    expect(h.c.ignoredCmd0).toBe(1);
    h.c.clocks(16);
    expect(h.cmd(0, 0, 0x94)).toBe(0xff);
    expect(h.c.spi).toBe(false);
    expect(h.cmd(0, 0, 0x95)).toBe(0x01);
    expect(h.c.spi).toBe(true);
  });

  it('สถานะว่าง: CMD17 = คำสั่งไม่ถูกต้อง (05h) · CMD8 CRC ผิด = 09h · CMD8 แรงดันไม่รองรับไม่ตอบ · R7 คืนรูปแบบตรวจ · CMD55+ACMD41 ไม่มี HCS บน SDHC ค้างสถานะว่าง', () => {
    const h = host('sdhc');
    h.c.clocks(80);
    expect(h.cmd(0, 0, 0x95)).toBe(0x01);
    expect(h.cmd(17, 0)).toBe(0x05);
    expect(h.cmd(8, 0x1aa, 0x01)).toBe(0x09);
    expect(h.cmd(8, 0x2aa)).toBe(0xff);
    expect(h.cmd(8, 0x15a)).toBe(0x01);
    expect(h.bytes(4)).toEqual([0x00, 0x00, 0x01, 0x5a]);
    for (let k = 0; k < 30; k++) { h.cmd(55); expect(h.cmd(41, 0)).toBe(0x01); h.step(0.1); }
    expect(h.c.idle).toBe(true);
    // CMD1 ใช้กับ SDHC ไม่ได้
    expect(h.cmd(1, 0)).toBe(0x05);
  });

  it(`เริ่มบัตร: ACMD41 + HCS ตอบ 01h จนครบ ${SD_INIT_T * 1000} ms แล้ว 00h · OCR ก่อน/หลัง (บิต 31 เริ่มเสร็จ, บิต 30 CCS) · SDSC CCS = 0 · โฮสต์รุ่นเก่า (ไม่ส่ง CMD8) ใช้ SDSC ได้แต่ SDHC ไม่ได้`, () => {
    const h = host('sdhc');
    h.c.clocks(80); h.cmd(0, 0, 0x95);
    expect(h.cmd(58)).toBe(0x01);
    expect(h.bytes(4)).toEqual([0x00, 0xff, 0x80, 0x00]);
    h.cmd(8, 0x1aa); h.bytes(4);
    h.cmd(55); expect(h.cmd(41, 0x40000000)).toBe(0x01);
    h.step(SD_INIT_T * 0.9); h.cmd(55); expect(h.cmd(41, 0x40000000)).toBe(0x01);
    h.step(SD_INIT_T * 0.2); h.cmd(55); expect(h.cmd(41, 0x40000000)).toBe(0x00);
    expect(h.cmd(58)).toBe(0x00);
    expect(h.bytes(4)).toEqual([0xc0, 0xff, 0x80, 0x00]);
    const s = host('sdsc');
    s.init();
    expect(s.cmd(58)).toBe(0x00);
    expect(s.bytes(4)).toEqual([0x80, 0xff, 0x80, 0x00]);
    for (const [kind, ok] of [['sdsc', true], ['sdhc', false]] as const) {
      const v1 = host(kind);
      v1.c.clocks(80); v1.cmd(0, 0, 0x95);
      let r = 1;
      for (let k = 0; k < 20 && r; k++) { v1.cmd(55); r = v1.cmd(41, 0); v1.step(0.02); }
      expect(r === 0, kind).toBe(ok);
    }
  });

  it('CSD/CID: บล็อกข้อมูล FEh + 16 ไบต์ + CRC16 · CRC7 ภายในถูก · ความจุตามสูตรของ sdcard.py (CSD 2.0 / 1.0) = SDHC 15,523,840 / SDSC 1,978,368 เซกเตอร์', () => {
    for (const kind of ['sdhc', 'sdsc'] as const) {
      const h = host(kind);
      h.init();
      expect(h.cmd(9)).toBe(0x00);
      expect(h.token()).toBe(0xfe);
      const csd = h.bytes(16), crc = h.bytes(2);
      expect((crc[0] << 8) | crc[1]).toBe(crc16(csd));
      expect(csd[15]).toBe((crc7(csd, 15) << 1) | 1);
      expect(csd).toEqual(Array.from(makeCsd(kind)));
      let sectors: number;
      if ((csd[0] & 0xc0) === 0x40) sectors = (((csd[7] & 0x3f) << 16 | csd[8] << 8 | csd[9]) + 1) * 1024;
      else {
        const cs = (csd[6] & 3) << 10 | csd[7] << 2 | csd[8] >> 6, mult = (csd[9] & 3) << 1 | csd[10] >> 7, bl = csd[5] & 15;
        sectors = ((cs + 1) * 2 ** (mult + 2) * 2 ** bl) / 512;
      }
      expect(sectors).toBe(SD_SECTORS[kind]);
      expect(h.cmd(10)).toBe(0x00);
      expect(h.token()).toBe(0xfe);
      const cid = h.bytes(16);
      expect(cid[15]).toBe((makeCid(kind)[15]));
      expect(cid[15]).toBe((crc7(cid, 15) << 1) | 1);
    }
    expect(SD_SECTORS.sdhc).toBe(15523840);
    expect(SD_SECTORS.sdsc).toBe(1978368);
  });

  it(`อ่าน/เขียนบล็อก: SDHC ที่อยู่เป็นบล็อก · ตอบรับข้อมูล 05h แล้วไม่ว่าง (00h) ≈ ${SD_WRITE_T * 1000} ms · CRC16 ของข้อมูลอ่าน · เกินความจุ = 40h · CS สูงระหว่าง CMD24 กับโทเคนยังเขียนได้`, () => {
    const h = host('sdhc');
    h.init();
    const d = pattern(3);
    expect(h.write(1000, d)).toEqual({ r1: 0, resp: 0x05 });
    const t0 = h.now();
    h.waitBusy();
    expect(h.now() - t0).toBeGreaterThan(SD_WRITE_T * 0.9);
    expect(h.now() - t0).toBeLessThan(SD_WRITE_T * 1.2);
    const r = h.read(1000);
    expect(r.d).toEqual(d);
    expect(r.crc).toBe(crc16(d));
    expect(h.read(1001).d.every((b) => b === 0)).toBe(true);
    expect(h.cmd(17, SD_SECTORS.sdhc)).toBe(0x40);
    expect(h.cmd(24, SD_SECTORS.sdhc)).toBe(0x40);
    // แบบ sdcard.py: CS ขึ้นหลังคำตอบ CMD24 แล้วกลับลงก่อนส่งโทเคน
    expect(h.cmd(24, 7)).toBe(0x00);
    h.c.deselect();
    const d2 = pattern(9);
    h.x(0xfe); for (const b of d2) h.x(b); h.x(0); h.x(0);
    expect(h.x(0xff) & 0x1f).toBe(0x05);
    h.waitBusy();
    expect(h.read(7).d).toEqual(d2);
  });

  it('SDSC: ที่อยู่เป็นไบต์ · ไม่ตรงขอบ 512 เขียนไม่ได้ (20h) · CMD16 ความยาว 16 อ่านบางส่วนได้ · ข้ามขอบบล็อก = 20h · ความยาว 0 = 40h · เขียนเมื่อความยาว ≠ 512 = 40h', () => {
    const h = host('sdsc');
    h.init();
    const d = pattern(5);
    expect(h.write(512 * 300, d).resp).toBe(0x05);
    h.waitBusy();
    expect(h.read(512 * 300).d).toEqual(d);
    expect(h.cmd(24, 512 * 300 + 4)).toBe(0x20);
    expect(h.cmd(16, 16)).toBe(0x00);
    const r = h.read(512 * 300 + 32);
    expect(r.d).toEqual(d.slice(32, 48));
    expect(r.crc).toBe(crc16(d.slice(32, 48)));
    expect(h.cmd(17, 512 * 300 + 500)).toBe(0x20);
    expect(h.cmd(16, 0)).toBe(0x40);
    expect(h.cmd(24, 512 * 301)).toBe(0x40);
    expect(h.cmd(16, 512)).toBe(0x00);
  });

  it('CRC: CMD59 เปิดตรวจ → คำสั่ง CRC ผิด = 08h (ไม่ทำคำสั่ง) · ข้อมูลเขียน CRC16 ผิด = 0Bh ไม่ถูกเขียน · ปิดตรวจแล้ว CRC ผิดก็ผ่าน', () => {
    const h = host('sdhc');
    h.init();
    expect(h.cmd(59, 1)).toBe(0x00);
    expect(h.cmd(17, 5, 0x01)).toBe(0x08);
    const d = pattern(1);
    expect(h.write(5, d, crc16(d) ^ 1).resp).toBe(0x0b);
    expect(h.c.dataCrcErrors).toBe(1);
    expect(h.read(5).d.every((b) => b === 0)).toBe(true);
    expect(h.cmd(59, 0)).toBe(0x00);
    expect(h.cmd(13, 0, 0x01)).toBe(0x00);
    h.bytes(1);
    expect(h.write(5, d, 0x1234).resp).toBe(0x05);
    h.waitBusy();
    expect(h.read(5).d).toEqual(d);
  });

  it('หลายบล็อก: CMD18 อ่านต่อเนื่องจน CMD12 (ไบต์คั่น + R1b) · CMD25 โทเคน FCh ต่อบล็อก FDh จบแล้วไม่ว่าง · CMD32/33/38 ลบเป็น 00h', () => {
    const h = host('sdhc');
    h.init();
    expect(h.cmd(25, 40)).toBe(0x00);
    for (let k = 0; k < 3; k++) {
      h.x(0xff); h.x(0xfc);
      const d = pattern(k + 20);
      for (const b of d) h.x(b);
      const c = crc16(d); h.x(c >> 8); h.x(c & 0xff);
      expect(h.x(0xff) & 0x1f).toBe(0x05);
      h.waitBusy();
    }
    h.x(0xfd);
    h.x(0xff);
    h.waitBusy();
    expect(h.c.blocksWritten).toBe(3);
    expect(h.cmd(18, 40)).toBe(0x00);
    for (let k = 0; k < 3; k++) {
      expect(h.token()).toBe(0xfe);
      expect(h.bytes(512)).toEqual(pattern(k + 20));
      h.bytes(2);
    }
    expect(h.cmd(12)).toBe(0x00);
    h.waitBusy();
    expect(h.cmd(13)).toBe(0x00);
    h.bytes(1);
    expect(h.cmd(32, 41)).toBe(0x00);
    expect(h.cmd(33, 41)).toBe(0x00);
    expect(h.cmd(38)).toBe(0x00);
    h.waitBusy();
    expect(h.read(40).d).toEqual(pattern(20));
    expect(h.read(41).d.every((b) => b === 0)).toBe(true);
    expect(h.read(42).d).toEqual(pattern(22));
  });
});

describe('อุปกรณ์ชุด 7: ระบบไฟล์ FAT', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'sd7-'));
  const dump = (c: SdCard, part: boolean) => {
    const p = path.join(tmp, `${c.kind}-${part ? 'p' : 'd'}-${Math.random().toString(36).slice(2)}.img`);
    const off = part ? 8192 : 0;
    const fd = openSync(p, 'w'); ftruncateSync(fd, (c.disk.sectors - off) * 512);
    for (const [lba, b] of c.disk.blocks) if (lba >= off) writeSync(fd, b, 0, 512, (lba - off) * 512);
    closeSync(fd);
    return p;
  };
  it('ฟอร์แมต SDHC = FAT32 (คลัสเตอร์ 32 KB) / SDSC = FAT16 (16 KB) · MBR พาร์ทิชันที่ 8192 · ไฟล์เริ่มต้นอ่านกลับได้ครบ (หลายคลัสเตอร์) · ชื่อต้องเป็น 8.3', () => {
    for (const kind of ['sdhc', 'sdsc'] as const) {
      const c = new SdCard(kind);
      const big = Uint8Array.from({ length: 70000 }, (_, i) => (i * 13) & 0xff);
      const v = formatCard(c.disk, kind === 'sdhc', [{ name: 'HELLO.TXT', data: new TextEncoder().encode('hi\r\n') }, { name: 'BIG.DAT', data: big }]);
      expect(v.type).toBe(kind === 'sdhc' ? 'FAT32' : 'FAT16');
      expect(v.spc).toBe(kind === 'sdhc' ? 64 : 32);
      expect(c.disk.read(0)[446 + 4]).toBe(kind === 'sdhc' ? 0x0c : 0x06);
      const r = readVolume(c.disk)!;
      expect(r).toMatchObject({ type: v.type, start: 8192, clusters: v.clusters });
      const fl = listFiles(c.disk, r);
      expect(fl.map((e) => [e.path, e.size])).toEqual([['/HELLO.TXT', 4], ['/BIG.DAT', 70000]]);
      expect(Array.from(readFile(c.disk, r, fl[1]))).toEqual(Array.from(big));
    }
    expect(valid83('DATA.TXT')).toBe(true);
    expect(valid83('data.txt')).toBe(false);
    expect(valid83('TOOLONGNAME.TXT')).toBe(false);
    expect(() => formatCard(new SdCard('sdhc').disk, true, [{ name: 'bad name.txt', data: new Uint8Array(1) }])).toThrow();
  });

  it.skipIf(!FSCK || !MTOOLS)('ตรวจด้วยเครื่องมืออิสระ: fsck.fat ไม่พบข้อผิดพลาด · mtools อ่านไฟล์จาก MBR ได้ · ตัวอ่านของแอปอ่านอิมเมจที่ mkfs.fat + mcopy สร้าง (ชื่อยาว ไดเรกทอรีย่อย ตัวพิมพ์เล็ก)', () => {
    for (const kind of ['sdhc', 'sdsc'] as const) {
      const c = new SdCard(kind);
      formatCard(c.disk, kind === 'sdhc', [{ name: 'HELLO.TXT', data: new TextEncoder().encode('Hello SD\r\n') }]);
      const out = execFileSync('fsck.fat', ['-n', dump(c, true)], { encoding: 'utf8' });
      expect(out).toMatch(/\d+ files, \d+\/\d+ clusters/);
      const rc = path.join(tmp, 'mtoolsrc');
      writeFileSync(rc, `drive x: file="${dump(c, false)}" partition=1\n`);
      expect(execFileSync('mtype', ['x:HELLO.TXT'], { encoding: 'utf8', env: { ...process.env, MTOOLSRC: rc } })).toBe('Hello SD\r\n');
    }
    const img = path.join(tmp, 'm.img');
    writeFileSync(img, new Uint8Array(0));
    execFileSync('truncate', ['-s', '64M', img]);
    execFileSync('mkfs.fat', ['-F', '16', '-n', 'TESTVOL', img], { stdio: 'ignore' });
    const rc = path.join(tmp, 'mrc');
    writeFileSync(rc, `drive y: file="${img}"\n`);
    const env = { ...process.env, MTOOLSRC: rc };
    const src = path.join(tmp, 'Temperature Log.csv');
    writeFileSync(src, 'temperature log line\n');
    const low = path.join(tmp, 'lower.txt');
    writeFileSync(low, 'abc');
    execFileSync('mmd', ['y:data'], { env }); execFileSync('mcopy', [src, 'y:'], { env }); execFileSync('mcopy', [low, 'y:data/'], { env });
    const buf = readFileSync(img), c = new SdCard('sdsc', buf.length / 512);
    for (let i = 0; i < c.disk.sectors; i++) c.disk.write(i, new Uint8Array(buf.buffer, buf.byteOffset + i * 512, 512));
    const v = readVolume(c.disk)!;
    expect(v.label).toBe('TESTVOL');
    const fl = listFiles(c.disk, v);
    expect(fl.map((e) => e.path).sort()).toEqual(['/Temperature Log.csv', '/data', '/data/lower.txt']);
    expect(new TextDecoder().decode(readFile(c.disk, v, fl.find((e) => e.path === '/data/lower.txt')!))).toBe('abc');
  });
});

/* ======================= วงจร / คำเตือน ======================= */

function runMcu(b: Builder, id: string, seconds: number, dt = 0.1, ev?: (t: number) => Record<string, Record<string, unknown>> | void) {
  let built = buildNetlist(b.doc);
  const e = new SimEngine();
  let con = '';
  let last: ReturnType<SimEngine['handle']> | null = null;
  for (let k = 0; k < Math.round(seconds / dt); k++) {
    const t = +((k + 1) * dt).toFixed(6);
    const x = ev?.(t);
    if (x) {
      for (const [pid, prm] of Object.entries(x)) { const r = setPartParams(b.doc, pid, prm); if (!r.ok) throw new Error(r.errors.join()); b.doc = r.doc; }
      built = buildNetlist(b.doc);
    }
    last = e.handle({ seq: k + 1, netlist: built.netlist, advance: dt, restart: k === 0, watch: [], budgetMs: 1e9 });
    con += last.mcu?.find((m) => m.id === id)?.console ?? '';
  }
  return { con, an: analyze(b.doc, built, last!.result, last!.tones), wire: last!.result.wire };
}
const lines = (s: string, p: string) => s.split('\n').map((l) => l.trim().replace(/^>>> /, '')).filter((l) => l.startsWith(p));
const dcAnalyze = (b: Builder) => runMcu(b, 'PICO1', 0.1).an;
const PICO_INIT_ONLY = `from machine import Pin, SPI
import sdcard
spi = SPI(0, baudrate=1000000, polarity=0, phase=0, sck=Pin(18), mosi=Pin(19), miso=Pin(16))
try:
    sd = sdcard.SDCard(spi, Pin(17, Pin.OUT, value=1))
    print('SECT', sd.sectors)
except OSError as e:
    print('ERR', e)
`;

describe('อุปกรณ์ชุด 7: วงจรบนโมดูลและคำเตือน', () => {
  beforeEach(() => sdStoreClear());
  it('อยู่ในคลัง ขาครบ ทดสอบแล้ว · ไฟล์ตรวจผ่านและอ่านกลับได้ · ชื่อไฟล์เริ่มต้นต้องเป็น 8.3 · เรกูเลเตอร์ 3.3 V จาก 5 V', () => {
    for (const k of SENSOR7_KINDS) { expect(catalogEntry(k), k).toBeTruthy(); expect(SUPPORT[k]?.tested, k).toBe('full'); }
    const b = picoS7Rig();
    expect(pinDefs(b.doc.parts.find((p) => p.id === 'SD1')!).map((d) => d.name)).toEqual(['GND', 'VCC', 'MISO', 'MOSI', 'SCK', 'CS']);
    const errs: string[] = [];
    expect(validateCircuit(JSON.parse(JSON.stringify(b.doc)), errs, []), errs.join()).not.toBeNull();
    const back = parseProject(serializeProject('s7', b.doc, emptyWork()));
    expect(back.ok, JSON.stringify((back as { errors?: string[] }).errors)).toBe(true);
    const bad = (patch: Record<string, unknown>) => {
      const d = JSON.parse(JSON.stringify(b.doc));
      Object.assign(d.parts.find((p: { id: string }) => p.id === 'SD1').params, patch);
      const e: string[] = [];
      validateCircuit(d, e, []);
      return e.join(' ');
    };
    expect(bad({ files: [{ name: 'my file.txt', text: 'x' }] })).toContain('8.3');
    expect(bad({ files: [{ name: 'A.TXT', text: 'x' }, { name: 'A.TXT', text: 'y' }] })).toContain('ซ้ำ');
    expect(bad({ card: 'sdxc' })).toContain('sdhc');
    expect(bad({ module: 'x' })).toContain('ldo');
    const an = dcAnalyze(b);
    expect(an.parts.SD1.voltage).toBeCloseTo(5, 1);
    expect(an.parts.SD1.extra!.vcard).toBeCloseTo(3.3, 2);
    expect(an.diagnostics.filter((d) => d.partId === 'SD1')).toEqual([]);
  });

  it('โมดูล 5 V ต่อ VCC กับ 3V3 ของ Pico: บัตรได้ไฟ ≈ 2.2 V ไม่ทำงาน (sdcard.py แจ้ง "no SD card") + คำเตือน · ช่องเสียบ 3.3 V จาก 3V3 ใช้ได้ · ไม่เสียบบัตร = แจ้ง', { timeout: 900000 }, () => {
    const low = runMcu(picoS7Rig(PICO_INIT_ONLY, {}, true), 'PICO1', 1.2);
    expect(lines(low.con, 'ERR ')[0]).toBe('ERR no SD card');
    expect(low.an.parts.SD1.extra!.vcard).toBeLessThan(2.7);
    expect(low.an.diagnostics.some((d) => d.partId === 'SD1' && d.severity === 'warn' && d.message.includes('5V'))).toBe(true);
    const direct = runMcu(picoS7Rig(PICO_INIT_ONLY, { module: 'direct' }, true), 'PICO1', 1.2);
    expect(lines(direct.con, 'SECT ')[0]).toBe('SECT 15523840');
    expect(direct.an.diagnostics.filter((d) => d.partId === 'SD1')).toEqual([]);
    const none = runMcu(picoS7Rig(PICO_INIT_ONLY, { inserted: false }), 'PICO1', 1.2);
    expect(lines(none.con, 'ERR ')[0]).toBe('ERR no SD card');
    expect(none.an.diagnostics.some((d) => d.partId === 'SD1' && d.message.includes('ยังไม่ได้เสียบบัตร'))).toBe(true);
  });

  it('ถอดแล้วเสียบบัตรเดิม: ข้อมูลยังอยู่ (ใบเดียวกัน) · เปลี่ยนชนิด/ไฟล์เริ่มต้น = บัตรใหม่ · เริ่มจำลองใหม่ (engine ใหม่) ข้อมูลยังอยู่', () => {
    const hub = new WireHub();
    const spec = (card: SdSpec['card']): SdSpec => ({ dev: 'sdcard', id: 'SDX', vcc: 1, gnd: 0, sck: 2, mosi: 3, miso: 4, cs: 5, vio: 1, vMin: 2.7, vMax: 3.6, card, buffer: 'cs', cardCurrent: 0.02 });
    const files = [{ name: 'A.TXT', text: 'a' }];
    hub.sync([spec({ kind: 'sdhc', files })]);
    const c1 = sdStoreCards('SDX')[0];
    c1.disk.write(123, Uint8Array.from({ length: 512 }, () => 7));
    hub.sync([spec(null)]);
    hub.sync([spec({ kind: 'sdhc', files })]);
    expect(sdStoreCards('SDX')).toEqual([c1]);
    hub.sync([spec({ kind: 'sdhc', files: [{ name: 'B.TXT', text: 'b' }] })]);
    expect(sdStoreCards('SDX').length).toBe(2);
    const hub2 = new WireHub();
    hub2.sync([spec({ kind: 'sdhc', files })]);
    expect(sdStoreCards('SDX')[0].disk.read(123)[0]).toBe(7);
  });
});

/* ======================= ร่วมกับโค้ด ======================= */

describe('อุปกรณ์ชุด 7 ร่วมกับโค้ด', () => {
  beforeEach(() => sdStoreClear());
  for (const kind of ['sdhc', 'sdsc'] as const) {
    it(`Pico + MicroPython sdcard.py + os.VfsFat (${kind === 'sdhc' ? 'SDHC 8 GB FAT32' : 'SDSC 1 GB FAT16'}): จำนวนเซกเตอร์ · mount · อ่านไฟล์เริ่มต้น · เขียนต่อท้าย · ไดเรกทอรีย่อย + ชื่อยาว · แผงแสดงไฟล์ที่เขียน${FSCK ? ' · fsck.fat ผ่าน' : ''}`, { timeout: 900000 }, () => {
      const { con, an, wire } = runMcu(picoS7Rig(PICO_S7_CODE, { card: kind }), 'PICO1', 3);
      expect(lines(con, 'SECT ')[0], con.slice(0, 400)).toMatch(new RegExp(`^SECT ${SD_SECTORS[kind]} T \\d+$`));
      expect(lines(con, 'LS ')[0]).toBe("LS ['README.TXT']");
      expect(lines(con, 'README ')[0]).toBe('README Circuit Lab 3D microSD');
      expect(lines(con, 'LOG ')[0]).toBe('LOG 0,0;1,1;2,4;3,9;4,16;');
      expect(lines(con, 'STAT ')[0]).toBe('STAT 21 1500');
      expect(lines(con, 'LS2 ')[0]).toBe("LS2 ['long_file_name.txt']");
      expect(con).toContain('DONE');
      const st = wire!.SD1;
      expect(st.files!.map((f) => [f.path, f.size, f.dir])).toEqual([['/README.TXT', 24, false], ['/log.csv', 21, false], ['/data', 0, true], ['/data/long_file_name.txt', 1500, false]]);
      expect(st.files![1].text).toBe('0,0\n1,1\n2,4\n3,9\n4,16\n');
      expect(st.s).toMatchObject({ fat: kind === 'sdhc' ? 32 : 16, crcErrors: 0, illegal: 0, paramErrors: 0, inits: 1 });
      // sdcard.py เริ่มบัตรที่ 100 kHz (ตามข้อกำหนด ≤ 400 kHz)
      expect(st.s.initHz).toBeCloseTo(100e3, -3);
      expect(an.diagnostics.filter((d) => d.partId === 'SD1')).toEqual([]);
      if (FSCK) {
        const c = sdStoreCards('SD1')[0];
        const p = path.join(mkdtempSync(path.join(tmpdir(), 'sd7p-')), 'p.img');
        const fd = openSync(p, 'w'); ftruncateSync(fd, (c.disk.sectors - 8192) * 512);
        for (const [lba, blk] of c.disk.blocks) if (lba >= 8192) writeSync(fd, blk, 0, 512, (lba - 8192) * 512);
        closeSync(fd);
        expect(execFileSync('fsck.fat', ['-n', p], { encoding: 'utf8' })).toMatch(/5 files/);
      }
    });
  }

  for (const kind of ['sdhc', 'sdsc'] as const) {
    it(`Uno + SD.h (เขียนใหม่บน SdFat) ${kind.toUpperCase()}: SD.begin(10) · อ่าน readme.txt (ตัวพิมพ์ไม่มีผล) · ชื่อยาวถูกปฏิเสธ (8.3) · mkdir + เขียน CSV · รายชื่อ 8.3 · exists/remove · loop() ต่อท้าย · รันใหม่ข้อมูลยังอยู่`, { timeout: 900000 }, () => {
      const first = runMcu(unoS7Rig(sdSrc, sdHex, { card: kind }), 'UNO1', 1.5);
      const c = first.con;
      expect(c, c.slice(0, 300)).toContain('SD OK');
      expect(lines(c, 'README ')[0]).toBe('README Circuit Lab 3D microSD');
      expect(lines(c, 'LONG ')[0]).toBe('LONG rejected');
      expect(lines(c, 'SIZE ')[0]).toBe('SIZE 26');
      expect(lines(c, 'DATA ')[0]).toBe('DATA 0,0;1,1;2,4;3,9;4,16;');
      expect(lines(c, 'ENT ')).toEqual(['ENT README.TXT 24', 'ENT LOGS DIR']);
      expect(lines(c, 'EXISTS ')[0]).toBe('EXISTS 1');
      expect(lines(c, 'REMOVED ')[0]).toBe('REMOVED 1');
      expect(lines(c, 'DATA ')[1]).toBe('DATA 0,0;1,1;2,4;3,9;4,16;t0;t1;t2;');
      expect(first.wire!.SD1.files!.map((f) => f.path)).toEqual(['/LOGS', '/LOGS/DATA.CSV']);
      expect(first.wire!.SD1.s.initHz).toBeLessThanOrEqual(400e3);
      // รันใหม่ (เหมือนกด Run อีกครั้ง): README ถูกลบไปแล้ว ข้อมูลต่อท้ายจากรอบก่อน
      const again = runMcu(unoS7Rig(sdSrc, sdHex, { card: kind }), 'UNO1', 1.5);
      expect(lines(again.con, 'README ')).toEqual([]);
      expect(lines(again.con, 'SIZE ')[0]).toBe(`SIZE ${38 + 26}`);
    });
  }

  for (const [out, back] of [[1.5, 2.5], [1.6, 2.7], [1.7, 2.6]] as const) it(`Pico บันทึก log.csv (mount/umount ทุกรอบ) แล้วถอดบัตรที่ ${out} s เสียบกลับที่ ${back} s: บัฟเฟอร์ MISO ให้ 00h → mount ได้ OSError · เสียบกลับ → เริ่มบัตรและ mount ใหม่ เห็น log.csv เดิม · ทุกบรรทัดในไฟล์ตรงกับที่โค้ดรายงาน`, { timeout: 900000 }, () => {
    sdStoreClear();
    const { con, wire } = runMcu(picoS7Rig(PICO_S7_LOGGER), 'PICO1', 4, 0.1, (t) => { if (t === out) return { SD1: { inserted: false } }; if (t === back) return { SD1: { inserted: true } }; });
    const ms = lines(con, 'MOUNT ');
    expect(ms[0], con.slice(-400)).toBe("MOUNT ['README.TXT']");
    expect(lines(con, 'ERR ').length).toBeGreaterThanOrEqual(1);
    expect(ms[1]).toBe("MOUNT ['README.TXT', 'log.csv']");
    const ns = lines(con, 'N ').map((l) => Number(l.slice(2)));
    const log = wire!.SD1.files!.find((f) => f.path === '/log.csv')!.text!.trim().split('\n').map((l) => Number(l.split(',')[0]));
    // ทุกบรรทัดที่โค้ดรายงานว่าเขียนสำเร็จอยู่ในไฟล์ (ก่อนถอดและหลังเสียบ)
    expect(log).toEqual(ns.filter((n) => log.includes(n)));
    expect(log.length).toBeGreaterThan(5);
    expect(log[0]).toBe(0);
    expect(log.at(-1)).toBe(ns.at(-1));
  });

  it('Uno + SdFat 2.3.1 โดยตรง: sectorCount 15,523,840 · ชนิดบัตร 3 (SDHC) · FAT32 · ไฟล์ชื่อยาว "Long File Name.txt" · ls', { timeout: 900000 }, () => {
    const { con, wire } = runMcu(unoS7Rig(fatSrc, fatHex), 'UNO1', 1.2);
    expect(lines(con, 'SECT ')[0], con.slice(0, 300)).toBe('SECT 15523840');
    expect(lines(con, 'TYPE ')[0]).toBe('TYPE 3');
    expect(lines(con, 'FAT ')[0]).toBe('FAT 32');
    expect(con).toMatch(/24 README\.TXT/);
    expect(con).toMatch(/13 Long File Name\.txt/);
    expect(con).toContain('DONE');
    expect(wire!.SD1.files!.find((f) => f.path === '/Long File Name.txt')?.text).toBe('hello sdfat\r\n');
  });

  for (const mod of ['ldo', 'ldo-old'] as const) {
    it(`บัส SPI ร่วมกับ RC522 (ไลบรารี MFRC522 ต้นฉบับ) · โมดูล ${mod === 'ldo' ? '5 V ปกติ: RC522 อ่าน VersionReg 0x92 และบัตรได้' : 'รุ่นเก่า (บัฟเฟอร์ MISO เปิดตลอด): RC522 อ่านได้ 0x00 "Communication failure" + คำเตือนชี้สาเหตุ'}`, { timeout: 900000 }, () => {
      const b = unoS5Rig(rfSrc, rfHex, 'rfid');
      b.part('microsd', onBoard('j50'), 'SD1', { module: mod });
      b.wire(H('i50'), H('bn50'), 'sg').wire(H('bp51'), H('i51'), 'sv').wire(H('i52'), P('UNO1', 'D12'), 'smiso').wire(P('UNO1', 'D11'), H('i53'), 'smosi').wire(P('UNO1', 'D13'), H('i54'), 'ssck').wire(H('bp56'), H('i55'), 'scs');
      const { con, an } = runMcu(b, 'UNO1', 1.2);
      const sd = an.diagnostics.filter((d) => d.partId === 'SD1');
      if (mod === 'ldo') {
        expect(con).toContain('Firmware Version: 0x92 = v2.0');
        expect(con).toContain('UID 93 4A 1C 7E');
        expect(sd).toEqual([]);
      } else {
        expect(con).toContain('Firmware Version: 0x0 = (unknown)');
        expect(con).toContain('Communication failure');
        expect(sd.some((d) => d.severity === 'warn' && d.message.includes('RF1 ขา MISO'))).toBe(true);
      }
    });
  }
});
