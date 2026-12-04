"""E2E RC522 + บัตร UID 7 ไบต์ (รอบ 94) — เดสก์ท็อป 1440×900 และมือถือ 390×844 + touch
1) เปิดไฟล์ตั้งต้น (Pico + RC522 + บัตร Ultralight + ไดรเวอร์ MicroPython เลือกบัตร 2 ระดับ) → Run
   → UID 7 ไบต์ ATQA 44 SAK 00 · อ่าน/เขียนหน้า 4 ตัวนับเพิ่ม · GET_VERSION ไม่ตอบ · ในฉากมีบัตร
2) แผงคุณสมบัติ: "แตะสติกเกอร์ NTAG213" → สติกเกอร์ในฉาก · โค้ดอ่าน UID ของสติกเกอร์ + GET_VERSION 00 04 04 02 01 00 0F 03
3) เปลี่ยน UID สติกเกอร์ในช่อง (7 ไบต์) → แตะใหม่ → โค้ดเห็น UID ใหม่ · UID ผิดรูปแบบ (4 ไบต์) ถูกปฏิเสธ
4) "แตะบัตรขาว" → บัตร MIFARE Classic เดิม (SAK 08) ยังใช้ได้ · แผงผลแสดงชนิดบัตร · ไม่มี JavaScript error
ใช้: python3 tests/e2e/rfid7_ui.py <out-dir> [url] [desktop,mobile]
"""
import os, sys, time
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from i2c_common import close_drawers, props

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

def ulines(page): return [l.strip().replace('>>> ', '') for l in page.evaluate("circuitLab.picoConsole || ''").split('\n') if l.strip().replace('>>> ', '').startswith('U ')]
def wait_u(page, js, timeout=120000):
    try: page.wait_for_function(f"(() => {{ const u = (circuitLab.picoConsole || '').split('\\n').map(l => l.trim().replace('>>> ', '')).filter(l => l.startsWith('U ')); return {js}; }})()", timeout=timeout, polling=250)
    except Exception: pass

def run(mobile):
    tag = 'mobile' if mobile else 'desktop'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = browser.new_context(viewport={'width': 390, 'height': 844} if mobile else {'width': 1440, 'height': 900}, has_touch=mobile, is_mobile=mobile, device_scale_factor=1)
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'rfid7-start.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        wait_u(page, "u.length >= 3")
        u = ulines(page)
        cs = [int(l.split(' C ')[1].split()[0]) for l in u if ' C ' in l]
        ok = len(u) >= 3 and all(l.startswith('U 04 A2 3C 1A 5B 6E 80 Q 44 S 00 ') and l.endswith(' W 1 P0 04 A2 3C 12 1A 5B 6E 80 AF 48 00 00 V none') for l in u) and all(cs[i + 1] == cs[i] + 1 for i in range(len(cs) - 1))
        scene = page.evaluate("!!circuitLab.view.partObjs.get('RF1').userData.rfCard")
        check(f'{tag}: เปิดไฟล์ Pico + RC522 + บัตร Ultralight → Run → UID 7 ไบต์ ATQA 44 SAK 00 · เขียนหน้า 4 ตัวนับเพิ่มทุกรอบ · GET_VERSION ไม่ตอบ · มีบัตรในฉาก', ok and scene, str(u[-2:]))
        page.screenshot(path=f'{OUT}/{tag}-rfid7-1-ul.png')

        def click(sel):
            props(page, mobile, 'RF1')
            try: page.locator(sel).first.scroll_into_view_if_needed(timeout=3000); page.locator(sel).first.click()
            except Exception as e: errors.append(f'{sel}: {e}')
            time.sleep(0.3)
            if mobile: close_drawers(page)

        click('#f-rf-ntag')
        wait_u(page, "u.some(l => l.startsWith('U 04 7F 2D 9A 61 3B 80 '))")
        nt = [l for l in ulines(page) if l.startswith('U 04 7F 2D 9A 61 3B 80 ')]
        st = page.evaluate("(() => { const g = circuitLab.view.partObjs.get('RF1'); const m = g.userData.rfCard; return m ? m.geometry.type : null; })()")
        check(f'{tag}: "แตะสติกเกอร์ NTAG213" → สติกเกอร์กลมในฉาก · โค้ดอ่าน UID 04 7F 2D 9A 61 3B 80 + GET_VERSION 00 04 04 02 01 00 0F 03', bool(nt) and nt[0].endswith('V 00 04 04 02 01 00 0F 03') and st == 'CylinderGeometry', f'{nt[:1]} {st}')
        page.screenshot(path=f'{OUT}/{tag}-rfid7-2-ntag.png')

        # UID ผิดรูปแบบถูกปฏิเสธ แล้วตั้ง UID ใหม่ 7 ไบต์
        props(page, mobile, 'RF1')
        bad_ok = new_ok = False
        try:
            f = page.locator('#f-uidNtag')
            f.scroll_into_view_if_needed(timeout=3000)
            f.fill('11 22 33 44'); f.dispatch_event('change'); time.sleep(0.3)
            bad_ok = page.evaluate("circuitLab.doc.parts.find(p => p.id === 'RF1').params.uidNtag") == '04 7F 2D 9A 61 3B 80' and 'invalid' in (f.get_attribute('class') or '')
            f.fill('04:11:22:33:44:55:66'); f.dispatch_event('change'); time.sleep(0.4)
            new_ok = page.evaluate("circuitLab.doc.parts.find(p => p.id === 'RF1').params.uidNtag") == '04 11 22 33 44 55 66'
        except Exception as e: errors.append(f'uid: {e}')
        if mobile: close_drawers(page)
        wait_u(page, "u.some(l => l.startsWith('U 04 11 22 33 44 55 66 '))")
        nn = [l for l in ulines(page) if l.startswith('U 04 11 22 33 44 55 66 ')]
        check(f'{tag}: UID 4 ไบต์ในช่อง NTAG213 ถูกปฏิเสธ · ตั้ง "04:11:22:33:44:55:66" → แปลงรูปแบบ แล้วโค้ดอ่าน UID ใหม่ (BCC ใหม่ในหน้า 0)', bad_ok and new_ok and bool(nn) and ' P0 04 11 22 BF ' in nn[0], f'bad={bad_ok} new={new_ok} {nn[:1]}')

        click('#f-rf-card')
        wait_u(page, "u.some(l => l.startsWith('U 93 4A 1C 7E Q 04 S 08 '))")
        cl = [l for l in ulines(page) if l.startswith('U 93 4A 1C 7E ')]
        props(page, mobile, 'RF1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: "แตะบัตรขาว" → บัตร MIFARE Classic (UID 4 ไบต์ SAK 08) ยังอ่าน/เขียนได้ · แผงผลแสดง "บัตรขาว (MIFARE Classic 1K)"', bool(cl) and cl[0].endswith(' W 1') and 'บัตรขาว (MIFARE Classic 1K)' in rd, f'{cl[:1]} | {rd[:160]}'.replace('\n', ' '))
        page.screenshot(path=f'{OUT}/{tag}-rfid7-3-props.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(0.3)
        check(f'{tag}: ไม่มี JavaScript error', not errors, str(errors[:3]))
        browser.close()

for m in MODES: run(m == 'mobile')
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
