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
  var MAX_MEMBER = 120;  // longest beam; without a limit two long beams cross any river
  var MAX_SLOPE = 0.5;  // steeper members are not road
  var ROAD_STEP = 12;  // largest height step a vehicle can take between members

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
        // A later vehicle starts further back instead of waiting on the bank.
        x: level.leftX - CAR_SPAWN_OFFSET - c.speed * (c.delay || 0),
        y: level.bankY,
        vy: 0,
        angle: 0,
        member: -1,
        falling: null,
        arrived: false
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

  // Height of member m at x, or null when it does not carry a road there.
  function roadY(s, m, x) {
    if (m.broken) return null;
    var a = s.nodes[m.a], b = s.nodes[m.b];
    var dx = b.x - a.x;
    if (Math.abs(dx) < 1 || Math.abs((b.y - a.y) / dx) > MAX_SLOPE) return null;
    var t = (x - a.x) / dx;
    return t < 0 || t > 1 ? null : a.y + (b.y - a.y) * t;
  }

  // A vehicle stays on its member until the end, then takes the flattest one that continues the road.
  function findRoad(s, c) {
    if (c.member >= 0 && roadY(s, s.members[c.member], c.x) !== null) return c.member;
    var best = -1, bestSlope = Infinity;
    for (var i = 0; i < s.members.length; i++) {
      var y = roadY(s, s.members[i], c.x);
      if (y === null || Math.abs(y - c.y) > ROAD_STEP) continue;
      var a = s.nodes[s.members[i].a], b = s.nodes[s.members[i].b];
      var slope = Math.abs((b.y - a.y) / (b.x - a.x));
      if (slope < bestSlope) { bestSlope = slope; best = i; }
    }
    return best;
  }

  function moveVehicle(s, c) {
    var level = s.level;
    if (c.falling) {
      c.vy += GRAVITY * DT;
      c.y += c.vy * DT;
      c.x += c.speed * 0.5 * DT;
      return;
    }
    c.x += c.speed * DT;
    if (c.arrived || c.x < level.leftX) return;
    if (c.x >= level.rightX) {
      if (Math.abs(c.y - level.bankY) > ROAD_STEP) {
        s.status = 'failed';
        s.reason = 'The road does not meet the far bank.';
        return;
      }
      c.arrived = true;
      c.member = -1;
      c.y = level.bankY;
      c.angle = 0;
      return;
    }
    c.member = findRoad(s, c);
    if (c.member < 0) {
      c.falling = s.brokenCount
        ? 'The bridge broke. Triangles make it stronger.'
        : 'A vehicle ran out of road.';
      return;
    }
    var m = s.members[c.member];
    var a = s.nodes[m.a], b = s.nodes[m.b];
    var t = (c.x - a.x) / (b.x - a.x);
    c.y = a.y + (b.y - a.y) * t;
    c.angle = Math.atan((b.y - a.y) / (b.x - a.x));
    a.weight += c.weight * (1 - t);
    b.weight += c.weight * t;
  }

  function substep(s) {
    var nodes = s.nodes;
    var level = s.level;
    var i, k, n;

    // 1. Reset loads, then move the vehicles; each shares its weight between the ends of its member.
    for (i = 0; i < nodes.length; i++) nodes[i].weight = 1;
    s.cars.forEach(function (c) { moveVehicle(s, c); });
    if (s.status !== 'running') return;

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
        // Same load whichever end is the fixed anchor.
        m.acc += Math.abs(d - m.len0) * (Math.max(wa, wb) / sum);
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

    for (i = 0; i < s.cars.length; i++) {
      if (s.cars[i].y > WATER_Y + (s.cars[i].falling ? 20 : 0)) {
        s.status = 'failed';
        s.reason = s.cars[i].falling || 'A vehicle fell into the river.';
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
    MAX_MEMBER: MAX_MEMBER,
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
