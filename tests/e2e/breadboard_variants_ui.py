"""E2E รอบ 106: เบรดบอร์ด Mini 170 จุด และ 830 จุดรางไฟแยกครึ่ง ผ่าน UI จริง
เดสก์ท็อป 1440×900 (เมาส์) และมือถือ 390×844 (touch) — Chromium headless + WebGL ซอฟต์แวร์ ไม่ใช่ Safari/อุปกรณ์จริง
- แผงเบรดบอร์ด: ชิป 4 รุ่นพร้อมขนาด mm · เลือก Mini 170 → ตัวบอร์ด 3 มิติขนาด 45.7 × 35.6 mm, 170 รู, ไม่มีรางไฟ
- ต่อสายด้วยเครื่องมือต่อสายบนรู Mini (a3 → d17) · X-Ray 34 แถบ ทุกรูอยู่ในแถบของกลุ่มตัวเอง
- เปิดไฟล์วงจร 830 จุดรางแยกครึ่ง (ไฟเข้าครึ่งซ้าย LED ที่ครึ่งขวา) → Run → LED ไม่มีกระแส
  → แผงจุดต่อของรู tp45 บอก "ครึ่งขวา" · X-Ray รางไฟ 8 แถบ ทุกรูใน 830 รูอยู่ในแถบของกลุ่มตัวเอง (แถบ tp30/tp32 แยกกัน)
  → ต่อสายข้ามช่องว่าง tp30→tp32 และ tn30→tn32 ด้วยเครื่องมือต่อสาย → LED ติด กระแส ≈ 3 mA (ค่าจากการจำลอง)
- เปลี่ยนเป็น MB-102 (รางต่อเนื่อง) ก่อนต่อสายข้าม → LED ติดเช่นกัน · เปลี่ยนกลับเป็นรุ่นแยก → แถบสถานะเตือนว่าใช้รางทั้งสองครึ่ง
ใช้: python3 tests/e2e/breadboard_variants_ui.py <out-dir> [url] [desktop,mobile]
"""
import os, sys, time
from playwright.sync_api import sync_playwright

OUT = sys.argv[1]
URL = sys.argv[2] if len(sys.argv) > 2 else 'http://localhost:4173/'
MODES = (sys.argv[3] if len(sys.argv) > 3 else 'desktop,mobile').split(',')
FIX = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'split-rail-led.json')
os.makedirs(OUT, exist_ok=True)
results = []
def check(name, ok, detail=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f' — {detail}' if detail else ''), flush=True)

GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
SCREEN_OF = """(ref) => { const v = circuitLab.view; const w = v.terminalWorld(ref); v.camera.updateMatrixWorld(); const p = w.clone().project(v.camera);
  const r = v.renderer.domElement.getBoundingClientRect();
  return { x: r.left + (p.x + 1) / 2 * r.width, y: r.top + (1 - p.y) / 2 * r.height, inView: Math.abs(p.x) < 1 && Math.abs(p.y) < 1 }; }"""
BOARD3D = """(() => { const v = circuitLab.view, b = circuitLab.doc.breadboards[0], g = v.boardObjs.get(b.id); g.updateMatrixWorld(true);
  const body = g.userData.skin[0]; body.geometry.computeBoundingBox(); const s = body.geometry.boundingBox;
  return { model: g.userData.model, w: +((s.max.x - s.min.x) * 2.54).toFixed(2), d: +((s.max.z - s.min.z) * 2.54).toFixed(2), t: +((s.max.y - s.min.y) * 2.54).toFixed(2),
    holes: __cl.allHoles(b.model).length, rails: __cl.allHoles(b.model).filter(h => /^(tp|tn|bn|bp)/.test(h.name)).length }; })()"""
XRAY = """(() => { const v = circuitLab.view, b = circuitLab.doc.breadboards[0], g = v.boardObjs.get(b.id); g.updateMatrixWorld(true);
  const xr = g.getObjectByName('xray'); if (!xr) return null;
  const strips = xr.children.map(m => m.userData.xray), expect = __cl.xrayStrips(b.model).map(s => s.group);
  const box = {}; for (const m of xr.children) { m.geometry.computeBoundingBox(); box[m.userData.xray] = new m.geometry.boundingBox.constructor().setFromObject(m); }
  let bad = [];
  for (const h of __cl.allHoles(b.model)) {
    const w = v.terminalWorld({ kind: 'hole', boardId: b.id, hole: h.name }), bx = box[h.group];
    if (!bx || w.x < bx.min.x || w.x > bx.max.x || w.z < bx.min.z || w.z > bx.max.z) bad.push(h.name + '→' + h.group);
    for (const [k, o] of Object.entries(box)) if (k !== h.group && w.x > o.min.x && w.x < o.max.x && w.z > o.min.z && w.z < o.max.z) bad.push(h.name + ' ใน ' + k);
  }
  const rails = __cl.xrayStrips(b.model).filter(s => s.kind !== 'col');
  return { n: strips.length, same: JSON.stringify(strips) === JSON.stringify(expect), nbad: bad.length, bad: bad.slice(0, 4),
    rails: rails.length, railHoles: [...new Set(rails.map(s => s.holes))] }; })()"""
LED = "(() => { const s = circuitLab.freshSim; return s && s.doc === circuitLab.doc && s.analysis.parts.LED1 ? s.analysis.parts.LED1.current : null; })()"

def cam_still(page):
    page.evaluate("window.__camStill = null")
    page.wait_for_function("""(() => { const p = circuitLab.view.camera.position; const k = p.toArray().map(v => v.toFixed(2)).join();
      const w = window.__camStill || (window.__camStill = { k: '', n: 0 }); w.n = w.k === k ? w.n + 1 : 0; w.k = k; return w.n >= 3; })()""", timeout=30000, polling=100)

def focus(page, hole, dist):
    w = page.evaluate(f"(() => {{ const w = circuitLab.view.terminalWorld({{kind: 'hole', boardId: 'bb1', hole: '{hole}'}}); return [w.x, w.z]; }})()")
    page.evaluate(f"""() => {{ const v = circuitLab.view; v.controls.target.set({w[0]}, 0, {w[1]}); v.persp.position.set({w[0]}, {dist}, {w[1]} + {dist * 0.7});
      v.controls.enableDamping = false; v.controls.update(); v.controls.enableDamping = true; v.requestRender(); }}""")
    time.sleep(0.2); cam_still(page)

def close_drawers(page):
    page.evaluate("() => { for (const s of ['left', 'right']) { const p = document.querySelector('.panel.' + s); if (p && p.classList.contains('open')) p.querySelector('.drawer-close').click(); } }"); time.sleep(0.5)

def open_right(page, mobile):
    if mobile and not page.evaluate("document.querySelector('.panel.right').classList.contains('open')"): page.click('#btn-right'); time.sleep(0.5)

def run(mode):
    mobile = mode == 'mobile'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=GL)
        ctx = browser.new_context(viewport={'width': 390, 'height': 844} if mobile else {'width': 1440, 'height': 900}, has_touch=mobile, is_mobile=mobile, device_scale_factor=1)
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        page.goto(URL)
        page.wait_for_function('window.circuitLab !== undefined', timeout=30000)
        page.evaluate('localStorage.clear()'); page.reload(); page.wait_for_function('window.circuitLab !== undefined', timeout=30000); time.sleep(0.8)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape'); time.sleep(0.3)
        if page.locator('#lg-toggle').is_visible(): page.click('#lg-toggle'); time.sleep(0.3)

        def tap_ref(ref):
            s = page.evaluate(SCREEN_OF, ref)
            if mobile: page.touchscreen.tap(s['x'], s['y'])
            else: page.mouse.click(s['x'], s['y'])
            time.sleep(0.3)
            return s
        def wire(a, b, dist):
            n0 = page.evaluate('circuitLab.doc.wires.length')
            focus(page, a, dist); tap_ref({'kind': 'hole', 'boardId': 'bb1', 'hole': a})
            focus(page, b, dist); tap_ref({'kind': 'hole', 'boardId': 'bb1', 'hole': b})
            return page.evaluate(f"circuitLab.doc.wires.slice({n0}).map(w => [w.a.hole || w.a.pin, w.b.hole || w.b.pin])")

        # ---- แผงเบรดบอร์ด: 4 รุ่น ----
        page.evaluate("circuitLab.select({t: 'board', id: 'bb1'})"); time.sleep(0.4); open_right(page, mobile)
        txt = page.inner_text('#props')
        chips = page.evaluate("[...document.querySelectorAll('[id^=\"f-board-\"][aria-pressed]')].map(b => b.id)")
        check(f'{mode}: แผงเบรดบอร์ดมีชิป 4 รุ่น (Mini 170 · CL-400 · MB-102 · รางแยกครึ่ง) พร้อมขนาด mm',
              chips == ['f-board-MINI-170', 'f-board-CL-400', 'f-board-MB-102', 'f-board-MB-102-SPLIT'] and '45.7 × 35.6 mm' in txt and 'รางไฟแยกครึ่ง' in txt, str(chips))
        page.click('#f-board-MINI-170'); time.sleep(1.2)
        b3 = page.evaluate(BOARD3D)
        check(f'{mode}: Mini 170 → ตัวบอร์ด 3 มิติ {b3["w"]} × {b3["d"]} × {b3["t"]} mm, {b3["holes"]} รู, รูรางไฟ {b3["rails"]}',
              b3['model'] == 'MINI-170' and abs(b3['w'] - 45.7) < 0.05 and abs(b3['d'] - 35.6) < 0.05 and abs(b3['t'] - 9.4) < 0.05 and b3['holes'] == 170 and b3['rails'] == 0, str(b3))
        kv = page.inner_text('#props')
        check(f'{mode}: แผงบอกว่า Mini ไม่มีรางไฟ', 'ไม่มีรางไฟ' in kv and '17 คอลัมน์' in kv, kv[:200].replace('\n', ' | '))
        if mobile: close_drawers(page)
        page.evaluate("circuitLab.select(null)"); time.sleep(0.2)
        page.click('.tool[aria-label="ต่อสาย (W)"]'); time.sleep(0.2)
        ws = wire('a3', 'd17', 14 if mobile else 18)
        check(f'{mode}: เครื่องมือต่อสายบนรู Mini: a3 → d17 (คอลัมน์สุดท้าย)', ws == [['a3', 'd17']], str(ws))
        page.screenshot(path=f'{OUT}/{mode}-mini-wire.png')
        page.keyboard.press('Escape'); time.sleep(0.2)
        page.evaluate("circuitLab.toggleXray()"); time.sleep(0.6)
        x = page.evaluate(XRAY)
        check(f'{mode}: X-Ray Mini: 34 แถบ ตรงกลุ่มการเชื่อมต่อ ทุกรูอยู่ในแถบของตัวเอง', x and x['n'] == 34 and x['same'] and x['nbad'] == 0 and x['rails'] == 0, str(x))
        page.evaluate("circuitLab.view.resetView()"); time.sleep(0.4); cam_still(page)
        page.screenshot(path=f'{OUT}/{mode}-mini-xray.png')
        page.evaluate("circuitLab.toggleXray()"); time.sleep(0.3)

        # ---- 830 จุดรางแยกครึ่ง ----
        page.set_input_files('#file-input', FIX); time.sleep(1.2)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape'); time.sleep(0.3)
        b3 = page.evaluate(BOARD3D)
        check(f'{mode}: เปิดไฟล์รางแยกครึ่ง → บอร์ด 165.1 × 54.6 mm, 830 รู, รูรางไฟ 200', b3['model'] == 'MB-102-SPLIT' and b3['holes'] == 830 and b3['rails'] == 200 and abs(b3['w'] - 165.1) < 0.05, str(b3))
        page.click('#btn-run')
        try: page.wait_for_function(f"{LED} !== null", timeout=30000, polling=100)
        except Exception: pass
        i0 = page.evaluate(LED)
        check(f'{mode}: Run: ไฟเข้ารางครึ่งซ้าย LED อยู่ครึ่งขวา → กระแส LED {i0} A (ไม่ติด)', i0 is not None and abs(i0) < 1e-9, str(i0))
        page.evaluate("circuitLab.select({t: 'terminal', ref: {kind: 'hole', boardId: 'bb1', hole: 'tp45'}})"); time.sleep(0.4); open_right(page, mobile)
        kv = page.inner_text('#props')
        check(f'{mode}: แผงจุดต่อ tp45: กลุ่ม "รางไฟ T+ ครึ่งขวา (ช่อง 32–60)"', 'รางไฟ T+ ครึ่งขวา (ช่อง 32–60)' in kv, kv[:240].replace('\n', ' | '))
        if mobile: close_drawers(page)
        page.evaluate("circuitLab.select(null)"); time.sleep(0.2)
        page.evaluate("circuitLab.toggleXray()"); time.sleep(0.6)
        x = page.evaluate(XRAY)
        check(f'{mode}: X-Ray รางแยก: {x and x["n"]} แถบ รางไฟ 8 แถบ × 25 รู ทุกรู 830 รูอยู่ในแถบของกลุ่มตัวเอง', x and x['n'] == 134 and x['same'] and x['rails'] == 8 and x['railHoles'] == [25] and x['nbad'] == 0, str(x))
        focus(page, 'b31', 16 if mobile else 22)
        page.screenshot(path=f'{OUT}/{mode}-split-xray-gap.png')
        page.evaluate("circuitLab.toggleXray()"); time.sleep(0.3)
        page.screenshot(path=f'{OUT}/{mode}-split-gap.png')

        # ---- เปลี่ยนเป็นรางต่อเนื่อง → LED ติด · กลับเป็นรุ่นแยก → เตือน ----
        page.evaluate("circuitLab.select({t: 'board', id: 'bb1'})"); time.sleep(0.4); open_right(page, mobile)
        page.click('#f-board-MB-102'); time.sleep(0.8)
        try: page.wait_for_function(f"(() => {{ const i = {LED}; return i !== null && i > 1e-3; }})()", timeout=30000, polling=100)
        except Exception: pass
        i1 = page.evaluate(LED)
        check(f'{mode}: เปลี่ยนเป็น MB-102 (รางต่อเนื่อง) ขณะ Run → LED ติด {i1} A', i1 is not None and 2.5e-3 < i1 < 3.5e-3, str(i1))
        page.click('#f-board-MB-102-SPLIT'); time.sleep(0.8)
        status = page.inner_text('#status-msg')
        check(f'{mode}: เปลี่ยนกลับเป็นรุ่นแยกครึ่ง → เตือนว่าราง T+, T− ถูกใช้ทั้งสองครึ่ง', 'T+' in status and 'T−' in status and 'ต่อสายข้ามช่องว่าง' in status, status)
        try: page.wait_for_function(f"(() => {{ const i = {LED}; return i !== null && Math.abs(i) < 1e-9; }})()", timeout=30000, polling=100)
        except Exception: pass
        i3 = page.evaluate(LED)
        check(f'{mode}: LED ดับอีกครั้ง ({i3} A)', i3 is not None and abs(i3) < 1e-9, str(i3))
        if mobile: close_drawers(page)

        # ---- ต่อสายข้ามช่องว่างด้วยเครื่องมือต่อสาย ----
        page.evaluate("circuitLab.select(null)"); time.sleep(0.2)
        page.click('.tool[aria-label="ต่อสาย (W)"]'); time.sleep(0.2)
        d = 14 if mobile else 18
        w1 = wire('tp30', 'tp32', d); w2 = wire('tn30', 'tn32', d)
        check(f'{mode}: ต่อสายข้ามช่องว่าง tp30→tp32 และ tn30→tn32 ด้วยเครื่องมือต่อสาย', w1 == [['tp30', 'tp32']] and w2 == [['tn30', 'tn32']], f'{w1} {w2}')
        page.keyboard.press('Escape'); time.sleep(0.2)
        try: page.wait_for_function(f"(() => {{ const i = {LED}; return i !== null && i > 1e-3; }})()", timeout=30000, polling=100)
        except Exception: pass
        i2 = page.evaluate(LED)
        check(f'{mode}: หลังต่อสายข้าม → LED ติด {i2} A เท่ากับบอร์ดรางต่อเนื่อง', i2 is not None and i1 is not None and abs(i2 - i1) < 1e-9, f'{i2} vs {i1}')
        focus(page, 'b31', 16 if mobile else 22)
        page.screenshot(path=f'{OUT}/{mode}-split-bridged.png')
        page.click('#btn-stop'); time.sleep(0.3)
        check(f'{mode}: ไม่มี JavaScript error', not errors, ' | '.join(errors[:3]))
        browser.close()

for m in MODES: run(m)
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
