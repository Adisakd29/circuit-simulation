// RC522 + บัตร UID 7 ไบต์ ด้วยไลบรารี MFRC522 ต้นฉบับ (SPI ฮาร์ดแวร์ SS D10, RST D9)
// อ่าน UID → ชนิดบัตร → อ่านหน้า 4 (MIFARE_Read = 16 ไบต์) → เพิ่มไบต์แรก → MIFARE_Ultralight_Write หน้า 4 → อ่านยืนยัน
// → เขียนหน้า 1 (UID — บัตรตอบ NAK) → ลอง PCD_Authenticate แบบ MIFARE Classic (บัตรชนิดนี้ไม่ตอบ) · รอบแรกพิมพ์ทั้งบัตรด้วย PICC_DumpToSerial · ทำ 3 รอบ
#include <SPI.h>
#include <MFRC522.h>
MFRC522 rfid(10, 9);
MFRC522::MIFARE_Key key;
byte n = 0;
void hex2(byte b) { if (b < 0x10) Serial.print('0'); Serial.print(b, HEX); }
void setup() {
  Serial.begin(115200);
  SPI.begin();
  rfid.PCD_Init();
  for (byte i = 0; i < 6; i++) key.keyByte[i] = 0xFF;
  Serial.println(F("READY"));
}
void loop() {
  // ปลุกด้วย WUPA (52h) — PICC_DumpToSerial/PICC_HaltA ทำให้บัตรอยู่ใน HALT ซึ่งไม่ตอบ REQA ของ PICC_IsNewCardPresent
  byte wq[2]; byte wl = sizeof(wq);
  if (n > 3 || rfid.PICC_WakeupA(wq, &wl) != MFRC522::STATUS_OK || !rfid.PICC_ReadCardSerial()) { delay(50); return; }
  if (n++ == 0) { rfid.PICC_DumpToSerial(&rfid.uid); return; }
  Serial.print(F("UID"));
  for (byte i = 0; i < rfid.uid.size; i++) { Serial.print(' '); hex2(rfid.uid.uidByte[i]); }
  Serial.print(F(" N ")); Serial.print(rfid.uid.size);
  Serial.print(F(" SAK ")); Serial.print(rfid.uid.sak, HEX);
  Serial.print(F(" TYPE ")); Serial.println(rfid.PICC_GetTypeName(rfid.PICC_GetType(rfid.uid.sak)));
  byte buf[18]; byte sz = sizeof(buf);
  MFRC522::StatusCode st = rfid.MIFARE_Read(4, buf, &sz);
  Serial.print(F("READ ")); Serial.print(rfid.GetStatusCodeName(st)); Serial.print(F(" P4 ")); Serial.println(buf[0]);
  buf[0]++;
  st = rfid.MIFARE_Ultralight_Write(4, buf, 4);
  Serial.print(F("WRITE ")); Serial.println(rfid.GetStatusCodeName(st));
  st = rfid.MIFARE_Ultralight_Write(1, buf, 4);
  Serial.print(F("WRITE1 ")); Serial.println(rfid.GetStatusCodeName(st));
  // หลัง NAK บัตรกลับ IDLE: เลือกใหม่ด้วย WUPA
  byte atqa[2]; byte al = 2;
  rfid.PICC_WakeupA(atqa, &al);
  rfid.PICC_Select(&rfid.uid, 0);
  sz = sizeof(buf);
  st = rfid.MIFARE_Read(4, buf, &sz);
  Serial.print(F("AGAIN ")); Serial.print(rfid.GetStatusCodeName(st)); Serial.print(F(" P4 ")); Serial.println(buf[0]);
  st = rfid.PCD_Authenticate(MFRC522::PICC_CMD_MF_AUTH_KEY_A, 4, &key, &rfid.uid);
  Serial.print(F("AUTH ")); Serial.println(rfid.GetStatusCodeName(st));
  rfid.PCD_StopCrypto1();
  rfid.PICC_HaltA();
}
