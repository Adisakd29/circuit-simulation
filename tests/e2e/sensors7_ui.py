"""E2E อุปกรณ์ชุด 7 (รอบ 93): โมดูล microSD — เดสก์ท็อป 1440×900 และมือถือ 390×844 + touch
1) คลังอุปกรณ์: microSD → แตะรู → เสียบได้ · ปลายขาในโมเดลตรงข้อมูลขา · มีบัตรในฉาก
2) เปิดไฟล์ตั้งต้น (Pico + โมดูล microSD + โค้ด MicroPython บันทึก log.csv ทุก 0.3 s ด้วย sdcard.py + os.VfsFat) → Run
   → MOUNT ['README.TXT'] · บรรทัด N เพิ่มขึ้น · แผงผลแสดงบัตร "พร้อมใช้งาน", FAT32 และไฟล์ /log.csv ที่โปรแกรมเขียน
3) ถอดบัตรในแผง → โค้ดได้ OSError · เสียบกลับ → โค้ดเริ่มบัตรใหม่ (MOUNT) ไฟล์ log.csv เดิมยังอยู่และต่อท้ายได้
4) เพิ่มไฟล์เริ่มต้น CONFIG.TXT → บัตรใหม่ → โค้ด mount ใหม่เห็น CONFIG.TXT · เลือกบัตร SDSC 1 GB → แผงแสดง FAT16
5) ไม่มี JavaScript error
ใช้: python3 tests/e2e/sensors7_ui.py <out-dir> [url] [desktop,mobile]
"""
import os, re, sys, time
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

def con(page): return page.evaluate("circuitLab.picoConsole || ''")
def clines(page, p): return [l.strip().replace('>>> ', '') for l in con(page).split('\n') if l.strip().replace('>>> ', '').startswith(p)]
def nmax(page):
    v = [int(l.split()[1]) for l in clines(page, 'N ') if re.fullmatch(r'N \d+', l)]
    return max(v) if v else -1
def wait_con(page, js, timeout=180000):
    try: page.wait_for_function(f"(() => {{ const c = circuitLab.picoConsole || ''; return {js}; }})()", timeout=timeout, polling=250)
    except Exception: pass
def sdfiles(page): return page.evaluate("(circuitLab.freshSim?.analysis?.wire?.SD1?.files || []).map(f => [f.path, f.size, f.text ?? null])")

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

        # 1) คลังอุปกรณ์
        fresh(page)
        if mobile: page.click('#btn-left'); time.sleep(0.3)
        page.click('#tab-lib'); time.sleep(0.2)
        page.fill('#lib-search', 'microsd'); time.sleep(0.3)
        loc = page.locator('.lib-item[data-kind="microsd"]')
        name = loc.first.inner_text().split('\n')[0] if loc.count() else ''
        if loc.count(): loc.first.click(); time.sleep(0.3)
        if mobile:
            try: page.wait_for_function("!document.querySelector('.panel.left').classList.contains('open')", timeout=5000)
            except Exception: close_drawers(page)
            time.sleep(0.4)
        focus(page, 'j10', 22)
        p = page.evaluate(SCREEN_OF, {'kind': 'hole', 'boardId': 'bb1', 'hole': 'j10'})
        tap(p['x'], p['y'])
        try: page.wait_for_function("circuitLab.doc.parts.some(p => p.kind === 'microsd')", timeout=5000)
        except Exception: pass
        m = page.evaluate("""() => { const p = circuitLab.doc.parts.find(p => p.kind === 'microsd'); if (!p) return null; const g = circuitLab.view.partObjs.get(p.id);
          const tips = []; g.traverse((o) => { if (typeof o.userData.leadTip === 'string') tips.push(o.userData.leadTip); });
          return { anchor: p.placement.anchor, tips: tips.sort().join(','), card: !!g.userData.sdCard }; }""")
        check(f'{tag}: คลัง "microsd" → ({name.strip()[:48]}) → แตะรู j10 → เสียบได้ · ปลายขาในโมเดลตรงข้อมูลขา · มีบัตรในฉาก', bool(m) and m['anchor'] == 'j10' and m['tips'] == 'CS,GND,MISO,MOSI,SCK,VCC' and m['card'], str(m))
        page.screenshot(path=f'{OUT}/{tag}-sensors7-1-lib.png')

        # 2) ไฟล์ตั้งต้น → Run
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'sensors7-start.json')); time.sleep(1.5)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        if mobile: close_drawers(page)
        page.click('#btn-run')
        wait_con(page, "c.includes(\"MOUNT ['README.TXT']\") && /\\nN 3\\b/.test(c)")
        c = con(page)
        try: page.wait_for_function("(circuitLab.freshSim?.analysis?.wire?.SD1?.files || []).some(f => f.path === '/log.csv' && f.size > 0)", timeout=30000)
        except Exception: pass
        fl = sdfiles(page)
        log = next((f for f in fl if f[0] == '/log.csv'), None)
        check(f"{tag}: เปิดไฟล์ Pico + microSD → Run → MOUNT ['README.TXT'] · บันทึก N 0…3 · บัตรมี /log.csv ที่โปรแกรมเขียน (บรรทัดตรงกับที่พิมพ์)", "MOUNT ['README.TXT']" in c and nmax(page) >= 3 and bool(log) and log[2] is not None and log[2].startswith('0,') and log[2].count('\n') >= 3, c[-200:].replace('\n', ' ') + f' | {fl}')
        props(page, mobile, 'SD1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: แผงผล: บัตร SDHC 8 GB "พร้อมใช้งาน" · FAT32 · แสดงไฟล์ /log.csv และ /README.TXT', 'พร้อมใช้งาน' in rd and 'FAT32' in rd and '/log.csv' in rd and '/README.TXT' in rd, rd[:400].replace('\n', ' | '))
        page.screenshot(path=f'{OUT}/{tag}-sensors7-2-run.png')

        def click(sel):
            props(page, mobile, 'SD1')
            try: page.locator(sel).first.scroll_into_view_if_needed(timeout=3000); page.locator(sel).first.click()
            except Exception as e: errors.append(f'{sel}: {e}')
            time.sleep(0.3)
            if mobile: close_drawers(page)

        # 3) ถอดบัตร → OSError · เสียบกลับ → MOUNT ใหม่ ข้อมูลเดิมยังอยู่
        n_before = nmax(page)
        click('#f-sd-inserted')
        wait_con(page, "(c.match(/ERR /g) || []).length >= 1", 60000)
        ins = page.evaluate("circuitLab.doc.parts.find(p => p.id === 'SD1').params.inserted")
        check(f'{tag}: ถอดบัตรในแผง → โค้ดได้ OSError (ERR) · หยุดบันทึก', ins is False and len(clines(page, 'ERR ')) >= 1, str(clines(page, 'ERR ')[-2:]))
        click('#f-sd-inserted')
        wait_con(page, "(c.match(/MOUNT /g) || []).length >= 2", 120000)
        n_mid = nmax(page)
        wait_con(page, f"(() => {{ const v = [...c.matchAll(/\\nN (\\d+)/g)].map(m => +m[1]); return v.length && Math.max(...v) >= {n_mid + 2}; }})()", 60000)
        try: page.wait_for_function(f"(circuitLab.freshSim?.analysis?.wire?.SD1?.files || []).some(f => f.path === '/log.csv' && (f.text || '').split('\\n').length > {n_before + 3})", timeout=30000)
        except Exception: pass
        fl = sdfiles(page)
        log = next((f for f in fl if f[0] == '/log.csv'), None)
        ms = clines(page, 'MOUNT ')
        check(f"{tag}: เสียบบัตรกลับ → โค้ดเริ่มบัตรใหม่ (MOUNT ครั้งที่ 2 เห็น log.csv) · บันทึกต่อ · ไฟล์มีทั้งข้อมูลก่อนถอดและหลังเสียบ", len(ms) >= 2 and 'log.csv' in ms[1] and bool(log) and log[2] is not None and log[2].startswith('0,') and log[2].count('\n') > n_before + 2, f'{ms[-2:]} n={n_before}->{nmax(page)} lines={log[2].count(chr(10)) if log and log[2] else None}')

        # 4) ไฟล์เริ่มต้นใหม่ → บัตรใหม่ · บัตร SDSC
        props(page, mobile, 'SD1')
        ok_f = True
        try:
            page.locator('#f-sd-fname').scroll_into_view_if_needed(timeout=3000)
            page.fill('#f-sd-fname', 'config.txt'); page.fill('#f-sd-ftext', 'rate=5')
            page.locator('#f-sd-fsave').click(); time.sleep(0.4)
        except Exception as e: ok_f = False; errors.append(f'file edit: {e}')
        if mobile: close_drawers(page)
        files = page.evaluate("circuitLab.doc.parts.find(p => p.id === 'SD1').params.files.map(f => f.name)")
        wait_con(page, "c.includes(\"MOUNT ['CONFIG.TXT', 'README.TXT']\")", 120000)
        check(f"{tag}: เพิ่มไฟล์เริ่มต้น config.txt (แปลงเป็น CONFIG.TXT) → ได้บัตรใหม่ → โค้ด mount ใหม่เห็น CONFIG.TXT และ README.TXT (log.csv เดิมไม่อยู่บนบัตรใหม่)", ok_f and files == ['README.TXT', 'CONFIG.TXT'] and "MOUNT ['CONFIG.TXT', 'README.TXT']" in con(page), f'{files} {clines(page, "MOUNT ")[-1:]}')
        click('#f-sd-sdsc')
        wait_con(page, "(c.match(/MOUNT /g) || []).length >= 4", 120000)
        props(page, mobile, 'SD1')
        try: page.wait_for_function("(document.querySelector('#prop-readings')?.innerText || '').includes('FAT16')", timeout=30000)
        except Exception: pass
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: เลือกบัตร "SDSC 1 GB (FAT16)" → โค้ดเริ่มบัตรใหม่ · แผงผลแสดง SDSC และ FAT16 · นาฬิกาช่วงเริ่มต้น 100 kHz (ของ sdcard.py ไม่ใช่ความเร็วหลังเริ่มเสร็จ)', 'SDSC 1 GB' in rd and 'FAT16' in rd and '100 kHz' in rd and 'เกิน 400' not in rd and len(clines(page, 'MOUNT ')) >= 4, rd[:420].replace('\n', ' | '))
        page.screenshot(path=f'{OUT}/{tag}-sensors7-3-props.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(0.3)
        check(f'{tag}: ไม่มี JavaScript error', not errors, str(errors[:3]))
        browser.close()

for m in MODES: run(m == 'mobile')
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
