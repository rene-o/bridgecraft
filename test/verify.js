// Every level's reference bridge must pass, fit the budget and be buildable by a player.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const base = path.join(__dirname, '..', 'src');
vm.runInThisContext(fs.readFileSync(path.join(base, 'physics.js'), 'utf8'));
vm.runInThisContext(fs.readFileSync(path.join(base, 'references.js'), 'utf8'));
vm.runInThisContext(fs.readFileSync(path.join(base, 'levels.js'), 'utf8'));
const { Physics, Levels } = globalThis;
let failures = 0;

function check(ok, text) {
  if (!ok) { failures++; console.log('  FAIL ' + text); }
}

// A single row of steel beams from edge to edge over all islands.
function flatSpans(lvl) {
  const fixed = Physics.nodePositions(lvl, { joints: [] }), d = { joints: [], members: [] };
  const stops = [0].concat(...(lvl.islands || []).map((_, i) => [2 + 2 * i, 3 + 2 * i]), 1);
  for (let s = 0; s < stops.length; s += 2) {
    const a = fixed[stops[s]], b = fixed[stops[s + 1]], n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / Physics.MAX_MEMBER);
    let last = stops[s];
    for (let i = 1; i <= n; i++) {
      let next = stops[s + 1];
      if (i < n) next = fixed.length + d.joints.push({ x: a.x + (b.x - a.x) * i / n, y: a.y + (b.y - a.y) * i / n }) - 1;
      d.members.push({ a: last, b: next, mat: 'steel' });
      last = next;
    }
  }
  return d;
}

function buildable(lvl, d) {
  const p = Physics.nodePositions(lvl, d);
  const grid = d.joints.every((j) => j.x % Levels.GRID === 0 && (j.y - lvl.bankY) % Levels.GRID === 0 && j.y >= 230 && j.y <= Physics.lowestY(lvl) &&
    !Physics.inRock(lvl, j));
  const short = d.members.every((m) => Math.hypot(p[m.a].x - p[m.b].x, p[m.a].y - p[m.b].y) <= Physics.MAX_MEMBER);
  return grid && short;
}

for (const lvl of Levels.LEVELS) {
  const res = Physics.simulate(lvl, lvl.reference);
  console.log(`L${lvl.id} ${lvl.name.padEnd(18)} gap=${lvl.rightX - lvl.leftX} ref=${res.ok ? 'PASS' : 'FAIL'} ` +
    `(${res.status}${res.reason ? ': ' + res.reason : ''}) t=${res.time.toFixed(1)}s broken=${res.broken} cost=${res.cost.toFixed(1)} budget=${lvl.budget}`);
  check(res.ok, 'reference bridge does not pass');
  check(res.cost <= lvl.budget, 'reference bridge is over budget');
  check(buildable(lvl, lvl.reference), 'reference bridge is off the grid or has a beam that is too long');

  // Without a bridge, or with a flat row of beams, nobody gets across.
  check(!Physics.simulate(lvl, { joints: [], members: [] }).ok, 'an empty river can be crossed');
  const gap = lvl.rightX - lvl.leftX, n = Math.ceil(gap / Physics.MAX_MEMBER);
  const flat = lvl.islands || lvl.bolts || lvl.lowY ? flatSpans(lvl) : { joints: [], members: [] };
  if (!flat.members.length) {
  for (let i = 1; i < n; i++) flat.joints.push({ x: lvl.leftX + i * gap / n, y: lvl.bankY + (lvl.rightY - lvl.bankY) * i / n });
  for (let i = 0; i < n; i++) flat.members.push({ a: i ? i + 1 : 0, b: i < n - 1 ? i + 2 : 1, mat: 'steel' });
  }
  check(!Physics.simulate(lvl, flat).ok, 'a flat row of beams is enough');
}

// Levels 1 to 10 behave exactly as they did before the weather was added.
const GOLDEN = {
  1: '11 1235 2.4688',
  2: '24 1783 3.7550',
  3: '26 3200 4.1079',
  4: '28 2619 4.7132',
  5: '24 2195 4.3854',
  6: '49 4704 5.9052',
  7: '79 3317 8.8879',
  8: '82 4267 11.6615',
  9: '84 2852 9.5659',
  10: '104 5867 13.8649'
};
for (const lvl of Levels.LEVELS.slice(0, 10)) {
  check(!lvl.wind && !lvl.snow && !lvl.ice && lvl.rightY === lvl.bankY, `L${lvl.id} has weather`);
  check(fingerprint(lvl) === GOLDEN[lvl.id], `L${lvl.id} changed: ${fingerprint(lvl)}`);
}
function fingerprint(lvl) {
  const s = Physics.createSim(lvl, lvl.reference);
  let peak = 0;
  while (s.status === 'running') { Physics.stepFrame(s); for (const m of s.members) peak = Math.max(peak, m.load); }
  return [lvl.budget, s.tick, peak.toFixed(4)].join(' ');
}

// True when some affordable bridge near the reference, or a regular truss, holds in the easy version of a level but not in the real one.
function tellsApart(lvl, easy) {
  const splits = (d) => Physics.designCost(lvl, d) <= lvl.budget && !Physics.simulate(lvl, d).ok && Physics.simulate(easy, d).ok;
  const ref = lvl.reference;
  if (ref.members.some((_, k) => splits({ joints: ref.joints, members: ref.members.filter((m, i) => i !== k) }))) return true;
  if (!lvl.ref.free && [3, 4, 5, 6].some((panels) => [['wood', 'wood'], ['wood', 'steel'], ['steel', 'steel']].some(([mat, web]) =>
    splits(Levels.referenceDesign(Object.assign({}, lvl, { ref: { panels, depth: 40, mat, web } })))))) return true;
  let seed = lvl.id;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let n = 0; n < 150; n++) {
    const d = { joints: ref.joints.map((j) => ({ x: j.x, y: j.y })), members: ref.members.map((m) => ({ a: m.a, b: m.b, mat: rnd() < 0.12 ? 'wood' : m.mat })) };
    d.joints[Math.floor(rnd() * d.joints.length)].y += rnd() < 0.5 ? 20 : -20;
    if (buildable(lvl, d) && splits(d)) return true;
  }
  return false;
}

check(Levels.LEVELS.length === 30, 'there are not 30 levels');
for (const lvl of Levels.LEVELS.slice(20)) {
  // The heavy truck matters where there is one: some bridge holds the rest of the traffic but not the truck.
  if (!lvl.cars.some((c) => c.type === 'heavy')) continue;
  check(lvl.cars[lvl.cars.length - 1].type === 'heavy', `L${lvl.id}: the heavy truck does not come last`);
  const light = Object.assign({}, lvl, { cars: lvl.cars.filter((c) => c.type !== 'heavy') });
  check(tellsApart(lvl, light), `L${lvl.id}: the heavy truck makes no difference`);
}
for (const lvl of Levels.LEVELS.slice(10)) {
  const gap = lvl.rightX - lvl.leftX;
  check(lvl.note && lvl.note.length <= 80, `L${lvl.id} needs a note of one short line`);
  // The same test gives the same result, down to the last bit.
  const trace = () => {
    const s = Physics.createSim(lvl, lvl.reference);
    while (s.status === 'running') Physics.stepFrame(s);
    return JSON.stringify([s.tick, s.nodes, s.cars, s.snow]);
  };
  check(trace() === trace(), `L${lvl.id} is not deterministic`);
  // Every gust is announced first, with a direction, and starts only after its warning.
  for (const g of lvl.wind || []) {
    const before = Physics.windAt(lvl, g.at - 0.5), during = Physics.windAt(lvl, g.at + g.length / 2);
    check(g.at > 1.6 && before.warning && before.force === 0 && before.sign * g.force > 0, `L${lvl.id} has a gust without a warning`);
    check(during.force === g.force, `L${lvl.id} has a gust that does not reach its force`);
    check(g.at < Physics.simulate(lvl, lvl.reference).time, `L${lvl.id} has a gust after the last vehicle is over`);
  }
  // Snow sits on the road of the reference bridge.
  for (const p of lvl.snow || []) check(p.at > 0 && p.at < gap, `L${lvl.id} has snow outside the river`);
  check(Physics.createSim(lvl, lvl.reference).snow.every((p) => p.member >= 0), `L${lvl.id} has snow that lies on nothing`);
  // Weather matters: some affordable bridge holds in calm weather and fails in this one.
  if (!lvl.wind && !lvl.snow && !lvl.ice) continue;
  const calm = Object.assign({}, lvl, { wind: undefined, snow: undefined, ice: undefined });
  const matters = tellsApart(lvl, calm);
  check(matters, `L${lvl.id}: the weather makes no difference`);
}

// Ice: a gentle climb works, a steep one sends the vehicle back.
const l15 = Levels.LEVELS[14];
const steep = JSON.parse(JSON.stringify(l15.reference));
steep.joints[0].y = 390;   // all of the climb in the first beam
steep.joints[1].y = 390;
const slip = Physics.simulate(l15, steep);
check(!slip.ok && /ice/.test(slip.reason), 'a steep icy road can be climbed');
check(Physics.simulate(Object.assign({}, l15, { ice: false }), steep).ok, 'the steep road should work without ice');

// A member carries the same load whichever way it was drawn.
const l4 = Levels.LEVELS[3];
const peak = (d) => {
  const s = Physics.createSim(l4, d);
  let p = 0;
  while (s.status === 'running') { Physics.stepFrame(s); for (const m of s.members) p = Math.max(p, m.load); }
  return p;
};
const flipped = { joints: l4.reference.joints, members: l4.reference.members.map((m) => ({ a: m.b, b: m.a, mat: m.mat })) };
check(Math.abs(peak(l4.reference) - peak(flipped)) < 0.05 * peak(l4.reference), 'load depends on the direction a beam was drawn');

// Roads in the air do not count.
const air = { joints: [{ x: 240, y: 130 }, { x: 260, y: 130 }], members: [{ a: 2, b: 3, mat: 'steel' }] };
check(!Physics.simulate(Levels.LEVELS[0], air).ok, 'a road in mid-air can be used');

// The show after a test (falling, sinking) never changes its outcome.
for (const d of [l15.reference, steep, { joints: [], members: [] }]) {
  const s = Physics.createSim(l15, d);
  while (s.status === 'running') Physics.stepFrame(s);
  const before = s.status + s.reason;
  for (let i = 0; i < 560; i++) Physics.coast(s);
  check(before === s.status + s.reason, 'the outcome changes after the test');
}

// Below the road a beam can lead to a dead end; planks and vehicles must take the way that reaches the far bank.
for (const lvl of Levels.LEVELS.slice(20)) {
  const s = Physics.createSim(lvl, lvl.reference), planned = new Set(s.road), used = new Set();
  while (s.status === 'running') { Physics.stepFrame(s); s.cars.forEach((c) => { if (c.member >= 0) used.add(c.member); }); }
  check([...used].every((i) => planned.has(i)), `L${lvl.id}: vehicles leave the planked road`);
}

// Slow motion runs the same small steps, so it gives the same result; the first break is recorded.
const weak = { joints: l4.reference.joints, members: l4.reference.members.filter((m, i) => i !== 3 && i !== 5) };
const byFrame = Physics.createSim(l4, weak), byStep = Physics.createSim(l4, weak);
while (byFrame.status === 'running') Physics.stepFrame(byFrame);
while (byStep.status === 'running') Physics.step(byStep);
check(JSON.stringify(byFrame) === JSON.stringify(byStep), 'slow motion changes the result');
check(byStep.firstBreak && byStep.members[byStep.firstBreak.member].broken, 'the first break is not recorded');

console.log(failures ? failures + ' failure(s)' : 'all checks passed');
process.exitCode = failures ? 1 : 0;
