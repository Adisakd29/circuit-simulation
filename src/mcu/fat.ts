/**
 * ระบบไฟล์ FAT16/FAT32 บนบัตร SD ที่จำลอง (รอบ 93) — ตามเอกสาร Microsoft "FAT: General Overview of On-Disk Format" (fatgen103)
 * และ SD Association "SD Specifications Part 2: File System Specification" (ตารางพาร์ทิชันเริ่มที่ขอบหน่วยลบ)
 *
 * - formatCard: เขียน MBR (พาร์ทิชันเดียว) + บูตเซกเตอร์ + FAT สองชุด + ไดเรกทอรีราก (+ FSInfo/บูตสำรองสำหรับ FAT32)
 *   แล้ววางไฟล์เริ่มต้น (ชื่อ 8.3) เรียงคลัสเตอร์ต่อกัน · ใช้ตรวจกับ fsck.fat / mtools ในเทสต์ (เครื่องมืออิสระ)
 * - readVolume / listFiles / readFile: อ่านกลับทั้งชื่อ 8.3 (รวมแฟล็กตัวพิมพ์เล็กใน NTRes ที่ Windows/FatFs ใช้) และชื่อยาว (LFN)
 *   — ใช้แสดงไฟล์ที่โปรแกรมของผู้เรียนเขียนลงบัตรในแผงผล
 */

export const SECTOR = 512;

export interface BlockDev {
  sectors: number;
  /** อ่านเซกเตอร์ (ยังไม่เคยเขียน = ศูนย์ทั้งหมด) — คืนสำเนา */
  read(lba: number): Uint8Array;
  write(lba: number, data: Uint8Array): void;
}

export interface FatFileInit { name: string; data: Uint8Array }
export interface FatEntry { path: string; size: number; dir: boolean; cluster: number }
export interface FatVolume { type: 'FAT16' | 'FAT32'; start: number; bps: number; spc: number; reserved: number; nfats: number; fatSz: number; rootEnt: number; rootClus: number; totSec: number; clusters: number; label: string; firstData: number; rootSec: number }

const le16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const le32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const put16 = (b: Uint8Array, o: number, v: number) => { b[o] = v & 0xff; b[o + 1] = (v >> 8) & 0xff; };
const put32 = (b: Uint8Array, o: number, v: number) => { b[o] = v & 0xff; b[o + 1] = (v >>> 8) & 0xff; b[o + 2] = (v >>> 16) & 0xff; b[o + 3] = (v >>> 24) & 0xff; };
const ascii = (b: Uint8Array, o: number, s: string, n: number) => { for (let i = 0; i < n; i++) b[o + i] = i < s.length ? s.charCodeAt(i) : 0x20; };

/** ชื่อไฟล์แบบ 8.3 ที่ถูกต้อง (ตัวใหญ่ ตัวเลข และอักขระที่ FAT อนุญาต) */
export function valid83(name: string): boolean {
  return /^[A-Z0-9_$%'\-@~`!(){}^#&]{1,8}(\.[A-Z0-9_$%'\-@~`!(){}^#&]{1,3})?$/.test(name);
}
function name83(name: string): string {
  const [b, e = ''] = name.split('.');
  return (b.padEnd(8, ' ') + e.padEnd(3, ' ')).slice(0, 11);
}

/** วันเวลา FAT: 2026-01-01 12:00:00 (ค่าคงที่ — ตัวจำลองไม่มีนาฬิกาจริง) */
const FAT_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1, FAT_TIME = 12 << 11;

/**
 * ฟอร์แมตบัตร: SDHC (≥ 4 GB) = FAT32 คลัสเตอร์ 32 KB · SDSC (≤ 2 GB) = FAT16 คลัสเตอร์ 16 KB
 * พาร์ทิชันเริ่มเซกเตอร์ 8192 (ขอบ 4 MB — แนวทางการจัดแนวของ SD Association สำหรับบัตรความจุนี้ โดยประมาณ)
 */
export function formatCard(dev: BlockDev, fat32: boolean, files: FatFileInit[] = [], label = 'SDCARD'): FatVolume {
  const start = 8192, tot = dev.sectors - start;
  const spc = fat32 ? 64 : 32, nfats = 2, rootEnt = fat32 ? 0 : 512;
  let reserved = fat32 ? 32 : 1;
  const rootSecs = (rootEnt * 32) / SECTOR;
  let fatSz = 1;
  for (let k = 0; k < 8; k++) {
    const clusters = Math.floor((tot - reserved - nfats * fatSz - rootSecs) / spc);
    fatSz = Math.ceil(((clusters + 2) * (fat32 ? 4 : 2)) / SECTOR);
  }
  if (fat32) {
    // จัดให้พื้นที่ข้อมูลเริ่มที่ขอบคลัสเตอร์ (เทียบกับต้นพาร์ทิชัน) — FAT สองชุด + ส่วนสงวนลงตัวกับ spc
    const used = reserved + nfats * fatSz;
    reserved += (spc - (used % spc)) % spc;
  }
  const firstData = reserved + nfats * fatSz + rootSecs;
  const clusters = Math.floor((tot - firstData) / spc);
  // MBR
  const mbr = new Uint8Array(SECTOR);
  const pe = 446;
  mbr[pe] = 0x00; mbr[pe + 1] = 0xfe; mbr[pe + 2] = 0xff; mbr[pe + 3] = 0xff; // CHS ไม่ใช้ (LBA)
  mbr[pe + 4] = fat32 ? 0x0c : 0x06;
  mbr[pe + 5] = 0xfe; mbr[pe + 6] = 0xff; mbr[pe + 7] = 0xff;
  put32(mbr, pe + 8, start); put32(mbr, pe + 12, tot);
  mbr[510] = 0x55; mbr[511] = 0xaa;
  dev.write(0, mbr);
  // บูตเซกเตอร์ (BPB)
  const bs = new Uint8Array(SECTOR);
  bs[0] = 0xeb; bs[1] = fat32 ? 0x58 : 0x3c; bs[2] = 0x90;
  ascii(bs, 3, 'CLAB3D  ', 8);
  put16(bs, 11, SECTOR); bs[13] = spc; put16(bs, 14, reserved); bs[16] = nfats;
  put16(bs, 17, rootEnt); put16(bs, 19, tot < 0x10000 ? tot : 0); bs[21] = 0xf8;
  put16(bs, 22, fat32 ? 0 : fatSz); put16(bs, 24, 63); put16(bs, 26, 255); put32(bs, 28, start); put32(bs, 32, tot >= 0x10000 ? tot : 0);
  const serial = 0x3d0c1ab0;
  if (fat32) {
    put32(bs, 36, fatSz); put16(bs, 40, 0); put16(bs, 42, 0); put32(bs, 44, 2); put16(bs, 48, 1); put16(bs, 50, 6);
    bs[64] = 0x80; bs[66] = 0x29; put32(bs, 67, serial); ascii(bs, 71, label, 11); ascii(bs, 82, 'FAT32   ', 8);
  } else {
    bs[36] = 0x80; bs[38] = 0x29; put32(bs, 39, serial); ascii(bs, 43, label, 11); ascii(bs, 54, 'FAT16   ', 8);
  }
  bs[510] = 0x55; bs[511] = 0xaa;
  dev.write(start, bs);
  // ล้างส่วนสงวน + FAT + รากเดิม (บัตรที่ฟอร์แมตซ้ำ)
  for (let s = 1; s < firstData + (fat32 ? spc : 0); s++) dev.write(start + s, new Uint8Array(SECTOR));
  // วางไฟล์: คลัสเตอร์ต่อกันตั้งแต่ 3 (FAT32: 2 = ราก) หรือ 2 (FAT16)
  const fat = new Map<number, number>(); // คลัสเตอร์ → ค่าถัดไป
  const eoc = fat32 ? 0x0fffffff : 0xffff;
  let next = fat32 ? 3 : 2;
  if (fat32) fat.set(2, eoc);
  const dirEnts: Uint8Array[] = [];
  const vol = new Uint8Array(32); ascii(vol, 0, label, 11); vol[11] = 0x08; put16(vol, 22, FAT_TIME); put16(vol, 24, FAT_DATE); dirEnts.push(vol);
  const bytesPerClus = spc * SECTOR;
  for (const f of files) {
    if (!valid83(f.name)) throw new Error(`ชื่อไฟล์ ${f.name} ไม่ใช่แบบ 8.3`);
    const n = Math.ceil(f.data.length / bytesPerClus);
    const first = n ? next : 0;
    for (let i = 0; i < n; i++) {
      const c = next++;
      fat.set(c, i === n - 1 ? eoc : c + 1);
      for (let s = 0; s < spc; s++) {
        const off = i * bytesPerClus + s * SECTOR;
        if (off >= f.data.length) break;
        const sec = new Uint8Array(SECTOR); sec.set(f.data.subarray(off, Math.min(f.data.length, off + SECTOR)));
        dev.write(start + firstData + (c - 2) * spc + s, sec);
      }
    }
    const e = new Uint8Array(32); ascii(e, 0, name83(f.name), 11); e[11] = 0x20;
    put16(e, 14, FAT_TIME); put16(e, 16, FAT_DATE); put16(e, 18, FAT_DATE); put16(e, 22, FAT_TIME); put16(e, 24, FAT_DATE);
    put16(e, 20, first >>> 16); put16(e, 26, first & 0xffff); put32(e, 28, f.data.length);
    dirEnts.push(e);
  }
  // ตาราง FAT (ทั้งสองชุด)
  const fatSecs = new Map<number, Uint8Array>();
  const setFat = (c: number, v: number) => {
    const off = c * (fat32 ? 4 : 2), s = Math.floor(off / SECTOR);
    let sec = fatSecs.get(s); if (!sec) { sec = new Uint8Array(SECTOR); fatSecs.set(s, sec); }
    if (fat32) put32(sec, off % SECTOR, v); else put16(sec, off % SECTOR, v);
  };
  setFat(0, fat32 ? 0x0ffffff8 : 0xfff8); setFat(1, fat32 ? 0x0fffffff : 0xffff);
  for (const [c, v] of fat) setFat(c, v);
  for (let k = 0; k < nfats; k++) for (const [s, sec] of fatSecs) dev.write(start + reserved + k * fatSz + s, sec);
  // ไดเรกทอรีราก
  const rootSec = fat32 ? firstData : reserved + nfats * fatSz;
  for (let i = 0; i < Math.ceil(dirEnts.length / 16); i++) {
    const sec = new Uint8Array(SECTOR);
    for (let j = 0; j < 16 && i * 16 + j < dirEnts.length; j++) sec.set(dirEnts[i * 16 + j], j * 32);
    dev.write(start + rootSec + i, sec);
  }
  if (fat32) {
    // FSInfo (เซกเตอร์ 1) + บูตสำรอง (6) + FSInfo สำรอง (7)
    const fi = new Uint8Array(SECTOR);
    put32(fi, 0, 0x41615252); put32(fi, 484, 0x61417272); put32(fi, 488, clusters - (next - 2)); put32(fi, 492, next); put32(fi, 508, 0xaa550000);
    dev.write(start + 1, fi); dev.write(start + 6, bs); dev.write(start + 7, fi);
  }
  return { type: fat32 ? 'FAT32' : 'FAT16', start, bps: SECTOR, spc, reserved, nfats, fatSz, rootEnt, rootClus: fat32 ? 2 : 0, totSec: tot, clusters, label, firstData, rootSec };
}

/** อ่านพาร์ทิชันแรก (หรือบัตรที่ไม่มี MBR — บูตเซกเตอร์อยู่ที่ 0) */
export function readVolume(dev: BlockDev): FatVolume | null {
  const s0 = dev.read(0);
  if (s0[510] !== 0x55 || s0[511] !== 0xaa) return null;
  const isBpb = (b: Uint8Array) => (b[0] === 0xeb || b[0] === 0xe9) && le16(b, 11) === SECTOR && b[13] > 0 && (b[13] & (b[13] - 1)) === 0 && b[16] > 0;
  let start = 0, bs = s0;
  if (!isBpb(s0)) {
    start = le32(s0, 446 + 8);
    if (!start || start >= dev.sectors) return null;
    bs = dev.read(start);
    if (!isBpb(bs) || bs[510] !== 0x55 || bs[511] !== 0xaa) return null;
  }
  const spc = bs[13], reserved = le16(bs, 14), nfats = bs[16], rootEnt = le16(bs, 17);
  const totSec = le16(bs, 19) || le32(bs, 32);
  const fatSz = le16(bs, 22) || le32(bs, 36);
  const rootSecs = Math.ceil((rootEnt * 32) / SECTOR);
  const firstData = reserved + nfats * fatSz + rootSecs;
  const clusters = Math.floor((totSec - firstData) / spc);
  if (clusters < 4085) return null; // FAT12 — ไม่รองรับในตัวอ่านนี้
  const fat32 = clusters >= 65525;
  const label = String.fromCharCode(...(fat32 ? bs.subarray(71, 82) : bs.subarray(43, 54))).trim();
  return { type: fat32 ? 'FAT32' : 'FAT16', start, bps: SECTOR, spc, reserved, nfats, fatSz, rootEnt, rootClus: fat32 ? le32(bs, 44) : 0, totSec, clusters, label, firstData, rootSec: reserved + nfats * fatSz };
}

function fatNext(dev: BlockDev, v: FatVolume, c: number): number {
  const off = c * (v.type === 'FAT32' ? 4 : 2);
  const sec = dev.read(v.start + v.reserved + Math.floor(off / SECTOR));
  return v.type === 'FAT32' ? le32(sec, off % SECTOR) & 0x0fffffff : le16(sec, off % SECTOR);
}
const isEoc = (v: FatVolume, x: number) => (v.type === 'FAT32' ? x >= 0x0ffffff8 : x >= 0xfff8) || x < 2;

/** เซกเตอร์ของไดเรกทอรี (FAT16 ราก = พื้นที่คงที่, อื่น ๆ = ตามสายคลัสเตอร์) */
function dirSectors(dev: BlockDev, v: FatVolume, cluster: number, limit = 4096): number[] {
  const out: number[] = [];
  if (cluster === 0 && v.type === 'FAT16') {
    for (let i = 0; i < Math.ceil((v.rootEnt * 32) / SECTOR); i++) out.push(v.start + v.rootSec + i);
    return out;
  }
  let c = cluster || v.rootClus;
  const seen = new Set<number>();
  while (!isEoc(v, c) && c < v.clusters + 2 && !seen.has(c) && out.length < limit) {
    seen.add(c);
    for (let s = 0; s < v.spc; s++) out.push(v.start + v.firstData + (c - 2) * v.spc + s);
    c = fatNext(dev, v, c);
  }
  return out;
}

interface RawEnt { name: string; attr: number; cluster: number; size: number }
function readDir(dev: BlockDev, v: FatVolume, cluster: number): RawEnt[] {
  const out: RawEnt[] = [];
  let lfn: string[] = [];
  for (const s of dirSectors(dev, v, cluster)) {
    const b = dev.read(s);
    for (let o = 0; o < SECTOR; o += 32) {
      const f = b[o];
      if (f === 0x00) return out;
      if (f === 0xe5) { lfn = []; continue; }
      const attr = b[o + 11];
      if (attr === 0x0f) {
        // ชื่อยาว: 13 อักขระ UTF-16 ต่อรายการ เรียงย้อนกลับ (ลำดับในบิต 0–5)
        const seq = f & 0x1f, chars: number[] = [];
        for (const p of [1, 3, 5, 7, 9, 14, 16, 18, 20, 22, 24, 28, 30]) chars.push(le16(b, o + p));
        const part = String.fromCharCode(...chars.filter((x) => x !== 0 && x !== 0xffff));
        if (f & 0x40) lfn = [];
        lfn[seq - 1] = part;
        continue;
      }
      if (attr & 0x08) { lfn = []; continue; } // ป้ายชื่อบัตร
      const raw = String.fromCharCode(...b.subarray(o, o + 11));
      let base = raw.slice(0, 8).trimEnd(), ext = raw.slice(8).trimEnd();
      if (f === 0x05) base = 'å' + base.slice(1);
      const nt = b[o + 12];
      if (nt & 0x08) base = base.toLowerCase();
      if (nt & 0x10) ext = ext.toLowerCase();
      const short = ext ? `${base}.${ext}` : base;
      const name = lfn.length ? lfn.join('') : short;
      lfn = [];
      if (short === '.' || short === '..') continue;
      out.push({ name, attr, cluster: (le16(b, o + 20) << 16 | le16(b, o + 26)) >>> 0, size: le32(b, o + 28) });
    }
  }
  return out;
}

/** รายการไฟล์ทั้งหมด (ลึกไม่เกิน 4 ชั้น ไม่เกิน max รายการ) */
export function listFiles(dev: BlockDev, v: FatVolume, max = 64): FatEntry[] {
  const out: FatEntry[] = [];
  const walk = (cl: number, pre: string, depth: number) => {
    for (const e of readDir(dev, v, cl)) {
      if (out.length >= max) return;
      const dir = (e.attr & 0x10) !== 0;
      out.push({ path: pre + e.name, size: dir ? 0 : e.size, dir, cluster: e.cluster });
      if (dir && depth < 4 && e.cluster) walk(e.cluster, `${pre}${e.name}/`, depth + 1);
    }
  };
  walk(0, '/', 0);
  return out;
}

/** อ่านเนื้อไฟล์ (สูงสุด max ไบต์) */
export function readFile(dev: BlockDev, v: FatVolume, e: FatEntry, max = Infinity): Uint8Array {
  const n = Math.min(e.size, max);
  const out = new Uint8Array(n);
  let c = e.cluster, pos = 0;
  const seen = new Set<number>();
  while (pos < n && !isEoc(v, c) && !seen.has(c)) {
    seen.add(c);
    for (let s = 0; s < v.spc && pos < n; s++) {
      const sec = dev.read(v.start + v.firstData + (c - 2) * v.spc + s);
      out.set(sec.subarray(0, Math.min(SECTOR, n - pos)), pos);
      pos += SECTOR;
    }
    c = fatNext(dev, v, c);
  }
  return out;
}
