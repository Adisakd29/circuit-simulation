"""E2E อุปกรณ์ชุด 8 (รอบ 102): MCP23017 ตัวขยาย GPIO 16 ขา (PDIP-28) — เดสก์ท็อป 1440×900 และมือถือ 390×844 + touch
1) คลังอุปกรณ์: "mcp23017" → แตะรู f10 → เสียบคร่อมร่อง · ปลายขาในโมเดล 28 ขา
2) เปิดไฟล์ Uno + Adafruit MCP23017 → Run → ขาออก/ขาเข้า/ดึงขึ้น · interrupt MIRROR → INT0 · writeGPIOAB/readGPIOAB · LED กะพริบ · แผงผล
3) เปิดไฟล์ Pico + MicroPython → Run → POR · byte mode · BANK 1 · interrupt ทั้งสองแบบ · INTPOL · ODR · ไม่มี JavaScript error
ใช้: python3 tests/e2e/mcp23017_ui.py <out-dir> [url] [desktop,mobile]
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
        page.fill('#lib-search', 'mcp23017'); time.sleep(0.3)
        loc = page.locator('.lib-item[data-kind="mcp23017"]')
        name = loc.first.inner_text().split('\n')[0] if loc.count() else ''
        if loc.count(): loc.first.click(); time.sleep(0.3)
        if mobile:
            try: page.wait_for_function("!document.querySelector('.panel.left').classList.contains('open')", timeout=5000)
            except Exception: close_drawers(page)
            time.sleep(0.4)
        focus(page, 'f10', 30)
        p = page.evaluate(SCREEN_OF, {'kind': 'hole', 'boardId': 'bb1', 'hole': 'f10'})
        tap(p['x'], p['y'])
        try: page.wait_for_function("circuitLab.doc.parts.some(p => p.kind === 'mcp23017')", timeout=5000)
        except Exception: pass
        m = page.evaluate("""() => { const p = circuitLab.doc.parts.find(p => p.kind === 'mcp23017'); if (!p) return null; const g = circuitLab.view.partObjs.get(p.id);
          const tips = []; g.traverse((o) => { if (typeof o.userData.leadTip === 'string') tips.push(o.userData.leadTip); });
          return { anchor: p.placement.anchor, tips: tips.sort().join(',') }; }""")
        want = ','.join(sorted(['GPB%d' % k for k in range(8)] + ['GPA%d' % k for k in range(8)] + ['VDD', 'VSS', 'NC.11', 'SCL', 'SDA', 'NC.14', 'A0', 'A1', 'A2', 'RESET', 'INTB', 'INTA']))
        check(f'{tag}: คลัง "mcp23017" → {name.strip()[:40]} → แตะรู f10 → เสียบคร่อมร่อง · ปลายขาในโมเดลตรงข้อมูลขา 28 ขา', bool(m) and m['anchor'] == 'f10' and m['tips'] == want, f'{m}')
        page.screenshot(path=f'{OUT}/{tag}-gpx-1-place.png')

        # 2) Uno + Adafruit MCP23017
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'mcp23017-uno.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("((circuitLab.unoConsole || '').match(/\\nL [01]\\r?\\n/g) || []).length >= 3", timeout=180000, polling=300)
        except Exception: pass
        c = page.evaluate("circuitLab.unoConsole || ''")
        want = ['OK', 'A0 1', 'B 1 1', 'I0 1', 'I1 1 0 8 200', 'I2 1', 'I3 2 8', 'AB 8301']
        first = lambda p: (lines(c, p) or [''])[0]
        got = [first('OK') if w == 'OK' else first(w.split()[0] + ' ') for w in want]
        check(f'{tag}: Uno + Adafruit MCP23017 → ขาออก/ขาเข้า/ดึงขึ้น · interrupt MIRROR → INT0 (ขา 8, INTCAP 0x200) · writeGPIOAB/readGPIOAB 0x8301 · LED กะพริบ', got == want and len(lines(c, 'L ')) >= 3, str([g for g, w in zip(got, want) if g != w]) + ' ' + c[:200].replace('\n', ' '))
        props(page, mobile, 'U1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: แผงผล MCP23017: ที่อยู่ 0x20 · พอร์ต A/B (ทิศ/ขา/แลตช์/ดึงขึ้น) · interrupt B · MIRROR · interrupt 2 ครั้ง', 'ที่อยู่ 0x20' in rd and 'พอร์ต A' in rd and 'พอร์ต B' in rd and 'interrupt B' in rd and 'MIRROR' in rd and 'interrupt 2 ครั้ง' in rd, rd[:600].replace('\n', ' | '))
        page.screenshot(path=f'{OUT}/{tag}-gpx-2-uno.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(1.0)

        # 3) Pico + MicroPython
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'mcp23017-pico.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("/ODR [^\\n]*\\n/.test(circuitLab.picoConsole || '')", timeout=150000, polling=300)
        except Exception: pass
        c = page.evaluate("circuitLab.picoConsole || ''")
        want = ["SCAN ['0x20']", 'POR [255, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0]', 'BYTE [0, 1, 0, 1]', 'BANK1 [128] [85] [255]', 'BANK0 [0] [85]', 'OUT [1] [1]', 'IN 3', 'IN0 2', 'IPOL 3', 'INT0 1', 'INT1 0 [1] [3] 1', 'INT2 0 0 1', 'DEF 0 0 0', 'DEF2 0', 'DEF3 1', 'POL 1 1 0', 'ODR 0 0 1']
        got = [(lines(c, w.split()[0] + ' ') or [''])[0] for w in want]
        check(f'{tag}: Pico + MicroPython → POR 22 รีจิสเตอร์ · byte mode · BANK 1 · ขาออก/เข้า/IPOL · interrupt เทียบค่าก่อนหน้า/DEFVAL · INTPOL · ODR', got == want, str([g for g, w in zip(got, want) if g != w]) + ' ' + c[-200:].replace('\n', ' '))
        page.screenshot(path=f'{OUT}/{tag}-gpx-3-pico.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(1.0)
        check(f'{tag}: ไม่มี JavaScript error', not errors, str(errors[:3]))
        browser.close()

for m in MODES: run(m == 'mobile')
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
