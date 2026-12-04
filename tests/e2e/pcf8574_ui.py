"""E2E อุปกรณ์ชุด 8 (รอบ 103): PCF8574 ตัวขยาย I/O 8 ขา (PDIP-16) — เดสก์ท็อป 1440×900 และมือถือ 390×844 + touch
1) คลังอุปกรณ์: "pcf8574" → แตะรู f10 → เสียบคร่อมร่อง · ปลายขาในโมเดล 16 ขา · แผงคุณสมบัติ: รุ่น PCF8574A
2) เปิดไฟล์ Uno + Adafruit PCF8574 → Run → LED ขับต่ำ · INT → INT0 · LED กะพริบ · แผงผล
3) เปิดไฟล์ Pico + MicroPython → Run → INT/ค่าเดิม/ไบต์เกิน/false interrupt · ไม่มี JavaScript error
ใช้: python3 tests/e2e/pcf8574_ui.py <out-dir> [url] [desktop,mobile]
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
        page.fill('#lib-search', 'pcf8574'); time.sleep(0.3)
        loc = page.locator('.lib-item[data-kind="pcf8574"]')
        name = loc.first.inner_text().split('\n')[0] if loc.count() else ''
        if loc.count(): loc.first.click(); time.sleep(0.3)
        if mobile:
            try: page.wait_for_function("!document.querySelector('.panel.left').classList.contains('open')", timeout=5000)
            except Exception: close_drawers(page)
            time.sleep(0.4)
        focus(page, 'f10', 30)
        p = page.evaluate(SCREEN_OF, {'kind': 'hole', 'boardId': 'bb1', 'hole': 'f10'})
        tap(p['x'], p['y'])
        try: page.wait_for_function("circuitLab.doc.parts.some(p => p.kind === 'pcf8574')", timeout=5000)
        except Exception: pass
        m = page.evaluate("""() => { const p = circuitLab.doc.parts.find(p => p.kind === 'pcf8574'); if (!p) return null; const g = circuitLab.view.partObjs.get(p.id);
          const tips = []; g.traverse((o) => { if (typeof o.userData.leadTip === 'string') tips.push(o.userData.leadTip); });
          return { anchor: p.placement.anchor, tips: tips.sort().join(',') }; }""")
        want = ','.join(sorted(['P%d' % k for k in range(8)] + ['A0', 'A1', 'A2', 'GND', 'INT', 'SCL', 'SDA', 'VCC']))
        check(f'{tag}: คลัง "pcf8574" → {name.strip()[:40]} → แตะรู f10 → เสียบคร่อมร่อง · ปลายขาในโมเดลตรงข้อมูลขา 16 ขา', bool(m) and m['anchor'] == 'f10' and m['tips'] == want, f'{m}')
        page.screenshot(path=f'{OUT}/{tag}-pcf-1-place.png')
        ok_v = False
        if m:
            pid = page.evaluate("circuitLab.doc.parts.find(p => p.kind === 'pcf8574').id")
            props(page, mobile, pid)
            try:
                bt = page.locator('#f-pcf-PCF8574A'); bt.scroll_into_view_if_needed(timeout=3000); bt.click(); time.sleep(0.4)
                ok_v = page.evaluate("circuitLab.doc.parts.find(p => p.kind === 'pcf8574').params.variant") == 'PCF8574A'
            except Exception as e: errors.append(f'variant: {e}')
            if mobile: close_drawers(page)
        check(f'{tag}: แผงคุณสมบัติ: เลือกรุ่น PCF8574A', ok_v)

        # 2) Uno + Adafruit PCF8574
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'pcf8574-uno.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("((circuitLab.unoConsole || '').match(/\\nL [01]\\r?\\n/g) || []).length >= 3", timeout=180000, polling=300)
        except Exception: pass
        c = page.evaluate("circuitLab.unoConsole || ''")
        first = lambda p: (lines(c, p) or [''])[0]
        want = ['POR FF', 'R FE 1', 'I1 1 0 0 1', 'I2 2 FE']
        got = [first(w.split()[0] + ' ') for w in want]
        check(f'{tag}: Uno + Adafruit PCF8574 → จ่ายไฟ FF · LED ขับต่ำ P0 · P1 จาก D7 → INT → INT0 นับ · อ่านแล้วหาย · LED กะพริบ', got == want and len(lines(c, 'L ')) >= 3, str([g for g, w in zip(got, want) if g != w]) + ' ' + c[:200].replace('\n', ' '))
        props(page, mobile, 'U1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: แผงผล PCF8574: รุ่น/ที่อยู่ 0x20 · แลตช์/ขา · การสื่อสาร', 'PCF8574' in rd and 'ที่อยู่ 0x20' in rd and 'แลตช์' in rd and 'อ่าน' in rd, rd[:500].replace('\n', ' | '))
        page.screenshot(path=f'{OUT}/{tag}-pcf-2-uno.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(1.0)

        # 3) Pico + MicroPython
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'pcf8574-pico.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("/END [^\\n]*\\n/.test(circuitLab.picoConsole || '')", timeout=150000, polling=300)
        except Exception: pass
        c = page.evaluate("circuitLab.picoConsole || ''")
        want = ["SCAN ['0x20']", 'POR 0xff 1', 'W 0xfe 1', 'CH 0 0xfc 1', 'BACK 0 1', 'TWO 0xf0', 'FALSE 0 0xfd 1', 'END 0xff 1']
        got = [(lines(c, w.split()[0] + ' ') or [''])[0] for w in want]
        check(f'{tag}: Pico + MicroPython → INT เมื่อขาเข้าเปลี่ยน · หายเมื่ออ่าน/กลับค่าเดิม · ไบต์ที่สองถูกละเลย · false interrupt', got == want, str([g for g, w in zip(got, want) if g != w]) + ' ' + c[-200:].replace('\n', ' '))
        page.screenshot(path=f'{OUT}/{tag}-pcf-3-pico.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(1.0)
        check(f'{tag}: ไม่มี JavaScript error', not errors, str(errors[:3]))
        browser.close()

for m in MODES: run(m == 'mobile')
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
