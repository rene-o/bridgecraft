const fs = require('fs');
const path = require('path');
const vm = require('vm');
const base = path.join(__dirname, '..', 'src');
vm.runInThisContext(fs.readFileSync(path.join(base, 'physics.js'), 'utf8'));
vm.runInThisContext(fs.readFileSync(path.join(base, 'levels.js'), 'utf8'));
const { Physics, Levels } = globalThis;
let failures = 0;
for (const lvl of Levels.LEVELS) {
  const res = Physics.simulate(lvl, lvl.reference);
  const budget = Math.ceil(res.cost * lvl.budgetFactor);

  const line = `L${lvl.id} ${lvl.name.padEnd(18)} gap=${lvl.rightX - lvl.leftX} ref=${res.ok ? 'PASS' : 'FAIL'} ` +
    `(${res.status}${res.reason ? ': ' + res.reason : ''}) t=${res.time.toFixed(1)}s broken=${res.broken} cost=${res.cost.toFixed(1)} budget=${budget}`;
  console.log(line);
  if (!res.ok) failures++;
}
process.exitCode = failures ? 1 : 0;
