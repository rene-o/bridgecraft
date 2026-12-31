// Searches for the cheapest bridge a player could build per level, to set references and budgets.
// "plain" = cheapest regular truss with peak load <= 0.8; "cheapest" = best free-form bridge found.
// "calm" = the same search for the cheapest regular truss without wind and snow, on a level that has them:
// it should cost less, or the weather does not matter.
// usage: node test/search.js [seconds per level] [level ids, comma separated] > found.json
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const base = path.join(__dirname, '..', 'src');
for (const f of ['physics.js', 'references.js', 'levels.js']) vm.runInThisContext(fs.readFileSync(path.join(base, f), 'utf8'));
const { Physics, Levels } = globalThis;

const GRID = 20, TOP = 230, SIDE = 80;
const seconds = Number(process.argv[2] || 20);
const only = process.argv[3] ? process.argv[3].split(',').map(Number) : null;
let seed = 1;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const pick = (n) => Math.floor(rnd() * n);

function run(lvl, d) {
  const s = Physics.createSim(lvl, d);
  let peak = 0;
  while (s.status === 'running') {
    Physics.stepFrame(s);
    for (const m of s.members) peak = Math.max(peak, m.load / m.strength);
  }
  return { ok: s.status === 'won', peak };
}

function tooLong(lvl, d) {
  const p = Physics.nodePositions(lvl, d);
  return d.members.some((m) => Math.hypot(p[m.a].x - p[m.b].x, p[m.a].y - p[m.b].y) > Physics.MAX_MEMBER);
}

function dropJoint(d, k) {
  const idx = k + 2;
  d.joints.splice(k, 1);
  d.members = d.members.filter((m) => m.a !== idx && m.b !== idx)
    .map((m) => ({ a: m.a > idx ? m.a - 1 : m.a, b: m.b > idx ? m.b - 1 : m.b, mat: m.mat }));
}

function mutate(lvl, src) {
  const d = { joints: src.joints.map((j) => ({ x: j.x, y: j.y })), members: src.members.map((m) => ({ a: m.a, b: m.b, mat: m.mat })) };
  for (let k = 1 + pick(3); k > 0; k--) {
    const r = rnd();
    if (r < 0.35 && d.joints.length) {
      const j = d.joints[pick(d.joints.length)];
      j.x += (pick(3) - 1) * GRID;
      j.y += (pick(3) - 1) * GRID;
    } else if (r < 0.6 && d.members.length) d.members.splice(pick(d.members.length), 1);
    else if (r < 0.75 && d.members.length) {
      const m = d.members[pick(d.members.length)];
      m.mat = m.mat === 'wood' ? 'steel' : 'wood';
    } else if (r < 0.85 && d.joints.length > 1) dropJoint(d, pick(d.joints.length));
    else {
      const a = pick(d.joints.length + 2), b = pick(d.joints.length + 2);
      if (a !== b && !d.members.some((m) => (m.a === a && m.b === b) || (m.a === b && m.b === a))) d.members.push({ a, b, mat: rnd() < 0.5 ? 'wood' : 'steel' });
    }
  }
  const seen = new Set();
  for (const j of d.joints) {
    const key = j.x + ',' + j.y;
    if (seen.has(key) || j.y < TOP || j.y > lvl.bankY || j.x < lvl.leftX - SIDE || j.x > lvl.rightX + SIDE) return null;
    if (j.x >= lvl.rightX && j.y > lvl.rightY) return null;  // inside the far bank
    if (Math.hypot(j.x - lvl.leftX, j.y - lvl.bankY) < 16 || Math.hypot(j.x - lvl.rightX, j.y - lvl.rightY) < 16) return null;
    seen.add(key);
  }
  return tooLong(lvl, d) ? null : d;
}

// Cheapest regular trusses: cheapest that passes, and cheapest with a peak load of at most 0.8.
function regular(lvl) {
  let best = null, bestCost = Infinity, plain = null;
  for (let panels = 2; panels <= 9; panels++) for (let depth = 40; depth <= 120; depth += GRID) for (const [mat, web] of [['wood', 'wood'], ['wood', 'steel'], ['steel', 'wood'], ['steel', 'steel']]) {
    const ref = { panels, depth, mat, web };
    const d = Levels.referenceDesign(Object.assign({}, lvl, { ref }));
    if (tooLong(lvl, d)) continue;
    const cost = Physics.designCost(lvl, d);
    if (plain && cost >= plain.cost) continue;
    const r = run(lvl, d);
    if (r.ok && cost < bestCost) { best = d; bestCost = cost; }
    if (r.ok && r.peak <= 0.8) plain = { cost, peak: r.peak, ref };
  }
  return { best, bestCost, plain };
}

const out = {};
for (const lvl of Levels.LEVELS) {
  if (only ? !only.includes(lvl.id) : lvl.ref.free) continue;   // those have search-free.js
  const passes = (d) => run(lvl, d).ok;
  let runs = 0;
  let { best, bestCost, plain } = regular(lvl);
  const calm = lvl.wind || lvl.snow ? regular(Object.assign({}, lvl, { wind: undefined, snow: undefined })).plain : null;
  const end = Date.now() + seconds * 1000;
  let cur = best, curCost = bestCost;
  while (best && Date.now() < end) {
    const d = mutate(lvl, rnd() < 0.2 ? best : cur);
    if (!d) continue;
    const cost = Physics.designCost(lvl, d);
    if (cost >= curCost * 1.03) continue;
    runs++;
    if (!passes(d)) continue;
    cur = d; curCost = cost;
    if (cost < bestCost) { best = d; bestCost = cost; }
  }
  out[lvl.id] = { gap: lvl.rightX - lvl.leftX, budget: lvl.budget, plain, bestCost, best, runs };
  console.error(`L${lvl.id} gap=${lvl.rightX - lvl.leftX} budget=${lvl.budget} plain=${plain ? plain.cost.toFixed(1) + ' ' + JSON.stringify(plain.ref) + ' peak ' + plain.peak.toFixed(2) : 'none'} ${calm ? `calm=${calm.cost.toFixed(1)} ` : ''}cheapest=${bestCost.toFixed(1)} joints=${best ? best.joints.length : '-'} members=${best ? best.members.length : '-'} runs=${runs}`);
}
console.log(JSON.stringify(out));
