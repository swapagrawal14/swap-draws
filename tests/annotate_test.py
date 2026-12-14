"""Headless test for docs/demo-annotate.html: screenshots + console-error check.
Run: python3 tests/annotate_test.py   (needs: pip install playwright && python -m playwright install chromium)"""
import sys, pathlib, functools, http.server, threading
from playwright.sync_api import sync_playwright
root = pathlib.Path(__file__).resolve().parent.parent
out = root / 'docs' / 'screenshots'; out.mkdir(parents=True, exist_ok=True)
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root))
H.log_message = lambda *a: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H); port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
shots = [('annotate-1.png', 1.9, 'classic'), ('annotate-2.png', 6.95, 'bold'), ('annotate-3.png', 11.25, 'pill')]
errors = []
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1330, 'height': 620})
    pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    pg.on('pageerror', lambda e: errors.append(str(e)))
    for name, t, preset in shots:
        pg.goto(f'http://127.0.0.1:{port}/docs/demo-annotate.html?t={t}&preset={preset}')
        pg.wait_for_function('window.demoReady === true', timeout=15000)
        pg.evaluate(f'renderAt({t}, "{preset}")')
        pg.screenshot(path=str(out / name))
        print('shot', name, 't=', t, preset)
    info = pg.evaluate('({chunks169: demoInfo.chunks169, chunks916: demoInfo.chunks916, kinds: SD.annotate.kinds})')
    print('info', info)
    # determinism check
    same = pg.evaluate('JSON.stringify(SD.annotate.toDrawing(SD.annotate.ring({box:{x:0,y:0,w:100,h:50},seed:7}))) === JSON.stringify(SD.annotate.toDrawing(SD.annotate.ring({box:{x:0,y:0,w:100,h:50},seed:7})))')
    srt = pg.evaluate('SD.captions.parseSRT("1\\n00:00:01,000 --> 00:00:02,000\\nHello there world\\n\\n2\\n00:00:02,500 --> 00:00:03,000\\nBye").length')
    print('deterministic', same, 'srt words', srt)
    b.close()
srv.shutdown()
if errors or not same or srt != 4:
    print('FAIL', errors); sys.exit(1)
print('OK no console errors')
