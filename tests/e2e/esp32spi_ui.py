"""E2E ESP32-DevKitC V4 (QEMU บนเซิร์ฟเวอร์) + อุปกรณ์ SPI (รอบ 95) — เดสก์ท็อป 1440×900 และมือถือ 390×844 + touch · ต้องรันเซิร์ฟเวอร์ API ที่ตั้งค่า ESP32_* แล้ว
1) เปิดไฟล์ ESP32 + RC522 (VSPI ขาประจำ IO18/23/19) → แผงคุณสมบัติบอกว่า SPI ต่อกับอุปกรณ์ได้แต่ไม่มีเวลาระดับบิต
   Run → (ตัวจำลองวงจร + QEMU บนเซิร์ฟเวอร์) หมายเหตุใต้แท็บโค้ดเป็นของ ESP32 · VersionReg 0x92 · UID 93 4A 1C 7E · ยืนยันตัวตน/เขียนบล็อกสำเร็จ · แผงผล RC522 แสดง UID
2) เปิดไฟล์ ESP32 + microSD (HSPI ผ่าน GPIO matrix IO25/26/27) → Run → sdcard.py mount FAT32 อ่าน README เขียน log.csv · ชื่อยาว · DONE
   แผงผล microSD: "พร้อมใช้งาน" · FAT32 · นาฬิกาช่วงเริ่มต้น "วัดไม่ได้" · ไม่มี JavaScript error
ใช้: python3 tests/e2e/esp32spi_ui.py <out-dir> [url] [desktop,mobile]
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

def con(page): return page.evaluate("circuitLab.picoConsole || ''")
def lines(c, p): return [l.strip().removeprefix('>>> ') for l in c.split('\n') if l.strip().removeprefix('>>> ').startswith(p)]

def run(mobile):
    tag = 'mobile' if mobile else 'desktop'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = browser.new_context(viewport={'width': 390, 'height': 844} if mobile else {'width': 1440, 'height': 900}, has_touch=mobile, is_mobile=mobile, device_scale_factor=1)
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)

        # 1) RC522 ทาง VSPI
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'esp32spi-rc522.json')); time.sleep(1.0)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        props(page, mobile, 'PICO1')
        note = page.inner_text('#f-esp-mode') if page.locator('#f-esp-mode').count() else ''
        check(f'{tag}: แผงคุณสมบัติ ESP32: SPI ฮาร์ดแวร์ต่ออุปกรณ์ได้ (ทดสอบ RC522, microSD) และบอกว่าไม่มีเวลาระดับบิต', 'SPI(1)/SPI(2)' in note and 'ไม่มีเวลาระดับบิต' in note, note[:160].replace('\n', ' '))
        if mobile: close_drawers(page)
        page.click('#btn-run')
        try: page.wait_for_function("/\\nU 93 4A 1C 7E Q 04 S 08 C \\d+ W 1/.test(circuitLab.picoConsole || '')", timeout=180000, polling=500)
        except Exception: pass
        c = con(page)
        u = lines(c, 'U ')
        check(f'{tag}: Run (QEMU บนเซิร์ฟเวอร์) → VersionReg 0x92 · บัตร UID 93 4A 1C 7E ATQA 04 SAK 08 · ยืนยันตัวตน/เขียนบล็อกสำเร็จ', 'V 0x92' in lines(c, 'V ') and bool(u) and u[0].startswith('U 93 4A 1C 7E Q 04 S 08 C ') and u[0].endswith(' W 1'), c[-200:].replace('\n', ' '))
        nt = page.inner_text('#pc-note') if page.locator('#pc-note').count() else ''
        check(f'{tag}: หมายเหตุใต้แท็บโค้ดบอก CPU ESP32 ใน QEMU (เดิมแสดงข้อความของ RP2040 ผิดบอร์ด)', 'ESP32' in nt and 'QEMU' in nt and 'rp2040js' not in nt, nt)
        props(page, mobile, 'RF1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: แผงผล RC522 แสดง UID ของบัตรที่ ESP32 อ่าน', '93 4A 1C 7E' in rd, rd[:300].replace('\n', ' | '))
        page.screenshot(path=f'{OUT}/{tag}-esp32spi-1-rc522.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(1.5)

        # 2) microSD ทาง HSPI ผ่าน GPIO matrix
        fresh(page)
        page.set_input_files('#file-input', os.path.join(FIXD, 'esp32spi-sd.json')); time.sleep(1.0)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        page.click('#btn-run')
        try: page.wait_for_function("(circuitLab.picoConsole || '').includes('DONE')", timeout=300000, polling=500)
        except Exception: pass
        c = con(page)
        ok = (bool(lines(c, 'SECT 15523840 ')) and lines(c, 'LS ')[:1] == ["LS ['README.TXT']"] and lines(c, 'README ')[:1] == ['README Circuit Lab 3D microSD']
              and lines(c, 'LOG ')[:1] == ['LOG 0,0;1,1;2,4;3,9;4,16;'] and lines(c, 'LS2 ')[:1] == ["LS2 ['long_file_name.txt']"] and 'DONE' in c)
        check(f'{tag}: Run → sdcard.py บน ESP32: SDHC 15,523,840 เซกเตอร์ · mount FAT32 · README · เขียน log.csv · ชื่อยาว · DONE', ok, c[-260:].replace('\n', ' '))
        props(page, mobile, 'SD1')
        rd = page.inner_text('#prop-readings') if page.locator('#prop-readings').count() else ''
        check(f'{tag}: แผงผล microSD: "พร้อมใช้งาน" · FAT32 · นาฬิกาช่วงเริ่มต้น "วัดไม่ได้" (ไม่แสดง Infinity)', 'พร้อมใช้งาน' in rd and 'FAT32' in rd and 'วัดไม่ได้' in rd and 'Infinity' not in rd, rd[:500].replace('\n', ' | '))
        page.screenshot(path=f'{OUT}/{tag}-esp32spi-2-sd.png')
        if mobile: close_drawers(page)
        page.click('#btn-stop'); time.sleep(1.5)
        check(f'{tag}: ไม่มี JavaScript error', not errors, str(errors[:3]))
        browser.close()

for m in MODES: run(m == 'mobile')
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
