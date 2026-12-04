// microSD ผ่าน SD.h (API แบบไลบรารี SD ของ Arduino): อ่านไฟล์เริ่มต้น, ชื่อยาวถูกปฏิเสธ (8.3), mkdir, เขียน/ต่อท้าย, รายชื่อไฟล์, exists, remove
#include <SPI.h>
#include <SD.h>
void dump(const char* path) {
  File r = SD.open(path);
  Serial.print("SIZE ");
  Serial.println(r.size());
  Serial.print("DATA ");
  while (r.available()) { char c = r.read(); if (c == '\n') Serial.write(';'); else if (c != '\r') Serial.write(c); }
  Serial.println();
  r.close();
}
void setup() {
  Serial.begin(115200);
  if (!SD.begin(10)) { Serial.println("SD init failed"); while (1) {} }
  Serial.println("SD OK");
  File f = SD.open("readme.txt");
  if (f) { Serial.print("README "); while (f.available()) { char c = f.read(); if (c >= ' ') Serial.write(c); } Serial.println(); f.close(); }
  File bad = SD.open("temperature_log.txt", FILE_WRITE);
  Serial.print("LONG ");
  Serial.println(bad ? "opened" : "rejected");
  SD.mkdir("logs");
  File w = SD.open("logs/data.csv", FILE_WRITE);
  for (int i = 0; i < 5; i++) { w.print(i); w.print(','); w.println(i * i); }
  w.close();
  dump("logs/data.csv");
  File root = SD.open("/");
  while (true) {
    File e = root.openNextFile();
    if (!e) break;
    Serial.print("ENT ");
    Serial.print(e.name());
    if (e.isDirectory()) Serial.println(" DIR"); else { Serial.print(' '); Serial.println(e.size()); }
    e.close();
  }
  root.close();
  Serial.print("EXISTS ");
  Serial.println(SD.exists("LOGS/DATA.CSV") ? 1 : 0);
  SD.remove("README.TXT");
  Serial.print("REMOVED ");
  Serial.println(SD.exists("readme.txt") ? 0 : 1);
  Serial.println("DONE");
}
int n = 0;
void loop() {
  if (n < 3) {
    File f = SD.open("logs/data.csv", FILE_WRITE);
    if (f) { f.print("t"); f.println(n); f.close(); }
    n++;
    if (n == 3) dump("logs/data.csv");
  }
  delay(100);
}
