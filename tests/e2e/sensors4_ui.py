"""E2E เซนเซอร์ชุด 4 (รอบ 90): MAX6675 + เทอร์โมคัปเปิล · ACS712 · GPS NEO-6M — เดสก์ท็อป 1440×900 และมือถือ 390×844 + touch
1) คลังอุปกรณ์: MAX6675 / ACS712 / GPS → แตะรู → เสียบได้ · ปลายขาในโมเดลตรงข้อมูลขา · หัววัดเทอร์โมคัปเปิลวางบนโต๊ะ
2) เปิดไฟล์ตั้งต้น (Pico + MAX6675 + หัววัด 200 °C + ACS712 วัดโหลด 5 V / 3.3 Ω + GPS + โค้ด MicroPython) → Run → SPI อ่าน 200.00 °C · UART รับ $GPRMC สถานะ A
3) แผงคุณสมบัติ: หัววัด 450 °C → โค้ดอ่าน 450.00 · GPS ย้ายไปเชียงใหม่ → $GPRMC ละติจูด 1847.29800 N · ปิด "มองเห็นท้องฟ้า" → $GPRMC สถานะ V
4) แผงผล ACS712 แสดงกระแส ≈ 1.5 A และความไว 185 mV/A · ไม่มี JavaScript error
ใช้: python3 tests/e2e/sensors4_ui.py <out-dir> [url] [desktop,mobile]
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

KINDS = [('max6675', 'max6675', 'j10', 'CS,GND,SCK,SO,VCC'), ('acs712', 'acs712', 'j10', 'GND,OUT,VCC'), ('gps', 'neo-6m', 'j10', 'GND,RX,TX,VCC')]

def nmea_ok(l):
    m = re.match(r'^\$(.*)\*([0-9A-F]{2})$', l)
    if not m: return False
    c = 0
    for ch in m.group(1): c ^= ord(ch)
    return f'{c:02X}' == m.group(2)

def fresh(page):
    page.goto(URL)
    page.wait_for_function('window.circuitLab !== undefined', timeout=30000)
    page.evaluate('localStorage.clear()'); page.reload()
    page.wait_for_function('window.circuitLab !== undefined', timeout=30000)
    time.sleep(0.6)
    if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')

def con(page): return page.evaluate("circuitLab.picoConsole || ''") or ''
def tlines(page): return [l.strip() for l in con(page).split('\n') if l.strip().startswith('T ')]
def rmc(page): return [l.strip()[2:] for l in con(page).split('\n') if l.strip().startswith('N $GPRMC')]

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
            check(f'{tag}: คลัง "{q}" → {kind} ({name.strip()[:44]}) → แตะรู {hole} → เสียบได้ · ปลายขาในโมเดลตรงข้อมูลขา', bool(m) and m['anchor'] == hole and m['tips'] == want, f'{m} want={want}')
            if kind == 'gps': page.screenshot(path=f'{OUT}/{tag}-sensors4-1-gps.png')

        # หัววัดเทอร์โมคัปเปิล: อุปกรณ์บนโต๊ะ
        open_lib('thermocouple')
        page.click('.lib-item[data-kind="thermocouple"]'); time.sleep(0.3)
        after_pick()
        page.evaluate("""() => { const v = circuitLab.view; v.controls.target.set(40, 0, 40); v.persp.position.set(40, 60, 90); v.controls.update(); v.requestRender(); }""")
        cam_still(page)
        qq = page.evaluate("""(() => { const v = circuitLab.view; const p = new v.camera.position.constructor(40, -2.4, 40); v.camera.updateMatrixWorld(); p.project(v.camera); const r = v.renderer.domElement.getBoundingClientRect(); return { x: r.left + (p.x + 1) / 2 * r.width, y: r.top + (1 - p.y) / 2 * r.height }; })()""")
        tap(qq['x'], qq['y'])
        try: page.wait_for_function("circuitLab.doc.parts.some(p => p.kind === 'thermocouple')", timeout=5000)
        except Exception: pass
        tc = page.evaluate("""(() => { const p = circuitLab.doc.parts.find(p => p.kind === 'thermocouple'); if (!p) return null; const g = circuitLab.view.partObjs.get(p.id);
          const tips = []; g.traverse((o) => { if (typeof o.userData.leadTip === 'string') tips.push(o.userData.leadTip); }); return { pl: p.placement.kind, tips: tips.sort().join(',') }; })()""")
        check(f'{tag}: วางหัววัดเทอร์โมคัปเปิลจากคลังบนโต๊ะ · ปลายสาย 2 เส้น (+ −)', bool(tc) and tc['pl'] == 'table' and tc['tips'] == '+,-', str(tc))

        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'sensors4-start.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("(circuitLab.picoConsole || '').includes('T 200.00') && /N \\$GPRMC,[0-9.]+,A,/.test(circuitLab.picoConsole || '')", timeout=240000)
        except Exception: pass
        T = tlines(page); R = rmc(page)
        okr = bool(R) and all(nmea_ok(l) for l in R) and any(l.split(',')[2] == 'A' and '1345.40200,N,10030.10800,E' in l for l in R)
        check(f'{tag}: เปิดไฟล์ Pico + MAX6675 + ACS712 + GPS → Run → SPI อ่าน 200.00 °C · UART รับ $GPRMC สถานะ A ตำแหน่งกรุงเทพฯ เช็กซัมถูก', bool(T) and T[-1].split()[1] == '200.00' and okr, (T[-1] if T else '') + ' | ' + (R[-1] if R else con(page)[-160:].replace('\n', ' ')))
        page.screenshot(path=f'{OUT}/{tag}-sensors4-2-run.png')

        def click(pid, sel):
            props(page, mobile, pid)
            try: page.locator(sel).first.scroll_into_view_if_needed(timeout=3000); page.locator(sel).first.click()
            except Exception as e: errors.append(f'{pid} {sel}: {e}')
            time.sleep(0.3)
        click('TC1', '#f-tc-450')
        if mobile: close_drawers(page)
        try: page.wait_for_function("(circuitLab.picoConsole || '').includes('T 450.00')", timeout=180000)
        except Exception: pass
        T = tlines(page)
        check(f'{tag}: ตั้งหัววัด 450 °C (หัวแร้ง) ในแผงคุณสมบัติ → โค้ดอ่าน MAX6675 ได้ 450.00', bool(T) and T[-1].split()[1] == '450.00', T[-1] if T else '')
        n0 = len(rmc(page))
        click('GPS1', '#f-gps-cnx')
        if mobile: close_drawers(page)
        try: page.wait_for_function("(circuitLab.picoConsole || '').includes('1847.29800,N,09859.11800,E')", timeout=180000)
        except Exception: pass
        R = rmc(page)
        check(f'{tag}: กด "เชียงใหม่" ในแผง GPS → $GPRMC ละติจูด 18°47.298′ N ลองจิจูด 98°59.118′ E', any('1847.29800,N,09859.11800,E' in l for l in R[n0:]), R[-1] if R else '')
        props(page, mobile, 'ACS1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        m = re.search(r'กระแส IP\+ → IP−\s*([0-9.]+)\s*A', rd)
        check(f'{tag}: แผงผล ACS712 แสดงกระแส ≈ 1.5 A และความไว 185 mV/A', bool(m) and abs(float(m.group(1)) - 1.515) < 0.02 and '185 mV/A' in rd, rd[:220].replace('\n', ' '))
        page.screenshot(path=f'{OUT}/{tag}-sensors4-3-props.png')
        if mobile: close_drawers(page)
        n1 = len(rmc(page))
        props(page, mobile, 'GPS1')
        try: page.locator('#f-sky').scroll_into_view_if_needed(timeout=3000); page.locator('#f-sky').click()
        except Exception as e: errors.append(f'sky: {e}')
        time.sleep(0.3)
        if mobile: close_drawers(page)
        try: page.wait_for_function(f"(() => {{ const r = (circuitLab.picoConsole || '').split('\\n').filter(l => l.trim().startsWith('N $GPRMC')); return r.length > {n1} && r.slice({n1}).some(l => l.includes('$GPRMC,,V,')); }})()", timeout=180000)
        except Exception: pass
        R = rmc(page)
        check(f'{tag}: ปิด "มองเห็นท้องฟ้า" (ในอาคาร) → $GPRMC สถานะ V ไม่มีตำแหน่ง', any(l.startswith('$GPRMC,,V,') and nmea_ok(l) for l in R[n1:]), R[-1] if R else '')
        page.click('#btn-stop'); time.sleep(0.3)
        check(f'{tag}: ไม่มี JavaScript error', not errors, str(errors[:3]))
        browser.close()

for m in MODES: run(m == 'mobile')
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
