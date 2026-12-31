// Every level's reference bridge must pass, fit the budget and be buildable by a player.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const base = path.join(__dirname, '..', 'src');
vm.runInThisContext(fs.readFileSync(path.join(base, 'physics.js'), 'utf8'));
vm.runInThisContext(fs.readFileSync(path.join(base, 'levels.js'), 'utf8'));
const { Physics, Levels } = globalThis;
let failures = 0;

function check(ok, text) {
  if (!ok) { failures++; console.log('  FAIL ' + text); }
}

function buildable(lvl, d) {
  const p = Physics.nodePositions(lvl, d);
  const grid = d.joints.every((j) => j.x % Levels.GRID === 0 && (j.y - lvl.bankY) % Levels.GRID === 0 && j.y >= 230 && j.y <= lvl.bankY);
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
  const flat = { joints: [], members: [] };
  for (let i = 1; i < n; i++) flat.joints.push({ x: lvl.leftX + i * gap / n, y: lvl.bankY });
  for (let i = 0; i < n; i++) flat.members.push({ a: i ? i + 1 : 0, b: i < n - 1 ? i + 2 : 1, mat: 'steel' });
  check(!Physics.simulate(lvl, flat).ok, 'a flat row of beams is enough');
}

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

console.log(failures ? failures + ' failure(s)' : 'all checks passed');
process.exitCode = failures ? 1 : 0;
