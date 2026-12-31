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
  var BENT_SLOPE = 0.8;  // levels 21 and up: a beam built within MAX_SLOPE stays road until it bends this far
  var ROAD_STEP = 12;  // largest height step a vehicle can take between members
  var GUST_WARNING = 1.6;  // seconds a gust is visible before it pushes
  var GUST_RAMP = 0.4;     // seconds a gust takes to grow and to fade
  var ICE_SLOPE = 0.3;     // on ice a vehicle slides back on anything steeper
  var ICE_GRIP = 2;        // how fast a vehicle finds its new speed on ice (per second)
  var ICE_PATIENCE = 1.2;  // seconds of sliding back before the test is lost

  function dist(ax, ay, bx, by) {
    return Math.hypot(bx - ax, by - ay);
  }

  // Height of the far bank; the same as the near bank unless the level says otherwise.
  function farY(level) {
    return level.rightY === undefined ? level.bankY : level.rightY;
  }

  // Wind at time t. force is the sideways push now (in units of joint self-weight, + is to the right);
  // sign is -1..1 and already rises during the warning, so the art can announce the gust.
  function windAt(level, t) {
    var out = { force: 0, sign: 0, warning: false };
    (level.wind || []).forEach(function (g) {
      var dir = g.force < 0 ? -1 : 1;
      var since = t - g.at, left = g.at + g.length - t;
      if (since >= 0 && left > 0) {
        out.force += g.force * Math.min(1, since / GUST_RAMP, left / GUST_RAMP);
        out.sign = dir * Math.max(0.6, Math.min(1, left / GUST_RAMP));
        out.warning = false;
      } else if (since < 0 && since > -GUST_WARNING) {
        out.sign = dir * 0.6 * (1 + since / GUST_WARNING);
        out.warning = true;
      }
    });
    return out;
  }

  // Fixed points besides the two banks: both edges of every island, and bolts in the rock.
  function extraAnchors(level) {
    var list = [];
    (level.islands || []).forEach(function (n) {
      list.push({ x: level.leftX + n.at, y: n.y }, { x: level.leftX + n.at + n.width, y: n.y });
    });
    (level.bolts || []).forEach(function (b) { list.push({ x: b.x, y: b.y }); });
    return list;
  }

  function fixedCount(level) {
    return 2 + extraAnchors(level).length;
  }

  // The island a vehicle at height y can drive on at x, or null.
  function islandAt(level, x, y, step) {
    if (!level.islands) return null;
    for (var i = 0; i < level.islands.length; i++) {
      var n = level.islands[i], x0 = level.leftX + n.at;
      if (x >= x0 && x <= x0 + n.width && Math.abs(y - n.y) <= step) return n;
    }
    return null;
  }

  // Rock, where no joint can go.
  function inRock(level, p) {
    if (p.x >= level.rightX && p.y > farY(level)) return true;
    if (p.x <= level.leftX && p.y > level.bankY) return true;
    return (level.islands || []).some(function (n) {
      return p.x >= level.leftX + n.at && p.x <= level.leftX + n.at + n.width && p.y >= n.y;
    });
  }

  // Lowest height for a joint: the road, or lower on levels with room below it.
  function lowestY(level) {
    return level.lowY === undefined ? level.bankY : level.lowY;
  }

  // The fixed points come first (0 and 1 are the banks), then design.joints.
  function nodePositions(level, design) {
    var p = [
      { x: level.leftX, y: level.bankY },
      { x: level.rightX, y: farY(level) }
    ].concat(extraAnchors(level));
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
    var fixed = fixedCount(level);
    var nodes = pos.map(function (p, i) {
      return { x: p.x, y: p.y, px: p.x, py: p.y, fixed: i < fixed, weight: 1 };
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
        slope0: a.x === b.x ? Infinity : Math.abs((b.y - a.y) / (b.x - a.x)),   // as built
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
        v: c.speed,   // current speed; only ice changes it
        slid: 0,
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
    var sim = {
      level: level,
      nodes: nodes,
      members: members,
      cars: cars,
      snow: [],
      road: [],
      route: [],
      wind: windAt(level, 0),
      t: 0,
      status: 'running',
      reason: null,
      brokenCount: 0,
      firstBreak: null,
      tick: 0
    };
    sim.route = planRoute(sim);
    sim.snow = placeSnow(sim);
    sim.road = traceRoad(sim, function (member, x, y) {
      sim.snow.forEach(function (p) {
        if (p.x !== x) return;
        var a = nodes[members[member].a], b = nodes[members[member].b];
        p.member = member;
        p.t = (x - a.x) / (b.x - a.x);
        p.y = y;
      });
    });
    return sim;
  }

  // The members a vehicle will drive on, from the near bank until the road ends; at(member, x, y) is
  // called for every pixel of it.
  function traceRoad(s, at) {
    var probe = { x: s.level.leftX, y: s.level.bankY, member: -1 };
    var road = [];
    for (; probe.x < s.level.rightX; probe.x++) {
      var last = probe.member;
      var land = islandAt(s.level, probe.x, probe.y, ROAD_STEP);
      if (land) {
        probe.member = -1;
        probe.y = land.y;
        continue;
      }
      probe.member = findRoad(s, probe);
      if (probe.member < 0) break;
      if (probe.member !== last) road.push(probe.member);
      probe.y = roadY(s, s.members[probe.member], probe.x);
      if (at) at(probe.member, probe.x, probe.y);
    }
    return road;
  }

  // Snow lies on the road. Without road below, a pile has member -1 and falls when the test starts.
  function placeSnow(s) {
    var level = s.level, slope = (farY(level) - level.bankY) / (level.rightX - level.leftX);
    return (level.snow || []).map(function (p) {
      return { x: level.leftX + p.at, y: level.bankY + slope * p.at, weight: p.weight, member: -1, t: 0, vy: 0 };
    });
  }

  // Each pile loads the ends of its beam, and falls when that beam breaks.
  function moveSnow(s, p) {
    var m = p.member >= 0 ? s.members[p.member] : null;
    if (!m || m.broken) {
      p.member = -1;
      p.vy += GRAVITY * DT;
      p.y += p.vy * DT;
      return;
    }
    var a = s.nodes[m.a], b = s.nodes[m.b];
    p.x = a.x + (b.x - a.x) * p.t;
    p.y = a.y + (b.y - a.y) * p.t;
    a.weight += p.weight * (1 - p.t);
    b.weight += p.weight * p.t;
  }

  // On ice a climb costs speed, a descent adds speed, and a steep climb sends the vehicle back.
  function iceSpeed(s, c) {
    var target = c.speed;
    if (c.member >= 0 && !c.arrived) {
      var m = s.members[c.member], a = s.nodes[m.a], b = s.nodes[m.b];
      var climb = (a.y - b.y) / (b.x - a.x) / ICE_SLOPE;
      target = c.speed * Math.max(-1, Math.min(2, 1 - climb * Math.abs(climb)));
    }
    c.v += (target - c.v) * ICE_GRIP * DT;
    c.slid = c.v < 0 ? c.slid + DT : 0;
    if (c.slid > ICE_PATIENCE && s.status === 'running') {
      s.status = 'failed';
      s.reason = 'Too steep for ice: a vehicle slid back. Climb in small steps.';
    }
    return c.v;
  }

  function maxSlope(s, m) {
    if (s.level.lowY === undefined) return MAX_SLOPE;
    return m.slope0 <= MAX_SLOPE ? BENT_SLOPE : -1;
  }

  // Height of member m at x, or null when it does not carry a road there.
  function roadY(s, m, x) {
    if (m.broken) return null;
    var a = s.nodes[m.a], b = s.nodes[m.b];
    var dx = b.x - a.x;
    if (Math.abs(dx) < 1 || Math.abs((b.y - a.y) / dx) > maxSlope(s, m)) return null;
    var t = (x - a.x) / dx;
    return t < 0 || t > 1 ? null : a.y + (b.y - a.y) * t;
  }

  // The gentlest way from bank to bank, as a list that is true for its members; empty if there is none.
  // Only for levels with room below the road, where beams may lead down to a dead end.
  function planRoute(s) {
    var nodes = s.nodes, level = s.level, route = [];
    if (level.lowY === undefined) return route;
    var ways = nodes.map(function () { return []; });   // per node: where the road comes from
    s.members.forEach(function (m, i) {
      var a = m.a, b = m.b;
      if (nodes[a].x > nodes[b].x) { a = m.b; b = m.a; }
      var dx = nodes[b].x - nodes[a].x, dy = nodes[b].y - nodes[a].y;
      if (dx >= 1 && Math.abs(dy / dx) <= MAX_SLOPE) ways[b].push({ from: a, cost: dy * dy / dx + dx * 0.001, member: i });
    });
    (level.islands || []).forEach(function (n, i) { ways[3 + 2 * i].push({ from: 2 + 2 * i, cost: 0, member: -1 }); });
    var cost = nodes.map(function (n, i) { return i === 0 ? 0 : Infinity; }), came = [];
    nodes.map(function (n, i) { return i; }).sort(function (p, q) { return nodes[p].x - nodes[q].x || p - q; }).forEach(function (i) {
      ways[i].forEach(function (w) {
        if (cost[w.from] + w.cost < cost[i]) { cost[i] = cost[w.from] + w.cost; came[i] = w; }
      });
    });
    if (cost[1] === Infinity) return route;
    for (var at = 1; at !== 0; at = came[at].from) if (came[at].member >= 0) route[came[at].member] = true;
    return route;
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
      if (s.route[i]) slope -= 10;   // the planned way across comes first
      if (slope < bestSlope) { bestSlope = slope; best = i; }
    }
    return best;
  }

  function moveVehicle(s, c) {
    var level = s.level;
    if (c.falling) {
      c.vy += GRAVITY * DT;
      c.y += c.vy * DT;
      var ground = islandAt(level, c.x, c.y, 15);
      if (ground) {   // it lands on an island instead of in the river
        c.y = ground.y;
        s.status = 'failed';
        s.reason = c.falling;
        return;
      }
      c.x += c.speed * 0.5 * DT;
      return;
    }
    c.x += (level.ice ? iceSpeed(s, c) : c.speed) * DT;
    if (c.arrived || c.x < level.leftX) return;
    if (c.x >= level.rightX) {
      if (Math.abs(c.y - farY(level)) > ROAD_STEP) {
        s.status = 'failed';
        s.reason = 'The road does not meet the far bank.';
        return;
      }
      c.arrived = true;
      c.member = -1;
      c.y = farY(level);
      c.angle = 0;
      return;
    }
    var land = islandAt(level, c.x, c.y, ROAD_STEP);
    if (land) {
      c.member = -1;
      c.y = land.y;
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
    s.snow.forEach(function (p) { moveSnow(s, p); });
    s.wind = windAt(level, s.t);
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
      if (s.wind.force) n.x += g * s.wind.force;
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
        // Remember where it started; of beams that break at the same moment, the most overloaded one.
        var over = mm.load / mm.strength;
        if (!s.firstBreak || (s.firstBreak.tick === s.tick && over > s.firstBreak.over)) {
          var na = nodes[mm.a], nb = nodes[mm.b];
          s.firstBreak = { member: i, over: over, tick: s.tick, x: (na.x + nb.x) / 2, y: (na.y + nb.y) / 2 };
        }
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

  // One of the small steps a frame consists of; slow motion takes fewer of them per frame.
  function step(s) {
    if (s.status === 'running') substep(s);
  }

  // Same step after the test is decided, for show: things fall and sink, the outcome stays as it is.
  function coast(s) {
    var status = s.status, reason = s.reason;
    s.status = 'running';
    substep(s);
    s.status = status;
    s.reason = reason;
    s.cars.concat(s.snow).forEach(function (o) {
      if (o.y > WATER_Y) o.vy = Math.min(o.vy, 70);
    });
    s.nodes.forEach(function (n) {
      if (n.fixed || n.y < WATER_Y) return;
      n.px = n.x - (n.x - n.px) * 0.97;
      n.py = n.y - (n.y - n.py) * 0.97;
    });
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
    STEP: DT,
    ICE_SLOPE: ICE_SLOPE,
    farY: farY,
    fixedCount: fixedCount,
    inRock: inRock,
    lowestY: lowestY,
    windAt: windAt,
    nodePositions: nodePositions,
    designCost: designCost,
    createSim: createSim,
    stepFrame: stepFrame,
    step: step,
    coast: coast,
    simulate: simulate
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Physics = api;
})(typeof window !== 'undefined' ? window : globalThis);
