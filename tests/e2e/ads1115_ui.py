"""E2E อุปกรณ์ชุด 8 (รอบ 99): ADS1115 ADC 16 บิต 4 ช่อง — เดสก์ท็อป 1440×900 และมือถือ 390×844 + touch
1) คลังอุปกรณ์: "ads1115" → แตะรู j5 → เสียบได้ · ปลายขาในโมเดลตรงข้อมูลขา 10 ขา
2) เปิดไฟล์ Uno + Adafruit_ADS1X15 → Run → ปลายเดียว 4 ช่อง (2.5 / 3.3 / 1.5986 / 0.4545 V) · คู่ต่าง −0.8 V · ตัน 32767 · แผงผลแสดงขาเข้า/การตั้งค่า/ผลแปลง
3) แผงคุณสมบัติของ R10 → 22 kΩ → A3 3.4375 V (27500) เกินขีด 2.0 V → ตัวเปรียบเทียบแลตช์ → INT0 นับ
4) เปิดไฟล์ Pico + MicroPython → Run → ครั้งเดียวรอบิต OS · พัลส์ RDY ≈ 128 ครั้ง/วินาที · หน้าต่าง + แลตช์ · ไม่มี JavaScript error
ใช้: python3 tests/e2e/ads1115_ui.py <out-dir> [url] [desktop,mobile]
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
        page.fill('#lib-search', 'ads1115'); time.sleep(0.3)
        loc = page.locator('.lib-item[data-kind="ads1115"]')
        name = loc.first.inner_text().split('\n')[0] if loc.count() else ''
        if loc.count(): loc.first.click(); time.sleep(0.3)
        if mobile:
            try: page.wait_for_function("!document.querySelector('.panel.left').classList.contains('open')", timeout=5000)
            except Exception: close_drawers(page)
            time.sleep(0.4)
        focus(page, 'j5', 22)
        p = page.evaluate(SCREEN_OF, {'kind': 'hole', 'boardId': 'bb1', 'hole': 'j5'})
        tap(p['x'], p['y'])
        try: page.wait_for_function("circuitLab.doc.parts.some(p => p.kind === 'ads1115')", timeout=5000)
        except Exception: pass
        m = page.evaluate("""() => { const p = circuitLab.doc.parts.find(p => p.kind === 'ads1115'); if (!p) return null; const g = circuitLab.view.partObjs.get(p.id);
          const tips = []; g.traverse((o) => { if (typeof o.userData.leadTip === 'string') tips.push(o.userData.leadTip); });
          return { anchor: p.placement.anchor, tips: tips.sort().join(',') }; }""")
        want = ','.join(sorted(['VDD', 'GND', 'SCL', 'SDA', 'ADDR', 'ALRT', 'A0', 'A1', 'A2', 'A3']))
        check(f'{tag}: คลัง "ads1115" → {name.strip()[:40]} → แตะรู j5 → เสียบได้ · ปลายขาในโมเดลตรงข้อมูลขา 10 ขา', bool(m) and m['anchor'] == 'j5' and m['tips'] == want, f'{m}')
        page.screenshot(path=f'{OUT}/{tag}-ads-1-place.png')

        # 2) Uno + Adafruit_ADS1X15
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'ads1115-uno.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("((circuitLab.unoConsole || '').match(/C 3636 P 1 K 0/g) || []).length >= 2", timeout=180000, polling=300)
        except Exception: pass
        c = page.evaluate("circuitLab.unoConsole || ''")
        want = ['S0 19999 2.4999', 'S1 26400 3.3000', 'S2 12789 1.5986', 'S3 3636 0.4545', 'D01 -6401 -0.8001', 'CLIP 32767']
        got = [(lines(c, w.split()[0] + ' ') or [''])[0] for w in want]
        check(f'{tag}: Uno + Adafruit_ADS1X15 → ปลายเดียว A0–A3 ตรงวงจร · คู่ต่าง A0−A1 −0.8 V · GAIN_FOUR ตัน 32767 · C 3636 K 0', got == want and bool(lines(c, 'C 3636 P 1 K 0')), str(got) + ' ' + c[-120:].replace('\n', ' '))
        props(page, mobile, 'ADC1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: แผงผล: ขาเข้าในวงจร · การตั้งค่า A3 − GND ±4.096 V 128 SPS ต่อเนื่อง · ผลแปลง 3636', 'A0 2.4999' in rd and 'A3 − GND' in rd and '±4.096 V' in rd and '128 SPS' in rd and 'ต่อเนื่อง' in rd and '3636 (0.45450 V)' in rd, rd[:500].replace('\n', ' | '))
        page.screenshot(path=f'{OUT}/{tag}-ads-2-uno.png')
        props(page, mobile, 'R10')
        ok3 = False
        try:
            fld = page.locator('#f-resistance'); fld.scroll_into_view_if_needed(timeout=3000); fld.fill('22000'); fld.press('Enter'); ok3 = True
        except Exception as e: errors.append(f'R10: {e}')
        if mobile: close_drawers(page)
        try: page.wait_for_function("(() => { const m = (circuitLab.unoConsole || '').match(/C 27(49[89]|50[01]) P [01] K (\\d+)/g) || []; return m.length >= 3 && Number(m[m.length - 1].split(' ').pop()) >= 3; })()", timeout=120000, polling=300)
        except Exception: pass
        cl = lines(page.evaluate("circuitLab.unoConsole || ''"), 'C ')
        last = cl[-1].split() if cl else []
        check(f'{tag}: แผงคุณสมบัติ R10 → 22 kΩ → A3 3.4375 V (27500) เกินขีด 16000 → ALRT แลตช์ → INT0 นับต่อเนื่อง', ok3 and len(last) == 6 and 27498 <= int(last[1]) <= 27501 and int(last[5]) >= 3, str(cl[-2:]))
        props(page, mobile, 'ADC1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: แผงผล ADS1115 แสดงผลแปลงใหม่ ≈ 3.4375 V', '(3.437' in rd, rd[:500].replace('\n', ' | '))
        page.screenshot(path=f'{OUT}/{tag}-ads-3-alert.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(1.0)

        # 4) Pico + MicroPython
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'ads1115-pico.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("(circuitLab.picoConsole || '').includes('LATCH ')", timeout=150000, polling=300)
        except Exception: pass
        c = page.evaluate("circuitLab.picoConsole || ''")
        s0 = lines(c, 'S0 '); rdy = lines(c, 'RDY ')
        n = int(rdy[0].split()[1]) if rdy else 0
        ok = bool(s0) and s0[0].startswith('S0 13200 ') and s0[0].endswith(' True') and lines(c, 'D01 ')[:1] == ['D01 13200'] and 126 <= n <= 129 and lines(c, 'WIN ')[:1] == ['WIN 0 18150'] and lines(c, 'LATCH ')[:1] == ['LATCH 0']
        check(f'{tag}: Pico + MicroPython → ครั้งเดียวรอบิต OS · พัลส์ RDY {n} ครั้ง/1 s · หน้าต่าง + แลตช์', ok, c[-300:].replace('\n', ' '))
        page.screenshot(path=f'{OUT}/{tag}-ads-4-pico.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(1.0)
        check(f'{tag}: ไม่มี JavaScript error', not errors, str(errors[:3]))
        browser.close()

for m in MODES: run(m == 'mobile')
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
