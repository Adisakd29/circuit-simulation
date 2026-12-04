// เซนเซอร์ I²C ชุด 2 บน Uno (ไฟ 3.3 V จากขา 3V3, A4 = SDA, A5 = SCL) — ใช้ Wire.h ตามคำสั่ง/รีจิสเตอร์ในเอกสารผู้ผลิต
#include <Wire.h>

uint8_t crc8(const uint8_t *b, int n) {
  uint8_t c = 0xFF;
  for (int i = 0; i < n; i++) { c ^= b[i]; for (int k = 0; k < 8; k++) c = (c & 0x80) ? (uint8_t)((c << 1) ^ 0x31) : (uint8_t)(c << 1); }
  return c;
}
void wr(uint8_t a, uint8_t r, uint8_t v) { Wire.beginTransmission(a); Wire.write(r); Wire.write(v); Wire.endTransmission(); }
int rd(uint8_t a, uint8_t r, uint8_t *buf, int n) {
  Wire.beginTransmission(a); Wire.write(r); Wire.endTransmission(false);
  int got = Wire.requestFrom(a, (uint8_t)n);
  for (int i = 0; i < got; i++) buf[i] = Wire.read();
  return got;
}
uint16_t T1; int16_t T2, T3; uint16_t P1; int16_t P2, P3, P4, P5, P6, P7, P8, P9;
uint8_t H1, H3; int16_t H2, H4, H5; int8_t H6;

void setup() {
  Serial.begin(115200);
  Wire.begin();
  delay(50);
  uint8_t c[24];
  rd(0x76, 0x88, c, 24);
  T1 = c[0] | c[1] << 8; T2 = c[2] | c[3] << 8; T3 = c[4] | c[5] << 8;
  P1 = c[6] | c[7] << 8; P2 = c[8] | c[9] << 8; P3 = c[10] | c[11] << 8; P4 = c[12] | c[13] << 8; P5 = c[14] | c[15] << 8;
  P6 = c[16] | c[17] << 8; P7 = c[18] | c[19] << 8; P8 = c[20] | c[21] << 8; P9 = c[22] | c[23] << 8;
  rd(0x76, 0xA1, &H1, 1);
  uint8_t e[7];
  rd(0x76, 0xE1, e, 7);
  H2 = e[0] | e[1] << 8; H3 = e[2];
  H4 = ((int16_t)(int8_t)e[3] << 4) | (e[4] & 0x0F);
  H5 = ((int16_t)(int8_t)e[5] << 4) | (e[4] >> 4);
  H6 = (int8_t)e[6];
  uint8_t id[4];
  rd(0x76, 0xD0, &id[0], 1); rd(0x53, 0x00, &id[1], 1); rd(0x0D, 0x0D, &id[2], 1); rd(0x29, 0x92, &id[3], 1);
  Serial.print("ID"); for (int i = 0; i < 4; i++) { Serial.print(' '); Serial.print(id[i], HEX); } Serial.println();
  wr(0x76, 0xF2, 0x01); wr(0x76, 0xF4, 0x27);
  wr(0x53, 0x31, 0x08); wr(0x53, 0x2D, 0x08);
  wr(0x0D, 0x0B, 0x01); wr(0x0D, 0x09, 0x0D);
  wr(0x29, 0x81, 0xC0); wr(0x29, 0x8F, 0x01); wr(0x29, 0x80, 0x03);
  Wire.requestFrom((uint8_t)0x38, (uint8_t)1);
  if (!(Wire.read() & 0x08)) { Wire.beginTransmission(0x38); Wire.write(0xBE); Wire.write(0x08); Wire.write(0x00); Wire.endTransmission(); delay(10); }
  // SHT31: อ่านก่อนวัดเสร็จ → ชิปไม่ตอบ (requestFrom ได้ 0 ไบต์)
  Wire.beginTransmission(0x44); Wire.write(0x24); Wire.write(0x00); Wire.endTransmission();
  Serial.print("EARLY "); Serial.println(Wire.requestFrom((uint8_t)0x44, (uint8_t)6));
  delay(20);
  while (Wire.available()) Wire.read();
  Wire.requestFrom((uint8_t)0x44, (uint8_t)6); while (Wire.available()) Wire.read();
  delay(200);
}

void loop() {
  Wire.beginTransmission(0x38); Wire.write(0xAC); Wire.write(0x33); Wire.write(0x00); Wire.endTransmission();
  Wire.beginTransmission(0x44); Wire.write(0x24); Wire.write(0x00); Wire.endTransmission();
  delay(80);
  uint8_t d[7];
  Wire.requestFrom((uint8_t)0x38, (uint8_t)7); for (int i = 0; i < 7; i++) d[i] = Wire.read();
  bool ok = !(d[0] & 0x80) && crc8(d, 6) == d[6];
  float ha = (((uint32_t)d[1] << 12) | ((uint32_t)d[2] << 4) | (d[3] >> 4)) * 100.0 / 1048576.0;
  float ta = ((((uint32_t)d[3] & 0x0F) << 16) | ((uint32_t)d[4] << 8) | d[5]) * 200.0 / 1048576.0 - 50;
  uint8_t s[6];
  Wire.requestFrom((uint8_t)0x44, (uint8_t)6); for (int i = 0; i < 6; i++) s[i] = Wire.read();
  bool ok2 = crc8(s, 2) == s[2] && crc8(s + 3, 2) == s[5];
  float ts = -45 + 175.0 * ((uint16_t)s[0] << 8 | s[1]) / 65535.0, hs = 100.0 * ((uint16_t)s[3] << 8 | s[4]) / 65535.0;
  uint8_t b[8];
  rd(0x76, 0xF7, b, 8);
  int32_t aP = ((int32_t)b[0] << 12) | ((int32_t)b[1] << 4) | (b[2] >> 4);
  int32_t aT = ((int32_t)b[3] << 12) | ((int32_t)b[4] << 4) | (b[5] >> 4);
  int32_t aH = ((int32_t)b[6] << 8) | b[7];
  // อุณหภูมิ/ความกดแบบจำนวนเต็ม (ดาต้าชีต 4.2.3) — float ของ AVR มี 24 บิต ไม่พอสำหรับสูตรความกดแบบทศนิยม
  int32_t x1 = ((((aT >> 3) - ((int32_t)T1 << 1))) * ((int32_t)T2)) >> 11;
  int32_t x2 = (((((aT >> 4) - ((int32_t)T1)) * ((aT >> 4) - ((int32_t)T1))) >> 12) * ((int32_t)T3)) >> 14;
  int32_t tf = x1 + x2;
  float tb = ((tf * 5 + 128) >> 8) / 100.0;
  int64_t q1 = (int64_t)tf - 128000, q2 = q1 * q1 * (int64_t)P6;
  q2 = q2 + ((q1 * (int64_t)P5) << 17); q2 = q2 + (((int64_t)P4) << 35);
  q1 = ((q1 * q1 * (int64_t)P3) >> 8) + ((q1 * (int64_t)P2) << 12);
  q1 = (((((int64_t)1) << 47) + q1)) * ((int64_t)P1) >> 33;
  int64_t pp = 1048576 - aP;
  pp = (((pp << 31) - q2) * 3125) / q1;
  q1 = (((int64_t)P9) * (pp >> 13) * (pp >> 13)) >> 25; q2 = (((int64_t)P8) * pp) >> 19;
  pp = ((pp + q1 + q2) >> 8) + (((int64_t)P7) << 4);
  float pb = (uint32_t)pp / 25600.0;
  int32_t v = tf - 76800;
  v = (((((aH << 14) - (((int32_t)H4) << 20) - (((int32_t)H5) * v)) + ((int32_t)16384)) >> 15) * (((((((v * ((int32_t)H6)) >> 10) * (((v * ((int32_t)H3)) >> 11) + ((int32_t)32768))) >> 10) + ((int32_t)2097152)) * ((int32_t)H2) + 8192) >> 14));
  v = v - (((((v >> 15) * (v >> 15)) >> 7) * ((int32_t)H1)) >> 4);
  v = v < 0 ? 0 : v; v = v > 419430400 ? 419430400 : v;
  float hb = (uint32_t)(v >> 12) / 1024.0;
  uint8_t a[6]; rd(0x53, 0x32, a, 6);
  int16_t ax = a[0] | a[1] << 8, ay = a[2] | a[3] << 8, az = a[4] | a[5] << 8;
  uint8_t m[6]; rd(0x0D, 0x00, m, 6);
  int16_t mx = m[0] | m[1] << 8, my = m[2] | m[3] << 8, mz = m[4] | m[5] << 8;
  float hd = atan2(-(float)my, (float)mx) * 180.0 / PI; if (hd < 0) hd += 360;
  uint8_t k[8]; rd(0x29, 0xB4, k, 8);
  uint16_t cc = k[0] | k[1] << 8, cr = k[2] | k[3] << 8, cg = k[4] | k[5] << 8, cb = k[6] | k[7] << 8;
  Serial.print("A "); Serial.print(ok); Serial.print(' '); Serial.print(ta); Serial.print(' '); Serial.print(ha);
  Serial.print(" S "); Serial.print(ok2); Serial.print(' '); Serial.print(ts); Serial.print(' '); Serial.print(hs);
  Serial.print(" B "); Serial.print(tb); Serial.print(' '); Serial.print(pb, 1); Serial.print(' '); Serial.print(hb);
  Serial.print(" X "); Serial.print(ax); Serial.print(' '); Serial.print(ay); Serial.print(' '); Serial.print(az);
  Serial.print(" Q "); Serial.print(mx); Serial.print(' '); Serial.print(my); Serial.print(' '); Serial.print(mz); Serial.print(' '); Serial.print(hd, 1);
  Serial.print(" C "); Serial.print(cc); Serial.print(' '); Serial.print(cr); Serial.print(' '); Serial.print(cg); Serial.print(' '); Serial.println(cb);
  delay(100);
}
