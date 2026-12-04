"""E2E อุปกรณ์ชุด 8 (รอบ 100): PCA9685 บอร์ดขับ PWM/เซอร์โว 16 ช่อง — เดสก์ท็อป 1440×900 และมือถือ 390×844 + touch
1) คลังอุปกรณ์: "pca9685" → แตะบนโต๊ะ → วางบนโต๊ะ · ปลายขาในโมเดล 62 ขา (หัวเข็ม 2 ด้าน, หัวเซอร์โว 16 ชุด, ขั้วสกรู) · แผงคุณสมบัติ: จัมเปอร์ A0 → ที่อยู่ 0x41
2) เปิดไฟล์ Uno + Adafruit_PWMServoDriver → Run → PRE_SCALE 121 (50 Hz) · พัลส์ช่อง 2 · OE · เซอร์โวหมุนไป ≈ 142° (2000 µs) · LED ช่อง 1 25 % · แผงผล
3) เปิดไฟล์ Pico + MicroPython → Run → ค่าเริ่ม · scan 0x40 + All Call · พัลส์ 1.498 ms · ON > OFF · OE · General Call reset · ไม่มี JavaScript error
ใช้: python3 tests/e2e/pca9685_ui.py <out-dir> [url] [desktop,mobile]
"""
import os, sys, time
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from i2c_common import cam_still, close_drawers, props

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

        # 1) วางจากคลังบนโต๊ะ
        fresh(page)
        if mobile: page.click('#btn-left'); time.sleep(0.3)
        page.click('#tab-lib'); time.sleep(0.2)
        page.fill('#lib-search', 'pca9685'); time.sleep(0.3)
        loc = page.locator('.lib-item[data-kind="pca9685"]')
        name = loc.first.inner_text().split('\n')[0] if loc.count() else ''
        if loc.count(): loc.first.click(); time.sleep(0.3)
        if mobile:
            try: page.wait_for_function("!document.querySelector('.panel.left').classList.contains('open')", timeout=5000)
            except Exception: close_drawers(page)
            time.sleep(0.4)
        page.evaluate("""() => { const v = circuitLab.view; v.controls.target.set(40, 0, 45); v.persp.position.set(40, 70, 110); v.controls.update(); v.requestRender(); }""")
        cam_still(page)
        q = page.evaluate("""(() => { const v = circuitLab.view; const p = new v.camera.position.constructor(40, -2.4, 45); v.camera.updateMatrixWorld(); p.project(v.camera); const r = v.renderer.domElement.getBoundingClientRect(); return { x: r.left + (p.x + 1) / 2 * r.width, y: r.top + (1 - p.y) / 2 * r.height }; })()""")
        tap(q['x'], q['y'])
        try: page.wait_for_function("circuitLab.doc.parts.some(p => p.kind === 'pca9685')", timeout=5000)
        except Exception: pass
        m = page.evaluate("""() => { const p = circuitLab.doc.parts.find(p => p.kind === 'pca9685'); if (!p) return null; const g = circuitLab.view.partObjs.get(p.id);
          const tips = []; g.traverse((o) => { if (typeof o.userData.leadTip === 'string') tips.push(o.userData.leadTip); });
          return { pl: p.placement.kind, id: p.id, n: tips.length, has: ['PWM0', 'PWM15', 'V15', 'G15', 'TB+', 'TB-', 'OE.2', 'V+'].every((t) => tips.includes(t)) }; }""")
        check(f'{tag}: คลัง "pca9685" → {name.strip()[:40]} → วางบนโต๊ะ · ปลายขา 62 ขา (PWM/V+/GND 16 ชุด, หัวเข็มสองด้าน, ขั้วสกรู)', bool(m) and m['pl'] == 'table' and m['n'] == 62 and m['has'], str(m))
        ok_j = False
        if m:
            props(page, mobile, m['id'])
            try:
                cb = page.locator('#f-pca-a0'); cb.scroll_into_view_if_needed(timeout=3000); cb.click(); time.sleep(0.4)
                ok_j = page.evaluate("circuitLab.doc.parts.find(p => p.kind === 'pca9685').params.addrJumpers") == 1 and '0x41' in page.inner_text('#props')
            except Exception as e: errors.append(f'A0: {e}')
            if mobile: close_drawers(page)
        check(f'{tag}: แผงคุณสมบัติ: ติ๊กจัมเปอร์ A0 → addrJumpers = 1 → แสดงที่อยู่ 0x41', ok_j)
        page.screenshot(path=f'{OUT}/{tag}-pca-1-place.png')

        # 2) Uno + Adafruit_PWMServoDriver + เซอร์โว
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'pca9685-uno.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("((circuitLab.unoConsole || '').split('S2000')[1] || '').split('T').length > 8", timeout=240000, polling=300)
        except Exception: pass
        c = page.evaluate("circuitLab.unoConsole || ''")
        pw = lines(c, 'PW2 '); pw2 = int(pw[0].split()[1]) if pw else 0
        ok = lines(c, 'PRE ')[:1] == ['PRE 121'] and lines(c, 'GET ')[:1] == ['GET 0 307'] and 1480 < pw2 < 1510 and lines(c, 'OE ')[:1] == ['OE 0 0'] and lines(c, 'ON ')[:1] == ['ON 1'] and 'S2000' in c
        check(f'{tag}: Uno + Adafruit_PWMServoDriver → PRE_SCALE 121 · พัลส์ช่อง 2 {pw2} µs · OE สูงปิดขาออก · setPin เปิดเต็ม', ok, c[:300].replace('\n', ' '))
        sv = page.evaluate("(() => { const s = circuitLab.freshSim; const a = s && s.analysis.parts; return a ? { ang: a.SV1 && a.SV1.extra.angle, pw: a.SV1 && a.SV1.extra.pw, led: a.LED1 && a.LED1.current } : null; })()")
        check(f'{tag}: เซอร์โวช่อง 0 หมุนไป ≈ 142° (พัลส์ 1.996 ms) · LED ช่อง 1 เฉลี่ยราว 2.9 mA (25 % — ค่าแกว่งตามช่วงเฉลี่ย)', bool(sv) and sv['ang'] is not None and abs(sv['ang'] - 141.7) < 1.5 and abs(sv['pw'] - 1.996e-3) < 2e-5 and 1.5e-3 < (sv['led'] or 0) < 4.5e-3, str(sv))  # ค่าเฉลี่ยของหน้าเว็บใช้ช่วงเวลาที่ไม่ใช่จำนวนเต็มคาบ 20 ms — แกว่งรอบ 2.9 mA
        props(page, mobile, 'PWM1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: แผงผล PCA9685: 50.03 Hz · ช่อง 0 1.996 ms · ช่อง 1 25.0 % · ช่อง 2 50.0 %', '50.03 Hz' in rd and '(1.996 ms)' in rd and '1: 25.0 %' in rd and '2: 50.0 %' in rd, rd[:600].replace('\n', ' | '))
        page.screenshot(path=f'{OUT}/{tag}-pca-2-uno.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(1.0)

        # 3) Pico + MicroPython
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'pca9685-pico.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("/SWRST [^\\n]*\\n/.test(circuitLab.picoConsole || '')", timeout=150000, polling=300)
        except Exception: pass
        c = page.evaluate("circuitLab.picoConsole || ''")
        pws = lines(c, 'PW ')
        ws = [int(v) for v in pws[0][4:-1].split(',')] if pws else []
        ok = lines(c, 'SCAN ')[:1] == ["SCAN ['0x40', '0x70']"] and lines(c, 'MODE ')[:1] == ['MODE 0xa0 121'] and len(ws) == 3 and all(1496 <= w <= 1500 for w in ws) and lines(c, 'OE ')[:1] == ['OE 0 -2'] and lines(c, 'SWRST ')[:1] == ["SWRST 0x11 0x4 0x1e ['0x40', '0x70']"]
        check(f'{tag}: Pico + MicroPython → scan 0x40 + All Call · PRE_SCALE ตอนหลับ · พัลส์ {ws} µs · OE · General Call reset', ok, c[-300:].replace('\n', ' '))
        page.screenshot(path=f'{OUT}/{tag}-pca-3-pico.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(1.0)
        check(f'{tag}: ไม่มี JavaScript error', not errors, str(errors[:3]))
        browser.close()

for m in MODES: run(m == 'mobile')
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
