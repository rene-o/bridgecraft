/* Plays every level in a real browser: builds the reference bridge by touch, presses Test, expects a win.
 *
 *   node test/playtest.js OUT_DIR [chromium|webkit] [level ids, comma separated]
 * Chromium gets real touch events; WebKit (closest to Safari) is driven by mouse. Screenshots go to OUT_DIR.
 * Also checks on several phone sizes that nothing is off-screen, overlapping or too small to tap.
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const playwright = require('playwright');

const ROOT = path.join(__dirname, '..');
const PHONE = { width: 852, height: 393 };   // iPhone 15 Pro, landscape
const UPRIGHT = { width: 393, height: 852 };
const PHONES = [PHONE, { width: 667, height: 375 }, { width: 568, height: 320 }, { width: 932, height: 430 },
  UPRIGHT, { width: 375, height: 667 }, { width: 320, height: 568 }];
const WORKERS = 8;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

const out = process.argv[2] || 'shots';
const engine = process.argv[3] || 'chromium';
const only = process.argv[4] ? process.argv[4].split(',').map(Number) : null;
const failures = [];

// changes: text replacements per file, to imitate a new version. Cached for a while, like GitHub Pages.
function serve(changes = {}) {
  const srv = http.createServer((req, res) => {
    const file = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'text/plain', 'Cache-Control': 'max-age=600' });
    const change = changes[path.basename(file)];
    res.end(change ? fs.readFileSync(file, 'utf8').replace(change[0], change[1]) : fs.readFileSync(file));
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok(srv)));
}

// Visible buttons must be on screen and at least 44 px; visible pieces of text and buttons must not overlap.
function checkLayout(page, where) {
  return page.evaluate(() => {
    const bad = [], boxes = [];
    for (const el of document.querySelectorAll('button, h1, .subtitle, #level-name, #budget, #note, #message, #hint')) {
      const r = el.getBoundingClientRect();
      if (!r.width || (!document.getElementById('result').hidden && !el.closest('#result'))) continue;
      const name = el.id || el.textContent.slice(0, 20);
      if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) bad.push(name + ' is off-screen');
      if (el.scrollWidth > el.clientWidth + 1) bad.push(name + ' has text that does not fit');
      if (el.tagName === 'BUTTON' && (r.width < 44 || r.height < 44)) bad.push(`${name} is ${r.width.toFixed(0)}x${r.height.toFixed(0)}`);
      for (const [other, q] of boxes) {
        if (r.left < q.right - 0.5 && q.left < r.right - 0.5 && r.top < q.bottom - 0.5 && q.top < r.bottom - 0.5) bad.push(name + ' overlaps ' + other);
      }
      if (/^(note|hint)$/.test(el.id) && r.top < bridgecraftToScreen({ x: 0, y: 430 }).y + 6) bad.push(name + ' covers the deck');
      boxes.push([name, r]);
    }
    // At the start of a level both ends of the bridge must be free to touch.
    const start = document.getElementById('level-name').textContent.split('.')[0];
    if (document.getElementById('zoom-out').disabled && document.getElementById('zoom').offsetParent) {
      Physics.nodePositions(Levels.LEVELS[start - 1], { joints: [], members: [] }).slice(0, 2).forEach((p) => {
        const q = bridgecraftToScreen(p);
        for (const [name, r] of boxes) if (q.x > r.left - 10 && q.x < r.right + 10 && q.y > r.top - 10 && q.y < r.bottom + 10) bad.push(name + ' covers an end of the bridge');
      });
    }
    return bad;
  }).then((bad) => bad.forEach((b) => failures.push(`${where}: ${b}`)));
}

async function open(browser, url, size, doneUpTo) {
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: 1, hasTouch: true, serviceWorkers: 'block' });
  const done = {};
  for (let i = 1; i <= doneUpTo; i++) done[i] = true;
  await ctx.addInitScript((d) => {
    if (!localStorage.getItem('bridgecraft.progress.v1')) localStorage.setItem('bridgecraft.progress.v1', JSON.stringify({ done: d }));
  }, done);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => failures.push('page error: ' + e));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.location().url)) failures.push('console: ' + m.text()); });
  await page.goto(url);
  await page.waitForTimeout(300);
  return page;
}

async function play(page, cdp, lv, tag = '') {
  const shot = (name) => page.screenshot({ path: path.join(out, `${engine}-${name}${tag}.png`) });
  async function gesture(a, b) {
    const pts = b ? [a, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, b] : [a];
    if (cdp) {
      for (let i = 0; i < pts.length; i++) await cdp.send('Input.dispatchTouchEvent', { type: i ? 'touchMove' : 'touchStart', touchPoints: [pts[i]] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await page.mouse.move(pts[0].x, pts[0].y);
      await page.mouse.down();
      for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y);
      await page.mouse.up();
    }
  }
  await page.click(`.level-btn:nth-child(${lv.id})`);
  await checkLayout(page, `L${lv.id}`);
  await shot(`L${lv.id}-start`);
  const at = await page.evaluate((ns) => ns.map(bridgecraftToScreen), lv.nodes);
  for (const q of at.slice(lv.fixed)) await gesture(q);
  let mat = 'wood';
  for (const m of lv.members) {
    if (m.mat !== mat) { await page.click('#mat-btn'); mat = m.mat; }
    await gesture(at[m.a], at[m.b]);
  }
  await page.waitForTimeout(100);
  await shot(`L${lv.id}-build`);
  const budget = await page.innerText('#budget');
  await page.click('#test-btn');
  await page.waitForTimeout(1700);
  await checkLayout(page, `L${lv.id} test`);
  await shot(`L${lv.id}-test`);
  if (lv.weather) {
    await page.waitForTimeout(1300);
    await shot(`L${lv.id}-test2`);
  }
  await page.waitForSelector('#result:not([hidden])', { timeout: 110000 });
  if (!(await page.evaluate(() => Sound.played.win))) failures.push(`L${lv.id}: no sound for winning`);
  const title = await page.innerText('#result-title');
  console.log(`${engine} L${lv.id}${tag}: ${title} | ${budget} | ${await page.innerText('#result-text')}`);
  if (title !== 'Bridge holds!') failures.push(`L${lv.id}: ${title}`);
  await checkLayout(page, `L${lv.id} result`);
  if (lv.id === 1 || lv.id === 30) await shot(`L${lv.id}-result`);
  await page.click('#result-secondary');
  if (await page.isVisible('#hint')) failures.push(`L${lv.id}: the hint stays after a win`);
  await page.click('#menu-btn');
  if (!(await page.evaluate((id) => { const b = document.querySelectorAll('.level-btn')[id]; return !b || !b.disabled; }, lv.id))) failures.push(`L${lv.id}: the next level stays locked`);
}

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const srv = await serve();
  const url = `http://127.0.0.1:${srv.address().port}/index.html`;
  const browser = await playwright[engine].launch();

  // Independent jobs, shared by a few workers.
  const jobs = [];
  // Level 4 with too few beams: it must creak or snap, splash, and end in a loss.
  async function lossJob() {
    const page = await open(browser, url, PHONE, 3);
    const lv = await page.evaluate(() => { const l = Levels.LEVELS[3]; return { nodes: Physics.nodePositions(l, l.reference), members: l.reference.members }; });
    await page.click('.level-btn:nth-child(4)');
    await page.mouse.click(5, 200);   // the bank: only a message, but it is a tap
    const at = await page.evaluate((ns) => ns.map(bridgecraftToScreen), lv.nodes);
    for (const q of at.slice(2)) await page.mouse.click(q.x, q.y);
    for (const m of lv.members.filter((_, i) => i !== 3 && i !== 5)) {
      await page.mouse.move(at[m.a].x, at[m.a].y);
      await page.mouse.down();
      await page.mouse.move(at[m.b].x, at[m.b].y, { steps: 2 });
      await page.mouse.up();
    }
    await page.click('#test-btn');
    await page.waitForSelector('#result:not([hidden])', { timeout: 60000 });
    if (await page.innerText('#result-title') !== 'Not this time') failures.push('a weak bridge wins level 4');
    const played = await page.evaluate(() => Sound.played);
    for (const name of ['joint', 'beam', 'snap', 'splash']) if (!played[name]) failures.push('no sound: ' + name);
    await page.click('#result-primary');
    if (!(await page.evaluate(() => bridgecraftBreak()))) failures.push('the build screen does not mark the break');
    await page.waitForTimeout(100);
    await page.screenshot({ path: path.join(out, `${engine}-break-mark.png`) });
    await page.click('#undo-btn');
    if (await page.evaluate(() => bridgecraftBreak())) failures.push('the break mark stays after a change');
    console.log(`${engine} weak bridge in L4: lost, sounds ${JSON.stringify(played)}`);
    await page.context().close();
  }
  async function menus(size) {
    const page = await open(browser, url, size, 0);
    const name = `${size.width}x${size.height}`;
    // No sound before the first tap; the mute button is remembered.
    if (await page.evaluate(() => Sound.state()) !== 'none') failures.push('sound starts before a tap');
    await page.click('#mute');
    await page.reload();
    if (await page.getAttribute('#mute', 'aria-pressed') !== 'true') failures.push('mute is not remembered');
    await page.click('#mute');
    // A new player sees the hint in level 1.
    await page.click('.level-btn:nth-child(1)');
    if (!(await page.isVisible('#hint'))) failures.push('L1: a new player gets no hint');
    await checkLayout(page, `hint ${name}`);
    await page.screenshot({ path: path.join(out, `${engine}-hint-${name}.png`) });
    await page.evaluate(() => localStorage.setItem('bridgecraft.progress.v1', JSON.stringify({ done: Object.fromEntries(Levels.LEVELS.slice(1).map((l, i) => [i + 1, true])) })));
    await page.reload();
    await page.waitForTimeout(300);
    await checkLayout(page, `menu ${name}`);
    await page.screenshot({ path: path.join(out, `${engine}-menu-${name}.png`) });
    const count = await page.evaluate(() => Levels.LEVELS.length);
    for (let id = 1; id <= count; id++) {
      await page.click(`.level-btn:nth-child(${id})`);
      await checkLayout(page, `L${id} ${name}`);
      await page.click('#menu-btn');
    }
    await page.context().close();
  }
  // Each level starts from the progress a player would have there.
  async function levelJob(lv, size = PHONE, tag = '') {
    const page = await open(browser, url, size, lv.id - 1);
    await play(page, engine === 'chromium' ? await page.context().newCDPSession(page) : null, lv, tag);
    await page.context().close();
  }

  const first = await open(browser, url, PHONE, 0);
  const levels = await first.evaluate(() => Levels.LEVELS.map((l) => ({
    id: l.id, nodes: Physics.nodePositions(l, l.reference), members: l.reference.members, fixed: Physics.fixedCount(l), weather: !!(l.wind || l.snow || l.ice || l.id > 20),
    time: Physics.simulate(l, l.reference).time
  })));
  await first.context().close();
  // Fingers: each entry of steps is the list of touch points at that moment.
  async function touch(cdp, steps) {
    for (let i = 0; i < steps.length; i++) await cdp.send('Input.dispatchTouchEvent', { type: i ? 'touchMove' : 'touchStart', touchPoints: steps[i].map((p, id) => ({ x: p.x, y: p.y, id })) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  // Pinch to zoom in, then build all of level 3 while zoomed in, moving the view with two fingers.
  async function zoomJob() {
    const page = await open(browser, url, UPRIGHT, 2);
    const cdp = await page.context().newCDPSession(page);
    const mid = { x: UPRIGHT.width / 2, y: UPRIGHT.height / 2 };
    const pair = (d, dx = 0, dy = 0) => [{ x: mid.x - d + dx, y: mid.y + dy }, { x: mid.x + d + dx, y: mid.y + dy }];
    const toScreen = (p) => page.evaluate((q) => bridgecraftToScreen(q), p);
    const scale = async () => (await toScreen({ x: 1, y: 0 })).x - (await toScreen({ x: 0, y: 0 })).x;
    await page.click('.level-btn:nth-child(3)');
    const before = await scale();
    await touch(cdp, [pair(40), pair(70), pair(100)]);
    const zoomed = await scale();
    if (Math.abs(zoomed / before - 2.5) > 0.05) failures.push(`pinch zooms ${(zoomed / before).toFixed(2)}x instead of 2.5x`);
    if (await page.evaluate(() => bridgecraftDesign().joints.length)) failures.push('a pinch places joints');
    const lv = await page.evaluate(() => { const l = Levels.LEVELS[2]; return { nodes: Physics.nodePositions(l, l.reference), members: l.reference.members }; });
    async function show(p) {   // bring a world point near the middle
      for (let k = 0; k < 6; k++) {
        const q = await toScreen(p);
        const dx = Math.max(-90, Math.min(90, mid.x - q.x)), dy = Math.max(-90, Math.min(90, mid.y - q.y));
        if (Math.hypot(dx, dy) < 40) return;
        await touch(cdp, [pair(60), pair(60, dx / 2, dy / 2), pair(60, dx, dy)]);
      }
    }
    for (const n of lv.nodes.slice(2)) { await show(n); await touch(cdp, [[await toScreen(n)]]); }
    for (const m of lv.members) {
      const a = lv.nodes[m.a], b = lv.nodes[m.b], c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      await show(c);
      await touch(cdp, [[await toScreen(a)], [await toScreen(c)], [await toScreen(b)]]);
    }
    await page.waitForTimeout(100);
    await page.screenshot({ path: path.join(out, `${engine}-zoomed.png`) });
    await checkLayout(page, 'zoomed');
    const built = await page.evaluate(() => bridgecraftDesign());
    if (built.joints.length !== lv.nodes.length - 2 || built.members.length !== lv.members.length) failures.push(`zoomed building gave ${built.joints.length} joints and ${built.members.length} beams`);
    // One finger from an empty spot moves the view and changes nothing.
    const x0 = (await toScreen({ x: 0, y: 0 })).x;
    await touch(cdp, [[{ x: 200, y: 640 }], [{ x: 180, y: 640 }], [{ x: 150, y: 640 }]]);
    const x1 = (await toScreen({ x: 0, y: 0 })).x;
    await touch(cdp, [[{ x: 150, y: 640 }], [{ x: 180, y: 640 }], [{ x: 200, y: 640 }]]);
    const x2 = (await toScreen({ x: 0, y: 0 })).x;
    if (x1 === x0 && x2 === x1) failures.push('one finger does not move the view');
    if (await page.evaluate(() => bridgecraftDesign().joints.length) !== built.joints.length) failures.push('moving the view places a joint');
    await page.click('#test-btn');
    if (Math.abs(await scale() - before) > 0.01) failures.push('the test does not show the whole bridge');
    await page.waitForSelector('#result:not([hidden])', { timeout: 60000 });
    const title = await page.innerText('#result-title');
    if (title !== 'Bridge holds!') failures.push('zoomed L3: ' + title);
    await page.click('#result-secondary');
    for (let k = 0; k < 6 && !(await page.isDisabled('#zoom-out')); k++) await page.click('#zoom-out');
    if (Math.abs(await scale() - before) > 0.01) failures.push('zooming out does not end at the whole river');
    console.log(`${engine} L3 built upright while zoomed in: ${title}`);
    await page.context().close();
  }
  // Level 1 with four drags and no taps; undo takes back joint and beam together.
  async function dragJob() {
    const page = await open(browser, url, UPRIGHT, 0);
    const cdp = await page.context().newCDPSession(page);
    await page.click('.level-btn:nth-child(1)');
    const drag = async (ax, ay, bx, by) => {
      const [a, b] = await page.evaluate((ps) => ps.map(bridgecraftToScreen), [{ x: ax, y: ay }, { x: bx, y: by }]);
      await touch(cdp, [[a], [{ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }], [b]]);
    };
    const count = () => page.evaluate(() => { const d = bridgecraftDesign(); return d.joints.length + '/' + d.members.length; });
    const expect = async (want, what) => { const got = await count(); if (got !== want) failures.push(`${what}: ${got} joints/beams instead of ${want}`); };
    await drag(180, 430, 260, 430);
    await expect('1/1', 'drag to an empty spot');
    await page.click('#undo-btn');
    await expect('0/0', 'undo of that drag');
    await drag(180, 430, 320, 370);
    await expect('0/0', 'drag that is too long');
    await drag(180, 430, 240, 470);
    await expect('0/0', 'drag below the deck');
    await drag(180, 430, 260, 430);
    await drag(180, 430, 260, 390);
    await drag(260, 430, 320, 430);
    await drag(260, 390, 320, 430);
    await drag(260, 390, 260, 430);
    await expect('2/5', 'level 1 with drags');
    // Slide from one empty spot to another: the joint lands where the finger lifts; the magnifier shows it.
    const [from, to] = await page.evaluate((ps) => ps.map(bridgecraftToScreen), [{ x: 220, y: 330 }, { x: 300, y: 310 }]);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
    for (const q of [{ x: (from.x + to.x) / 2, y: from.y }, to]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [q] });
    await page.waitForTimeout(80);
    await page.screenshot({ path: path.join(out, `${engine}-lens.png`) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect('3/5', 'sliding to a spot');
    const slid = await page.evaluate(() => bridgecraftDesign().joints[2]);
    if (!slid || slid.x !== 300 || slid.y !== 310) failures.push(`sliding places the joint at ${JSON.stringify(slid)}`);
    await page.click('#undo-btn');
    // Hold the top joint, then move it: beams stay, undo puts it back, impossible spots are refused.
    const hold = async (ax, ay, bx, by) => {
      const [a, b] = await page.evaluate((ps) => ps.map(bridgecraftToScreen), [{ x: ax, y: ay }, { x: bx, y: by }]);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a] });
      await page.waitForTimeout(600);
      for (const p of [{ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, b]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p] });
      await page.waitForTimeout(60);
      await page.screenshot({ path: path.join(out, `${engine}-moving-${bx}-${by}.png`) });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const top = async (x, y, what) => { const j = await page.evaluate(() => bridgecraftDesign().joints[1]); if (j.x !== x || j.y !== y) failures.push(`${what}: joint at ${j.x},${j.y}`); await expect('2/5', what); };
    await hold(260, 390, 240, 370);
    await top(240, 370, 'moving a joint');
    await page.click('#undo-btn');
    await top(260, 390, 'undo of a move');
    await hold(260, 390, 260, 390);
    await top(260, 390, 'holding a joint without moving');
    await hold(260, 390, 260, 430);
    if (await page.evaluate(() => { const j = bridgecraftDesign().joints; return j[0].x === j[1].x && j[0].y === j[1].y; })) failures.push('a joint moves onto another');
    await page.click('#undo-btn');
    await top(260, 390, 'undo after a refused spot');
    await page.screenshot({ path: path.join(out, `${engine}-drags.png`) });
    await page.click('#test-btn');
    await page.waitForSelector('#result:not([hidden])', { timeout: 60000 });
    const title = await page.innerText('#result-title');
    if (title !== 'Bridge holds!') failures.push('L1 with drags: ' + title);
    console.log(`${engine} L1 built with drags only: ${title}`);
    await page.context().close();
  }
  // A new version appears on the menu by itself, waits while a level is open, and works offline.
  async function updateJob() {
    const changes = {};
    const own = await serve(changes);
    const ctx = await browser.newContext({ viewport: PHONE });
    const page = await ctx.newPage();
    const version = (n) => { changes['sw.js'] = ['bridgecraft-v', `bridgecraft-test${n}-v`]; changes['index.html'] = ['Build a bridge that', `Version ${n}: a bridge that`]; };
    const shows = (n) => page.waitForFunction((v) => document.querySelector('.subtitle').textContent.startsWith(v), `Version ${n}`, { timeout: 15000 });
    const look = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.goto(`http://127.0.0.1:${own.address().port}/index.html`);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    version(1);
    await look();
    await shows(1).catch(() => failures.push('a new version does not appear on the menu'));
    await page.click('.level-btn:nth-child(1)');
    version(2);
    await look();
    await page.waitForFunction(async () => (await caches.keys()).join().includes('test2') && !(await caches.keys()).join().includes('test1'));
    await page.waitForTimeout(500);
    if (!(await page.isVisible('#test-btn'))) failures.push('an update interrupts building');
    await page.click('#menu-btn');
    await shows(2).catch(() => failures.push('a new version does not appear after a level'));
    own.closeAllConnections();
    own.close();
    await page.reload();
    if (await page.locator('.level-btn').count() !== 30) failures.push('the game does not start offline');
    console.log(`${engine} updates and offline start checked`);
    await ctx.close();
  }
  if (!only) jobs.push(lossJob);
  if (!only && engine === 'chromium') jobs.push(dragJob, updateJob);
  if (!only && engine === 'chromium') jobs.push(zoomJob);
  if (!only) PHONES.forEach((size) => jobs.push(() => menus(size)));
  levels.filter((l) => !only || only.includes(l.id)).sort((a, b) => b.time - a.time).forEach((lv) => jobs.push(() => levelJob(lv)));
  // The narrowest and the widest rivers, held upright.
  levels.filter((l) => !only && [1, 10, 20, 24].includes(l.id)).forEach((lv) => jobs.splice(2, 0, () => levelJob(lv, UPRIGHT, '-upright')));
  await Promise.all(Array.from({ length: WORKERS }, async () => { while (jobs.length) await jobs.shift()(); }));
  await browser.close();
  srv.close();
  console.log(failures.length ? 'FAILURES: ' + failures.join('; ') : `${engine}: all levels passed`);
  process.exitCode = failures.length ? 1 : 0;
})().catch((e) => { console.error(e); process.exit(1); });
