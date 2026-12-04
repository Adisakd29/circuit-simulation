// เซนเซอร์ชุด 3 บน Uno: DS18B20 ×2 (D2, OneWire + DallasTemperature) · HX711 (DT D3, SCK D4) · ตัวรับ IR (D5, IRremote)
#include <OneWire.h>
#include <DallasTemperature.h>
#include <HX711.h>
#include <IRremote.hpp>

OneWire oneWire(2);
DallasTemperature sensors(&oneWire);
HX711 scale;
DeviceAddress addr[2];
uint8_t n = 0;
String codes = "";

void setup() {
  Serial.begin(115200);
  sensors.begin();
  n = sensors.getDeviceCount();
  Serial.print("ROMS ");
  Serial.print(n);
  for (uint8_t i = 0; i < n && i < 2; i++) {
    sensors.getAddress(addr[i], i);
    Serial.print(' ');
    for (uint8_t k = 0; k < 8; k++) { if (addr[i][k] < 16) Serial.print('0'); Serial.print(addr[i][k], HEX); }
  }
  Serial.print(" RES ");
  Serial.print(sensors.getResolution(addr[0]));
  Serial.print(" PAR ");
  Serial.println(sensors.isParasitePowerMode() ? 1 : 0);
  scale.begin(3, 4);
  IrReceiver.begin(5);
}

void loop() {
  sensors.requestTemperatures();
  Serial.print("T ");
  Serial.print(sensors.getTempC(addr[0]), 4);
  Serial.print(' ');
  Serial.print(sensors.getTempC(addr[1]), 4);
  Serial.print(" W ");
  Serial.print(scale.read());
  while (IrReceiver.decode()) {
    if (codes.length()) codes += ',';
    if (IrReceiver.decodedIRData.flags & IRDATA_FLAGS_IS_REPEAT) codes += 'R';
    else {
      char b[12];
      sprintf(b, "%02X:%02X:%d", IrReceiver.decodedIRData.address, IrReceiver.decodedIRData.command, (IrReceiver.decodedIRData.flags & IRDATA_FLAGS_PARITY_FAILED) ? 0 : 1);
      codes += b;
    }
    IrReceiver.resume();
  }
  Serial.print(" IR ");
  Serial.println(codes.length() ? codes : String("-"));
}
