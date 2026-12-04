// เซนเซอร์ชุด 5: RC522 ด้วยไลบรารี MFRC522 ต้นฉบับ (SPI ฮาร์ดแวร์ SS D10, RST D9)
// อ่าน UID → ยืนยันคีย์ A ค่าโรงงาน เซกเตอร์ 1 → อ่านบล็อก 4 → เพิ่มไบต์แรก → เขียนกลับ → ลองคีย์ B (ค่าโรงงานอ่านคีย์ B ได้ จึงใช้ยืนยันไม่ได้)
#include <SPI.h>
#include <MFRC522.h>
MFRC522 rfid(10, 9);
MFRC522::MIFARE_Key key;
void setup() {
  Serial.begin(115200);
  SPI.begin();
  rfid.PCD_Init();
  rfid.PCD_DumpVersionToSerial();
  for (byte i = 0; i < 6; i++) key.keyByte[i] = 0xFF;
  Serial.println(F("READY"));
}
void loop() {
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) { delay(50); return; }
  Serial.print(F("UID"));
  for (byte i = 0; i < rfid.uid.size; i++) { Serial.print(' '); if (rfid.uid.uidByte[i] < 0x10) Serial.print('0'); Serial.print(rfid.uid.uidByte[i], HEX); }
  Serial.print(F(" SAK ")); Serial.print(rfid.uid.sak, HEX);
  Serial.print(F(" TYPE ")); Serial.println(rfid.PICC_GetTypeName(rfid.PICC_GetType(rfid.uid.sak)));
  MFRC522::StatusCode st = rfid.PCD_Authenticate(MFRC522::PICC_CMD_MF_AUTH_KEY_A, 7, &key, &rfid.uid);
  Serial.print(F("AUTHA ")); Serial.println(rfid.GetStatusCodeName(st));
  if (st == MFRC522::STATUS_OK) {
    byte buf[18]; byte n = sizeof(buf);
    st = rfid.MIFARE_Read(4, buf, &n);
    Serial.print(F("READ ")); Serial.print(rfid.GetStatusCodeName(st)); Serial.print(F(" B0 ")); Serial.println(buf[0]);
    buf[0]++;
    st = rfid.MIFARE_Write(4, buf, 16);
    Serial.print(F("WRITE ")); Serial.println(rfid.GetStatusCodeName(st));
    n = sizeof(buf);
    st = rfid.MIFARE_Read(7, buf, &n);
    Serial.print(F("TRAILER"));
    for (byte i = 0; i < 16; i++) { Serial.print(' '); if (buf[i] < 0x10) Serial.print('0'); Serial.print(buf[i], HEX); }
    Serial.println();
    st = rfid.PCD_Authenticate(MFRC522::PICC_CMD_MF_AUTH_KEY_B, 7, &key, &rfid.uid);
    Serial.print(F("AUTHB ")); Serial.println(rfid.GetStatusCodeName(st));
  }
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
}
