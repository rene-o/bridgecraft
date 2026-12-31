/*
 * Bridgecraft levels. The first ten are beginner levels: basic spans and
 * no weather. Levels 11 to 20 add wind, snow and ice, one at a time. Each level also carries a reference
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

  // extra: rise (how much higher the far bank is), wind, snow, ice, note (one line shown while building).
  // wind: [{ at, length (seconds), force (sideways push per joint, minus is to the left) }]
  // snow: [{ at (px from the near bank), weight }]
  function level(id, name, gap, cars, ref, budgetFactor, extra) {
    var lvl = {
      id: id,
      name: name,
      leftX: LEFT_X,
      rightX: LEFT_X + gap,
      bankY: BANK_Y,
      rightY: BANK_Y,
      maxTime: 60,
      cars: cars,
      ref: ref
    };
    lvl.budgetFactor = budgetFactor || 1.3;
    if (extra) {
      lvl.rightY = BANK_Y - (extra.rise || 0);
      lvl.wind = extra.wind;
      lvl.snow = extra.snow;
      lvl.ice = extra.ice;
      lvl.note = extra.note;
    }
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
    // The deck climbs to the far bank in steps of the grid.
    function deckY(i) { return lvl.bankY - Math.round((lvl.bankY - lvl.rightY) * i / n / GRID) * GRID; }
    function gridX(i) { return Math.round((lvl.leftX + i * w) / GRID) * GRID; }
    var joints = [];
    var B = [0];
    var T = [null];
    var i;
    for (i = 1; i < n; i++) {
      joints.push({ x: gridX(i), y: deckY(i) });
      B[i] = joints.length + 1;
    }
    B[n] = 1;
    for (i = 1; i < n; i++) {
      joints.push({ x: gridX(i), y: deckY(i) - ref.depth });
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
    level(2, 'A little longer', 220, [vehicle('car', 70, 0)], { panels: 3, depth: 60, mat: 'wood' }, 1.5, {
      note: 'Tip: hold a joint for a moment, then drag to move it.'
    }),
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
    ], { panels: 5, depth: 40, mat: 'steel' }),

    // Weather. Each kind gets its own quiet introduction before it is mixed with others.
    level(11, 'Breezy crossing', 240, [vehicle('car', 60, 0)],
      { panels: 3, depth: 80, mat: 'wood' }, 1.5, {
        wind: [{ at: 2.2, length: 1.6, force: 1.6 }],
        note: 'Wind! When the wind sock lifts, a gust is about to push the bridge sideways.'
      }),
    level(12, 'Gusty convoy', 300, [
      vehicle('bus', 55, 0),
      vehicle('car', 55, 2)
    ], { panels: 3, depth: 40, mat: 'steel' }, 1.3, {
      wind: [{ at: 2.2, length: 1.4, force: 3 }, { at: 5.6, length: 1.4, force: -3 }],
      note: 'Gusts from both sides now. Watch which way the wind sock points.'
    }),
    level(13, 'First snow', 240, [vehicle('car', 60, 0)],
      { panels: 3, depth: 80, mat: 'wood' }, 1.5, {
        snow: [{ at: 120, weight: 1.5 }],
        note: 'Snow is heavy. Make the bridge strong where the pile lies.'
      }),
    level(14, 'Snowed under', 320, [
      vehicle('tractor', 50, 0),
      vehicle('bus', 50, 2.5)
    ], { panels: 4, depth: 40, mat: 'steel' }, 1.3, {
      snow: [{ at: 80, weight: 1.5 }, { at: 240, weight: 2.5 }],
      note: 'A bigger pile weighs more. The heavy one is near the far bank.'
    }),
    level(15, 'Slippery hill', 240, [vehicle('car', 60, 0)],
      { panels: 3, depth: 60, mat: 'wood' }, 1.5, {
        rise: 40, ice: true,
        note: 'Ice! Vehicles slide back on steep beams. Climb in small steps.'
      }),
    level(16, 'Icy climb', 340, [
      vehicle('tractor', 55, 0),
      vehicle('bus', 55, 3.2)
    ], { panels: 4, depth: 40, mat: 'steel' }, 1.3, {
      rise: 60, ice: true,
      note: 'A higher bank and a heavy bus. Red road is too steep for ice.'
    }),
    level(17, 'Rush hour', 360, [
      vehicle('car', 60, 0),
      vehicle('tractor', 55, 1.5),
      vehicle('bus', 55, 3),
      vehicle('truck', 50, 5)
    ], { panels: 4, depth: 40, mat: 'steel' }, 1.3, {
      note: 'Clear sky, busy road: all four vehicles are on the bridge together.'
    }),
    level(18, 'Snowstorm', 360, [
      vehicle('bus', 55, 0),
      vehicle('tractor', 55, 2)
    ], { panels: 4, depth: 60, mat: 'steel' }, 1.3, {
      wind: [{ at: 2.4, length: 1.5, force: 2.5 }, { at: 6, length: 1.5, force: -2.5 }],
      snow: [{ at: 120, weight: 1.5 }, { at: 260, weight: 1.5 }],
      note: 'Snow and wind together: heavy piles, then a push from the side.'
    }),
    level(19, 'Frozen pass', 360, [
      vehicle('truck', 55, 0),
      vehicle('car', 55, 3.2)
    ], { panels: 5, depth: 60, mat: 'steel' }, 1.3, {
      rise: 60, ice: true,
      snow: [{ at: 180, weight: 2 }],
      note: 'Snow on an icy climb. Keep the road gentle and strong in the middle.'
    }),
    level(20, 'Wild winter', 400, [
      vehicle('car', 60, 0),
      vehicle('tractor', 55, 2),
      vehicle('bus', 55, 4),
      vehicle('truck', 55, 6.5)
    ], { panels: 4, depth: 40, mat: 'steel' }, 1.3, {
      rise: 40, ice: true,
      wind: [{ at: 3, length: 1.5, force: 1.5 }, { at: 8, length: 1.5, force: -1.5 }, { at: 13, length: 1.5, force: 1.5 }],
      snow: [{ at: 120, weight: 0.8 }, { at: 280, weight: 0.8 }],
      note: 'Wind, snow and ice, and all four vehicles. Good luck!'
    })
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
