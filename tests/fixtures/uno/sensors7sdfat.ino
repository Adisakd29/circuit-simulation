// microSD ผ่าน SdFat 2.3.1 โดยตรง: ขนาดบัตร ชนิดบัตร ชนิด FAT · ไฟล์ชื่อยาว (LFN) · ls
#include <SdFat.h>
SdFat32 sd;
File32 f;
void setup() {
  Serial.begin(115200);
  if (!sd.begin(SdSpiConfig(10, DEDICATED_SPI, SD_SCK_MHZ(8)))) {
    Serial.print("ERR ");
    Serial.print(sd.sdErrorCode(), HEX);
    Serial.print(' ');
    Serial.println(sd.sdErrorData(), HEX);
    while (1) {}
  }
  Serial.print("SECT ");
  Serial.println(sd.card()->sectorCount());
  Serial.print("TYPE ");
  Serial.println(sd.card()->type());
  Serial.print("FAT ");
  Serial.println(sd.fatType());
  if (!f.open("Long File Name.txt", O_WRONLY | O_CREAT | O_TRUNC)) { Serial.println("OPEN FAIL"); while (1) {} }
  f.println("hello sdfat");
  f.close();
  sd.ls(&Serial, LS_SIZE);
  Serial.println("DONE");
}
void loop() {}
