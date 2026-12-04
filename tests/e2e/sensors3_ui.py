"""E2E เซนเซอร์ชุด 3 (รอบ 89): DS18B20 · HX711 + โหลดเซลล์ · ตัวรับ IR + รีโมต — เดสก์ท็อป 1440×900 และมือถือ 390×844 + touch
1) คลังอุปกรณ์: DS18B20 / HX711 / ตัวรับ IR → แตะรู → เสียบได้ · ปลายขาในโมเดลตรงข้อมูลขา · โหลดเซลล์วางบนโต๊ะ
2) เปิดไฟล์ตั้งต้น (Pico + DS18B20 ×2 + HX711 + โหลดเซลล์ + ตัวรับ IR + โค้ด MicroPython) → Run → ds18x20.scan() พบ 2 ROM · 28 / −10.125 °C · ค่าดิบ HX711 ตามน้ำหนัก 0 g
3) กดปุ่ม "2" ที่รีโมตในแผงคุณสมบัติ → โค้ดถอดรหัส NEC 00:18 · ตั้ง DS1 = 100 °C และวาง 1 kg บนจาน → ค่าที่โค้ดอ่านเปลี่ยนตาม
4) แผงผล: HX711 แสดง E+ และช่อง A × 128 · DS18B20 แสดงตัวดึงขึ้น 4.7 kΩ · ไม่มี JavaScript error
ใช้: python3 tests/e2e/sensors3_ui.py <out-dir> [url] [desktop,mobile]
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

KINDS = [('ds18b20', 'ds18b20', 'j10', 'DQ,GND,VDD'), ('hx711', 'hx711', 'j10', 'DT,GND,SCK,VCC'), ('irrecv', 'vs1838b', 'j10', 'GND,OUT,VS')]
# ค่าดิบ HX711 ที่ควรได้: (เอาต์พุตพิกัด 1 mV/V × น้ำหนัก/5 kg + ค่าศูนย์ 0.05 mV/V) × 128 × 2²⁴
def exp_code(load): return (1e-3 * load / 5000 + 0.05e-3) * 128 * 2 ** 24

def fresh(page):
    page.goto(URL)
    page.wait_for_function('window.circuitLab !== undefined', timeout=30000)
    page.evaluate('localStorage.clear()'); page.reload()
    page.wait_for_function('window.circuitLab !== undefined', timeout=30000)
    time.sleep(0.6)
    if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')

def lines(page):
    txt = page.evaluate("circuitLab.picoConsole || ''") or ''
    return [l.strip() for l in txt.split('\n') if re.match(r'^T -?\d', l.strip())]

def field(l, k):
    t = l.split()
    return t[t.index(k) + 1] if k in t else ''

def temps(l):
    try: return sorted(float(x) for x in l.split()[1:3])
    except Exception: return []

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
            if kind == 'hx711': page.screenshot(path=f'{OUT}/{tag}-sensors3-1-hx711.png')

        # โหลดเซลล์: อุปกรณ์บนโต๊ะ
        open_lib('load cell')
        page.click('.lib-item[data-kind="loadcell"]'); time.sleep(0.3)
        after_pick()
        page.evaluate("""() => { const v = circuitLab.view; v.controls.target.set(40, 0, 40); v.persp.position.set(40, 60, 90); v.controls.update(); v.requestRender(); }""")
        cam_still(page)
        qq = page.evaluate("""(() => { const v = circuitLab.view; const p = new v.camera.position.constructor(40, -2.4, 40); v.camera.updateMatrixWorld(); p.project(v.camera); const r = v.renderer.domElement.getBoundingClientRect(); return { x: r.left + (p.x + 1) / 2 * r.width, y: r.top + (1 - p.y) / 2 * r.height }; })()""")
        tap(qq['x'], qq['y'])
        try: page.wait_for_function("circuitLab.doc.parts.some(p => p.kind === 'loadcell')", timeout=5000)
        except Exception: pass
        lc = page.evaluate("""(() => { const p = circuitLab.doc.parts.find(p => p.kind === 'loadcell'); if (!p) return null; const g = circuitLab.view.partObjs.get(p.id);
          const tips = []; g.traverse((o) => { if (typeof o.userData.leadTip === 'string') tips.push(o.userData.leadTip); }); return { pl: p.placement.kind, tips: tips.sort().join(',') }; })()""")
        check(f'{tag}: วางโหลดเซลล์จากคลังบนโต๊ะ · ปลายสาย 4 เส้น (E+ E− A+ A−)', bool(lc) and lc['pl'] == 'table' and lc['tips'] == 'A+,A-,E+,E-', str(lc))

        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'sensors3-start.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("((circuitLab.picoConsole || '').match(/\\nT -?\\d/g) || []).length >= 2", timeout=180000)
        except Exception: pass
        con = page.evaluate("circuitLab.picoConsole || ''") or ''
        L = lines(page)
        b0 = L[-1] if L else ''
        rom = re.search(r'ROMS (\d) ([0-9A-F ]+)', con)
        w0 = float(field(b0, 'W') or 'nan')
        ok0 = bool(rom) and rom.group(1) == '2' and temps(b0) == [-10.125, 28.0] and abs(w0 - exp_code(0)) / exp_code(0) < 1e-3
        check(f'{tag}: เปิดไฟล์ Pico + DS18B20 ×2 + HX711 + ตัวรับ IR → Run → scan พบ 2 ROM · 28 / −10.125 °C · ค่าดิบ HX711 ตามจานว่าง', ok0, b0 + ' | ' + con[-160:].replace('\n', ' '))
        page.screenshot(path=f'{OUT}/{tag}-sensors3-2-run.png')

        def click(pid, sel):
            props(page, mobile, pid)
            try: page.locator(sel).first.scroll_into_view_if_needed(timeout=3000); page.locator(sel).first.click()
            except Exception as e: errors.append(f'{pid} {sel}: {e}')
            time.sleep(0.3)
        click('IR1', '#f-ir-18')
        st = page.inner_text('#status-msg') if page.locator('#status-msg').count() else ''
        if mobile: close_drawers(page)
        try: page.wait_for_function("(circuitLab.picoConsole || '').includes('IR 00:18:1')", timeout=120000)
        except Exception: pass
        L = lines(page)
        check(f'{tag}: กดปุ่ม "2" ที่รีโมตในแผงคุณสมบัติ → โค้ดถอดรหัส NEC ที่อยู่ 00 คำสั่ง 18', bool(L) and field(L[-1], 'IR').startswith('00:18:1'), (L[-1] if L else '') + ' | ' + st)
        click('DS1', '#f-ds-100')
        if mobile: close_drawers(page)
        click('LC1', '#f-lc-1000')
        if mobile: close_drawers(page)
        try: page.wait_for_function("(() => { const l = (circuitLab.picoConsole || '').trim().split('\\n').pop(); return l.startsWith('T ') && l.includes('100.0000'); })()", timeout=180000)
        except Exception: pass
        n1 = len(lines(page))
        try: page.wait_for_function(f"((circuitLab.picoConsole || '').match(/\\nT -?\\d/g) || []).length >= {n1 + 1}", timeout=120000)
        except Exception: pass
        L = lines(page)
        a0 = L[-1] if L else ''
        w1 = float(field(a0, 'W') or 'nan')
        check(f'{tag}: ตั้ง DS1 = 100 °C (ชิปน้ำเดือด) และวาง 1 kg บนจาน → ค่าที่โค้ดอ่านเปลี่ยนตาม', temps(a0) == [-10.125, 100.0] and abs(w1 - exp_code(1000)) / exp_code(1000) < 1e-3, a0)
        props(page, mobile, 'HX1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: แผงผล HX711 แสดง E+ (AVDD) และช่อง A × 128', 'E+ (AVDD)' in rd and 'A × 128' in rd, rd[:200].replace('\n', ' '))
        page.screenshot(path=f'{OUT}/{tag}-sensors3-3-props.png')
        props(page, mobile, 'DS1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: แผงผล DS18B20 แสดงตัวดึงขึ้น 4.7 kΩ และค่าใน scratchpad 100 °C', '4.7' in rd and '100 °C' in rd, rd[:220].replace('\n', ' '))
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(0.3)
        check(f'{tag}: ไม่มี JavaScript error', not errors, str(errors[:3]))
        browser.close()

for m in MODES: run(m == 'mobile')
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
