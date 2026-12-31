// Finds a cheap free-form bridge for the levels with islands (21 and up), one span at a time:
// spans between fixed points do not influence each other. Every beam stays below 0.82 of its capacity.
// usage: node test/search-free.js list                            all level/span pairs
//        node test/search-free.js LEVEL SPAN [seconds] [seed]     prints JSON; save as DIR/LEVEL-SPAN.json
//        node test/search-free.js join DIR > src/references.js    joins the spans
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const base = path.join(__dirname, '..', 'src');
for (const f of ['physics.js', 'references.js', 'levels.js']) vm.runInThisContext(fs.readFileSync(path.join(base, f), 'utf8'));
const { Physics, Levels } = globalThis;
const GRID = 20, TOP = 230, MAX_LOAD = 0.82;

// An island far below both of its neighbours is a support under the road, not a stop.
function spans(lvl) {
  const stops = (lvl.islands || []).filter((n) => n.y - Math.max(lvl.bankY, lvl.rightY) < 80);
  const edges = [{ x: lvl.leftX, y: lvl.bankY }];
  stops.forEach((n) => edges.push({ x: lvl.leftX + n.at, y: n.y }, { x: lvl.leftX + n.at + n.width, y: n.y }));
  edges.push({ x: lvl.rightX, y: lvl.rightY });
  const out = [];
  for (let i = 0; i < edges.length; i += 2) {
    const a = edges[i], b = edges[i + 1], off = a.x - lvl.leftX;
    const inside = (n) => lvl.leftX + n.at > a.x && lvl.leftX + n.at < b.x;
    const cars = lvl.cars.map((c) => Object.assign({}, c, { delay: c.delay + off / c.speed }));
    const early = Math.min(...cars.map((c) => c.delay));
    cars.forEach((c) => { c.delay -= early; });
    out.push(Object.assign({}, lvl, {
      leftX: a.x, rightX: b.x, bankY: a.y, rightY: b.y, cars,
      islands: (lvl.islands || []).filter((n) => !stops.includes(n) && inside(n)).map((n) => Object.assign({}, n, { at: n.at - off })),
      snow: (lvl.snow || []).filter(inside).map((p) => ({ at: p.at - off, weight: p.weight })),
      wind: (lvl.wind || []).map((g) => Object.assign({}, g, { at: g.at - early }))
    }));
  }
  return out;
}

if (process.argv[2] === 'list') {
  Levels.LEVELS.filter((l) => l.ref.free).forEach((l) => spans(l).forEach((s, i) => console.log(l.id, i)));
  process.exit();
}
if (process.argv[2] === 'join') {
  const all = fs.readdirSync(process.argv[3]).map((f) => JSON.parse(fs.readFileSync(path.join(process.argv[3], f), 'utf8')));
  const lines = Levels.LEVELS.filter((l) => l.ref.free).map((l) => {
    const parts = all.filter((s) => s.level === l.id).sort((a, b) => a.span - b.span);
    const joints = [].concat(...parts.map((s) => s.joints));
    const nodes = Physics.nodePositions(l, { joints: joints.map((j) => ({ x: j[0], y: j[1] })) });
    const at = (x, y) => nodes.findIndex((n) => n.x === x && n.y === y);
    const mats = { wood: [], steel: [] };
    parts.forEach((s) => s.beams.forEach((b) => mats[b[4]].push([at(b[0], b[1]), at(b[2], b[3])])));
    return `    ${l.id}: { joints: ${JSON.stringify(joints)},\n      wood: ${JSON.stringify(mats.wood)},\n      steel: ${JSON.stringify(mats.steel)} }`;
  });
  console.log(`/* Reference bridges for levels 21 and up, made by test/search-free.js. Beams are pairs of node numbers. */
(function (root) {
  'use strict';
  var References = {
${lines.join(',\n')}
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = References;
  root.References = References;
})(typeof window !== 'undefined' ? window : globalThis);`);
  process.exit();
}
const level = Levels.LEVELS[process.argv[2] - 1], lvl = spans(level)[process.argv[3]];
const seconds = Number(process.argv[4] || 40), F = Physics.fixedCount(lvl);
let seed = Number(process.argv[5] || 1);
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const pick = (n) => Math.floor(rnd() * n);

function passes(d) {
  // Same order as in references.js; the solver is slightly sensitive to it.
  const s = Physics.createSim(lvl, { joints: d.joints, members: d.members.filter((m) => m.mat === 'wood').concat(d.members.filter((m) => m.mat === 'steel')) });
  // Road close to the steepest slope would stop being road as soon as it bends.
  if (s.road.some((i) => { const a = s.nodes[s.members[i].a], b = s.nodes[s.members[i].b]; return Math.abs((b.y - a.y) / (b.x - a.x)) > 0.42; })) return false;
  if (s.snow.some((p) => p.member < 0)) return false;
  while (s.status === 'running') {
    Physics.stepFrame(s);
    for (const m of s.members) if (m.load > m.strength * MAX_LOAD) return false;
  }
  return s.status === 'won';
}
function legal(d) {
  const p = Physics.nodePositions(lvl, d), seen = new Set(p.slice(0, F).map((q) => q.x + ',' + q.y));
  for (const j of d.joints) {
    const key = j.x + ',' + j.y;
    if (seen.has(key) || j.y < TOP || j.y > Physics.lowestY(lvl) || j.x < lvl.leftX || j.x > lvl.rightX || Physics.inRock(lvl, j)) return false;
    seen.add(key);
  }
  return d.members.every((m) => Math.hypot(p[m.a].x - p[m.b].x, p[m.a].y - p[m.b].y) <= Physics.MAX_MEMBER);
}
const copy = (d) => ({ joints: d.joints.map((j) => ({ x: j.x, y: j.y })), members: d.members.map((m) => ({ a: m.a, b: m.b, mat: m.mat })) });
function dropJoint(d, k) {
  const idx = k + F;
  d.joints.splice(k, 1);
  d.members = d.members.filter((m) => m.a !== idx && m.b !== idx).map((m) => ({ a: m.a > idx ? m.a - 1 : m.a, b: m.b > idx ? m.b - 1 : m.b, mat: m.mat }));
}
function mutate(src) {
  const d = copy(src);
  for (let k = 1 + pick(3); k > 0; k--) {
    const r = rnd();
    if (r < 0.35 && d.joints.length) {
      const j = d.joints[pick(d.joints.length)];
      j.x += (pick(3) - 1) * GRID;
      j.y += (pick(3) - 1) * GRID;
    } else if (r < 0.58 && d.members.length) d.members.splice(pick(d.members.length), 1);
    else if (r < 0.76 && d.members.length) {
      const m = d.members[pick(d.members.length)];
      m.mat = m.mat === 'wood' ? 'steel' : 'wood';
    } else if (r < 0.85 && d.joints.length > 1) dropJoint(d, pick(d.joints.length));
    else {
      const a = pick(d.joints.length + F), b = pick(d.joints.length + F);
      if (a !== b && !d.members.some((m) => (m.a === a && m.b === b) || (m.a === b && m.b === a))) d.members.push({ a, b, mat: rnd() < 0.5 ? 'wood' : 'steel' });
    }
  }
  return legal(d) ? d : null;
}
// Regular trusses to start from, above or below the road, tied to every fixed point in reach.
function starts() {
  const list = [];
  for (let panels = 2; panels <= 8; panels++) for (const depth of [40, 60, 80, 100, -40, -60, -80, -100]) {
    const d = Levels.referenceDesign(Object.assign({}, lvl, { ref: { panels, depth, mat: 'steel' } }));
    d.members.forEach((m) => { if (m.a > 1) m.a += F - 2; if (m.b > 1) m.b += F - 2; });
    for (let f = 2; f < F; f++) for (let j = 0; j < d.joints.length; j++) {
      const p = Physics.nodePositions(lvl, d);
      if (Math.hypot(p[f].x - p[F + j].x, p[f].y - p[F + j].y) <= Physics.MAX_MEMBER) d.members.push({ a: f, b: F + j, mat: 'steel' });
    }
    if (legal(d)) list.push({ d, cost: Physics.designCost(lvl, d) });
  }
  return list.sort((a, b) => a.cost - b.cost).filter((q) => passes(q.d)).slice(0, 4);
}

const first = starts();
let best = null, bestCost = Infinity, runs = 0;
const begin = Date.now();
first.forEach((q, i) => {
  let cur = q.d, curCost = q.cost;
  if (curCost < bestCost) { best = cur; bestCost = curCost; }
  const end = begin + seconds * 1000 * (i + 1) / first.length;
  while (Date.now() < end) {
    const d = mutate(cur);
    if (!d) continue;
    const cost = Physics.designCost(lvl, d);
    if (cost >= curCost * 1.02) continue;
    runs++;
    if (!passes(d)) continue;
    cur = d; curCost = cost;
    if (cost < bestCost) { best = d; bestCost = cost; }
  }
});
console.error(`L${level.id} span ${process.argv[3]} (${lvl.rightX - lvl.leftX} px): starts ${first.map((q) => q.cost.toFixed(0)).join(' ') || 'none'}, best ${bestCost.toFixed(1)}, ${runs} runs`);
// Joints and beams by position, so the spans can be joined.
const pos = best && Physics.nodePositions(lvl, best);
console.log(JSON.stringify({ level: level.id, span: Number(process.argv[3]), cost: bestCost, joints: best && best.joints.map((j) => [j.x, j.y]), beams: best && best.members.map((m) => [pos[m.a].x, pos[m.a].y, pos[m.b].x, pos[m.b].y, m.mat]) }));
