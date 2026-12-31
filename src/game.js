/*
 * Bridgecraft: rendering, input and screen flow.
 * The camera zooms to the river of the current level; scenery fills the rest of the screen.
 */
(function () {
  'use strict';

  var P = window.Physics;
  var L = window.Levels;
  var W = window.Weather;
  var FX = window.Effects;
  var Snd = window.Sound;
  var HOLD = 0.35;                          // seconds on a joint before it can be moved
  var LENS_R = 62, LENS_ZOOM = 1.7, LENS_DELAY = 0.12;   // magnifier above the finger: pixels, factor, seconds
  var SLOW_TIME = 2.2, SLOW_RATE = 0.12;    // slow motion at the first break: real seconds, speed
  var SLOW_ZOOM = 1;                        // extra zoom on the break
  var LOSS_PAUSE = 1.1, WIN_PAUSE = 0.6;    // seconds between the end of a test and its card
  var VIEW_TOP = 200, VIEW_BOTTOM = 580;   // world heights that are always visible
  var VIEW_SIDE = 110, VIEW_SIDE_UPRIGHT = 56;   // bank shown on each side of the river
  var ZOOM_MAX = 4, ZOOM_STEP = 1.5;
  var FOLLOW_SCALE = 0.62;                  // smallest scale at which a test is still easy to watch
  var MENU_LEVEL = L.LEVELS[5];             // its reference bridge plays behind the menu
  var STORAGE_KEY = 'bridgecraft.progress.v1';
  var GRID = L.GRID;
  // How close a tap must be, in screen pixels; limits() turns them into world units.
  var NODE_HIT = 16;
  var TOUCH_HIT = 28;   // fingers get a larger target for dragging
  var MEMBER_HIT = 9;
  var MOVE_MIN = 8;     // a finger that moves less than this is a tap
  var MIN_MEMBER = 16;
  var TOP_LIMIT = 230;

  var canvas = document.getElementById('scene');
  var ctx = canvas.getContext('2d');
  var ui = {
    menu: document.getElementById('menu'),
    levels: document.getElementById('levels'),
    build: document.getElementById('build'),
    levelName: document.getElementById('level-name'),
    budget: document.getElementById('budget'),
    message: document.getElementById('message'),
    note: document.getElementById('note'),
    hint: document.getElementById('hint'),
    matBtn: document.getElementById('mat-btn'),
    undoBtn: document.getElementById('undo-btn'),
    clearBtn: document.getElementById('clear-btn'),
    testBtn: document.getElementById('test-btn'),
    zoom: document.getElementById('zoom'),
    zoomIn: document.getElementById('zoom-in'),
    zoomOut: document.getElementById('zoom-out'),
    mute: document.getElementById('mute'),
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
    flash: null,
    history: [],
    plan: null,   // untouched simulation of the current design: where the road and the snow are
    acc: 0,
    ended: 0,     // seconds since the test was decided
    view: null,
    zoom: 1,       // 1 shows the whole river; only used while building
    cam: null,     // world point in the middle of the screen when zoomed in
    touches: {},
    moving: null,  // joint being moved: { idx, from, problem, spot }
    slow: 0,       // slow motion left, in real seconds; null before the first break
    follow: null,  // x the camera follows during a test
    fit: 1,        // scale at which the whole river fits
    focus: 0,      // 0..1, how far the camera has moved in on the break
    lastBreak: null,   // the beam that broke first in the last test, until the design changes
    pinch: null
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
    state.dpr = dpr;
    placeCamera();
  }

  function placeCamera() {
    var w = window.innerWidth, h = window.innerHeight;
    var lv = state.level || MENU_LEVEL;
    var tall = VIEW_BOTTOM - VIEW_TOP;
    var side = w < h ? VIEW_SIDE_UPRIGHT : VIEW_SIDE;
    var midX = (lv.leftX + lv.rightX) / 2, midY = (VIEW_TOP + VIEW_BOTTOM) / 2;
    var fit = Math.min(w / (lv.rightX - lv.leftX + 2 * side), h / tall);
    var hit = state.screen === 'test' && state.focus > 0 && state.sim && state.sim.firstBreak;
    // On a small screen a long bridge gets too small to watch; then the test follows the traffic.
    var near = state.screen === 'test' && state.follow !== null ? Math.max(1, FOLLOW_SCALE / fit) : 1;
    var zoom = state.screen === 'build' ? state.zoom : near * (hit ? 1 + SLOW_ZOOM * state.focus : 1);
    state.fit = fit;
    state.side = side;
    state.scale = fit * zoom;
    // Zoomed in, the view stays inside what is visible without zoom.
    var roomX = w / 2 / fit * (1 - 1 / zoom), roomY = h / 2 / fit * (1 - 1 / zoom);
    if (!state.cam) state.cam = { x: midX, y: midY };
    var look = state.cam;
    if (state.screen === 'test') {
      look = { x: near > 1 ? state.follow : midX, y: midY };
      if (hit) look = { x: look.x + (hit.x - look.x) * state.focus, y: look.y + (hit.y - look.y) * state.focus };
    }
    var camX = Math.max(midX - roomX, Math.min(midX + roomX, look.x));
    var camY = Math.max(midY - roomY, Math.min(midY + roomY, look.y));
    if (state.screen === 'build') state.cam = { x: camX, y: camY };
    state.ox = w / 2 - camX * state.scale;
    state.oy = h / 2 - camY * state.scale;
    if (state.screen === 'menu' && !ui.menu.hidden && ui.levels.children.length) {
      // The bridge on the menu stands just above the level buttons.
      state.oy = Math.min(state.oy, ui.levels.getBoundingClientRect().top - 14 - lv.bankY * state.scale);
    }
    state.view = {
      x0: -state.ox / state.scale, x1: (w - state.ox) / state.scale,
      y0: -state.oy / state.scale, y1: (h - state.oy) / state.scale
    };
  }

  // Zooms so that the world point under (sx, sy) ends up under (tx, ty), screen pixels.
  function zoomTo(zoom, sx, sy, tx, ty) {
    var at = toWorld({ clientX: sx, clientY: sy });
    var before = state.zoom;
    state.zoom = Math.max(1, Math.min(zoomMax(), zoom));
    var scale = state.scale / before * state.zoom;
    state.cam = { x: at.x - (tx - window.innerWidth / 2) / scale, y: at.y - (ty - window.innerHeight / 2) / scale };
    placeCamera();
    showZoom();
  }

  // Long rivers start smaller, so they may zoom in further.
  function zoomMax() {
    return Math.max(ZOOM_MAX, 2.6 / state.fit);
  }

  function showZoom() {
    ui.zoomIn.disabled = state.zoom >= zoomMax() - 1e-6;
    ui.zoomOut.disabled = state.zoom <= 1;
  }

  // Tap distances in world units. On a small scale they may not swallow the neighbouring grid points.
  function limits() {
    var k = 1 / state.scale;
    return {
      node: Math.min(NODE_HIT, Math.max(9, NODE_HIT * k)),
      touch: Math.min(38, Math.max(12, TOUCH_HIT * k)),
      member: Math.min(12, Math.max(4, MEMBER_HIT * k)),
      move: MOVE_MIN * k
    };
  }

  function toWorld(e) {
    return {
      x: (e.clientX - state.ox) / state.scale,
      y: (e.clientY - state.oy) / state.scale
    };
  }

  // The grid is lined up with the deck, so joints can sit exactly at road height.
  function snap(p) {
    var y0 = state.level.bankY;
    return { x: Math.round(p.x / GRID) * GRID, y: y0 + Math.round((p.y - y0) / GRID) * GRID };
  }

  // ---------- design helpers ----------
  // The first nodes are fixed: both banks, island edges and bolts. After them come the joints.
  function nodes() {
    return P.nodePositions(state.level, state);
  }

  function fixed() {
    return P.fixedCount(state.level);
  }

  function design() {
    return { joints: state.joints.slice(), members: state.members.slice() };
  }

  function hitNode(p, radius) {
    var list = nodes();
    var best = -1, bestD = radius || limits().node;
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
    var best = -1, bestD = limits().member;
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

  // Call before every change to the design.
  function remember() {
    state.plan = null;
    state.lastBreak = null;
    state.history.push(design());
    if (state.history.length > 100) state.history.shift();
  }

  function undo() {
    var last = state.history.pop();
    if (!last) return;
    state.plan = null;
    state.lastBreak = null;
    state.joints = last.joints;
    state.members = last.members;
    refreshHud();
  }

  // Why no joint can go at p, or null when it can.
  function spotProblem(p) {
    var lv = state.level;
    if (p.y < TOP_LIMIT) return 'That is too high.';
    if (p.y > P.lowestY(lv)) return lv.lowY ? 'That is too close to the water.' : 'Joints go no lower than the road.';
    if (p.x < lv.leftX - 80 || p.x > lv.rightX + 80) return 'Build closer to the river.';
    if (P.inRock(lv, p)) return 'That is solid rock.';
    return null;
  }

  function placeJoint(p) {
    var problem = spotProblem(p);
    if (problem) return flash(problem);
    if (hitNode(p) >= 0) return;
    remember();
    Snd.play('joint');
    state.joints.push(p);
  }

  // Where a beam dragged to p would end: an existing joint, or a new one on the grid.
  function dragEnd(p) {
    var node = hitNode(p, state.pointer.join);
    return node >= 0 ? { node: node, at: nodes()[node] } : { node: -1, at: snap(p) };
  }

  // Joint and beam in one go, and one step for undo.
  function addJointAndMember(from, p) {
    var problem = spotProblem(p) || memberProblem(nodes()[from], p);
    if (problem) return flash(problem);
    remember();
    Snd.play('beam');
    state.joints.push(p);
    state.members.push({ a: from, b: fixed() + state.joints.length - 1, mat: state.mat });
  }

  // Moving a joint: hold it, then drag. Its beams follow while every one of them stays possible.
  function startMove(node) {
    var idx = node - fixed();
    remember();
    state.moving = { idx: idx, from: state.joints[idx], problem: null, spot: state.joints[idx] };
    state.drag = null;
    state.pending = null;
    Snd.play('joint');
  }

  function moveTo(p) {
    var mv = state.moving, node = mv.idx + fixed();
    var spot = snap(p), now = state.joints[mv.idx];
    if (spot.x === mv.spot.x && spot.y === mv.spot.y) return;
    mv.spot = spot;
    var list = nodes();
    mv.problem = spotProblem(spot);
    if (list.some(function (q, i) { return i !== node && Math.hypot(q.x - spot.x, q.y - spot.y) < MIN_MEMBER; })) mv.problem = 'There is a joint already.';
    state.members.forEach(function (m) {
      var other = m.a === node ? list[m.b] : m.b === node ? list[m.a] : null;
      if (other && Math.hypot(other.x - spot.x, other.y - spot.y) > P.MAX_MEMBER) mv.problem = 'A beam would get too long.';
    });
    if (mv.problem) return;
    state.joints[mv.idx] = spot;
    if (remaining() < -1e-9) {
      state.joints[mv.idx] = now;
      mv.problem = 'Not enough budget for longer beams.';
    }
    state.plan = null;
  }

  // keep = false puts the joint back, for example when a second finger starts a pinch.
  function endMove(keep) {
    var mv = state.moving;
    state.moving = null;
    if (!mv) return;
    if (keep && mv.problem) flash(mv.problem);
    if (keep && state.joints[mv.idx] !== mv.from) return Snd.play('beam');
    state.joints[mv.idx] = mv.from;
    state.history.pop();
    state.plan = null;
  }

  function removeNode(idx) {
    if (idx < fixed()) return;
    remember();
    Snd.play('remove');
    state.members = state.members.filter(function (m) { return m.a !== idx && m.b !== idx; });
    state.members = state.members.map(function (m) {
      return {
        a: m.a > idx ? m.a - 1 : m.a,
        b: m.b > idx ? m.b - 1 : m.b,
        mat: m.mat
      };
    });
    state.joints.splice(idx - fixed(), 1);
  }

  // Why no beam can go between two points, or null when it can.
  function memberProblem(p, q) {
    var len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len > P.MAX_MEMBER) return 'That beam is too long. Add a joint in between.';
    if (len * P.MATERIALS[state.mat].costPerPx > remaining() + 1e-9) return 'Not enough budget for that beam.';
    return null;
  }

  function addMember(a, b) {
    if (a === b) return;
    var same = state.members.some(function (m) {
      return (m.a === a && m.b === b) || (m.a === b && m.b === a);
    });
    if (same) return;
    var list = nodes();
    if (Math.hypot(list[b].x - list[a].x, list[b].y - list[a].y) < MIN_MEMBER) return;
    var problem = memberProblem(list[a], list[b]);
    if (problem) return flash(problem);
    remember();
    Snd.play('beam');
    state.members.push({ a: a, b: b, mat: state.mat });
  }

  function removeMember(idx) {
    remember();
    Snd.play('remove');
    state.members.splice(idx, 1);
  }

  // ---------- input ----------
  // One finger builds, or moves the view when it drags from an empty spot. Two fingers zoom and move.
  function dropGesture() {
    endMove(false);
    state.drag = null;
    state.pending = null;
    state.pointer = null;
  }

  function fingers() {
    var ids = Object.keys(state.touches);
    if (ids.length < 2) return null;
    var a = state.touches[ids[0]], b = state.touches[ids[1]];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) };
  }

  canvas.addEventListener('pointerdown', function (e) {
    if (state.screen !== 'build') return;
    canvas.setPointerCapture(e.pointerId);
    state.touches[e.pointerId] = { x: e.clientX, y: e.clientY };
    if (Object.keys(state.touches).length > 1) {
      dropGesture();
      state.pinch = fingers();
      return;
    }
    var p = toWorld(e);
    var lim = limits();
    var reach = e.pointerType === 'mouse' ? lim.node : lim.touch;
    var n = hitNode(p, reach);
    state.pointer = {
      id: e.pointerId, start: p, cur: p, moved: false, mode: null, touch: e.pointerType === 'touch', cx: e.clientX, cy: e.clientY, since: performance.now(), sx: e.clientX, sy: e.clientY,
      join: Math.min(reach, 18)   // below one grid step, so the spot next to a joint stays free
    };
    if (n >= 0) state.drag = { from: n };
    // A tap only counts as "on the joint" when it is close; otherwise it is a member or an empty spot.
    if (hitNode(p) < 0) {
      var m = hitMember(p);
      state.pending = m >= 0 ? { kind: 'member', idx: m } : { kind: 'empty', at: snap(p) };
    }
  });

  canvas.addEventListener('pointermove', function (e) {
    if (!state.touches[e.pointerId]) return;
    state.touches[e.pointerId] = { x: e.clientX, y: e.clientY };
    if (state.pinch) {
      var now = fingers(), was = state.pinch;
      if (!now) return;
      zoomTo(state.zoom * now.d / was.d, was.x, was.y, now.x, now.y);
      state.pinch = now;
      return;
    }
    var ptr = state.pointer;
    if (!ptr || e.pointerId !== ptr.id) return;
    ptr.cx = e.clientX;
    ptr.cy = e.clientY;
    var p = toWorld(e);
    if (Math.hypot(p.x - ptr.start.x, p.y - ptr.start.y) > limits().move) ptr.moved = true;
    if (state.moving) {
      ptr.cur = p;
      if (ptr.moved) moveTo(p);
      return;
    }
    // From an empty spot: slide to the exact place for a new joint, or move the view when zoomed in.
    // Holding the finger still first always means placing.
    if (ptr.moved && !state.drag && !ptr.mode) {
      var held = performance.now() - ptr.since > HOLD * 1000;
      ptr.mode = held || (state.zoom <= 1 && state.pending && state.pending.kind === 'empty') ? 'aim' : 'pan';
      if (ptr.mode === 'pan') state.pending = null;
    }
    if (ptr.mode === 'aim') state.pending = { kind: 'empty', at: snap(p) };
    if (ptr.mode === 'pan') {
      zoomTo(state.zoom, ptr.sx, ptr.sy, e.clientX, e.clientY);
      ptr.sx = e.clientX;
      ptr.sy = e.clientY;
      p = ptr.start = toWorld(e);
    }
    ptr.cur = p;
  });

  canvas.addEventListener('pointerup', function (e) {
    delete state.touches[e.pointerId];
    if (state.pinch) {
      // Only when all fingers are up may the next touch build again.
      if (!Object.keys(state.touches).length) state.pinch = null;
      return;
    }
    if (state.screen !== 'build' || !state.pointer || e.pointerId !== state.pointer.id) return;
    var p = toWorld(e);
    if (state.moving) {
      endMove(true);
    } else if (state.pointer.mode === 'aim') {
      placeJoint(state.pending.at);
    } else if (state.pointer.moved) {
      if (state.drag) {
        var end = dragEnd(p);
        if (end.node < 0) addJointAndMember(state.drag.from, end.at);
        else addMember(state.drag.from, end.node);
      }
    } else if (state.pending) {
      if (state.pending.kind === 'member') removeMember(state.pending.idx);
      else placeJoint(state.pending.at);
    } else if (state.drag) {
      removeNode(state.drag.from);
    }
    dropGesture();
  });

  canvas.addEventListener('pointercancel', function (e) {
    delete state.touches[e.pointerId];
    if (!Object.keys(state.touches).length) state.pinch = null;
    dropGesture();
  });

  canvas.addEventListener('wheel', function (e) {
    e.preventDefault();
    if (state.screen !== 'build') return;
    zoomTo(state.zoom * Math.exp(-e.deltaY * 0.002), e.clientX, e.clientY, e.clientX, e.clientY);
  }, { passive: false });
  // Safari would zoom the whole page instead.
  document.addEventListener('gesturestart', function (e) { e.preventDefault(); });

  // ---------- controls ----------
  ui.matBtn.addEventListener('click', function () {
    state.mat = state.mat === 'wood' ? 'steel' : 'wood';
    refreshHud();
  });
  ui.undoBtn.addEventListener('click', undo);
  ui.clearBtn.addEventListener('click', function () {
    if (!state.joints.length && !state.members.length) return;
    remember();
    Snd.play('remove');
    state.joints = [];
    state.members = [];
    refreshHud();
  });
  function zoomButton(factor) {
    var x = window.innerWidth / 2, y = window.innerHeight / 2;
    zoomTo(factor < 1 && state.zoom * factor < 1.1 ? 1 : state.zoom * factor, x, y, x, y);
  }
  ui.zoomIn.addEventListener('click', function () { zoomButton(ZOOM_STEP); });
  ui.zoomOut.addEventListener('click', function () { zoomButton(1 / ZOOM_STEP); });
  ui.testBtn.addEventListener('click', startTest);
  ui.menuBtn.addEventListener('click', showMenu);
  function showMute() { ui.mute.setAttribute('aria-pressed', Snd.isMuted() ? 'true' : 'false'); }
  ui.mute.addEventListener('click', function () {
    Snd.setMuted(!Snd.isMuted());
    showMute();
  });
  showMute();

  function refreshHud() {
    var lv = state.level;
    if (!lv) return;
    ui.levelName.textContent = lv.id + '. ' + lv.name;
    var left = Math.max(0, remaining());
    ui.clearBtn.disabled = false;
    ui.matBtn.disabled = false;
    ui.budget.textContent = 'Budget ' + left.toFixed(1) + ' / ' + lv.budget;
    ui.undoBtn.disabled = !state.history.length;
    ui.matBtn.textContent = P.MATERIALS[state.mat].label;
    ui.matBtn.setAttribute('aria-pressed', state.mat === 'steel' ? 'true' : 'false');
  }

  // ---------- screens ----------
  function showMenu() {
    if (state.newVersion) return location.reload();
    state.screen = 'menu';
    state.level = MENU_LEVEL;
    state.sim = P.createSim(MENU_LEVEL, MENU_LEVEL.reference);
    state.acc = 0;
    FX.reset();
    resize();
    ui.result.hidden = true;
    ui.build.hidden = true;
    ui.menu.hidden = false;
    renderLevelButtons();
    placeCamera();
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
    state.history = [];
    state.plan = null;
    state.lastBreak = null;
    state.mat = 'wood';
    state.sim = null;
    state.screen = 'build';
    ui.menu.hidden = true;
    ui.result.hidden = true;
    ui.build.hidden = false;
    ui.testBtn.disabled = false;
    ui.zoom.hidden = false;
    state.zoom = 1;
    state.cam = null;
    state.touches = {};
    state.pinch = null;
    dropGesture();
    showNote();
    resize();
    showZoom();
    if (state.fit < 0.55) flash('Long river! Pinch or tap + to zoom in.');
    refreshHud();
  }

  function showNote() {
    ui.note.textContent = state.level.note || '';
    ui.note.hidden = !state.level.note;
    ui.hint.hidden = state.level.id !== 1 || !!progress.done[1];
  }

  function startTest() {
    state.screen = 'test';
    ui.note.hidden = true;
    ui.hint.hidden = true;
    state.sim = P.createSim(state.level, design());
    state.touches = {};
    state.pinch = null;
    dropGesture();
    ui.zoom.hidden = true;
    ui.testBtn.disabled = true;
    ui.undoBtn.disabled = true;
    ui.clearBtn.disabled = true;
    ui.matBtn.disabled = true;
    ui.result.hidden = true;
    ui.message.hidden = true;
    state.flash = null;
    state.acc = 0;
    state.ended = 0;
    state.slow = null;
    state.focus = 0;
    state.follow = state.level.leftX;
    state.warned = false;
    state.rumble = 0;
    placeCamera();
    FX.reset();
  }

  // The camera follows the first vehicle that is still on its way.
  function followTraffic(dt) {
    var next = state.sim.cars.filter(function (c) { return !c.arrived; })[0];
    if (!next) return;
    var x = Math.max(state.level.leftX, next.x + 40);
    state.follow += (x - state.follow) * Math.min(1, dt * 2.5);
    if (FOLLOW_SCALE > state.fit) placeCamera();
  }

  // Announces the heavy truck, then it rumbles until it is across.
  function heavyTruck() {
    var c = state.sim.cars.filter(function (v) { return v.type === 'heavy' && !v.arrived && !v.falling; })[0];
    var way = c ? c.x - state.level.leftX : -Infinity;
    if (way < -150) return '';
    if (!state.warned) {
      state.warned = true;
      Snd.play('horn');
    }
    if (state.t > state.rumble && state.sim.status === 'running') {
      state.rumble = state.t + 0.3;
      Snd.play('rumble');
    }
    return way < 0 ? 'Heavy truck coming!' : '';
  }

  // The first break of a test plays in slow motion with the camera on it. Returns the speed of time.
  function slowMotion(dt) {
    var hit = state.sim.firstBreak;
    if (!hit) return 1;
    if (state.slow === null) {
      state.slow = SLOW_TIME;
      state.lastBreak = { member: hit.member };
    }
    state.slow = Math.max(0, state.slow - dt);
    var near = state.slow > 0.3 ? 1 : 0;
    var focus = state.focus + (near - state.focus) * Math.min(1, dt * (near ? 9 : 5));
    state.focus = !near && focus < 0.01 ? 0 : focus;
    placeCamera();
    // Back to full speed over the last 0.5 seconds.
    return SLOW_RATE + (1 - SLOW_RATE) * Math.max(0, 1 - state.slow / 0.5);
  }

  // The bridge keeps moving for a moment before the card covers it.
  function afterTest(dt) {
    if (!state.ended && state.sim.status === 'won') Snd.play('win');
    state.ended += dt;
    while (state.acc >= P.STEP - 1e-6) {
      P.coast(state.sim);
      state.acc -= P.STEP;
    }
    if (state.ended > (state.sim.status === 'won' ? WIN_PAUSE : LOSS_PAUSE)) finishTest();
  }

  function finishTest() {
    var s = state.sim;
    var lv = state.level;
    ui.testBtn.disabled = false;
    ui.message.hidden = true;
    if (s.status === 'won') {
      progress.done[lv.id] = true;
      saveProgress(progress);
      var next = L.LEVELS[lv.id];
      ui.resultTitle.textContent = 'Bridge holds!';
      ui.resultText.textContent = 'Every vehicle crossed. ' + (next ? 'Level ' + next.id + ' is unlocked.' : 'You finished all ' + L.LEVELS.length + ' levels!');
      ui.resultPrimary.textContent = next ? 'Next level' : 'Back to levels';
      ui.resultPrimary.onclick = function () { next ? openLevel(next) : showMenu(); };
    } else {
      ui.resultTitle.textContent = 'Not this time';
      ui.resultText.textContent = (s.reason || 'The bridge failed.') + (s.firstBreak ? ' Edit bridge shows which beam broke first.' : '');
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
    FX.reset();
    ui.result.hidden = true;
    ui.testBtn.disabled = false;
    ui.zoom.hidden = false;
    resize();
    showNote();
    refreshHud();
  }

  // ---------- art ----------
  function rng(seed) {
    var x = Math.sin(seed * 127.1) * 43758.5453;
    return x - Math.floor(x);
  }

  function isCold() {
    return !!(state.level.snow || state.level.ice);
  }

  // Wind for the art. While building, the gusts of the level repeat so the player can see them beforehand.
  function currentWind(t) {
    var gusts = state.level.wind;
    if (!gusts) return 0;
    if (state.sim) return state.sim.wind.sign;
    var last = gusts[gusts.length - 1];
    return P.windAt(state.level, t % (last.at + last.length + 1.5)).sign;
  }

  function drawSky(t) {
    var g = ctx.createLinearGradient(0, state.view.y0, 0, 400);
    g.addColorStop(0, isCold() ? '#8fb0c8' : state.level.wind ? '#86b7d1' : '#7fc4ea');
    g.addColorStop(0.7, isCold() ? '#dce8f0' : '#d8eefb');
    g.addColorStop(1, '#f4faf2');
    var v = state.view;
    ctx.fillStyle = g;
    ctx.fillRect(v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0);

    // sun with soft halo
    var sx = v.x1 - 150, sy = v.y0 + 75;
    var sun = ctx.createRadialGradient(sx, sy, 8, sx, sy, 90);
    sun.addColorStop(0, 'rgba(255,246,200,0.95)');
    sun.addColorStop(0.35, 'rgba(255,240,190,0.35)');
    sun.addColorStop(1, 'rgba(255,240,190,0)');
    ctx.fillStyle = sun;
    ctx.fillRect(sx - 90, sy - 90, 180, 180);
    ctx.fillStyle = '#fff4c7';
    ctx.beginPath();
    ctx.arc(sx, sy, 22, 0, Math.PI * 2);
    ctx.fill();

    // clouds drift slowly
    for (var c = 0; c < 5; c++) {
      var cx = ((rng(c + 1) * 1400 + t * (6 + c * 2)) % (v.x1 - v.x0 + 200)) + v.x0 - 100;
      var cy = v.y0 + 35 + rng(c + 9) * 60;
      drawCloud(cx, cy, 0.45 + rng(c + 3) * 0.4);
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
    var v = state.view;
    var start = Math.floor(v.x0 / 10) * 10;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(start, v.y1);
    for (var x = start; x < v.x1 + 10; x += 10) {
      var y = base - amp * (0.5 + 0.5 * Math.sin(x * 0.013 + seed) * Math.cos(x * 0.004 + seed * 2));
      ctx.lineTo(x, y);
    }
    ctx.lineTo(v.x1 + 10, v.y1);
    ctx.fill();
  }

  function drawWater(t) {
    var lv = state.level;
    var g = ctx.createLinearGradient(0, P.WATER_Y, 0, state.view.y1);
    g.addColorStop(0, '#49b0d6');
    g.addColorStop(1, '#23729a');
    ctx.fillStyle = g;
    var v = state.view;
    var start = Math.floor(v.x0 / 12) * 12;
    ctx.fillRect(v.x0, P.WATER_Y, v.x1 - v.x0, v.y1 - P.WATER_Y);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 2;
    for (var row = 0; row < 4; row++) {
      var y = P.WATER_Y + 12 + row * 22;
      ctx.beginPath();
      for (var x = start; x < v.x1 + 12; x += 12) {
        var wy = y + Math.sin(x * 0.05 + t * 2 + row) * 2.2;
        if (x === start) ctx.moveTo(x, wy); else ctx.lineTo(x, wy);
      }
      ctx.stroke();
    }
    // reflection shimmer under the deck
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(lv.leftX, P.WATER_Y + 4, lv.rightX - lv.leftX, 10);
  }

  // Water in front of whatever fell in, so it looks sunk.
  function drawWaterFront() {
    var lv = state.level;
    ctx.fillStyle = 'rgba(52,138,176,0.62)';
    ctx.fillRect(lv.leftX + 2, P.WATER_Y + 3, lv.rightX - lv.leftX - 4, state.view.y1 - P.WATER_Y);
  }

  // Planks on the beams the vehicles drive on. A beam only gets them once the road reaches it.
  function drawPlanks(s) {
    s.road.forEach(function (i) {
      var m = s.members[i];
      if (m.broken) return;
      var a = s.nodes[m.a], b = s.nodes[m.b];
      if (b.x < a.x) { var swap = a; a = b; b = swap; }
      var len = Math.hypot(b.x - a.x, b.y - a.y);
      var count = Math.max(1, Math.round(len / 9)), w = len / count;
      ctx.save();
      ctx.translate(a.x, a.y);
      ctx.rotate(Math.atan2(b.y - a.y, b.x - a.x));
      ctx.fillStyle = '#6b4826';
      ctx.fillRect(0, -6, len, 5);
      for (var shade = 0; shade < 2; shade++) {
        ctx.fillStyle = shade ? '#d9a868' : '#c8935a';
        ctx.beginPath();
        for (var k = shade; k < count; k += 2) ctx.rect(k * w + 0.6, -6, w - 1.2, 4);
        ctx.fill();
      }
      ctx.restore();
    });
  }

  function drawBank(x0, x1, edgeX, top, dir, t, wind) {
    var cold = isCold();
    var bottom = state.view.y1;
    var rock = ctx.createLinearGradient(0, top, 0, bottom);
    rock.addColorStop(0, '#9b8a74');
    rock.addColorStop(0.5, '#7f6e5c');
    rock.addColorStop(1, '#5d5044');
    ctx.fillStyle = rock;
    ctx.beginPath();
    ctx.moveTo(x0, top + 14);
    ctx.lineTo(x1, top + 14);
    ctx.lineTo(x1, bottom);
    ctx.lineTo(x0, bottom);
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
    for (var fy = P.WATER_Y + 2; fy < bottom; fy += 26) {
      var fx = edge + Math.sin(fy * 0.2 + t * 3) * 2;
      ctx.moveTo(fx, fy);
      ctx.lineTo(fx + (dir < 0 ? 4 : -4), fy + 6);
    }
    ctx.stroke();
    // grassy lip with a soft edge toward the river
    ctx.fillStyle = cold ? '#f6fbff' : '#5c9d4e';
    ctx.beginPath();
    ctx.moveTo(x0, top);
    ctx.lineTo(x1, top);
    ctx.lineTo(x1, top + 14);
    ctx.lineTo(x0, top + 14);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = cold ? '#c3d8e6' : '#4a8640';
    ctx.fillRect(x0, top + 10, x1 - x0, 4);
    // trees behind the lip
    for (var i = 0; i < 3; i++) {
      var tx = Math.max(x0, 0) + 30 + i * 56 + rng(i + edgeX) * 12;
      if (tx > x1 - 10) continue;
      var lean = wind * (13 + Math.sin(t * 11 + i) * 3);   // trees bend with the gust
      ctx.strokeStyle = '#6b4d33';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(tx, top);
      ctx.quadraticCurveTo(tx, top - 16, tx + lean * 0.8, top - 27);
      ctx.stroke();
      ctx.fillStyle = i % 2 ? '#3f7d45' : '#4f8f4f';
      ctx.beginPath();
      ctx.ellipse(tx + lean, top - 36 + Math.abs(lean) * 0.2, 15 + Math.abs(lean) * 0.2, 15 - Math.abs(lean) * 0.15, 0, 0, Math.PI * 2);
      ctx.fill();
      if (cold) {
        ctx.fillStyle = '#f6fbff';
        ctx.beginPath();
        ctx.arc(tx + lean, top - 38, 13.5, Math.PI * 1.05, Math.PI * 1.95);
        ctx.fill();
      }
    }
  }

  // A rock in the river; its flat top is road, both edges hold the bridge.
  function drawIsland(n, t) {
    var x0 = state.level.leftX + n.at, x1 = x0 + n.width, bottom = state.view.y1, cold = isCold();
    var foot = 10 + (P.WATER_Y - n.y) * 0.06;
    var rock = ctx.createLinearGradient(x0, 0, x1, 0);
    rock.addColorStop(0, '#a3927b');
    rock.addColorStop(1, '#6f6050');
    ctx.fillStyle = rock;
    ctx.beginPath();
    ctx.moveTo(x0, n.y);
    ctx.lineTo(x1, n.y);
    ctx.lineTo(x1 + foot * 0.4, (n.y + P.WATER_Y) / 2);
    ctx.lineTo(x1 + foot, P.WATER_Y);
    ctx.lineTo(x1 + foot + 12, bottom);
    ctx.lineTo(x0 - foot - 12, bottom);
    ctx.lineTo(x0 - foot, P.WATER_Y);
    ctx.lineTo(x0 - foot * 0.3, (n.y + P.WATER_Y) / 2);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(60,45,30,0.25)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (var y = n.y + 24; y < P.WATER_Y; y += 24) {
      ctx.moveTo(x0 + 4, y);
      ctx.lineTo(x1 - 6, y + 5);
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(52,138,176,0.5)';   // below the water line
    ctx.beginPath();
    ctx.moveTo(x0 - foot, P.WATER_Y);
    ctx.lineTo(x1 + foot, P.WATER_Y);
    ctx.lineTo(x1 + foot + 12, bottom);
    ctx.lineTo(x0 - foot - 12, bottom);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse((x0 + x1) / 2, P.WATER_Y + 1, n.width / 2 + foot + 5 + Math.sin(t * 2) * 1.5, 4, 0, 0, Math.PI);
    ctx.stroke();
    ctx.fillStyle = cold ? '#f6fbff' : '#5c9d4e';
    ctx.fillRect(x0, n.y, n.width, 9);
    ctx.fillStyle = cold ? '#c3d8e6' : '#4a8640';
    ctx.fillRect(x0, n.y + 8, n.width, 3);
  }

  function drawScene(t) {
    var lv = state.level;
    drawSky(t);
    drawRange(385, 95, '#b6d3e6', 1.3);
    drawRange(415, 70, '#8fb9a6', 2.1);
    var wind = currentWind(t);
    if (isCold()) W.flakes(ctx, state.view, wind, t);
    drawWater(t);
    drawBank(state.view.x0, lv.leftX + 2, lv.leftX, lv.bankY, -1, t, wind);
    (lv.islands || []).forEach(function (n) { drawIsland(n, t); });
    drawBank(lv.rightX - 2, state.view.x1, lv.rightX, lv.rightY, 1, t, wind);
    if (lv.wind) {
      W.sock(ctx, lv.rightX + state.side - 46, lv.rightY, wind, t);
      W.streaks(ctx, state.view, wind, t);
    }
    drawBridgeDeckShadow();
  }

  function drawBridgeDeckShadow() {
    var lv = state.level;
    if (lv.lowY) return;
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
    // load: yellow, orange, then red just before it breaks
    if (stress > 0.35) {
      var k = Math.min(1, (stress - 0.35) / 0.6);
      ctx.strokeStyle = 'rgba(' + Math.round(250 - k * 30) + ',' + Math.round(190 - k * 165) + ',' + Math.round(50 - k * 20) + ',' + (0.45 + k * 0.5).toFixed(2) + ')';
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

  var ROAD_TOP = 6;   // wheels stand on the planks, not on the centre line of the beam
  var CAR_COLORS = ['#e0a33b', '#c9513f', '#4f8fbf', '#7aa95c'];

  // Each vehicle has its own silhouette; origin is the centre of the deck contact.
  function drawVehicle(type, x, y, angle, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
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
      wheels([-hw * 0.6, hw * 0.6], -4.5, 4.5, x);
    } else if (type === 'tractor') {
      ctx.scale(-1, 1);   // drawn facing left; vehicles drive to the right
      roundRect(-hw, -22, v.length * 0.62, 14, 3); ctx.fill(); ctx.stroke();
      roundRect(-hw * 0.1, -34, v.length * 0.38, 13, 3); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#2b2b2b';
      ctx.fillRect(-hw, -28, 3, 6);
      glass(-hw * 0.1 + 3, -32, v.length * 0.22, 6);
      ctx.fillStyle = color;
      wheels([hw * 0.45], -8, 8, -x);
      wheels([-hw * 0.65], -5.5, 5.5, -x);
    } else if (type === 'heavy') {
      // Low trailer with a huge tank behind a strong cab, striped as a wide load.
      ctx.fillStyle = '#5a6670';
      roundRect(-hw, -13, v.length * 0.74, 6, 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#e8b23a';
      roundRect(-hw + 3, -38, v.length * 0.64, 25, 9); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      roundRect(-hw + 9, -35, v.length * 0.52, 5, 2); ctx.fill();
      ctx.fillStyle = '#2b2b2b';
      for (var b = 0; b < 3; b++) ctx.fillRect(-hw + 12 + b * 17, -38, 3, 25);
      ctx.fillStyle = color;
      roundRect(hw - 24, -33, 23, 25, 4); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#8f8f8f';
      ctx.fillRect(hw - 27, -42, 3, 16);
      glass(hw - 13, -30, 10, 9);
      ctx.fillStyle = '#ff9d1f';
      roundRect(hw - 17, -37, 8, 4, 1.5); ctx.fill();
      wheels([-hw + 8, -hw + 19, -hw + 30, 6, hw - 20, hw - 7], -5, 5, x);
    } else if (type === 'bus') {
      roundRect(-hw, -34, v.length, 26, 5); ctx.fill(); ctx.stroke();
      for (var i = 0; i < 4; i++) glass(-hw + 6 + i * 12, -30, 9, 9);
      glass(hw - 12, -30, 7, 9);
      ctx.fillStyle = '#2b2b2b';
      ctx.fillRect(-hw, -13, v.length, 3);
      wheels([-hw * 0.6, hw * 0.55], -5, 5, x);
    } else {
      ctx.scale(-1, 1);
      roundRect(-hw, -26, v.length * 0.55, 20, 3); ctx.fill(); ctx.stroke();
      glass(-hw + 3, -23, v.length * 0.35, 7);
      ctx.fillStyle = '#8f8f8f';
      roundRect(-hw * 0.1, -24, v.length * 0.55, 18, 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = color;
      wheels([-hw * 0.6, hw * 0.25, hw * 0.65], -5, 5, -x);
    }
    ctx.restore();
  }

  function glass(x, y, w, h) {
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    roundRect(x, y, w, h, 2);
    ctx.fill();
  }

  // way is the distance driven (negative in a mirrored drawing); it turns the wheels.
  function wheels(xs, y, r, way) {
    var turn = way / r;
    xs.forEach(function (x) {
      ctx.fillStyle = '#2b2b2b';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#d5d2c8';
      ctx.beginPath();
      ctx.arc(x, y, r * 0.62, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#4a4a48';
      ctx.lineWidth = Math.max(1, r * 0.22);
      ctx.beginPath();
      for (var k = 0; k < 2; k++) {
        var dx = Math.cos(turn + k * Math.PI / 2) * r * 0.62, dy = Math.sin(turn + k * Math.PI / 2) * r * 0.62;
        ctx.moveTo(x - dx, y - dy);
        ctx.lineTo(x + dx, y + dy);
      }
      ctx.stroke();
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
    for (var x = lv.leftX - 80; x <= lv.rightX + 80; x += GRID) {
      for (var y = TOP_LIMIT; y <= P.lowestY(lv); y += GRID) {
        if (!P.inRock(lv, { x: x, y: y })) ctx.fillRect(x - 1, y - 1, 2, 2);
      }
    }
  }

  // Ice on the road, with the beams that are too steep to climb marked while building.
  function drawIce(s) {
    if (!state.level.ice) return;
    s.road.forEach(function (i) {
      var m = s.members[i];
      if (m.broken) return;
      var a = s.nodes[m.a], b = s.nodes[m.b];
      W.ice(ctx, a, b, state.screen === 'build' && (a.y - b.y) / (b.x - a.x) > P.ICE_SLOPE);
    });
  }

  // Marks where the bridge broke first. Sizes are screen pixels, so it reads the same at any zoom.
  function drawBreakMark(x, y, t) {
    var px = 1 / state.scale, pulse = 0.5 + 0.5 * Math.sin(t * 6);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(px, px);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(0, 0, 21 + pulse * 4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#d8392b';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.font = '700 13px -apple-system, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    var text = 'Broke here first', w = ctx.measureText(text).width + 18;
    // Keep the label on the screen.
    var sx = x * state.scale + state.ox;
    var shift = Math.max(w / 2 + 8 - sx, Math.min(0, window.innerWidth - w / 2 - 8 - sx));
    ctx.fillStyle = '#d8392b';
    roundRect(shift - w / 2, -58, w, 24, 8);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, shift, -45.5);
    ctx.restore();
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
    ctx.clearRect(state.view.x0, state.view.y0, state.view.x1 - state.view.x0, state.view.y1 - state.view.y0);
    if (!lv) return;
    drawScene(t);

    if (state.screen === 'build') {
      drawBuildHelpers();
      var list = nodes();
      if (!state.plan) state.plan = P.createSim(lv, design());
      drawDesign(list, null, null);
      drawPlanks(state.plan);
      // joints
      list.forEach(function (q, i) { drawJoint(q, i < fixed()); });
      drawIce(state.plan);
      state.plan.snow.forEach(function (p) { W.pile(ctx, p, p.member >= 0); });
      if (state.lastBreak) {
        var weak = state.members[state.lastBreak.member], wa = list[weak.a], wb = list[weak.b];
        drawBeam(wa, wb, weak.mat, 1, false);
        drawBreakMark((wa.x + wb.x) / 2, (wa.y + wb.y) / 2, t);
      }
      if (state.moving) {
        var mv = state.moving;
        ctx.strokeStyle = mv.problem ? '#d8392b' : '#ffd23f';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(mv.spot.x, mv.spot.y, 14, 0, Math.PI * 2);
        ctx.stroke();
      }
      // rubber-band preview
      if (state.drag && state.pointer && state.pointer.moved) {
        var from = list[state.drag.from];
        // The beam as it will be built, with rings where it connects; a finger hides the spot itself.
        var end = dragEnd(state.pointer.cur);
        if (end.node !== state.drag.from) {
          var bad = memberProblem(from, end.at) || (end.node < 0 && spotProblem(end.at));
          drawBeam(from, end.at, state.mat, bad ? 1 : 0, true);
          if (end.node < 0 && !bad) drawJoint(end.at, false);
          ctx.strokeStyle = bad ? '#d8392b' : '#ffffff';
          ctx.lineWidth = 3;
          [from, end.at].forEach(function (q) {
            ctx.beginPath();
            ctx.arc(q.x, q.y, 13, 0, Math.PI * 2);
            ctx.stroke();
          });
        }
      }
      // The joint that lifting the finger will place.
      if (state.pending && state.pending.kind === 'empty' && state.pointer) {
        var spot = state.pending.at, free = !spotProblem(spot) && hitNode(spot) < 0;
        ctx.globalAlpha = 0.7;
        if (free) drawJoint(spot, false);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = free ? '#ffffff' : '#d8392b';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(spot.x, spot.y, 13, 0, Math.PI * 2);
        ctx.stroke();
      }
      drawLens();
    } else if (state.sim) {
      drawTestScene(state.sim);
    }
    drawFlash(t);
  }

  // A finger hides the spot it touches, so a magnified copy of it floats above (or beside) the finger.
  function drawLens() {
    var ptr = state.pointer;
    if (!ptr || !ptr.touch || ptr.mode === 'pan') return;
    if (!ptr.moved && performance.now() - ptr.since < LENS_DELAY * 1000) return;
    var w = window.innerWidth, dpr = state.dpr, r = LENS_R;
    var x = Math.max(r + 8, Math.min(w - r - 8, ptr.cx)), y = ptr.cy - r - 46;
    if (y < r + 8) {   // no room above: beside the finger, on the wider side
      x = ptr.cx + (ptr.cx > w / 2 ? -1 : 1) * (r + 52);
      y = Math.max(r + 48, ptr.cy);
    }
    var part = r / Math.max(LENS_ZOOM, Math.min(3, 1.4 / state.scale));
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.save();
    ctx.clip();
    ctx.drawImage(canvas, (ptr.cx - part) * dpr, (ptr.cy - part) * dpr, part * 2 * dpr, part * 2 * dpr, x - r, y - r, r * 2, r * 2);
    ctx.restore();
    ctx.strokeStyle = 'rgba(30,50,65,0.55)';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = '#fffdf6';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.restore();
  }

  function drawTestScene(s) {
    var values = s.members.map(function (m) { return m.load / m.strength; });
    var broken = s.members.map(function (m) { return m.broken; });
    s.members.forEach(function (m, i) {
      if (broken[i]) return;
      drawBeam(s.nodes[m.a], s.nodes[m.b], m.mat, values[i], false);
    });
    FX.drawHalves(ctx);
    drawPlanks(s);
    s.nodes.forEach(function (n, i) {
      drawJoint(n, n.fixed);
    });
    drawIce(s);
    s.snow.forEach(function (p) { W.pile(ctx, p, true); });
    s.cars.forEach(function (c, i) {
      ctx.save();
      if (c.falling) {
        // Below the deck only the river column is open; the banks are in front.
        var lv = state.level, v = state.view;
        ctx.beginPath();
        ctx.rect(v.x0, v.y0, lv.leftX - v.x0, lv.bankY - v.y0);
        ctx.rect(lv.leftX, v.y0, lv.rightX - lv.leftX, v.y1 - v.y0);
        ctx.rect(lv.rightX, v.y0, v.x1 - lv.rightX, lv.rightY - v.y0);
        ctx.clip();
      }
      drawVehicle(c.type, c.x, c.y - ROAD_TOP, c.angle, CAR_COLORS[i % CAR_COLORS.length]);
      ctx.restore();
    });
    drawWaterFront();
    FX.draw(ctx);
    if (s.firstBreak && state.screen === 'test') drawBreakMark(s.firstBreak.x, s.firstBreak.y, state.t);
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

    if (state.sim && !(state.screen === 'test' && !ui.result.hidden)) {
      // Fixed simulation rate, so 120 Hz screens do not run at double speed.
      if (state.screen === 'test') followTraffic(dt);
      var pace = dt * (state.screen === 'test' ? slowMotion(dt) : 1);
      state.acc += pace;
      while (state.acc >= P.STEP - 1e-6 && state.sim.status === 'running') {
        var whole = !state.sim.firstBreak;
        P.step(state.sim);
        state.acc -= P.STEP;
        if (whole && state.sim.firstBreak) state.acc = 0;   // slow motion starts at the break itself
      }
      if (state.screen === 'test') {
        var heard = {};   // one sound of each kind per frame, however much breaks at once
        FX.watch(state.sim, P.WATER_Y).forEach(function (e) {
          if (e.kind === 'break') heard.snap = true;
          if (e.kind === 'splash' && e.size > 0.5) heard.splash = true;
        });
        Object.keys(heard).forEach(function (name) { Snd.play(name); });
        if (state.sim.status === 'running') {
          Snd.creak(state.sim.members.reduce(function (top, m) { return m.broken ? top : Math.max(top, m.load / m.strength); }, 0));
        }
        FX.step(pace, P.WATER_Y);
      }
      if (state.sim.status !== 'running') {
        if (state.screen === 'test') afterTest(pace);
        else state.sim = P.createSim(MENU_LEVEL, MENU_LEVEL.reference);
      }
    }
    if (state.screen === 'test' && state.sim && ui.result.hidden) {
      var w = state.sim.wind, news = heavyTruck();
      if (w.sign) news = (w.warning ? 'Gust coming from the ' : 'Gust from the ') + (w.sign > 0 ? 'left \u2192' : 'right \u2190') + (news ? '  \u00b7  ' + news : '');
      ui.message.hidden = !news;
      if (news) ui.message.textContent = news;
    }
    if (state.screen === 'build') {
      var ptr = state.pointer;
      if (ptr && state.drag && !ptr.moved && state.drag.from >= fixed() && performance.now() - ptr.since > HOLD * 1000) startMove(state.drag.from);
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
  // Screen position of a world point, for the browser playtest.
  window.bridgecraftToScreen = function (p) {
    return { x: p.x * state.scale + state.ox, y: p.y * state.scale + state.oy };
  };
  window.bridgecraftDesign = design;
  window.bridgecraftBreak = function () { return state.lastBreak; };
  showMenu();
  requestAnimationFrame(frame);

  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
    // A new version replaces the old one right away on the menu, and never in the middle of building.
    var hadVersion = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadVersion) { hadVersion = true; return; }
      state.newVersion = true;
      if (state.screen === 'menu') location.reload();
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (reg) {
      // A home-screen app is mostly resumed, not reloaded, so look again then.
      document.addEventListener('visibilitychange', function () {
        if (!document.hidden) reg.update().catch(function () { /* offline */ });
      });
    }).catch(function () { /* offline is optional */ });
  }
})();
