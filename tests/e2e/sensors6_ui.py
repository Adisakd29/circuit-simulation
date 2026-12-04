"""E2E เซนเซอร์ชุด 6 (รอบ 92): VL6180X — เดสก์ท็อป 1440×900 และมือถือ 390×844 + touch
1) คลังอุปกรณ์: VL6180X → แตะรู → เสียบได้ · ปลายขาในโมเดลตรงข้อมูลขา
2) เปิดไฟล์ตั้งต้น (Pico + VL6180X เป้าเทา 50 mm + โค้ด MicroPython) → Run → ID 0xb4 · วัดต่อเนื่องจากขา GPIO1 คาบ 100 ms · ระยะ 50 · แสง 300 lx
3) แผงคุณสมบัติ: "การ์ดขาว" + ระยะ 120 mm → ระยะ 120 · "การ์ดดำ" ที่ 120 mm ยังวัดได้ · ไม่มีเป้า → รหัส 7 (max convergence) · แผงผลแสดงรหัสผิดพลาด
4) ไม่มี JavaScript error
ใช้: python3 tests/e2e/sensors6_ui.py <out-dir> [url] [desktop,mobile]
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

KINDS = [('vl6180x', 'vl6180x', 'j10', 'GND,GPIO1,SCL,SDA,SHDN,VIN')]

def fresh(page):
    page.goto(URL)
    page.wait_for_function('window.circuitLab !== undefined', timeout=30000)
    page.evaluate('localStorage.clear()'); page.reload()
    page.wait_for_function('window.circuitLab !== undefined', timeout=30000)
    time.sleep(0.6)
    if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')

def con(page): return page.evaluate("circuitLab.picoConsole || ''")
def rlines(page): return [l.strip().replace('>>> ', '') for l in con(page).split('\n') if l.strip().replace('>>> ', '').startswith('R ')]
def rv(l):
    t = l.split()
    return int(t[1]), int(t[3])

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
              return { anchor: p.placement.anchor, tips: tips.sort().join(','), plate: !!g.userData.tofTarget }; }""", kind)
            check(f'{tag}: คลัง "{q}" → {kind} ({name.strip()[:48]}) → แตะรู {hole} → เสียบได้ · ปลายขาในโมเดลตรงข้อมูลขา · มีแผ่นเป้าในฉาก', bool(m) and m['anchor'] == hole and m['tips'] == want and m['plate'], f'{m} want={want}')
            page.screenshot(path=f'{OUT}/{tag}-sensors6-1-{kind}.png')

        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'sensors6-start.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("(circuitLab.picoConsole || '').includes('C 50 P') && /R 50 S 0 T [0-9]+ L 300.0/.test(circuitLab.picoConsole || '')", timeout=240000)
        except Exception: pass
        c = con(page)
        check(f'{tag}: เปิดไฟล์ Pico + VL6180X → Run → ID 0xb4 · วัดต่อเนื่องรอขา GPIO1 คาบ 100 ms · ระยะ 50 mm สถานะ 0 · แสง 300 lx', 'ID 0xb4 F 1' in c and 'C 50 P 100 100' in c and 'R 50 S 0 T 81 L 300.0' in c, c[-240:].replace('\n', ' '))
        page.screenshot(path=f'{OUT}/{tag}-sensors6-2-run.png')

        def click(pid, sel):
            props(page, mobile, pid)
            try: page.locator(sel).first.scroll_into_view_if_needed(timeout=3000); page.locator(sel).first.click()
            except Exception as e: errors.append(f'{pid} {sel}: {e}')
            time.sleep(0.3)
        def wait_r(pred_js, timeout=120000):
            try: page.wait_for_function(f"(() => {{ const r = (circuitLab.picoConsole || '').split('\\n').map(l => l.trim().replace('>>> ', '')).filter(l => l.startsWith('R ')); return r.slice(-2).length === 2 && r.slice(-2).every(l => {pred_js}); }})()", timeout=timeout)
            except Exception: pass
        click('TOF1', '#f-tof-white')
        # ระยะ 120 mm ผ่านแถบเลื่อนในแผง (ตั้งค่าตามข้อมูลของแถบ)
        props(page, mobile, 'TOF1')
        sld = page.locator('#f-distance').first
        ok_sl = False
        try:
            sld.scroll_into_view_if_needed(timeout=3000)
            sld.evaluate("(el) => { el.value = '120'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }")
            ok_sl = True
        except Exception as e: errors.append(f'distance slider: {e}')
        if mobile: close_drawers(page)
        wait_r("l.startsWith('R 120 S 0 ')")
        R = rlines(page)
        check(f'{tag}: "การ์ดขาว 88 %" + แถบระยะ 120 mm ในแผงคุณสมบัติ → โค้ดอ่านระยะ 120 สถานะ 0', ok_sl and bool(R) and rv(R[-1]) == (120, 0), str(R[-2:]))
        click('TOF1', '#f-tof-black')
        if mobile: close_drawers(page)
        wait_r("l.startsWith('R 120 S 0 ') && Number(l.split(' ')[5]) > 150")
        R = rlines(page)
        check(f'{tag}: "การ์ดดำ 3 %" ที่ 120 mm → ยังวัดได้ 120 แต่ใช้เวลาวัดนานขึ้น (ลู่เข้า ≈ 15 ms)', bool(R) and rv(R[-1]) == (120, 0) and int(R[-1].split()[5]) > 150, str(R[-2:]))
        props(page, mobile, 'TOF1')
        try: page.locator('#f-tof-target').scroll_into_view_if_needed(timeout=3000); page.locator('#f-tof-target').click()
        except Exception as e: errors.append(f'target: {e}')
        time.sleep(0.3)
        if mobile: close_drawers(page)
        wait_r("l.startsWith('R 255 S 7 ')")
        R = rlines(page)
        props(page, mobile, 'TOF1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: เอาเป้าออก → โค้ดได้ 255 สถานะ 7 · แผงผลแสดง "max convergence"', bool(R) and rv(R[-1]) == (255, 7) and 'max convergence' in rd, str(R[-1:]) + ' | ' + rd[:200].replace('\n', ' '))
        page.screenshot(path=f'{OUT}/{tag}-sensors6-3-props.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(0.3)
        check(f'{tag}: ไม่มี JavaScript error', not errors, str(errors[:3]))
        browser.close()

for m in MODES: run(m == 'mobile')
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
