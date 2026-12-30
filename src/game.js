/*
 * Bridgecraft: rendering, input and screen flow.
 * World coordinates are 1000 x 600; the canvas letterboxes to fit.
 */
(function () {
  'use strict';

  var P = window.Physics;
  var L = window.Levels;
  var W = 1000, H = 600;
  var STORAGE_KEY = 'bridgecraft.progress.v1';
  var NODE_HIT = 16;
  var MEMBER_HIT = 9;
  var MIN_JOINT_GAP = 16;
  var MIN_MEMBER = 16;
  var TOP_LIMIT = 110;

  var canvas = document.getElementById('scene');
  var ctx = canvas.getContext('2d');
  var ui = {
    menu: document.getElementById('menu'),
    levels: document.getElementById('levels'),
    build: document.getElementById('build'),
    levelName: document.getElementById('level-name'),
    budget: document.getElementById('budget'),
    message: document.getElementById('message'),
    matBtn: document.getElementById('mat-btn'),
    clearBtn: document.getElementById('clear-btn'),
    testBtn: document.getElementById('test-btn'),
    menuBtn: document.getElementById('menu-btn'),
    result: document.getElementById('result'),
    resultTitle: document.getElementById('result-title'),
    resultText: document.getElementById('result-text'),
    resultPrimary: document.getElementById('result-primary'),
    resultSecondary: document.getElementById('result-secondary')
  };

  var state = {
    screen: 'menu',
    level: null,
    joints: [],
    members: [],
    mat: 'wood',
    drag: null,
    pending: null,
    pointer: null,
    sim: null,
    scale: 1,
    ox: 0,
    oy: 0,
    t: 0,
    lastFrame: 0,
    flash: null
  };

  // ---------- progress ----------
  function loadProgress() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : { done: {} };
    } catch (e) {
      return { done: {} };
    }
  }
  function saveProgress(p) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(p)); } catch (e) { /* private mode */ }
  }
  var progress = loadProgress();

  function isUnlocked(id) {
    return id === 1 || progress.done[id - 1];
  }

  // ---------- layout ----------
  function resize() {
    var dpr = window.devicePixelRatio || 1;
    var w = window.innerWidth, h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    state.scale = Math.min(w / W, h / H);
    state.ox = (w - W * state.scale) / 2;
    state.oy = (h - H * state.scale) / 2;
    state.dpr = dpr;
  }

  function toWorld(e) {
    return {
      x: (e.clientX - state.ox) / state.scale,
      y: (e.clientY - state.oy) / state.scale
    };
  }

  function snap(p) {
    return { x: Math.round(p.x / 20) * 20, y: Math.round(p.y / 20) * 20 };
  }

  // ---------- design helpers ----------
  // Node indices: 0 and 1 are bank anchors, joints[j] is node j + 2.
  function nodes() {
    var lv = state.level;
    var list = [{ x: lv.leftX, y: lv.bankY }, { x: lv.rightX, y: lv.bankY }];
    state.joints.forEach(function (j) { list.push(j); });
    return list;
  }

  function design() {
    return { joints: state.joints.slice(), members: state.members.slice() };
  }

  function hitNode(p) {
    var list = nodes();
    var best = -1, bestD = NODE_HIT;
    for (var i = 0; i < list.length; i++) {
      var d = Math.hypot(list[i].x - p.x, list[i].y - p.y);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  function distToSeg(p, a, b) {
    var dx = b.x - a.x, dy = b.y - a.y;
    var len2 = dx * dx + dy * dy || 1;
    var t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y);
  }

  function hitMember(p) {
    var list = nodes();
    var best = -1, bestD = MEMBER_HIT;
    state.members.forEach(function (m, i) {
      var d = distToSeg(p, list[m.a], list[m.b]);
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  }

  function currentCost() {
    return P.designCost(state.level, design());
  }

  function remaining() {
    return state.level.budget - currentCost();
  }

  function flash(text) {
    state.flash = { text: text, until: performance.now() + 1600 };
  }

  function placeJoint(p) {
    var lv = state.level;
    if (p.y < TOP_LIMIT || p.y > lv.bankY) return flash('Joints go between the top margin and the deck.');
    if (p.x < lv.leftX - 80 || p.x > lv.rightX + 80) return flash('Build closer to the river.');
    if (hitNode(p) >= 0) return;
    state.joints.push(p);
  }

  function removeNode(idx) {
    if (idx < 2) return;
    state.members = state.members.filter(function (m) { return m.a !== idx && m.b !== idx; });
    state.members = state.members.map(function (m) {
      return {
        a: m.a > idx ? m.a - 1 : m.a,
        b: m.b > idx ? m.b - 1 : m.b,
        mat: m.mat
      };
    });
    state.joints.splice(idx - 2, 1);
  }

  function addMember(a, b) {
    if (a === b) return;
    var same = state.members.some(function (m) {
      return (m.a === a && m.b === b) || (m.a === b && m.b === a);
    });
    if (same) return;
    var list = nodes();
    var len = Math.hypot(list[b].x - list[a].x, list[b].y - list[a].y);
    if (len < MIN_MEMBER) return;
    var cost = len * P.MATERIALS[state.mat].costPerPx;
    if (cost > remaining() + 1e-9) return flash('Not enough budget for that member.');
    state.members.push({ a: a, b: b, mat: state.mat });
  }

  function removeMember(idx) {
    state.members.splice(idx, 1);
  }

  // ---------- input ----------
  canvas.addEventListener('pointerdown', function (e) {
    if (state.screen !== 'build') return;
    canvas.setPointerCapture(e.pointerId);
    var p = toWorld(e);
    var n = hitNode(p);
    state.pointer = { start: p, cur: p, moved: false };
    if (n >= 0) {
      state.drag = { from: n };
    } else {
      var m = hitMember(p);
      state.pending = m >= 0 ? { kind: 'member', idx: m } : { kind: 'empty', at: snap(p) };
    }
  });

  canvas.addEventListener('pointermove', function (e) {
    if (!state.pointer) return;
    var p = toWorld(e);
    state.pointer.cur = p;
    if (Math.hypot(p.x - state.pointer.start.x, p.y - state.pointer.start.y) > 8) {
      state.pointer.moved = true;
    }
  });

  canvas.addEventListener('pointerup', function (e) {
    if (state.screen !== 'build' || !state.pointer) return;
    var p = toWorld(e);
    var moved = state.pointer.moved;
    if (state.drag) {
      if (moved) {
        var target = hitNode(p);
        if (target >= 0 && target !== state.drag.from) addMember(state.drag.from, target);
      } else if (state.drag.from >= 2) {
        removeNode(state.drag.from);
      }
    } else if (state.pending) {
      if (!moved) {
        if (state.pending.kind === 'member') removeMember(state.pending.idx);
        else placeJoint(state.pending.at);
      }
    }
    state.drag = null;
    state.pending = null;
    state.pointer = null;
  });

  canvas.addEventListener('pointercancel', function () {
    state.drag = null;
    state.pending = null;
    state.pointer = null;
  });

  // ---------- controls ----------
  ui.matBtn.addEventListener('click', function () {
    state.mat = state.mat === 'wood' ? 'steel' : 'wood';
    refreshHud();
  });
  ui.clearBtn.addEventListener('click', function () {
    state.joints = [];
    state.members = [];
    refreshHud();
  });
  ui.testBtn.addEventListener('click', startTest);
  ui.menuBtn.addEventListener('click', showMenu);

  function refreshHud() {
    var lv = state.level;
    if (!lv) return;
    ui.levelName.textContent = lv.id + '. ' + lv.name;
    var left = Math.max(0, remaining());
    ui.budget.textContent = 'Budget ' + left.toFixed(1) + ' / ' + lv.budget;
    ui.matBtn.textContent = P.MATERIALS[state.mat].label;
    ui.matBtn.setAttribute('aria-pressed', state.mat === 'steel' ? 'true' : 'false');
  }

  // ---------- screens ----------
  function showMenu() {
    state.screen = 'menu';
    state.sim = null;
    ui.result.hidden = true;
    ui.build.hidden = true;
    ui.menu.hidden = false;
    renderLevelButtons();
  }

  function renderLevelButtons() {
    ui.levels.innerHTML = '';
    L.LEVELS.forEach(function (lv) {
      var btn = document.createElement('button');
      var done = !!progress.done[lv.id];
      btn.className = 'level-btn' + (done ? ' done' : '');
      btn.disabled = !isUnlocked(lv.id);
      btn.textContent = lv.id;
      btn.setAttribute('aria-label', 'Level ' + lv.id + ': ' + lv.name + (done ? ', completed' : ''));
      btn.addEventListener('click', function () { openLevel(lv); });
      ui.levels.appendChild(btn);
    });
  }

  function openLevel(lv) {
    state.level = lv;
    state.joints = [];
    state.members = [];
    state.mat = 'wood';
    state.sim = null;
    state.screen = 'build';
    ui.menu.hidden = true;
    ui.result.hidden = true;
    ui.build.hidden = false;
    ui.testBtn.disabled = false;
    refreshHud();
  }

  function startTest() {
    state.screen = 'test';
    state.sim = P.createSim(state.level, design());
    state.pointer = null;
    state.drag = null;
    state.pending = null;
    ui.testBtn.disabled = true;
    ui.message.textContent = '';
  }

  function finishTest() {
    var s = state.sim;
    var lv = state.level;
    ui.testBtn.disabled = false;
    if (s.status === 'won') {
      progress.done[lv.id] = true;
      saveProgress(progress);
      var next = L.LEVELS[lv.id];
      ui.resultTitle.textContent = 'Bridge holds!';
      ui.resultText.textContent = 'Every vehicle crossed. ' + (next ? 'Level ' + next.id + ' is unlocked.' : 'You finished the first ten levels.');
      ui.resultPrimary.textContent = next ? 'Next level' : 'Back to levels';
      ui.resultPrimary.onclick = function () { next ? openLevel(next) : showMenu(); };
    } else {
      ui.resultTitle.textContent = 'Not this time';
      ui.resultText.textContent = s.reason || 'The bridge failed.';
      ui.resultPrimary.textContent = 'Edit bridge';
      ui.resultPrimary.onclick = function () { backToBuild(); };
    }
    ui.resultSecondary.textContent = s.status === 'won' ? 'Edit bridge' : 'Retry test';
    ui.resultSecondary.onclick = function () {
      if (s.status === 'won') backToBuild(); else startTest();
    };
    ui.result.hidden = false;
  }

  function backToBuild() {
    state.screen = 'build';
    state.sim = null;
    ui.result.hidden = true;
    ui.testBtn.disabled = false;
    refreshHud();
  }

  // ---------- art ----------
  function rng(seed) {
    var x = Math.sin(seed * 127.1) * 43758.5453;
    return x - Math.floor(x);
  }

  function drawSky(t) {
    var g = ctx.createLinearGradient(0, 0, 0, 380);
    g.addColorStop(0, '#7fc4ea');
    g.addColorStop(0.7, '#d8eefb');
    g.addColorStop(1, '#f4faf2');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // sun with soft halo
    var sun = ctx.createRadialGradient(840, 100, 10, 840, 100, 120);
    sun.addColorStop(0, 'rgba(255,246,200,0.95)');
    sun.addColorStop(0.35, 'rgba(255,240,190,0.35)');
    sun.addColorStop(1, 'rgba(255,240,190,0)');
    ctx.fillStyle = sun;
    ctx.fillRect(700, 0, 300, 240);
    ctx.fillStyle = '#fff4c7';
    ctx.beginPath();
    ctx.arc(840, 100, 34, 0, Math.PI * 2);
    ctx.fill();

    // clouds drift slowly
    for (var c = 0; c < 5; c++) {
      var cx = ((rng(c + 1) * 1400 + t * (6 + c * 2)) % 1300) - 150;
      var cy = 60 + rng(c + 9) * 90;
      drawCloud(cx, cy, 0.7 + rng(c + 3) * 0.6);
    }
  }

  function drawCloud(x, y, s) {
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.beginPath();
    ctx.arc(x, y, 18 * s, 0, Math.PI * 2);
    ctx.arc(x + 22 * s, y - 8 * s, 24 * s, 0, Math.PI * 2);
    ctx.arc(x + 48 * s, y, 18 * s, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fill();
  }

  function drawRange(base, amp, color, seed) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (var x = 0; x <= W; x += 10) {
      var y = base - amp * (0.5 + 0.5 * Math.sin(x * 0.013 + seed) * Math.cos(x * 0.004 + seed * 2));
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H);
    ctx.fill();
  }

  function drawWater(t) {
    var lv = state.level;
    var g = ctx.createLinearGradient(0, P.WATER_Y, 0, H);
    g.addColorStop(0, '#49b0d6');
    g.addColorStop(1, '#23729a');
    ctx.fillStyle = g;
    ctx.fillRect(0, P.WATER_Y, W, H - P.WATER_Y);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 2;
    for (var row = 0; row < 4; row++) {
      var y = P.WATER_Y + 12 + row * 22;
      ctx.beginPath();
      for (var x = 0; x <= W; x += 12) {
        var wy = y + Math.sin(x * 0.05 + t * 2 + row) * 2.2;
        if (x === 0) ctx.moveTo(x, wy); else ctx.lineTo(x, wy);
      }
      ctx.stroke();
    }
    // reflection shimmer under the deck
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(lv.leftX, P.WATER_Y + 4, lv.rightX - lv.leftX, 10);
  }

  function drawBank(x0, x1, edgeX, dir, t) {
    var lv = state.level;
    var top = lv.bankY;
    var rock = ctx.createLinearGradient(0, top, 0, H);
    rock.addColorStop(0, '#9b8a74');
    rock.addColorStop(0.5, '#7f6e5c');
    rock.addColorStop(1, '#5d5044');
    ctx.fillStyle = rock;
    ctx.beginPath();
    ctx.moveTo(x0, top + 14);
    ctx.lineTo(x1, top + 14);
    ctx.lineTo(x1, H);
    ctx.lineTo(x0, H);
    ctx.closePath();
    ctx.fill();
    // strata
    ctx.strokeStyle = 'rgba(60,45,30,0.25)';
    ctx.lineWidth = 1.5;
    for (var r = 0; r < 4; r++) {
      var yy = top + 40 + r * 40;
      ctx.beginPath();
      ctx.moveTo(x0, yy);
      ctx.lineTo(x1, yy + 6);
      ctx.stroke();
    }
    // foam where the bank meets the river
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    var edge = dir < 0 ? edgeX + 2 : edgeX - 2;
    for (var fy = P.WATER_Y + 2; fy < H; fy += 26) {
      var fx = edge + Math.sin(fy * 0.2 + t * 3) * 2;
      ctx.moveTo(fx, fy);
      ctx.lineTo(fx + (dir < 0 ? 4 : -4), fy + 6);
    }
    ctx.stroke();
    // grassy lip with a soft edge toward the river
    ctx.fillStyle = '#5c9d4e';
    ctx.beginPath();
    ctx.moveTo(x0, top);
    ctx.lineTo(x1, top);
    ctx.lineTo(x1, top + 14);
    ctx.lineTo(x0, top + 14);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#4a8640';
    ctx.fillRect(x0, top + 10, x1 - x0, 4);
    // trees behind the lip
    for (var i = 0; i < 3; i++) {
      var tx = x0 + 30 + i * 56 + rng(i + x0) * 12;
      if (tx > x1 - 10) continue;
      ctx.fillStyle = '#6b4d33';
      ctx.fillRect(tx - 2, top - 26, 4, 26);
      ctx.fillStyle = i % 2 ? '#3f7d45' : '#4f8f4f';
      ctx.beginPath();
      ctx.arc(tx, top - 36, 15, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawScene(t) {
    var lv = state.level;
    drawSky(t);
    drawRange(330, 170, '#b6d3e6', 1.3);
    drawRange(372, 120, '#8fb9a6', 2.1);
    drawWater(t);
    drawBank(0, lv.leftX + 2, lv.leftX, -1, t);
    drawBank(lv.rightX - 2, W, lv.rightX, 1, t);
    drawBridgeDeckShadow();
  }

  function drawBridgeDeckShadow() {
    var lv = state.level;
    ctx.fillStyle = 'rgba(0,0,0,0.08)';
    ctx.fillRect(lv.leftX, lv.bankY + 26, lv.rightX - lv.leftX, 6);
  }

  function drawBeam(a, b, mat, stress, ghost) {
    var m = P.MATERIALS[mat];
    var pal = mat === 'steel'
      ? { base: '#9aaebe', dark: '#48596a', light: '#eef5fb' }
      : { base: '#b27a44', dark: '#5f3f20', light: '#ebc48b' };
    ctx.save();
    ctx.globalAlpha = ghost ? 0.55 : 1;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    var nx = -(b.y - a.y), ny = b.x - a.x;
    var nl = Math.hypot(nx, ny) || 1;
    nx /= nl;
    ny /= nl;
    // shadow
    ctx.strokeStyle = 'rgba(20,30,40,0.25)';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(a.x + 2, a.y + 3);
    ctx.lineTo(b.x + 2, b.y + 3);
    ctx.stroke();
    // body
    ctx.strokeStyle = pal.dark;
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.strokeStyle = pal.base;
    ctx.lineWidth = 6;
    ctx.stroke();
    // highlight
    ctx.strokeStyle = pal.light;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(a.x - nx * 1.8, a.y - ny * 1.8);
    ctx.lineTo(b.x - nx * 1.8, b.y - ny * 1.8);
    ctx.stroke();
    // stress overlay
    if (stress > 0.35) {
      var k = Math.min(1, (stress - 0.35) / 0.65);
      ctx.strokeStyle = 'rgba(228,87,46,' + (0.25 + k * 0.6).toFixed(2) + ')';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
    return m;
  }

  function drawJoint(p, anchor) {
    if (anchor) {
      ctx.fillStyle = '#4e463c';
      ctx.fillRect(p.x - 9, p.y - 4, 18, 14);
      ctx.fillStyle = '#7d7163';
      ctx.fillRect(p.x - 7, p.y - 2, 14, 4);
      return;
    }
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.beginPath();
    ctx.arc(p.x + 1.5, p.y + 2, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fbf6e9';
    ctx.strokeStyle = '#33302a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  var CAR_COLORS = ['#e0a33b', '#c9513f', '#4f8fbf', '#7aa95c'];

  // Each vehicle has its own silhouette; origin is the centre of the deck contact.
  function drawVehicle(type, x, y, color) {
    ctx.save();
    ctx.translate(x, y);
    var v = L.VEHICLES[type];
    var hw = v.length / 2;
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.beginPath();
    ctx.ellipse(0, 2, hw, 3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.strokeStyle = '#2b2b2b';
    ctx.lineWidth = 1;
    if (type === 'car') {
      roundRect(-hw, -20, v.length, 12, 4); ctx.fill(); ctx.stroke();
      roundRect(-hw * 0.5, -28, v.length * 0.5, 9, 4); ctx.fill(); ctx.stroke();
      glass(-hw * 0.45, -26, v.length * 0.4, 6);
      wheels([-hw * 0.6, hw * 0.6], -4, 4.5);
    } else if (type === 'tractor') {
      roundRect(-hw, -22, v.length * 0.62, 14, 3); ctx.fill(); ctx.stroke();
      roundRect(-hw * 0.1, -34, v.length * 0.38, 13, 3); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#2b2b2b';
      ctx.fillRect(-hw, -28, 3, 6);
      glass(-hw * 0.1 + 3, -32, v.length * 0.22, 6);
      ctx.fillStyle = color;
      wheels([-hw * 0.45], -4, 8);
      wheels([hw * 0.65], -3, 5.5);
    } else if (type === 'bus') {
      roundRect(-hw, -34, v.length, 26, 5); ctx.fill(); ctx.stroke();
      for (var i = 0; i < 4; i++) glass(-hw + 6 + i * 12, -30, 9, 9);
      glass(hw - 12, -30, 7, 9);
      ctx.fillStyle = '#2b2b2b';
      ctx.fillRect(-hw, -13, v.length, 3);
      wheels([-hw * 0.6, hw * 0.55], -4, 5);
    } else {
      roundRect(-hw, -26, v.length * 0.55, 20, 3); ctx.fill(); ctx.stroke();
      glass(-hw + 3, -23, v.length * 0.35, 7);
      ctx.fillStyle = '#8f8f8f';
      roundRect(-hw * 0.1, -24, v.length * 0.55, 18, 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = color;
      wheels([-hw * 0.6, -hw * 0.1, hw * 0.55], -4, 5);
    }
    ctx.restore();
  }

  function glass(x, y, w, h) {
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    roundRect(x, y, w, h, 2);
    ctx.fill();
  }

  function wheels(xs, y, r) {
    ctx.fillStyle = '#2b2b2b';
    xs.forEach(function (x) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawBuildHelpers() {
    var lv = state.level;
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    for (var x = lv.leftX - 80; x <= lv.rightX + 80; x += 20) {
      for (var y = TOP_LIMIT; y <= lv.bankY; y += 20) {
        ctx.fillRect(x - 1, y - 1, 2, 2);
      }
    }
  }

  function drawDesign(list, mats, stressOf) {
    state.members.forEach(function (m, i) {
      if (stressOf && stressOf.broken[i]) return;
      drawBeam(list[m.a], list[m.b], m.mat, stressOf ? stressOf.values[i] : 0, false);
    });
  }

  function render(t) {
    var lv = state.level;
    ctx.setTransform(state.dpr * state.scale, 0, 0, state.dpr * state.scale,
      state.dpr * state.ox, state.dpr * state.oy);
    ctx.clearRect(0, 0, W, H);
    if (!lv) return;
    drawScene(t);

    if (state.screen === 'build') {
      drawBuildHelpers();
      var list = nodes();
      drawDesign(list, null, null);
      // joints
      for (var i = 2; i < list.length; i++) drawJoint(list[i], false);
      drawJoint(list[0], true);
      drawJoint(list[1], true);
      // rubber-band preview
      if (state.drag && state.pointer && state.pointer.moved) {
        var from = list[state.drag.from];
        var to = state.pointer.cur;
        drawBeam(from, to, state.mat, 0, true);
      }
      if (state.pending && state.pending.kind === 'empty' && state.pointer) {
        var s = snap(state.pointer.cur);
        ctx.fillStyle = 'rgba(255,255,255,0.8)';
        ctx.beginPath();
        ctx.arc(s.x, s.y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (state.screen === 'test' && state.sim) {
      drawTestScene(state.sim);
    }
    drawFlash(t);
  }

  function drawTestScene(s) {
    var values = s.members.map(function (m) { return m.load / m.strength; });
    var broken = s.members.map(function (m) { return m.broken; });
    s.members.forEach(function (m, i) {
      if (broken[i]) return;
      drawBeam(s.nodes[m.a], s.nodes[m.b], m.mat, values[i], false);
    });
    // broken members remain visible as faint ghosts
    s.members.forEach(function (m, i) {
      if (!broken[i]) return;
      ctx.save();
      ctx.globalAlpha = 0.2;
      ctx.strokeStyle = '#333';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(s.nodes[m.a].x, s.nodes[m.a].y);
      ctx.lineTo(s.nodes[m.b].x, s.nodes[m.b].y);
      ctx.stroke();
      ctx.restore();
    });
    s.nodes.forEach(function (n, i) {
      drawJoint(n, i < 2);
    });
    s.cars.forEach(function (c, i) {
      if (c.arrived || c.x < s.level.leftX - 60) return;
      var y = s.level.bankY - 14;
      if (c.node >= 0) y = s.nodes[c.node].y - 14;
      if (c.x < s.level.leftX || c.x > s.level.rightX) y = s.level.bankY - 14;
      drawVehicle(c.type, c.x, y, CAR_COLORS[i % CAR_COLORS.length]);
    });
  }

  function drawFlash(t) {
    if (!state.flash) return;
    var now = performance.now();
    if (now > state.flash.until) { state.flash = null; return; }
    ui.message.textContent = state.flash.text;
    ui.message.hidden = false;
  }

  // ---------- loop ----------
  function frame(ts) {
    var t = ts / 1000;
    var dt = state.lastFrame ? Math.min(0.05, t - state.lastFrame) : 1 / 60;
    state.lastFrame = t;
    state.t += dt;

    if (state.screen === 'test' && state.sim) {
      P.stepFrame(state.sim);
      if (state.sim.status !== 'running') finishTest();
    }
    if (state.screen === 'build') {
      if (state.flash && performance.now() > state.flash.until) {
        ui.message.hidden = true;
        state.flash = null;
      }
      if (state.flash) ui.message.hidden = false;
      refreshHud();
    }
    render(state.t);
    requestAnimationFrame(frame);
  }

  window.addEventListener('resize', resize);
  resize();
  showMenu();
  requestAnimationFrame(frame);

  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
    navigator.serviceWorker.register('sw.js').catch(function () { /* offline is optional */ });
  }
})();
