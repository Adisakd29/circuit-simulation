"""E2E อุปกรณ์ชุด 8 (รอบ 101): MCP4725 DAC 12 บิต — เดสก์ท็อป 1440×900 และมือถือ 390×844 + touch
1) คลังอุปกรณ์: "mcp4725" → แตะรู j5 → เสียบได้ · ปลายขาในโมเดลตรงข้อมูลขา 6 ขา · แผงคุณสมบัติ: รุ่น A0 (0x60) และค่า EEPROM
2) เปิดไฟล์ Uno + Adafruit_MCP4725 → Run → analogRead ตาม setVoltage · EEPROM (RDY/BSY) · โหมดปิด · General Call · แผงผล
3) เปิดไฟล์ Pico + MicroPython → Run → คำสั่งครบทุกแบบ + ADC อ่าน VOUT · ไม่มี JavaScript error
ใช้: python3 tests/e2e/mcp4725_ui.py <out-dir> [url] [desktop,mobile]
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
        page.fill('#lib-search', 'mcp4725'); time.sleep(0.3)
        loc = page.locator('.lib-item[data-kind="mcp4725"]')
        name = loc.first.inner_text().split('\n')[0] if loc.count() else ''
        if loc.count(): loc.first.click(); time.sleep(0.3)
        if mobile:
            try: page.wait_for_function("!document.querySelector('.panel.left').classList.contains('open')", timeout=5000)
            except Exception: close_drawers(page)
            time.sleep(0.4)
        focus(page, 'j5', 22)
        p = page.evaluate(SCREEN_OF, {'kind': 'hole', 'boardId': 'bb1', 'hole': 'j5'})
        tap(p['x'], p['y'])
        try: page.wait_for_function("circuitLab.doc.parts.some(p => p.kind === 'mcp4725')", timeout=5000)
        except Exception: pass
        m = page.evaluate("""() => { const p = circuitLab.doc.parts.find(p => p.kind === 'mcp4725'); if (!p) return null; const g = circuitLab.view.partObjs.get(p.id);
          const tips = []; g.traverse((o) => { if (typeof o.userData.leadTip === 'string') tips.push(o.userData.leadTip); });
          return { anchor: p.placement.anchor, tips: tips.sort().join(',') }; }""")
        want = ','.join(sorted(['GND', 'VCC', 'SDA', 'SCL', 'A0', 'VOUT']))
        check(f'{tag}: คลัง "mcp4725" → {name.strip()[:40]} → แตะรู j5 → เสียบได้ · ปลายขาในโมเดลตรงข้อมูลขา 6 ขา', bool(m) and m['anchor'] == 'j5' and m['tips'] == want, f'{m}')
        page.screenshot(path=f'{OUT}/{tag}-dac-1-place.png')

        ok_p = False
        if m:
            pid = page.evaluate("circuitLab.doc.parts.find(p => p.kind === 'mcp4725').id")
            props(page, mobile, pid)
            try:
                b = page.locator('#f-dac-v0'); b.scroll_into_view_if_needed(timeout=3000); b.click(); time.sleep(0.4)
                f = page.locator('#f-dac-ee'); f.scroll_into_view_if_needed(timeout=3000); f.fill('1234'); f.press('Enter'); time.sleep(0.4)
                pr = page.evaluate("circuitLab.doc.parts.find(p => p.kind === 'mcp4725').params")
                ok_p = pr['variant'] == 0 and pr['eeprom'] == 1234
            except Exception as e: errors.append(f'props: {e}')
            if mobile: close_drawers(page)
        check(f'{tag}: แผงคุณสมบัติ: รุ่น A0 (0x60) · EEPROM = 1234', ok_p)

        # 2) Uno + Adafruit_MCP4725
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'mcp4725-uno.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("/RSTV [^\\n]*\\n/.test(circuitLab.unoConsole || '')", timeout=180000, polling=300)
        except Exception: pass
        c = page.evaluate("circuitLab.unoConsole || ''")
        want = ['POR C0 2048 0 2048', 'MID 512', 'V0 0', 'V1024 256', 'V2048 512', 'V4095 1023', 'BUSY 40 3000 0 2048', 'IGN 750', 'DONE C0 3000 0 3000', 'PD C2 3000 0 3000', 'PDV 0', 'WAKE 750', 'RST C0 3000 0 3000', 'RSTV 750']
        got = [(lines(c, w.split()[0] + ' ') or [''])[0] for w in want]
        check(f'{tag}: Uno + Adafruit_MCP4725 → analogRead ตาม setVoltage · EEPROM 25 ms (RDY/BSY) ละเลยคำสั่ง · PD 1 kΩ · General Call wake-up/reset', got == want, str([g for g, w in zip(got, want) if g != w]) + ' ' + c[:200].replace('\n', ' '))
        props(page, mobile, 'DAC1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: แผงผล MCP4725: รีจิสเตอร์ DAC · EEPROM 3000 · ที่อยู่ 0x62 · General Call reset', 'รีจิสเตอร์ DAC' in rd and 'EEPROM' in rd and '3000' in rd and '0x62' in rd and 'General Call reset 1' in rd, rd[:500].replace('\n', ' | '))
        page.screenshot(path=f'{OUT}/{tag}-dac-2-uno.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(1.0)

        # 3) Pico + MicroPython
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'mcp4725-pico.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("/RST \\[[^\\n]*\\n/.test(circuitLab.picoConsole || '')", timeout=150000, polling=300)
        except Exception: pass
        c = page.evaluate("circuitLab.picoConsole || ''")
        want = ["SCAN ['0x62']", "POR ['0xc0', 2048, 0, 2048] 1650", 'FAST 4095 3299', 'W1024 1024 825', 'REP 2048', 'PART 2048', 'RSV 2048', "EEW ['0x44', 4000, 0, 2048]", 'IGN 4000', "EED ['0xc4', 4000, 2, 4000] 0", "WAKE ['0xc0', 4000, 2, 4000] 3223", "RST ['0xc4', 4000, 2, 4000] 0"]
        got = [(lines(c, w.split()[0] + ' ') or [''])[0] for w in want]
        check(f'{tag}: Pico + MicroPython → Fast Mode/Write DAC/ชุดซ้ำ/สงวน · DAC + EEPROM · General Call · ADC อ่าน VOUT', got == want, str([g for g, w in zip(got, want) if g != w]) + ' ' + c[-200:].replace('\n', ' '))
        page.screenshot(path=f'{OUT}/{tag}-dac-3-pico.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(1.0)
        check(f'{tag}: ไม่มี JavaScript error', not errors, str(errors[:3]))
        browser.close()

for m in MODES: run(m == 'mobile')
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
