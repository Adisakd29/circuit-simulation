/**
 * ชนิดขั้นต่ำของ API Node ที่ tests/sensors7.test.ts ใช้ (เรียก fsck.fat / mtools ตรวจอิมเมจบัตร SD)
 * — โปรเจกต์ไม่ติดตั้ง @types/node; ประกาศเฉพาะฟังก์ชันที่ใช้จริง
 */
declare module 'node:child_process' {
  export function execFileSync(file: string, args?: readonly string[], options?: { encoding?: 'utf8'; stdio?: 'ignore' | 'pipe'; env?: Record<string, string | undefined> }): string;
}
declare module 'node:fs' {
  export function closeSync(fd: number): void;
  export function ftruncateSync(fd: number, len: number): void;
  export function mkdtempSync(prefix: string): string;
  export function openSync(path: string, flags: string): number;
  export function readFileSync(path: string): Uint8Array & { buffer: ArrayBuffer; byteOffset: number; length: number };
  export function writeFileSync(path: string, data: string | Uint8Array): void;
  export function writeSync(fd: number, buffer: Uint8Array, offset: number, length: number, position: number): number;
}
declare module 'node:os' { export function tmpdir(): string }
declare module 'node:path' { const path: { join(...p: string[]): string }; export default path }
declare const process: { env: Record<string, string | undefined> };
