"""E2E อุปกรณ์ชุด 8 (รอบ 98): INA3221 วัดกระแส/แรงดัน 3 ช่อง — เดสก์ท็อป 1440×900 และมือถือ 390×844 + touch
1) คลังอุปกรณ์: "ina3221" → แตะรู j5 → เสียบได้ · ปลายขาในโมเดลตรงข้อมูลขา 15 ขา
2) เปิดไฟล์ Uno + Adafruit_INA3221 → Run → ID 5449 3220 · ช่อง 1 = 12 V 120 mA · WRN ต่ำ · VALID สูง · แผงผลแสดง 3 ช่อง + ขาเตือน
3) แผงคุณสมบัติของ R3 → 47 Ω → ช่อง 3 ≈ 255 mA เกินขีดวิกฤต 200 mA → CRI ต่ำ + INT0 นับ 1 · แผงผล "CRI ต่ำ"
4) เปิดไฟล์ Pico + MicroPython → Run → ครั้งเดียว 6.6 ms · แลตช์ CRI ค้างจนอ่าน Mask/Enable · ไม่มี JavaScript error
ใช้: python3 tests/e2e/ina3221_ui.py <out-dir> [url] [desktop,mobile]
"""
import os, sys, time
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

def fresh(page):
    page.goto(URL)
    page.wait_for_function('window.circuitLab !== undefined', timeout=30000)
    page.evaluate('localStorage.clear()'); page.reload()
    page.wait_for_function('window.circuitLab !== undefined', timeout=30000)
    time.sleep(0.6)
    if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')

# เฉพาะบรรทัดที่พิมพ์ครบ (บรรทัดสุดท้ายอาจกำลังพิมพ์อยู่ตอนอ่าน)
def lines(c, p): return [l.strip().removeprefix('>>> ') for l in c[:c.rfind('\n') + 1].split('\n') if l.strip().removeprefix('>>> ').startswith(p)]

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

        # 1) วางจากคลัง
        fresh(page)
        if mobile: page.click('#btn-left'); time.sleep(0.3)
        page.click('#tab-lib'); time.sleep(0.2)
        page.fill('#lib-search', 'ina3221'); time.sleep(0.3)
        loc = page.locator('.lib-item[data-kind="ina3221"]')
        name = loc.first.inner_text().split('\n')[0] if loc.count() else ''
        if loc.count(): loc.first.click(); time.sleep(0.3)
        if mobile:
            try: page.wait_for_function("!document.querySelector('.panel.left').classList.contains('open')", timeout=5000)
            except Exception: close_drawers(page)
            time.sleep(0.4)
        focus(page, 'j5', 22)
        p = page.evaluate(SCREEN_OF, {'kind': 'hole', 'boardId': 'bb1', 'hole': 'j5'})
        tap(p['x'], p['y'])
        try: page.wait_for_function("circuitLab.doc.parts.some(p => p.kind === 'ina3221')", timeout=5000)
        except Exception: pass
        m = page.evaluate("""() => { const p = circuitLab.doc.parts.find(p => p.kind === 'ina3221'); if (!p) return null; const g = circuitLab.view.partObjs.get(p.id);
          const tips = []; g.traverse((o) => { if (typeof o.userData.leadTip === 'string') tips.push(o.userData.leadTip); });
          return { anchor: p.placement.anchor, tips: tips.sort().join(',') }; }""")
        want = ','.join(sorted(['VIN1+', 'VIN1-', 'VIN2+', 'VIN2-', 'VIN3+', 'VIN3-', 'VCC', 'GND', 'SCL', 'SDA', 'VPU', 'VALID', 'WRN', 'CRI', 'TC']))
        check(f'{tag}: คลัง "ina3221" → {name.strip()[:40]} → แตะรู j5 → เสียบได้ · ปลายขาในโมเดลตรงข้อมูลขา 15 ขา', bool(m) and m['anchor'] == 'j5' and m['tips'] == want, f'{m}')
        page.screenshot(path=f'{OUT}/{tag}-ina-1-place.png')

        # 2) Uno + Adafruit_INA3221
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'ina3221-uno.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("((circuitLab.unoConsole || '').match(/ P 101 F 27 K 0/g) || []).length >= 2", timeout=180000, polling=300)
        except Exception: pass
        c = page.evaluate("circuitLab.unoConsole || ''")
        cl = lines(c, 'C1 ')
        ok = 'ID 5449 3220' in c and bool(cl) and cl[-1].startswith('C1 11.992 120.0 C2 5.000 4.8 C3 12.000 25.6') and cl[-1].endswith('P 101 F 27 K 0')
        check(f'{tag}: Uno + Adafruit_INA3221 → ID · ช่อง 1 12 V 120 mA · ช่อง 2 5 V 4.8 mA · ช่อง 3 25.6 mA · WRN ต่ำ (120 > 100 mA) · VALID สูง', ok, c[-200:].replace('\n', ' '))
        props(page, mobile, 'PM1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: แผงผล: 3 ช่อง (บัส/shunt/กระแส) · การตั้งค่า · ขาเตือน WRN ต่ำ VALID สูง', 'ช่อง 1' in rd and '119.9 mA' in rd and 'ช่อง 3' in rd and 'WRN ต่ำ' in rd and 'VALID สูง' in rd, rd[:500].replace('\n', ' | '))
        page.screenshot(path=f'{OUT}/{tag}-ina-2-uno.png')
        props(page, mobile, 'R3')
        ok3 = False
        try:
            fld = page.locator('#f-resistance'); fld.scroll_into_view_if_needed(timeout=3000); fld.fill('47'); fld.press('Enter'); ok3 = True
        except Exception as e: errors.append(f'R3: {e}')
        if mobile: close_drawers(page)
        try: page.wait_for_function("((circuitLab.unoConsole || '').match(/ P 001 F A7 K 1/g) || []).length >= 2", timeout=120000, polling=300)
        except Exception: pass
        cl = lines(page.evaluate("circuitLab.unoConsole || ''"), 'C1 ')
        i3 = float(cl[-1].split()[8]) if cl else 0
        check(f'{tag}: แผงคุณสมบัติ R3 → 47 Ω → ช่อง 3 ≈ 255 mA เกินขีดวิกฤต 200 mA → CRI ต่ำ + INT0 นับ 1 (ธง CF3)', ok3 and bool(cl) and 250 < i3 < 260 and cl[-1].endswith('P 001 F A7 K 1'), str(cl[-1:]))
        props(page, mobile, 'PM1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: แผงผล INA3221 แสดง "CRI ต่ำ"', 'CRI ต่ำ' in rd, rd[:500].replace('\n', ' | '))
        page.screenshot(path=f'{OUT}/{tag}-ina-3-crit.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(1.0)

        # 4) Pico + MicroPython
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'ina3221-pico.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("(circuitLab.picoConsole || '').includes('RST ')", timeout=120000, polling=300)
        except Exception: pass
        c = page.evaluate("circuitLab.picoConsole || ''")
        ss = lines(c, 'SS ')
        ok = bool(ss) and ss[0].endswith('[150, 4, 32]') and lines(c, 'LATCH ')[:1] == ['LATCH CRI 0'] and lines(c, 'MASK ')[:1] == ['MASK 0x5443 CRI 1 0x5403'] and lines(c, 'RST ')[:1] == ['RST 0x7127 0x7ffe 0x2']
        check(f'{tag}: Pico + MicroPython → ครั้งเดียว + CVRF · ค่าดิบ [150, 4, 32] · แลตช์ CRI ค้างจนอ่าน Mask/Enable · RST', ok, c[-260:].replace('\n', ' '))
        page.screenshot(path=f'{OUT}/{tag}-ina-4-pico.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(1.0)
        check(f'{tag}: ไม่มี JavaScript error', not errors, str(errors[:3]))
        browser.close()

for m in MODES: run(m == 'mobile')
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
