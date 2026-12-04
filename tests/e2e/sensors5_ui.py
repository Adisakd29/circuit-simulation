"""E2E เซนเซอร์ชุด 5 (รอบ 91): RC522 + บัตร MIFARE · MAX30102 — เดสก์ท็อป 1440×900 และมือถือ 390×844 + touch
1) คลังอุปกรณ์: RC522 / MAX30102 → แตะรู → เสียบได้ · ปลายขาในโมเดลตรงข้อมูลขา
2) เปิดไฟล์ตั้งต้น (Pico + RC522 แตะบัตรขาว + MAX30102 มีนิ้ว + โค้ด MicroPython) → Run → VersionReg 0x92 · UID 93 4A 1C 7E เขียนตัวนับ · ชีพจร ≈ 72 SpO2 ≈ 98
3) แผงคุณสมบัติ: "แตะพวงกุญแจ" → UID 5A 3F 81 0C · "หลังวิ่ง" → ชีพจร ≈ 132 · ไม่วางนิ้ว → "P none"
4) แผงผล RC522 แสดง UID ล่าสุดและเวอร์ชันชิป · ไม่มี JavaScript error
ใช้: python3 tests/e2e/sensors5_ui.py <out-dir> [url] [desktop,mobile]
"""
import os, re, sys, time
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from i2c_common import SCREEN_OF, cam_still, close_drawers, focus, props

OUT = sys.argv[1]
URL = sys.argv[2] if len(sys.argv) > 2 else 'http://localhost:4173/'
MODES = (sys.argv[3] if len(sys.argv) > 3 else 'desktop,mobile').split(',')
FIXD = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures')
os.makedirs(OUT, exist_ok=True)
results = []
def check(name, ok, detail=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f' — {detail}' if detail else ''), flush=True)

KINDS = [('rc522', 'rc522', 'j10', '3.3V,GND,IRQ,MISO,MOSI,RST,SCK,SDA'), ('max30102', 'max30102', 'j10', 'GND,INT,IRD,RD,SCL,SDA,VIN')]

def fresh(page):
    page.goto(URL)
    page.wait_for_function('window.circuitLab !== undefined', timeout=30000)
    page.evaluate('localStorage.clear()'); page.reload()
    page.wait_for_function('window.circuitLab !== undefined', timeout=30000)
    time.sleep(0.6)
    if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')

def con(page): return page.evaluate("circuitLab.picoConsole || ''")
def plines(page): return [l.strip().replace('>>> ', '') for l in con(page).split('\n') if 'P ' in l]
def ulines(page): return [l.strip().replace('>>> ', '') for l in con(page).split('\n') if l.strip().replace('>>> ', '').startswith('U ')]
def hval(l):
    t = l.split()
    return float(t[t.index('H') + 1]) if 'H' in t else None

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
        def open_lib(q):
            if mobile: page.click('#btn-left'); time.sleep(0.3)
            page.click('#tab-lib'); time.sleep(0.2)
            page.fill('#lib-search', q); time.sleep(0.3)
        def after_pick():
            if mobile:
                try: page.wait_for_function("!document.querySelector('.panel.left').classList.contains('open')", timeout=5000)
                except Exception: close_drawers(page)
                time.sleep(0.4)

        for kind, q, hole, want in KINDS:
            fresh(page)
            open_lib(q)
            loc = page.locator(f'.lib-item[data-kind="{kind}"]')
            name = loc.first.inner_text().split('\n')[0] if loc.count() else ''
            if loc.count(): loc.first.click(); time.sleep(0.3)
            after_pick()
            focus(page, hole, 22)
            p = page.evaluate(SCREEN_OF, {'kind': 'hole', 'boardId': 'bb1', 'hole': hole})
            tap(p['x'], p['y'])
            try: page.wait_for_function(f"circuitLab.doc.parts.some(p => p.kind === '{kind}')", timeout=5000)
            except Exception: pass
            m = page.evaluate("""(kind) => { const p = circuitLab.doc.parts.find(p => p.kind === kind); if (!p) return null; const g = circuitLab.view.partObjs.get(p.id);
              const tips = []; g.traverse((o) => { if (typeof o.userData.leadTip === 'string') tips.push(o.userData.leadTip); });
              return { anchor: p.placement.anchor, tips: tips.sort().join(',') }; }""", kind)
            check(f'{tag}: คลัง "{q}" → {kind} ({name.strip()[:48]}) → แตะรู {hole} → เสียบได้ · ปลายขาในโมเดลตรงข้อมูลขา', bool(m) and m['anchor'] == hole and m['tips'] == want, f'{m} want={want}')
            page.screenshot(path=f'{OUT}/{tag}-sensors5-1-{kind}.png')

        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'sensors5-start.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("(circuitLab.picoConsole || '').includes('U 93 4A 1C 7E C 1') && /P H [0-9.]+ S/.test(circuitLab.picoConsole || '')", timeout=240000)
        except Exception: pass
        c = con(page)
        P = [l for l in plines(page) if l.startswith('P H')]
        okp = bool(P) and abs(hval(P[0]) - 72) < 3 and ' S 98.' in P[0]
        check(f'{tag}: เปิดไฟล์ Pico + RC522 + MAX30102 → Run → VersionReg 0x92 · บัตรขาว UID 93 4A 1C 7E เขียนตัวนับ = 1 · ชีพจร ≈ 72 SpO2 ≈ 98', 'V 0x92' in c and 'ID 0x15' in c and 'U 93 4A 1C 7E C 1' in c and okp, (P[0] if P else '') + ' | ' + c[-200:].replace('\n', ' '))
        page.screenshot(path=f'{OUT}/{tag}-sensors5-2-run.png')

        def click(pid, sel):
            props(page, mobile, pid)
            try: page.locator(sel).first.scroll_into_view_if_needed(timeout=3000); page.locator(sel).first.click()
            except Exception as e: errors.append(f'{pid} {sel}: {e}')
            time.sleep(0.3)
        click('RF1', '#f-rf-fob')
        if mobile: close_drawers(page)
        try: page.wait_for_function("(circuitLab.picoConsole || '').includes('U 5A 3F 81 0C C 1')", timeout=180000)
        except Exception: pass
        check(f'{tag}: กด "แตะพวงกุญแจ" ในแผง RC522 → โค้ดอ่าน UID 5A 3F 81 0C และเขียนตัวนับ', any(l == 'U 5A 3F 81 0C C 1' for l in ulines(page)), str(ulines(page)[-2:]))
        props(page, mobile, 'RF1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: แผงผล RC522 แสดงเวอร์ชันชิป 0x92 สนามเปิด และ UID ล่าสุด 5A 3F 81 0C', 'MFRC522 เวอร์ชัน 0x92' in rd and '5A 3F 81 0C' in rd and 'เปิด' in rd, rd[:260].replace('\n', ' '))
        page.screenshot(path=f'{OUT}/{tag}-sensors5-3-props.png')
        if mobile: close_drawers(page)
        n0 = len(plines(page))
        click('HR1', '#f-ppg-run')
        if mobile: close_drawers(page)
        try: page.wait_for_function(f"(() => {{ const r = (circuitLab.picoConsole || '').split('\\n').filter(l => l.includes('P H')); return r.length >= {n0} + 2; }})()", timeout=180000)
        except Exception: pass
        P = [l for l in plines(page)[n0:] if l.startswith('P H')]
        check(f'{tag}: กด "หลังวิ่ง" ในแผง MAX30102 → โค้ดคำนวณชีพจร ≈ 132 ครั้ง/นาที SpO2 ≈ 97', len(P) >= 2 and abs(hval(P[-1]) - 132) < 5 and ' S 97.' in P[-1], str(P[-2:]))
        n1 = len(plines(page))
        props(page, mobile, 'HR1')
        try: page.locator('#f-finger').scroll_into_view_if_needed(timeout=3000); page.locator('#f-finger').click()
        except Exception as e: errors.append(f'finger: {e}')
        time.sleep(0.3)
        if mobile: close_drawers(page)
        try: page.wait_for_function(f"(() => {{ const r = (circuitLab.picoConsole || '').split('\\n').filter(l => l.includes('P ')); return r.slice({n1}).some(l => l.includes('P none')); }})()", timeout=180000)
        except Exception: pass
        check(f'{tag}: เอานิ้วออก (ปิด "วางนิ้วบนเซนเซอร์") → ค่า IR ต่ำ โค้ดแจ้ง "P none"', any('P none' in l for l in plines(page)[n1:]), str(plines(page)[-2:]))
        page.click('#btn-stop'); time.sleep(0.3)
        check(f'{tag}: ไม่มี JavaScript error', not errors, str(errors[:3]))
        browser.close()

for m in MODES: run(m == 'mobile')
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
