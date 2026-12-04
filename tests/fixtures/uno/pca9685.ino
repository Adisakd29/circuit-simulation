// รอบ 100: PCA9685 + Adafruit PWM Servo Driver Library 3.0.3 ต้นฉบับ (BSD) บน Uno
// SDA A4 · SCL A5 · VCC 5V · PWM2 → D7 (วัดพัลส์) · D8 → OE
// ช่อง 0: เซอร์โว (ไฟจากอะแดปเตอร์ 5 V ที่ขั้วสกรู) · ช่อง 1: LED (220 Ω บนโมดูล)
#include <Adafruit_PWMServoDriver.h>
Adafruit_PWMServoDriver pwm = Adafruit_PWMServoDriver(0x40);
void setup() {
  Serial.begin(115200);
  pinMode(7, INPUT);
  pinMode(8, OUTPUT); digitalWrite(8, LOW);
  pwm.begin();
  pwm.setOscillatorFrequency(25000000);
  pwm.setPWMFreq(50);
  delay(10);
  Serial.print("PRE "); Serial.println(pwm.readPrescale());
  pwm.writeMicroseconds(0, 1000);
  pwm.setPWM(1, 0, 1024);
  pwm.setPWM(2, 0, 307);
  Serial.print("GET "); Serial.print(pwm.getPWM(2)); Serial.print(' '); Serial.println(pwm.getPWM(2, true));
  delay(30);
  Serial.print("PW2 "); Serial.println(pulseIn(7, HIGH, 50000));
  digitalWrite(8, HIGH);
  delay(25);
  Serial.print("OE "); Serial.print(digitalRead(7)); Serial.print(' '); Serial.println(pulseIn(7, HIGH, 50000));
  digitalWrite(8, LOW);
  pwm.setPin(2, 4095);
  delay(25);
  Serial.print("ON "); Serial.println(digitalRead(7));
  pwm.setPin(2, 2048);
  delay(25);
  Serial.print("HALF "); Serial.println(pulseIn(7, HIGH, 50000));
}
unsigned long t0 = 0;
bool second = false;
void loop() {
  if (!second && millis() > 1500) { pwm.writeMicroseconds(0, 2000); second = true; Serial.println("S2000"); }
  delay(200);
  Serial.println("T");
}
