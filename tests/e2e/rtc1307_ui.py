"""E2E อุปกรณ์ชุด 8 (รอบ 97): Tiny RTC (DS1307 + AT24C32) — เดสก์ท็อป 1440×900 และมือถือ 390×844 + touch
1) คลังอุปกรณ์: "ds1307" → แตะรู j10 → เสียบได้ · ปลายขาในโมเดลตรงข้อมูลขา (SQ DS SCL SDA VCC GND BAT) · มีรังถ่าน + แบตในฉาก
2) เปิดไฟล์ Uno + RTClib (ชิปใหม่ CH = 1) → Run → RUN 0 → adjust → ข้ามปี 2026 → 2027 · SQ 1 Hz นับด้วย INT0 · แผงผล: เวลาในชิป, ชาร์จแบต LIR2032
3) แผงคุณสมบัติ: เปลี่ยนแบตเป็น CR2032 (ไดโอดชาร์จยังอยู่) → คำเตือนอันตราย "กำลังชาร์จแบต CR2032" · ถอดไดโอด → คำเตือนหาย
4) เปิดไฟล์ Pico 3.3 V + CR2032 → Run → scan พบแค่ 0x50 · แผงเตือน VCC < VPF · ไม่มี JavaScript error
ใช้: python3 tests/e2e/rtc1307_ui.py <out-dir> [url] [desktop,mobile]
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
DIAG = "(circuitLab.freshSim ? circuitLab.freshSim.analysis.diagnostics : []).filter(d => d.partId === 'RTC1').map(d => d.severity + ': ' + d.message)"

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
        page.fill('#lib-search', 'ds1307'); time.sleep(0.3)
        loc = page.locator('.lib-item[data-kind="ds1307"]')
        name = loc.first.inner_text().split('\n')[0] if loc.count() else ''
        if loc.count(): loc.first.click(); time.sleep(0.3)
        if mobile:
            try: page.wait_for_function("!document.querySelector('.panel.left').classList.contains('open')", timeout=5000)
            except Exception: close_drawers(page)
            time.sleep(0.4)
        focus(page, 'j10', 22)
        p = page.evaluate(SCREEN_OF, {'kind': 'hole', 'boardId': 'bb1', 'hole': 'j10'})
        tap(p['x'], p['y'])
        try: page.wait_for_function("circuitLab.doc.parts.some(p => p.kind === 'ds1307')", timeout=5000)
        except Exception: pass
        m = page.evaluate("""() => { const p = circuitLab.doc.parts.find(p => p.kind === 'ds1307'); if (!p) return null; const g = circuitLab.view.partObjs.get(p.id);
          const tips = []; g.traverse((o) => { if (typeof o.userData.leadTip === 'string') tips.push(o.userData.leadTip); });
          return { anchor: p.placement.anchor, tips: tips.sort().join(','), cell: !!g.userData.rtcCell }; }""")
        want = 'BAT,DS,GND,SCL,SDA,SQ,VCC'
        check(f'{tag}: คลัง "ds1307" → {name.strip()[:40]} → แตะรู j10 → เสียบได้ · ปลายขาในโมเดลตรงข้อมูลขา · มีแบตในรังถ่าน', bool(m) and m['anchor'] == 'j10' and m['tips'] == want and m['cell'], f'{m} want={want}')
        page.screenshot(path=f'{OUT}/{tag}-rtc-1-place.png')

        # 2) Uno + RTClib
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'rtc1307-uno.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("(circuitLab.unoConsole || '').includes('T 2027-01-01 00:00:01')", timeout=180000, polling=300)
        except Exception: pass
        c = page.evaluate("circuitLab.unoConsole || ''")
        t = lines(c, 'T ')
        ok = 'RUN 0' in c and 'SQW 10' in c and 'NV 5A 11 22 33' in c and bool(t) and t[0] == 'T 2026-12-31 23:59:58 W 4 K 0' and 'T 2027-01-01 00:00:01 W 5 K 3' in t
        check(f'{tag}: Uno + RTClib → RUN 0 (CH = 1) → adjust → ข้ามปีเป็น 2027-01-01 วันในสัปดาห์ 4 → 5 · SQ 1 Hz นับด้วย INT0 · NVRAM', ok, c[-260:].replace('\n', ' '))
        props(page, mobile, 'RTC1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: แผงผล: เวลาในชิป 2027-01-01 · ขา SQ คลื่น 1 Hz · ชาร์จแบต LIR2032 (mA)', '2027-01-01' in rd and '1 Hz' in rd and 'ชาร์จ' in rd and 'mA' in rd, rd[:400].replace('\n', ' | '))
        page.screenshot(path=f'{OUT}/{tag}-rtc-2-uno.png')
        def click(sel):
            props(page, mobile, 'RTC1')
            try: page.locator(sel).first.scroll_into_view_if_needed(timeout=3000); page.locator(sel).first.click()
            except Exception as e: errors.append(f'{sel}: {e}')
            time.sleep(0.3)
        click('#f-rtc-cr2032')
        try: page.wait_for_function(f"({DIAG}).some(m => m.startsWith('danger') && m.includes('CR2032'))", timeout=30000, polling=300)
        except Exception: pass
        dg = page.evaluate(DIAG)
        check(f'{tag}: แผงคุณสมบัติ → แบต CR2032 (ไดโอดชาร์จยังอยู่) → คำเตือนอันตราย "กำลังชาร์จแบต CR2032"', any(d.startswith('danger') and 'CR2032' in d for d in dg), str(dg)[:300])
        click('#f-rtc-diode')
        try: page.wait_for_function(f"!({DIAG}).some(m => m.startsWith('danger'))", timeout=30000, polling=300)
        except Exception: pass
        dg = page.evaluate(DIAG)
        check(f'{tag}: ถอดไดโอดชาร์จ D1 → คำเตือนอันตรายหาย', not any(d.startswith('danger') for d in dg), str(dg)[:300])
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(1.0)

        # 4) Pico 3.3 V + CR2032
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'rtc1307-pico.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("(circuitLab.picoConsole || '').includes('ERR')", timeout=120000, polling=300)
        except Exception: pass
        c = page.evaluate("circuitLab.picoConsole || ''")
        try: page.wait_for_function(f"({DIAG}).some(m => m.includes('VPF'))", timeout=20000, polling=300)
        except Exception: pass
        dg = page.evaluate(DIAG)
        check(f'{tag}: Pico 3.3 V + CR2032 → scan พบแค่ EEPROM 0x50 · อ่าน 0x68 = OSError · แผงเตือน VCC < VPF', lines(c, 'SCAN ')[:1] == ['SCAN 0x50'] and bool(lines(c, 'ERR ')) and any('VPF' in d for d in dg), c[-200:].replace('\n', ' ') + ' | ' + str(dg)[:200])
        page.screenshot(path=f'{OUT}/{tag}-rtc-3-pico.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(1.0)
        check(f'{tag}: ไม่มี JavaScript error', not errors, str(errors[:3]))
        browser.close()

for m in MODES: run(m == 'mobile')
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
