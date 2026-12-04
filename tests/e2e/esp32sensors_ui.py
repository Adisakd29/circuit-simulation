"""E2E ESP32-DevKitC V4 (QEMU บนเซิร์ฟเวอร์) + เซนเซอร์ (รอบ 96) — เดสก์ท็อป 1440×900 และมือถือ 390×844 + touch · ต้องรันเซิร์ฟเวอร์ API ที่ตั้งค่า ESP32_* แล้ว
1) เปิดไฟล์ ESP32 + เซนเซอร์ I²C ชุด 2 (AHT20 SHT31 BME280 ADXL345 QMC5883L TCS34725 บน IO21/IO22) → Run → scan พบ 6 ที่อยู่ · ทุกบรรทัด AHT20 สถานะพร้อม/CRC ถูก
   · ปรับอุณหภูมิ AHT20 ในแผงระหว่างจำลอง → ค่าที่ ESP32 อ่านเปลี่ยนตาม · ไม่มีคำเตือน "ขาเข้าลอย" ของขาที่ไม่ได้ใช้
2) เปิดไฟล์ ESP32 + VL6180X → Run → คาบอินเทอร์รัปต์ GPIO1 = 100 ms · ระยะ 50 mm · แผงผลของ VL6180X แสดงระยะ · ไม่มี JavaScript error
ใช้: python3 tests/e2e/esp32sensors_ui.py <out-dir> [url] [desktop,mobile]
"""
import os, sys, time
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from i2c_common import close_drawers, props

OUT = sys.argv[1]
URL = sys.argv[2] if len(sys.argv) > 2 else 'http://localhost:4173/'
MODES = (sys.argv[3] if len(sys.argv) > 3 else 'desktop,mobile').split(',')
FIXD = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures')
os.makedirs(OUT, exist_ok=True)
results = []
def check(name, ok, detail=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f' — {detail}' if detail else ''), flush=True)

def fresh(page):
    page.goto(URL)
    page.wait_for_function('window.circuitLab !== undefined', timeout=30000)
    page.evaluate('localStorage.clear()'); page.reload()
    page.wait_for_function('window.circuitLab !== undefined', timeout=30000)
    time.sleep(0.6)
    if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')

def con(page): return page.evaluate("circuitLab.picoConsole || ''")
def lines(c, p): return [l.strip().removeprefix('>>> ') for l in c.split('\n') if l.strip().removeprefix('>>> ').startswith(p)]
def fld(l, k, n=1):
    t = l.split(); i = t.index(k); return [float(x) for x in t[i + 1:i + 1 + n]]

def run(mobile):
    tag = 'mobile' if mobile else 'desktop'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = browser.new_context(viewport={'width': 390, 'height': 844} if mobile else {'width': 1440, 'height': 900}, has_touch=mobile, is_mobile=mobile, device_scale_factor=1)
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)

        # 1) ชุด 2
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'esp32i2c-s2.json')); time.sleep(1.0)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        page.click('#btn-run')
        try: page.wait_for_function("((circuitLab.picoConsole || '').match(/\\nA \\d/g) || []).length >= 3", timeout=180000, polling=500)
        except Exception: pass
        c = con(page)
        a = lines(c, 'A ')
        ok = 'SCAN 0xd 0x29 0x38 0x44 0x53 0x76' in c and len(a) >= 3 and all(fld(l, 'A')[0] == 1 and fld(l, 'S')[0] == 1 for l in a) and abs(fld(a[-1], 'A', 2)[1] - 30) < 0.02
        check(f'{tag}: Run (QEMU บนเซิร์ฟเวอร์) → scan พบ 6 ที่อยู่ · ทุกบรรทัด AHT20/SHT31 สถานะพร้อม + CRC ถูก · AHT20 30.00 °C', ok, c[-260:].replace('\n', ' '))
        n0 = len(a)
        page.evaluate("""() => { const a = circuitLab; const d = structuredClone(a.doc); d.parts.find(p => p.id === 'AHT1').params.temperature = 18.5; a.apply({ ok: true, doc: d, warnings: [] }, 'AHT1 18.5'); }""")
        try: page.wait_for_function(f"((circuitLab.picoConsole || '').match(/\\nA 1 18\\.50/g) || []).length >= 2", timeout=120000, polling=500)
        except Exception: pass
        a2 = lines(con(page), 'A ')[n0:]
        check(f'{tag}: ปรับอุณหภูมิ AHT20 เป็น 18.5 °C ระหว่างจำลอง → ESP32 อ่านได้ 18.50 · สถานะ/CRC ถูกทุกบรรทัด', len(a2) >= 2 and abs(fld(a2[-1], 'A', 2)[1] - 18.5) < 0.02 and all(fld(l, 'A')[0] == 1 for l in a2[1:]), ' | '.join(a2[-3:])[:300])
        dg = page.evaluate("(circuitLab.freshSim ? circuitLab.freshSim.analysis.diagnostics : []).filter(d => d.severity !== 'info').map(d => d.message.slice(0, 90))")
        check(f'{tag}: ไม่มีคำเตือน (เดิมเตือนว่าขาที่ไม่ได้ใช้ของ ESP32 "ลอย")', not dg, str(dg[:2]))
        page.screenshot(path=f'{OUT}/{tag}-esp32sensors-1-i2c.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(1.5)

        # 2) VL6180X
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'esp32i2c-tof.json')); time.sleep(1.0)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        page.click('#btn-run')
        try: page.wait_for_function("((circuitLab.picoConsole || '').match(/\\nR 50 /g) || []).length >= 2", timeout=180000, polling=500)
        except Exception: pass
        c = con(page)
        r = lines(c, 'R ')
        check(f'{tag}: VL6180X บน ESP32: ID 0xb4 · คาบอินเทอร์รัปต์ GPIO1 100 ms (C 50 P 100 100) · ระยะ 50 mm สถานะ 0', 'ID 0xb4 F 1' in c and 'C 50 P 100 100' in c and len(r) >= 1 and r[-1].startswith('R 50 S 0'), c[-220:].replace('\n', ' '))
        props(page, mobile, 'TOF1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: แผงผล VL6180X แสดงระยะ 50 mm', '50 mm' in rd, rd[:300].replace('\n', ' | '))
        page.screenshot(path=f'{OUT}/{tag}-esp32sensors-2-tof.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(1.5)
        check(f'{tag}: ไม่มี JavaScript error', not errors, str(errors[:3]))
        browser.close()

for m in MODES: run(m == 'mobile')
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
