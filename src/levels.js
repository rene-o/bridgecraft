/*
 * Bridgecraft levels. The first ten are beginner levels: basic spans, one
 * or two vehicles, no weather. Each level also carries a reference
 * truss used by the test suite to prove the level can be solved.
 */
(function (root) {
  'use strict';

  var BANK_Y = 430;
  var LEFT_X = 180;

  // Vehicles: weight is in units of one joint's self-weight; length and height drive the art.
  var VEHICLES = {
    car:     { label: 'Car',     weight: 0.4, length: 34, height: 14 },
    tractor: { label: 'Tractor', weight: 0.7, length: 30, height: 22 },
    bus:     { label: 'Bus',     weight: 1.2, length: 60, height: 24 },
    truck:   { label: 'Truck',   weight: 2.0, length: 50, height: 24 }
  };

  function vehicle(type, speed, delay) {
    return { type: type, weight: VEHICLES[type].weight, speed: speed, delay: delay };
  }

  function level(id, name, gap, cars, ref, budgetFactor) {
    var lvl = {
      id: id,
      name: name,
      leftX: LEFT_X,
      rightX: LEFT_X + gap,
      bankY: BANK_Y,
      maxTime: 60,
      cars: cars,
      ref: ref
    };
    lvl.budgetFactor = budgetFactor || 1.3;
    return lvl;
  }

  // The player's joint grid; reference bridges use it too, so every one can be built by hand.
  var GRID = 20;

  // Warren-style truss: bottom chord on the deck, top chord above it.
  // ref.mat is the chord material, ref.web the uprights and diagonals (same as mat if left out).
  function referenceDesign(lvl) {
    var ref = lvl.ref;
    var n = ref.panels;
    var w = (lvl.rightX - lvl.leftX) / n;
    function gridX(i) { return Math.round((lvl.leftX + i * w) / GRID) * GRID; }
    var joints = [];
    var B = [0];
    var T = [null];
    var i;
    for (i = 1; i < n; i++) {
      joints.push({ x: gridX(i), y: lvl.bankY });
      B[i] = joints.length + 1;
    }
    B[n] = 1;
    for (i = 1; i < n; i++) {
      joints.push({ x: gridX(i), y: lvl.bankY - ref.depth });
      T[i] = joints.length + 1;
    }
    T[0] = null;
    T[n] = null;

    var members = [];
    var mat = ref.mat;
    var web = ref.web || mat;
    for (i = 0; i < n; i++) members.push({ a: B[i], b: B[i + 1], mat: mat });
    for (i = 1; i < n - 1; i++) members.push({ a: T[i], b: T[i + 1], mat: mat });
    for (i = 1; i < n; i++) members.push({ a: B[i], b: T[i], mat: web });
    for (i = 0; i < n; i++) {
      if (T[i + 1] != null) members.push({ a: B[i], b: T[i + 1], mat: web });
      if (T[i] != null) members.push({ a: T[i], b: B[i + 1], mat: web });
    }
    return { joints: joints, members: members };
  }

  var LEVELS = [
    level(1, 'First crossing', 140, [vehicle('car', 70, 0)], { panels: 2, depth: 40, mat: 'wood' }, 1.5),
    level(2, 'A little longer', 220, [vehicle('car', 70, 0)], { panels: 3, depth: 60, mat: 'wood' }, 1.5),
    level(3, 'Car and tractor', 240, [
      vehicle('car', 70, 0),
      vehicle('tractor', 60, 2)
    ], { panels: 3, depth: 60, mat: 'wood' }, 1.5),
    level(4, 'Heavier cargo', 260, [vehicle('bus', 55, 0)], { panels: 3, depth: 60, mat: 'wood' }, 1.5),
    level(5, 'Wider river', 280, [vehicle('car', 70, 0)], { panels: 3, depth: 60, mat: 'wood' }),
    level(6, 'Steady convoy', 300, [
      vehicle('bus', 55, 0),
      vehicle('car', 60, 1.5),
      vehicle('tractor', 50, 3)
    ], { panels: 3, depth: 60, mat: 'wood', web: 'steel' }),
    level(7, 'Long reach', 340, [vehicle('bus', 55, 0)], { panels: 4, depth: 40, mat: 'steel' }),
    level(8, 'Heavy truck', 360, [vehicle('truck', 45, 0)], { panels: 4, depth: 40, mat: 'steel' }),
    level(9, 'Quick traffic', 380, [
      vehicle('car', 85, 0),
      vehicle('car', 85, 1)
    ], { panels: 4, depth: 40, mat: 'steel' }),
    level(10, 'The big one', 420, [
      vehicle('bus', 55, 0),
      vehicle('truck', 45, 2)
    ], { panels: 5, depth: 40, mat: 'steel' })
  ];

  var Phys = root.Physics;
  LEVELS.forEach(function (lvl) {
    lvl.reference = referenceDesign(lvl);
    // The player's budget is a margin over the cost of the reference bridge.
    lvl.budget = Math.ceil(Phys.designCost(lvl, lvl.reference) * lvl.budgetFactor);
  });

  var api = {
    LEVELS: LEVELS,
    referenceDesign: referenceDesign,
    BANK_Y: BANK_Y,
    GRID: GRID,
    LEFT_X: LEFT_X,
    VEHICLES: VEHICLES
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Levels = api;
})(typeof window !== 'undefined' ? window : globalThis);
