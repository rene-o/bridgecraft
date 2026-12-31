// Prints the peak member load as a fraction of capacity for each level's reference bridge.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const base = path.join(__dirname, '..', 'src');
vm.runInThisContext(fs.readFileSync(path.join(base, 'physics.js'), 'utf8'));
vm.runInThisContext(fs.readFileSync(path.join(base, 'references.js'), 'utf8'));
vm.runInThisContext(fs.readFileSync(path.join(base, 'levels.js'), 'utf8'));
const { Physics, Levels } = globalThis;
for (const lvl of Levels.LEVELS) {
  const s = Physics.createSim(lvl, lvl.reference);
  let peak = 0;
  while (s.status === 'running') {
    Physics.stepFrame(s);
    for (const m of s.members) if (!m.broken) peak = Math.max(peak, m.load / m.strength);
  }
  console.log(`L${lvl.id} ${s.status} peak load/capacity=${peak.toFixed(2)}`);
}
