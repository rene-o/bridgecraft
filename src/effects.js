/*
 * Bridgecraft effects: watches a running test for things that break, fall or hit the water,
 * and draws the splash, dust and splinters. Never changes the simulation.
 */
(function (root) {
  'use strict';

  var MAX = 150;      // particles alive at once, to stay smooth on a phone
  var PULL = 620;     // gravity for drops and splinters
  var parts = [];
  var halves = [];    // the two pieces of each broken beam
  var seen = null;    // what already broke, fell or got wet in this simulation

  function rand(a, b) { return a + Math.random() * (b - a); }

  function add(p) {
    if (parts.length >= MAX) parts.shift();
    p.age = 0;
    parts.push(p);
  }

  function splash(x, y, size) {
    for (var i = 0; i < 8 + size * 14; i++) {
      add({ kind: 'drop', x: x + rand(-14, 14) * size, y: y, vx: rand(-90, 90) * size, vy: rand(-330, -110) * (0.5 + size * 0.5), r: rand(1.5, 4), life: rand(0.5, 0.9) });
    }
    for (var k = 0; k < 2; k++) add({ kind: 'ring', x: x, y: y + 2, vx: 0, vy: 0, r: (14 + k * 12) * size, life: 0.7 + k * 0.2 });
  }

  function dust(x, y, count) {
    for (var i = 0; i < count; i++) {
      add({ kind: 'dust', x: x + rand(-10, 10), y: y + rand(-6, 6), vx: rand(-40, 40), vy: rand(-35, 5), r: rand(4, 8), life: rand(0.5, 0.9) });
    }
  }

  function splinters(x, y, mat) {
    for (var i = 0; i < 7; i++) {
      add({ kind: 'chip', x: x, y: y, vx: rand(-130, 130), vy: rand(-190, -20), r: rand(5, 10), spin: rand(-12, 12), color: mat === 'steel' ? '#9aaebe' : '#b27a44', life: rand(0.6, 1) });
    }
  }

  // Two halves that swing down from the break and fall.
  function snapBeam(a, b, mat) {
    [[a, 0.24], [b, 0.76]].forEach(function (end) {
      var side = end[0] === a ? 1 : -1;
      var right = (b.x - a.x) * side >= 0 ? 1 : -1;
      halves.push({
        x: a.x + (b.x - a.x) * end[1], y: a.y + (b.y - a.y) * end[1],
        angle: Math.atan2(b.y - a.y, b.x - a.x), len: Math.hypot(b.x - a.x, b.y - a.y) * 0.46,
        vx: -right * 14, vy: -20, spin: right * 1.6, mat: mat, end: side
      });
    });
  }

  function drawHalves(ctx) {
    halves.forEach(function (h) {
      ctx.save();
      ctx.translate(h.x, h.y);
      ctx.rotate(h.angle);
      var l = h.len / 2, e = h.end;   // the jagged side points to the break
      ctx.fillStyle = h.mat === 'steel' ? '#9aaebe' : '#b27a44';
      ctx.strokeStyle = h.mat === 'steel' ? '#48596a' : '#5f3f20';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-l * e, -4);
      ctx.lineTo((l - 2) * e, -4);
      ctx.lineTo((l + 5) * e, -2);
      ctx.lineTo((l - 3) * e, 0);
      ctx.lineTo((l + 3) * e, 2);
      ctx.lineTo((l - 4) * e, 4);
      ctx.lineTo(-l * e, 4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    });
  }

  function reset() {
    parts = [];
    halves = [];
    seen = null;
  }

  // Compares the simulation with the last look; returns what happened since: break, fall, splash.
  function watch(s, waterY) {
    if (!seen || seen.sim !== s) seen = { sim: s, broken: [], fell: [], wet: {} };
    var events = [];
    s.members.forEach(function (m, i) {
      if (!m.broken || seen.broken[i]) return;
      seen.broken[i] = true;
      var a = s.nodes[m.a], b = s.nodes[m.b];
      var x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
      snapBeam(a, b, m.mat);
      splinters(x, y, m.mat);
      dust(x, y, 2);
      events.push({ kind: 'break', mat: m.mat });
    });
    s.cars.forEach(function (c, i) {
      if (c.falling && !seen.fell[i]) {
        seen.fell[i] = true;
        dust(c.x, c.y, 6);
        events.push({ kind: 'fall' });
      }
    });
    function wet(key, o, size) {
      if (o.y < waterY || seen.wet[key]) return;
      seen.wet[key] = true;
      splash(Math.max(s.level.leftX + 30, Math.min(s.level.rightX - 30, o.x)), waterY, size);
      events.push({ kind: 'splash', size: size });
    }
    s.cars.forEach(function (c, i) { wet('c' + i, c, 1.2); });
    s.snow.forEach(function (p, i) { wet('s' + i, p, 0.8); });
    s.nodes.forEach(function (n, i) { if (!n.fixed) wet('n' + i, n, 0.4); });
    return events;
  }

  function step(dt, waterY) {
    halves.forEach(function (h) {
      h.vy = h.y > waterY ? Math.min(h.vy, 60) : h.vy + PULL * dt;
      h.x += h.vx * dt;
      h.y += h.vy * dt;
      h.angle += h.spin * dt;
    });
    parts = parts.filter(function (p) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === 'drop' || p.kind === 'chip') p.vy += PULL * dt;
      return p.age < p.life;
    });
  }

  function draw(ctx) {
    if (!parts.length) return;
    ctx.save();
    parts.forEach(function (p) {
      var k = p.age / p.life;
      ctx.globalAlpha = 1 - k;
      if (p.kind === 'chip') {
        var c = Math.cos(p.spin * p.age) * p.r / 2, s = Math.sin(p.spin * p.age) * p.r / 2;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(p.x - c, p.y - s);
        ctx.lineTo(p.x + c, p.y + s);
        ctx.stroke();
      } else if (p.kind === 'ring') {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, p.r * (0.5 + k * 1.6), 3 + k * 4, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = p.kind === 'dust' ? '#d9c7a8' : '#e2f5fd';
        ctx.globalAlpha *= p.kind === 'dust' ? 0.7 : 1;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.kind === 'dust' ? p.r * (1 + k * 1.5) : p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    ctx.restore();
  }

  root.Effects = { reset: reset, watch: watch, step: step, draw: draw, drawHalves: drawHalves };
})(window);
