"""E2E โต๊ะทำงาน ระยะที่ 1 (รอบ 105): คุณภาพกราฟิก 5 ระดับ · X-Ray ของเบรดบอร์ด · ธีมสว่าง/มืด · เต็มจอ
เดสก์ท็อป 1440×900 (เมาส์) และมือถือ 390×844 (touch, DPR 3) — Chromium headless + WebGL ซอฟต์แวร์ ไม่ใช่ Safari/อุปกรณ์จริง
- เมนูคุณภาพ: อัตโนมัติ/ต่ำ/กลาง/สูง/สูงสุด → ค่าของ renderer เปลี่ยนจริง (เงา, ขนาดแผนที่เงา, แสงสะท้อนสภาพแวดล้อม, pixel ratio) · จำค่าหลังโหลดใหม่
- X-Ray: จำนวนแถบโลหะ = จำนวนกลุ่มการเชื่อมต่อของบอร์ดรุ่นนั้น (MB-102 และ CL-400) · ทุกรูอยู่ในแถบของกลุ่มตัวเอง · พลาสติกโปร่ง · ภาพเปลี่ยนจริง · ปิดแล้วกลับเหมือนเดิม
- ธีม: data-theme และสีแผงเปลี่ยน · จำค่า · ค่าเริ่มตามระบบ (prefers-color-scheme)
- เต็มจอ: เข้า/ออกด้วย Fullscreen API · ไม่มี JavaScript error
ใช้: python3 tests/e2e/workbench_ui.py <out-dir> [url] [desktop,mobile]
"""
import os, sys, time, json
from playwright.sync_api import sync_playwright

OUT = sys.argv[1]
URL = sys.argv[2] if len(sys.argv) > 2 else 'http://localhost:4173/'
MODES = (sys.argv[3] if len(sys.argv) > 3 else 'desktop,mobile').split(',')
os.makedirs(OUT, exist_ok=True)
results = []
def check(name, ok, detail=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f' — {detail}' if detail else ''), flush=True)

VP = {'desktop': (1440, 900, False, 1), 'mobile': (390, 844, True, 3)}
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']

RSTATE = """(() => { const v = circuitLab.view; return { q: v.quality, auto: v.autoQuality, shadows: v.renderer.shadowMap.enabled,
  map: v.sun.shadow.mapSize.x, pr: v.renderer.getPixelRatio(), ...(() => { let m = 0, on = 0; const seen = new Set();
    v.scene.traverse((o) => { for (const x of [].concat(o.material || [])) if (!seen.has(x) && x.userData.wantsEnv) { seen.add(x); m++; if (x.envMap) on++; } });
    return { envMats: m, env: m > 0 && on === m, envOff: on === 0 }; })() }; })()"""
XRAY = """(() => { const v = circuitLab.view, out = [];
  for (const b of circuitLab.doc.breadboards) {
    const g = v.boardObjs.get(b.id); const xr = g.getObjectByName('xray');
    const skin = (g.userData.skin || []).map(m => m.material.opacity);
    const strips = xr ? xr.children.map(m => m.userData.xray) : [];
    const expect = __cl.xrayStrips(b.model).map(s => s.group);
    out.push({ id: b.id, model: b.model, n: strips.length, expect: expect.length, same: JSON.stringify(strips) === JSON.stringify(expect), skin });
  }
  return out; })()"""
# ทุกรูของบอร์ด (allHoles ของแอป พร้อมกลุ่มการเชื่อมต่อ): ตำแหน่งในโลกของรูต้องอยู่ในกล่องของแถบกลุ่มตัวเอง และไม่อยู่ในแถบอื่น
HOLES_IN = """(() => { const v = circuitLab.view; let bad = [], n = 0;
  for (const b of circuitLab.doc.breadboards) {
    const g = v.boardObjs.get(b.id); g.updateMatrixWorld(true); const xr = g.getObjectByName('xray');
    const box = {}; for (const m of xr.children) box[m.userData.xray] = (m.geometry.computeBoundingBox(), new m.geometry.boundingBox.constructor()).setFromObject(m);
    for (const h of __cl.allHoles(b.model)) {
      const hole = h.name, group = h.group; const w = v.terminalWorld({ kind: 'hole', boardId: b.id, hole }); n++;
      const bx = box[group];
      if (!bx || w.x < bx.min.x || w.x > bx.max.x || w.z < bx.min.z || w.z > bx.max.z) bad.push(hole + '→' + group);
      // รูต้องไม่อยู่ในแถบของกลุ่มอื่น (แถบไม่ทับกัน)
      for (const [k, o] of Object.entries(box)) if (k !== group && w.x > o.min.x && w.x < o.max.x && w.z > o.min.z && w.z < o.max.z) bad.push(hole + ' ใน ' + k);
    }
  }
  return { n, bad: bad.slice(0, 6), nbad: bad.length }; })()"""
PIX = """(() => { const v = circuitLab.view; v.renderNow ? v.renderNow() : v.renderer.render(v.scene, v.camera);
  const c = v.renderer.domElement; const g = v.renderer.getContext(); const b = circuitLab.doc.breadboards[0];
  const w = v.terminalWorld({ kind: 'hole', boardId: b.id, hole: 'c10' }); const s = v.worldToScreen(w.x, w.y, w.z);
  const r = c.getBoundingClientRect(); const pr = v.renderer.getPixelRatio(); const px = new Uint8Array(4); let sum = [0, 0, 0];
  for (const [dx, dy] of [[-4, 0], [4, 0], [0, -4], [0, 4]]) { g.readPixels(Math.round((s.x - r.left + dx) * pr), Math.round((r.bottom - s.y + dy) * pr), 1, 1, g.RGBA, g.UNSIGNED_BYTE, px); for (let i = 0; i < 3; i++) sum[i] += px[i]; }
  return sum.map(x => Math.round(x / 4)); })()"""

def run(mode):
    w, hgt, touch, dpr = VP[mode]
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=GL)
        ctx = browser.new_context(viewport={'width': w, 'height': hgt}, has_touch=touch, is_mobile=mode == 'mobile', device_scale_factor=dpr, color_scheme='light')
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        page.goto(URL)
        page.wait_for_function('window.circuitLab !== undefined', timeout=30000)
        page.evaluate('localStorage.clear()'); page.reload(); page.wait_for_function('window.circuitLab !== undefined', timeout=30000); time.sleep(0.8)
        if page.locator('#dialog[open]').count(): page.keyboard.press('Escape')
        # วัสดุโลหะของบอร์ด Pico (ต้องมีวัสดุที่ใช้แสงสะท้อนสภาพแวดล้อมในฉากเพื่อตรวจระดับคุณภาพ)
        # ---------- X-Ray (งานเริ่มต้น: เบรดบอร์ดเปล่า เห็นแถบชัด) ----------
        page.evaluate("circuitLab.select(null)")
        x0 = page.evaluate(XRAY)
        p0 = page.evaluate(PIX)
        page.screenshot(path=f'{OUT}/{mode}-3-normal.png')
        nbtn0 = page.evaluate("document.querySelectorAll('#viewctl > button').length")
        page.click('#btn-viewmenu'); time.sleep(0.2)
        page.click('#view-xray'); time.sleep(0.6)
        x1 = page.evaluate(XRAY)
        closed = page.locator('#view-menu').count() == 0
        page.click('#btn-viewmenu'); time.sleep(0.2)
        pressed = page.evaluate("document.getElementById('view-xray').getAttribute('aria-checked')")
        page.click('#btn-viewmenu'); time.sleep(0.2)
        check(f'{mode}: X-Ray อยู่ในเมนูมุมกล้อง (แถบปุ่มด้านข้างไม่ยาวขึ้น: {nbtn0} ปุ่ม) · เลือกแล้วเมนูปิด และรายการแสดงสถานะเปิด', nbtn0 == 6 and closed and pressed == 'true', f'{nbtn0} {closed} {pressed}')
        check(f'{mode}: เมนู X-Ray → แถบโลหะครบตามกลุ่มการเชื่อมต่อของบอร์ด (ลำดับและชื่อกลุ่มตรงกัน) · พลาสติกโปร่ง (opacity 0.28)', pressed == 'true' and x0[0]['n'] == 0 and all(b['n'] == b['expect'] and b['same'] and all(abs(o - 0.28) < 1e-6 for o in b['skin']) for b in x1), json.dumps(x1))
        hi = page.evaluate(HOLES_IN)
        check(f'{mode}: ทุกรูของเบรดบอร์ดอยู่บนแถบของกลุ่มตัวเอง และไม่อยู่บนแถบของกลุ่มอื่น', hi['n'] > 0 and hi['nbad'] == 0, json.dumps(hi))
        p1 = page.evaluate(PIX)
        page.screenshot(path=f'{OUT}/{mode}-4-xray.png')
        diff = sum(abs(a - b) for a, b in zip(p0, p1))
        check(f'{mode}: ภาพรอบรู c10 เปลี่ยนเมื่อเปิด X-Ray (ผลรวมผลต่าง RGB ≥ 30)', diff >= 30, f'{p0} → {p1}')
        # เปลี่ยนรุ่นบอร์ด (สร้างใหม่) → X-Ray ยังถูกต้องตามรุ่นใหม่
        other = 'CL-400' if x1[0]['model'] == 'MB-102' else 'MB-102'
        page.evaluate(f"(() => {{ const b = circuitLab.doc.breadboards[0]; b.model = '{other}'; circuitLab.view.setDoc(circuitLab.doc); circuitLab.view.requestRender(); }})()"); time.sleep(0.5)
        x2 = page.evaluate(XRAY)
        check(f'{mode}: เปลี่ยนรุ่นเบรดบอร์ดเป็น {other} ขณะเปิด X-Ray → แถบสร้างใหม่ตามรุ่น ({x2[0]["expect"]} แถบ)', x2[0]['model'] == other and x2[0]['n'] == x2[0]['expect'] and x2[0]['same'], json.dumps(x2))
        if not touch: page.keyboard.press('x')
        else: page.click('#btn-viewmenu'); time.sleep(0.2); page.click('#view-xray')
        time.sleep(0.5)
        x3 = page.evaluate(XRAY)
        p3 = page.evaluate(PIX)
        check(f'{mode}: ปิด X-Ray ({"ปุ่มลัด X" if not touch else "เมนู"}) → ไม่มีแถบ พลาสติกทึบเหมือนเดิม', all(b['n'] == 0 and all(o == 1 for o in b['skin']) for b in x3), json.dumps(x3))

        # ---------- คุณภาพกราฟิก: เปิดแม่แบบที่มีโมเดล GLB (วัสดุโลหะใช้แสงสะท้อนสภาพแวดล้อม) ----------
        if not page.evaluate("(() => { const r = document.getElementById('tab-lessons').getBoundingClientRect(); return r.width > 0 && r.right > 0 && r.left < innerWidth; })()"): page.click('#btn-left'); time.sleep(0.4)
        page.click('#tab-lessons'); time.sleep(0.3); page.click('#proj-dispenser'); time.sleep(0.5); page.click('#proj-open'); time.sleep(1.2)
        try: page.wait_for_function('window.__glb && window.__glb.pending === 0', timeout=60000)
        except Exception: pass
        page.evaluate("() => { for (const s of ['left', 'right']) { const p = document.querySelector('.panel.' + s); if (p && p.classList.contains('open')) p.querySelector('.drawer-close').click(); } }"); time.sleep(0.4)
        def topbtn(sel):
            if mode == 'mobile' and not page.evaluate("document.querySelector('.topbar').classList.contains('menu-open')"):
                page.click('#btn-more'); time.sleep(0.3)
            page.click(sel); time.sleep(0.4)

        st0 = page.evaluate(RSTATE)
        check(f'{mode}: ค่าเริ่ม = อัตโนมัติ เริ่มที่ "สูง" (เงา 2048, แสงสะท้อนสภาพแวดล้อม)', st0['auto'] and st0['q'] == 'high' and st0['shadows'] and st0['map'] == 2048 and st0['env'], json.dumps(st0))
        topbtn('#btn-quality')
        items = page.evaluate("[...document.querySelectorAll('#quality-menu [role=menuitemradio]')].map(b => [b.id, b.textContent, b.getAttribute('aria-checked')])")
        vis = page.evaluate("(() => { const r = document.getElementById('quality-menu').getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()")
        page.screenshot(path=f'{OUT}/{mode}-1-quality-menu.png')
        check(f'{mode}: ปุ่ม "ภาพ" เปิดเมนู 5 ระดับ (อัตโนมัติ/ต่ำ/กลาง/สูง/สูงสุด) อยู่ในจอทั้งหมด · อัตโนมัติถูกเลือก', [i[1] for i in items] == ['อัตโนมัติ', 'ต่ำ', 'กลาง', 'สูง', 'สูงสุด'] and items[0][2] == 'true' and vis, json.dumps(items))
        page.click('#quality-ultra'); time.sleep(0.6)
        su = page.evaluate(RSTATE)
        check(f'{mode}: เลือก "สูงสุด" → เงา 4096 · pixel ratio = min(DPR, 3) = {min(dpr, 3)} · ปิดโหมดอัตโนมัติ', su['q'] == 'ultra' and not su['auto'] and su['shadows'] and su['map'] == 4096 and abs(su['pr'] - min(dpr, 3)) < 1e-6 and su['env'], json.dumps(su))
        page.screenshot(path=f'{OUT}/{mode}-2-ultra.png')
        topbtn('#btn-quality'); page.click('#quality-medium'); time.sleep(0.5)
        sm = page.evaluate(RSTATE)
        check(f'{mode}: เลือก "กลาง" → ไม่มีเงา · มีแสงสะท้อน · pixel ratio = min(DPR, 1.5)', sm['q'] == 'medium' and not sm['shadows'] and sm['env'] and abs(sm['pr'] - min(dpr, 1.5)) < 1e-6, json.dumps(sm))
        topbtn('#btn-quality'); page.click('#quality-low'); time.sleep(0.5)
        sl = page.evaluate(RSTATE)
        lbl = page.evaluate("document.getElementById('btn-quality').textContent")
        check(f'{mode}: เลือก "ต่ำ" → ไม่มีเงา ไม่มีแสงสะท้อนสภาพแวดล้อม · pixel ratio 1 · ปุ่มแสดง "ภาพ: ต่ำ"', sl['q'] == 'low' and not sl['shadows'] and sl['envOff'] and sl['envMats'] > 0 and sl['pr'] == 1 and 'ต่ำ' in lbl, json.dumps(sl) + ' ' + lbl)
        page.reload(); page.wait_for_function('window.circuitLab !== undefined', timeout=30000); time.sleep(0.8)
        sr = page.evaluate(RSTATE)
        check(f'{mode}: โหลดหน้าใหม่ → ยังเป็น "ต่ำ" (จำในเบราว์เซอร์นี้)', sr['q'] == 'low' and not sr['auto'], json.dumps(sr))
        topbtn('#btn-quality'); page.click('#quality-auto'); time.sleep(0.5)
        sa = page.evaluate(RSTATE)
        check(f'{mode}: เลือก "อัตโนมัติ" → กลับไปเริ่มที่ "สูง" และลดลงเองได้', sa['auto'] and sa['q'] == 'high', json.dumps(sa))
        page.mouse.click(5, hgt - 5) if not touch else None
        topbtn('#btn-quality'); time.sleep(0.2)
        page.evaluate("document.querySelector('#stage canvas').dispatchEvent(new MouseEvent('click', { bubbles: true }))"); time.sleep(0.3)
        check(f'{mode}: คลิกนอกเมนู → เมนูปิด', page.locator('#quality-menu').count() == 0)
        page.evaluate("() => document.querySelector('.topbar').classList.remove('menu-open')")

        # ---------- ธีม ----------
        bg = "getComputedStyle(document.querySelector('.topbar')).backgroundColor"
        t0 = page.evaluate(f"[document.documentElement.dataset.theme, {bg}]")
        topbtn('#btn-theme')
        t1 = page.evaluate(f"[document.documentElement.dataset.theme, {bg}, document.getElementById('btn-theme').getAttribute('aria-pressed')]")
        page.evaluate("() => document.querySelector('.topbar').classList.remove('menu-open')"); time.sleep(0.2)
        page.screenshot(path=f'{OUT}/{mode}-5-dark.png')
        check(f'{mode}: ธีมเริ่มต้นตามระบบ (สว่าง) → กด "ธีม" เป็นมืด สีแผงเปลี่ยนจริง', t0 == ['light', 'rgb(238, 241, 236)'] and t1[0] == 'dark' and t1[1] == 'rgb(26, 34, 32)' and t1[2] == 'true', json.dumps([t0, t1]))
        page.reload(); page.wait_for_function('window.circuitLab !== undefined', timeout=30000); time.sleep(0.6)
        check(f'{mode}: โหลดหน้าใหม่ → ยังเป็นธีมมืด', page.evaluate("document.documentElement.dataset.theme") == 'dark')
        topbtn('#btn-theme')
        check(f'{mode}: กด "ธีม" อีกครั้ง → กลับเป็นสว่าง', page.evaluate(f"[document.documentElement.dataset.theme, {bg}]") == ['light', 'rgb(238, 241, 236)'])
        page.evaluate("() => document.querySelector('.topbar').classList.remove('menu-open')")

        # ---------- เต็มจอ ----------
        topbtn('#btn-fullscreen'); time.sleep(0.5)
        f1 = page.evaluate("[!!document.fullscreenElement, document.getElementById('btn-fullscreen').getAttribute('aria-pressed'), document.getElementById('btn-fullscreen').textContent]")
        topbtn('#btn-fullscreen'); time.sleep(0.5)
        f2 = page.evaluate("[!!document.fullscreenElement, document.getElementById('btn-fullscreen').textContent]")
        check(f'{mode}: ปุ่ม "เต็มจอ" เข้า/ออกโหมดเต็มจอจริง (Fullscreen API) และป้ายปุ่มเปลี่ยนตามสถานะ', f1[0] and f1[1] == 'true' and 'ออก' in f1[2] and not f2[0] and f2[1] == 'เต็มจอ', json.dumps([f1, f2]))
        check(f'{mode}: ไม่มี JavaScript error', not errors, '; '.join(errors[:3]))
        browser.close()

    # ค่าเริ่มของธีมตามระบบ (prefers-color-scheme: dark)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=GL)
        ctx = browser.new_context(viewport={'width': w, 'height': hgt}, color_scheme='dark')
        page = ctx.new_page(); page.goto(URL); page.wait_for_function('window.circuitLab !== undefined', timeout=30000)
        page.evaluate('localStorage.clear()'); page.reload(); page.wait_for_function('window.circuitLab !== undefined', timeout=30000)
        check(f'{mode}: ระบบตั้งโหมดมืดและยังไม่เคยเลือก → เปิดมาเป็นธีมมืด', page.evaluate("document.documentElement.dataset.theme") == 'dark')
        browser.close()

for m in MODES: run(m)
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
