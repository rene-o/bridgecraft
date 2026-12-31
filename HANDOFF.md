# Bridgecraft: handoff

Bridge-building puzzle game in plain HTML/JS/canvas. Runs in the browser and installs to an iPhone home screen via Safari. Live at https://rene-o.github.io/bridgecraft/.

## Where things are

- `index.html` shell, CSS, menus, HUD, result card
- `src/physics.js` position-based truss solver. Members break when load exceeds capacity.
- `src/levels.js` vehicle catalogue, 10 beginner levels, 10 weather levels, 10 island levels, reference truss generator
- `src/references.js` reference bridges for levels 21 to 30, written by `test/search-free.js`
- `src/weather.js` weather art only: wind sock, streaks, snow, ice (the rules are in physics.js)
- `src/effects.js` splash, dust and splinters; only watches the simulation, never changes it
- `src/sound.js` all sounds, made with WebAudio, and the remembered mute setting
- `src/game.js` canvas art, input, screens, progress saved to localStorage
- `sw.js` service worker (offline cache). Bump `CACHE` when any asset changes.
- `manifest.json`, `icon.svg` home-screen install
- `test/verify.js` every level's reference bridge must pass (exit code 1 otherwise)
- `test/playtest.js` builds every reference bridge by touch in Chromium and by mouse in WebKit, presses Test, and checks the layout on seven phone sizes, upright and sideways, plus zoomed building, building with single drags, moving joints, the break mark, a losing bridge, the sounds, updates and offline start (Playwright for Node). `test/playtest.py` only starts it.
- `test/search.js` finds the cheapest bridges per level, used to set references and budgets. For wind and snow it also prints the cheapest regular truss in calm weather. It takes level ids, so levels can run in parallel.
- `test/search-free.js` finds cheap free-form bridges for levels 21 to 30, one span at a time, and joins them into `src/references.js`. Run it again after changing one of those levels.
- `test/margin.js` peak load / capacity per reference bridge (aim below ~0.8)

## Run the checks

    node test/verify.js
    node test/margin.js

Browser playtest (run it on Colab or a laptop, not on the Raspberry Pi):

    npm install -g playwright && npx playwright install --with-deps chromium webkit
    python3 test/playtest.py shots chromium
    python3 test/playtest.py shots webkit

## Current state

- All 30 levels pass their reference bridges. Peak load at most 0.79 for levels 1 to 20, below 0.9 for the free-form references of 21 to 30.
- Vehicles: car (0.4), tractor (0.7), bus (1.2), truck (2.0), heavy truck (6.0) weight in joint self-weight units.
- Materials: wood capacity 6, steel 18 (same units). Steel costs 2.5x wood per px.
- Budget = reference cost x 1.3 (x 1.5 for levels 1 to 4), computed in levels.js. For 21 to 30 it is x 1.4 to 1.6 of a free-form bridge, which is much tighter. References are the cheapest regular truss with a peak load below 0.8.
- Road: vehicles drive on the beams themselves and share their weight between the beam's two ends. A beam steeper than 0.5 (rise/run) is not road; from level 21 the slope as built counts, so a beam stays road when the bridge bends a little. No road under a vehicle means it falls.
- Beams are at most 120 px long. Without this limit two long beams cross any river.
- Joints sit on a 20 px grid lined up with the deck, between y=230 and the deck (y=430). Below y=470 is the river.
- Far bank: `rightY` can be higher than `bankY` (`rise` in levels.js). Joints cannot be placed inside the far bank.
- Level 1 shows a hint (`#hint` in index.html: a flat row breaks, triangles hold) until it is won.
- Road beams get planks once the road from the near bank reaches them (`sim.road`), also while building.
- After a test is decided, `Physics.coast` keeps things falling for about a second before the card appears (`LOSS_PAUSE`, `WIN_PAUSE` in game.js). It cannot change the outcome.
- Sound starts only after a tap (iOS rule): `unlock` in sound.js runs on every tap and also wakes the sound after a call. An iPhone on silent mode plays nothing.
- The camera fits the river of the current level (`VIEW_*` in game.js), upright and sideways. While building the player can zoom up to 4x: pinch, + and - buttons, or mouse wheel. Two fingers move the view, and so does one finger that starts on an empty spot when zoomed in. A test always shows the whole bridge.
- Dragging from a joint to an empty spot adds the joint and the beam, as one undo step. The preview shows where it lands, red when it is not possible.
- Magnifier: `drawLens` copies the part of the canvas under a finger to a circle above it (beside it near the top). Touch only, not for a mouse.
- A finger that slides from an empty spot places the joint where it lifts. When zoomed in this needs a short hold first, because a quick slide moves the view.
- Holding a joint for 0.35 s (`HOLD`) picks it up; it only goes to spots where all its beams stay possible. One undo step.
- The first break of a test (`sim.firstBreak`) plays in slow motion with the camera on it (`SLOW_*` in game.js). Slow motion only runs fewer physics steps per frame, so results do not change. The beam stays marked on the build screen until the design changes.
- Updates: after `CACHE` in sw.js changes, an open game loads the new version past the browser cache, then reloads on the menu, or as soon as the player returns there.
- Tap distances are set in screen pixels (`limits()` in game.js), so zooming in makes building more precise. The menu plays level 6's reference bridge behind the buttons.

## Weather (levels 11 to 20)

Order: wind (11, 12), snow (13, 14), ice (15, 16), all four vehicles in clear weather (17), then mixes (18, 19) and everything (20). Each level has a `note`, one line on the build screen.

- Wind: `wind: [{ at, length, force }]`. A gust pushes every joint sideways with `force` times its self-weight. It is always visible for 1.6 s before it pushes (`GUST_WARNING`): sock, bending trees, streaks and a message. On the build screen the gusts of the level repeat as a preview.
- Snow: `snow: [{ at, weight }]`. A pile loads the ends of the road beam below it and falls if that beam breaks. It is drawn on the build screen, dashed while there is no road below it.
- Ice: `ice: true`. A climb slows a vehicle down, a descent speeds it up, and above a slope of 0.3 (`ICE_SLOPE`) it slides back and the test is lost. Such beams are red with arrows on the build screen. Ice only matters with a `rise`, so ice levels climb.
- Everything depends only on simulation time, so a test always gives the same result. verify.js holds fingerprints of levels 1 to 10 from before the weather; they must not change.
- verify.js also checks that weather matters: some bridge within the budget holds in calm weather and fails in the weather of the level.

## Islands, heights and the heavy truck (levels 21 to 30)

- The user finished levels 1 to 20 and found them easy and too similar. They asked for long bridges with islands, different heights and a heavy truck at the end.
- `islands: [{ at, width, y }]`: flat top is road, both edges are fixed points. `bolts: [{ x, y }]`: extra fixed points in the bank. Fixed points come first in the node list, so joint j is node `Physics.fixedCount(level) + j`.
- With room below the road, beams can lead to a dead end. `planRoute` in physics.js finds the gentlest way across; vehicles prefer it and it gets the planks.
- `bankY` and `rightY` set the heights. `lowY` allows joints below the road. All heights are 10 more than a multiple of 20, to stay on the grid.
- Spans are 260 px or more almost everywhere: anything up to 240 px can be crossed with two steep beams.
- The heavy truck always comes last, with a horn, a message and a rumble (`heavyTruck` in game.js).
- When a whole river would be drawn smaller than `FOLLOW_SCALE`, the camera follows the traffic during a test.

## Not done yet

1. Published: https://rene-o.github.io/bridgecraft/ is served by GitHub Pages from `main`, so every push to `main` goes live.
2. Test on a real iPhone in Safari (touch, layout, home-screen install).
3. Art: anchor plates, title art.
4. Physics feel: playtest with humans. Free-form bridges cost about half of the budget or less, so budgets can be tightened if it is too easy. Adjust `ITERATIONS`, `GRAVITY`, capacities or budgets as needed.
5. UI: the zoom has not been tried with real fingers yet, only with simulated touches.
6. Optional: a level editor, and daily challenge.

## Design notes for the next person

- The user wants a playful look, a more detailed upgrade of Polybridge's style, and beginner-friendly early levels. Not a nerdy engineering tool.
- Weather stays playful: no real thermal maths (decided with the user).
- The user wants the vehicles to be car, tractor, bus, truck.
- MIT licence is in place.
- Do not copy Polybridge's name, art or levels. Mechanics are fine.
