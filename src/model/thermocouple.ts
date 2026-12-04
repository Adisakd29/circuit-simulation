/**
 * เทอร์โมคัปเปิลชนิด K — ฟังก์ชันอ้างอิง ITS-90 ของ NIST (NIST SRD 60 / Monograph 175)
 *   E(t) [mV] = Σ cᵢ·tⁱ  (−270 ถึง 0 °C)
 *   E(t) [mV] = Σ cᵢ·tⁱ + a0·exp(a1·(t − a2)²)  (0 ถึง 1372 °C)
 * ใช้ทั้งฝั่งหัววัด (แรงเคลื่อนไฟฟ้า = E(ปลายร้อน) − E(ขั้วต่อ)) และฝั่ง MAX6675 (หาอุณหภูมิกลับจากแรงดัน + ชดเชยขั้วต่อ)
 */
const NEG = [0, 0.39450128025e-1, 0.236223735980e-4, -0.328589067840e-6, -0.499048287770e-8, -0.675090591730e-10, -0.574103274280e-12, -0.310888728940e-14, -0.104516093650e-16, -0.198892668780e-19, -0.163226974860e-22];
const POS = [-0.176004136860e-1, 0.389212049750e-1, 0.185587700320e-4, -0.994575928740e-7, 0.318409457190e-9, -0.560728448890e-12, 0.560750590590e-15, -0.320207200030e-18, 0.971511471520e-22, -0.121047212750e-25];
const A0 = 0.1185976, A1 = -0.1183432e-3, A2 = 126.9686;
export const TYPE_K_MIN = -270, TYPE_K_MAX = 1372;

/** แรงเคลื่อนไฟฟ้าของชนิด K เทียบขั้วต่อที่ 0 °C (mV) — อุณหภูมินอกช่วงถูกตัดที่ขอบ */
export function typeKEmf(t: number): number {
  const x = Math.max(TYPE_K_MIN, Math.min(TYPE_K_MAX, t));
  const c = x < 0 ? NEG : POS;
  let e = 0;
  for (let i = c.length - 1; i >= 0; i--) e = e * x + c[i];
  if (x >= 0) e += A0 * Math.exp(A1 * (x - A2) * (x - A2));
  return e;
}

/** อุณหภูมิจากแรงเคลื่อนไฟฟ้า (mV, เทียบ 0 °C) — แก้ E(t) = e ด้วยการแบ่งครึ่งช่วง (E เพิ่มขึ้นทางเดียวในช่วงที่กำหนด) */
export function typeKTemp(emf: number): number {
  let lo = TYPE_K_MIN, hi = TYPE_K_MAX;
  if (emf <= typeKEmf(lo)) return lo;
  if (emf >= typeKEmf(hi)) return hi;
  for (let k = 0; k < 60; k++) {
    const m = (lo + hi) / 2;
    if (typeKEmf(m) < emf) lo = m; else hi = m;
  }
  return (lo + hi) / 2;
}
