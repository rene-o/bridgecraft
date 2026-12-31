"""Plays every level in a real browser: builds the reference bridge by touch, presses Test, expects a win.

  pip install playwright && playwright install --with-deps chromium webkit
  python3 test/playtest.py OUT_DIR [chromium|webkit]
Chromium gets real touch events; WebKit (closest to Safari) is driven by mouse. Screenshots go to OUT_DIR.
"""
import asyncio, functools, http.server, os, sys, threading
from playwright.async_api import async_playwright

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
PHONE = {'width': 852, 'height': 393}  # iPhone 15 Pro, landscape


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return f'http://127.0.0.1:{srv.server_port}/index.html'


async def main(out, engine):
    os.makedirs(out, exist_ok=True)
    failures = []
    async with async_playwright() as p:
        browser = await getattr(p, engine).launch()
        ctx = await browser.new_context(viewport=PHONE, device_scale_factor=2, has_touch=True, service_workers='block')
        page = await ctx.new_page()
        page.on('pageerror', lambda e: failures.append(f'page error: {e}'))
        cdp = await ctx.new_cdp_session(page) if engine == 'chromium' else None

        async def gesture(a, b=None):
            pts = [a] if b is None else [a, ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), b]
            if cdp:
                for i, (x, y) in enumerate(pts):
                    await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove' if i else 'touchStart', 'touchPoints': [{'x': x, 'y': y}]})
                await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
            else:
                await page.mouse.move(*pts[0])
                await page.mouse.down()
                for x, y in pts[1:]:
                    await page.mouse.move(x, y)
                await page.mouse.up()

        async def shot(name):
            await page.screenshot(path=os.path.join(out, f'{engine}-{name}.png'))

        await page.goto(serve())
        await page.wait_for_timeout(500)
        await shot('menu')
        levels = await page.evaluate('Levels.LEVELS.map(l => ({id: l.id, nodes: Physics.nodePositions(l, l.reference), members: l.reference.members}))')
        for lv in levels:
            await page.click(f'.level-btn:nth-child({lv["id"]})')
            at = [(q['x'], q['y']) for q in await page.evaluate('ns => ns.map(bridgecraftToScreen)', lv['nodes'])]
            for q in at[2:]:
                await gesture(q)
            mat = 'wood'
            for m in lv['members']:
                if m['mat'] != mat:
                    await page.click('#mat-btn')
                    mat = m['mat']
                await gesture(at[m['a']], at[m['b']])
            await page.wait_for_timeout(100)
            await shot(f'L{lv["id"]}-build')
            budget = await page.inner_text('#budget')
            await page.click('#test-btn')
            await page.wait_for_timeout(1700)
            await shot(f'L{lv["id"]}-test')
            await page.wait_for_selector('#result:not([hidden])', timeout=60000)
            title = await page.inner_text('#result-title')
            print(f'{engine} L{lv["id"]}: {title} | {budget} | {await page.inner_text("#result-text")}', flush=True)
            if title != 'Bridge holds!':
                failures.append(f'L{lv["id"]}: {title}')
            if lv['id'] == 1:
                await shot('result')
            await page.click('#result-secondary')
            await page.click('#menu-btn')
        await shot('menu-done')
        await browser.close()
    print('FAILURES: ' + '; '.join(failures) if failures else f'{engine}: all levels passed')
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(asyncio.run(main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else 'chromium')))
