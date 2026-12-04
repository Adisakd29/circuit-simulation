"""E2E เซนเซอร์ I²C ชุด 2 (รอบ 88) — เดสก์ท็อป 1440×900 และมือถือ 390×844 + touch
1) คลังอุปกรณ์: ค้นหาแต่ละชนิด (6 ชนิด) → แตะรู → เสียบได้ · ปลายขาในโมเดลตรงข้อมูลขา
2) เปิดไฟล์ตั้งต้น (Pico + AHT20 SHT31 BME280 ADXL345 QMC5883L TCS34725 บน I2C0 + โค้ด MicroPython) → Run → scan พบ 6 ที่อยู่ · ค่าเริ่มต้นตรงค่าที่ตั้ง
3) ปรับในแผงคุณสมบัติ (อุณหภูมิ ความชื้น ความกด ท่าทาง ทิศ สีวัตถุ) → ค่าที่โค้ดคำนวณเปลี่ยนตาม · แถวค่าจากการจำลองแสดงที่อยู่ · LED บนโมดูลสีติด · กล่องบันทึกบัส I²C แสดง
4) ไม่มี JavaScript error
ใช้: python3 tests/e2e/sensors2_ui.py <out-dir> [url] [desktop,mobile]
"""
import os, re, sys, time
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from i2c_common import SCREEN_OF, close_drawers, focus, props

OUT = sys.argv[1]
URL = sys.argv[2] if len(sys.argv) > 2 else 'http://localhost:4173/'
MODES = (sys.argv[3] if len(sys.argv) > 3 else 'desktop,mobile').split(',')
FIXD = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures')
os.makedirs(OUT, exist_ok=True)
results = []
def check(name, ok, detail=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f' — {detail}' if detail else ''), flush=True)

KINDS = [('aht20', 'aht20', 'j10'), ('sht31', 'sht31', 'j10'), ('bme280', 'bme280', 'j10'), ('adxl345', 'adxl345', 'j10'), ('qmc5883l', 'qmc5883l', 'j10'), ('tcs34725', 'tcs34725', 'j10')]
PINS = {'aht20': ['VCC', 'GND', 'SCL', 'SDA'], 'sht31': ['VIN', 'GND', 'SCL', 'SDA', 'ADR', 'ALR'], 'bme280': ['VCC', 'GND', 'SCL', 'SDA', 'CSB', 'SDO'],
        'adxl345': ['GND', 'VCC', 'CS', 'INT1', 'INT2', 'SDO', 'SDA', 'SCL'], 'qmc5883l': ['VCC', 'GND', 'SCL', 'SDA', 'DRDY'], 'tcs34725': ['LED', 'INT', 'SDA', 'SCL', '3V3', 'GND', 'VIN']}

def fresh(page):
    page.goto(URL)
    page.wait_for_function('window.circuitLab !== undefined', timeout=30000)
    page.evaluate('localStorage.clear()'); page.reload()
    page.wait_for_function('window.circuitLab !== undefined', timeout=30000)
    time.sleep(0.6)
    if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')

def console_lines(page):
    txt = page.evaluate("circuitLab.picoConsole || ''") or ''
    return [l.strip() for l in txt.split('\n') if re.match(r'^A \d', l.strip())]

def f(line, k, n):
    t = line.split()
    i = t.index(k)
    return [float(x) for x in t[i + 1:i + 1 + n]]

def run(mobile):
    tag = 'mobile' if mobile else 'desktop'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = browser.new_context(viewport={'width': 390, 'height': 844} if mobile else {'width': 1440, 'height': 900}, has_touch=mobile, is_mobile=mobile, device_scale_factor=1)
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        def tap(x, y):
            if mobile: page.touchscreen.tap(x, y)
            else: page.mouse.click(x, y)
            time.sleep(0.25)

        for kind, q, hole in KINDS:
            fresh(page)
            if mobile: page.click('#btn-left'); time.sleep(0.3)
            page.fill('#lib-search', q); time.sleep(0.3)
            loc = page.locator(f'.lib-item[data-kind="{kind}"]')
            name = loc.first.inner_text().split('\n')[0] if loc.count() else ''
            if loc.count(): loc.first.click(); time.sleep(0.3)
            if mobile:
                try: page.wait_for_function("!document.querySelector('.panel.left').classList.contains('open')", timeout=5000)
                except Exception: close_drawers(page)
                time.sleep(0.4)
            focus(page, hole, 22)
            p = page.evaluate(SCREEN_OF, {'kind': 'hole', 'boardId': 'bb1', 'hole': hole})
            tap(p['x'], p['y'])
            try: page.wait_for_function(f"circuitLab.doc.parts.some(p => p.kind === '{kind}')", timeout=5000)
            except Exception: pass
            m = page.evaluate("""(kind) => { const p = circuitLab.doc.parts.find(p => p.kind === kind); if (!p) return null; const g = circuitLab.view.partObjs.get(p.id);
              const tips = []; g.traverse((o) => { if (typeof o.userData.leadTip === 'string') tips.push(o.userData.leadTip); });
              return { anchor: p.placement.anchor, tips: tips.sort().join(',') }; }""", kind)
            want = ','.join(sorted(PINS[kind]))
            check(f'{tag}: คลัง "{q}" → {kind} ({name.strip()[:40]}) → แตะรู {hole} → เสียบได้ · ปลายขาในโมเดลตรงข้อมูลขา', bool(m) and m['anchor'] == hole and m['tips'] == want, str(m) + f' want={want}')
            if kind in ('adxl345', 'tcs34725'): page.screenshot(path=f'{OUT}/{tag}-sensors2-1-{kind}.png')

        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'sensors2-start.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("((circuitLab.picoConsole || '').match(/\\nA \\d/g) || []).length >= 2", timeout=120000)
        except Exception: pass
        con = page.evaluate("circuitLab.picoConsole || ''") or ''
        L = console_lines(page)
        b0 = L[-1] if L else ''
        ok0 = 'SCAN 0xd 0x29 0x38 0x44 0x53 0x76' in con and 'EARLY NACK' in con and bool(b0) and abs(f(b0, 'A', 3)[1] - 30) < 0.05 and abs(f(b0, 'B', 3)[1] - 1008) < 0.1 and f(b0, 'X', 3) == [0, 0, 256]
        check(f'{tag}: เปิดไฟล์ Pico + เซนเซอร์ I²C 6 ตัว → Run → scan พบ 6 ที่อยู่ · SHT31 NACK ระหว่างวัด · ค่าเริ่มต้นตรงค่าที่ตั้ง', ok0, b0 + ' | ' + con[-120:].replace('\n', ' '))
        box = page.evaluate("(() => { const b = document.getElementById('pc-i2c-box'); return b ? !b.hidden : null; })()")
        check(f'{tag}: กล่องบันทึกธุรกรรมบัส I²C แสดง', box is True, str(box))
        page.screenshot(path=f'{OUT}/{tag}-sensors2-2-run.png')

        def setv(pid, sel, val):
            props(page, mobile, pid)
            page.evaluate("([s, v]) => { const e = document.querySelector(s); e.value = String(v); e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); }", [sel, val])
            time.sleep(0.3)
            if mobile: close_drawers(page)
        def click(pid, sel):
            props(page, mobile, pid)
            try: page.locator(sel).first.scroll_into_view_if_needed(timeout=3000); page.locator(sel).first.click()
            except Exception as e: errors.append(f'{pid} {sel}: {e}')
            time.sleep(0.3)
            if mobile: close_drawers(page)
        setv('AHT1', '#f-temperature', 18.5)
        setv('SHT1', '#f-humidity', 82)
        setv('BME1', '#f-pressure', 990)
        click('ADX1', '#f-pose-0-90')
        click('QMC1', '#f-head-90')
        click('TCS1', '#f-col-blue')
        n0 = len(console_lines(page))
        try: page.wait_for_function(f"((circuitLab.picoConsole || '').match(/\\nA \\d/g) || []).length >= {n0 + 3}", timeout=180000)
        except Exception: pass
        L = console_lines(page)
        a0 = L[-1] if L else ''
        ok1 = bool(a0) and abs(f(a0, 'A', 3)[1] - 18.5) < 0.05 and abs(f(a0, 'S', 3)[2] - 82) < 0.05 and abs(f(a0, 'B', 3)[1] - 990) < 0.1 and f(a0, 'X', 3) == [0, 256, 0] and abs(f(a0, 'Q', 4)[3] - 90) < 0.5 and f(a0, 'C', 4)[3] > 2 * f(a0, 'C', 4)[1]
        check(f'{tag}: ปรับในแผง (AHT20 18.5 °C · SHT31 82 % · BME280 990 hPa · ADXL345 ตะแคง · เข็มทิศหันตะวันออก · วัตถุสีน้ำเงิน) → ค่าที่โค้ดคำนวณเปลี่ยนตาม', ok1, a0)
        glow = page.evaluate("(() => { const g = circuitLab.view.partObjs.get('TCS1'); return g && g.userData.colorLed ? g.userData.colorLed.emissiveIntensity : -1; })()")
        check(f'{tag}: LED ขาวบนโมดูล TCS34725 ติดในโมเดล 3 มิติ (ขา LED ถูกดึงขึ้น)', glow > 0, str(glow))
        props(page, mobile, 'QMC1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: แถวค่าจากการจำลองของ QMC5883L แสดงที่อยู่ 0xd และสถานะวัดต่อเนื่อง', 'ที่อยู่ 0xd' in rd and 'วัดต่อเนื่อง' in rd, rd[:160].replace('\n', ' '))
        page.screenshot(path=f'{OUT}/{tag}-sensors2-3-props.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(0.3)
        check(f'{tag}: ไม่มี JavaScript error', not errors, str(errors[:3]))
        browser.close()

for m in MODES: run(m == 'mobile')
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
