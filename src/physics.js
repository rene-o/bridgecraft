/*
 * Bridgecraft physics: a position-based truss solver.
 * Joints are point masses, members are distance constraints that break
 * when their strain exceeds the material limit. Deterministic and
 * usable both in the browser and in Node tests.
 */
(function (root) {
  'use strict';

  // strength is the load capacity in units of one joint's self-weight.
  var MATERIALS = {
    wood:  { label: 'Wood',  costPerPx: 0.02, strength: 6 },
    steel: { label: 'Steel', costPerPx: 0.05, strength: 18 }
  };

  var SUBSTEPS = 8;
  var ITERATIONS = 12;
  var GRAVITY = 1400;
  var WATER_Y = 470;
  var FRAME = 1 / 60;
  var DT = FRAME / SUBSTEPS;
  var CAR_SPAWN_OFFSET = 40;
  var DAMPING = 0.999;
  var ROAD_REACH = 60;

  function dist(ax, ay, bx, by) {
    return Math.hypot(bx - ax, by - ay);
  }

  // Node 0 and 1 are the fixed bank anchors; design.joints[j] is node j + 2.
  function nodePositions(level, design) {
    var p = [
      { x: level.leftX, y: level.bankY },
      { x: level.rightX, y: level.bankY }
    ];
    design.joints.forEach(function (j) {
      p.push({ x: j.x, y: j.y });
    });
    return p;
  }

  function designCost(level, design) {
    var p = nodePositions(level, design);
    var total = 0;
    design.members.forEach(function (m) {
      var a = p[m.a], b = p[m.b];
      if (!a || !b || m.a === m.b) return;
      total += dist(a.x, a.y, b.x, b.y) * MATERIALS[m.mat].costPerPx;
    });
    return total;
  }

  function createSim(level, design) {
    var pos = nodePositions(level, design);
    var nodes = pos.map(function (p, i) {
      return { x: p.x, y: p.y, px: p.x, py: p.y, fixed: i < 2, weight: 1 };
    });
    var members = [];
    design.members.forEach(function (m) {
      var a = pos[m.a], b = pos[m.b];
      if (!a || !b || m.a === m.b) return;
      var len0 = dist(a.x, a.y, b.x, b.y);
      if (len0 < 4) return;
      members.push({
        a: m.a,
        b: m.b,
        len0: len0,
        mat: m.mat,
        strength: MATERIALS[m.mat].strength,
        broken: false,
        strain: 0,
        load: 0
      });
    });
    var cars = (level.cars || []).map(function (c) {
      return {
        type: c.type || 'car',
        weight: c.weight,
        speed: c.speed,
        delay: c.delay || 0,
        x: level.leftX - CAR_SPAWN_OFFSET,
        arrived: false,
        node: -1
      };
    });
    return {
      level: level,
      nodes: nodes,
      members: members,
      cars: cars,
      t: 0,
      status: 'running',
      reason: null,
      brokenCount: 0,
      tick: 0
    };
  }

  function connected(s) {
    var n = s.nodes.length;
    var seen = new Array(n).fill(false);
    var stack = [0];
    seen[0] = true;
    while (stack.length) {
      var cur = stack.pop();
      for (var i = 0; i < s.members.length; i++) {
        var m = s.members[i];
        if (m.broken) continue;
        var other = -1;
        if (m.a === cur) other = m.b;
        else if (m.b === cur) other = m.a;
        if (other >= 0 && !seen[other]) {
          seen[other] = true;
          stack.push(other);
        }
      }
    }
    return seen[1];
  }

  function substep(s) {
    var nodes = s.nodes;
    var level = s.level;
    var i, k, n;

    // 1. Reset loads and place cars on their nearest deck joint.
    for (i = 0; i < nodes.length; i++) nodes[i].weight = 1;
    var onBridge = false;
    s.cars.forEach(function (c) {
      if (c.arrived || s.t < c.delay) return;
      c.x += c.speed * DT;
      if (c.x >= level.rightX) {
        c.arrived = true;
        c.node = -1;
        return;
      }
      if (c.x < level.leftX) {
        c.node = -1;
        return;
      }
      onBridge = true;
      var best = -1, bestD = Infinity, reach = Infinity;
      for (var j = 0; j < nodes.length; j++) {
        reach = Math.min(reach, Math.abs(nodes[j].x - c.x));
        if (nodes[j].fixed) continue;
        var d = Math.hypot(nodes[j].x - c.x, nodes[j].y - level.bankY);
        if (d < bestD) { bestD = d; best = j; }
      }
      if (reach > ROAD_REACH) {
        s.status = 'failed';
        s.reason = 'The vehicle had no road under its wheels.';
        return;
      }
      c.node = best;
      if (best >= 0) nodes[best].weight += c.weight;
    });

    // 2. Verlet integration with gravity scaled by load weight.
    var g = GRAVITY * DT * DT;
    for (i = 0; i < nodes.length; i++) {
      n = nodes[i];
      if (n.fixed) continue;
      var vx = (n.x - n.px) * DAMPING;
      var vy = (n.y - n.py) * DAMPING;
      n.px = n.x;
      n.py = n.y;
      n.x += vx;
      n.y += vy + g * n.weight;
    }

    // 3. Distance constraints. The corrections a member has to apply
    // accumulate into its load, which is what the material must carry.
    for (i = 0; i < s.members.length; i++) s.members[i].acc = 0;
    for (k = 0; k < ITERATIONS; k++) {
      for (i = 0; i < s.members.length; i++) {
        var m = s.members[i];
        if (m.broken) continue;
        var a = nodes[m.a], b = nodes[m.b];
        var dx = b.x - a.x, dy = b.y - a.y;
        var d = Math.hypot(dx, dy) || 1e-6;
        var diff = (d - m.len0) / d;
        var wa = a.fixed ? 0 : 0.5;
        var wb = b.fixed ? 0 : 0.5;
        var sum = wa + wb;
        if (!sum) continue;
        m.acc += Math.abs(d - m.len0) * (wa / sum);
        a.x += dx * diff * (wa / sum);
        a.y += dy * diff * (wa / sum);
        b.x -= dx * diff * (wb / sum);
        b.y -= dy * diff * (wb / sum);
      }
    }

    // 4. Member load (in units of one joint's self-weight), smoothed over
    // time, and breakage when it exceeds the material's capacity.
    var unit = GRAVITY * DT * DT;
    for (i = 0; i < s.members.length; i++) {
      var mm = s.members[i];
      if (mm.broken) continue;
      var instant = mm.acc / unit;
      mm.load = mm.load * 0.85 + instant * 0.15;
      mm.strain = mm.load;
      if (mm.load > mm.strength) {
        mm.broken = true;
        s.brokenCount++;
      }
    }

    s.t += DT;
    s.tick++;

    // 5. Outcome checks.
    if (s.status !== 'running') return;

    if (onBridge && s.tick % 4 === 0 && !connected(s)) {
      s.status = 'failed';
      s.reason = 'The bridge collapsed.';
      return;
    }
    for (i = 0; i < s.cars.length; i++) {
      var car = s.cars[i];
      if (car.node >= 0 && nodes[car.node].y > WATER_Y) {
        s.status = 'failed';
        s.reason = 'A vehicle fell into the river.';
        return;
      }
    }
    if (s.cars.every(function (c) { return c.arrived; })) {
      s.status = 'won';
      return;
    }
    if (s.t > (level.maxTime || 60)) {
      s.status = 'failed';
      s.reason = 'Out of time. The vehicles never reached the far bank.';
    }
  }

  // Advance one display frame (1/60 s) of simulation time.
  function stepFrame(s) {
    for (var k = 0; k < SUBSTEPS; k++) {
      if (s.status !== 'running') break;
      substep(s);
    }
    return s;
  }

  // Headless run for tests and level checks.
  function simulate(level, design) {
    var s = createSim(level, design);
    var guard = 0;
    while (s.status === 'running' && guard < 100000) {
      stepFrame(s);
      guard++;
    }
    return {
      ok: s.status === 'won',
      status: s.status,
      reason: s.reason,
      time: s.t,
      broken: s.brokenCount,
      cost: designCost(level, design)
    };
  }

  var api = {
    MATERIALS: MATERIALS,
    WATER_Y: WATER_Y,
    FRAME: FRAME,
    nodePositions: nodePositions,
    designCost: designCost,
    createSim: createSim,
    stepFrame: stepFrame,
    simulate: simulate
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Physics = api;
})(typeof window !== 'undefined' ? window : globalThis);
