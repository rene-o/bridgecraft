# Bridgecraft: handoff

Bridge-building puzzle game in plain HTML/JS/canvas. Runs in the browser and installs to an iPhone home screen via Safari. Target: public GitHub repo with GitHub Pages.

## Where things are

- `index.html` shell, CSS, menus, HUD, result card
- `src/physics.js` position-based truss solver. Members break when load exceeds capacity.
- `src/levels.js` vehicle catalogue, 10 beginner levels, reference truss generator
- `src/game.js` canvas art, input, screens, progress saved to localStorage
- `sw.js` service worker (offline cache). Bump `CACHE` when any asset changes.
- `manifest.json`, `icon.svg` home-screen install
- `test/verify.js` every level's reference bridge must pass (exit code 1 otherwise)
- `test/playtest.py` builds every reference bridge by touch in Chromium and by mouse in WebKit, then presses Test (Playwright)
- `test/search.js` finds the cheapest bridges per level, used to set references and budgets
- `test/margin.js` peak load / capacity per reference bridge (aim below ~0.8)

## Run the checks

    node test/verify.js
    node test/margin.js

Browser playtest (run it on Colab or a laptop, not on the Raspberry Pi):

    pip install playwright && playwright install --with-deps chromium webkit
    python3 test/playtest.py shots chromium
    python3 test/playtest.py shots webkit

## Current state

- All 10 levels pass their reference bridges. Peak margins 0.41 to 0.79.
- Vehicles: car (0.4), tractor (0.7), bus (1.2), truck (2.0) weight in joint self-weight units.
- Materials: wood capacity 6, steel 18 (same units). Steel costs 2.5x wood per px.
- Budget = reference cost x 1.3 (x 1.5 for levels 1 to 4), computed in levels.js. References are the cheapest regular truss with a peak load below 0.8.
- Road: vehicles drive on the beams themselves and share their weight between the beam's two ends. A beam steeper than 0.5 (rise/run) is not road. No road under a vehicle means it falls.
- Beams are at most 120 px long. Without this limit two long beams cross any river.
- Joints sit on a 20 px grid lined up with the deck, between y=230 and the deck (y=430). Below y=470 is the river.
- The camera zooms to the river of the current level (`VIEW_*` in game.js). The menu plays level 6's reference bridge behind the buttons.

## Not done yet

1. Publish: the code is on github.com/rene-o/bridgecraft (private). Still to do: make it public and enable Pages from main, root.
2. Test on a real iPhone in Safari (touch, layout, home-screen install).
3. Art pass: deck planks, anchor plates, vehicle wheels turning, dust/particles, sound, title art.
4. Physics feel: playtest with humans. Free-form bridges cost about half of the budget or less, so budgets can be tightened if it is too easy. Adjust `ITERATIONS`, `GRAVITY`, capacities or budgets as needed.
5. UI: a first-level hint (a flat row of beams breaks, triangles hold). Phones in portrait only get a "turn your phone" screen.
6. Levels 11 to 20: wind (gusts you can see coming), moving loads, snow piles on the deck, ice slipperiness. Avoid real thermal math (decided with the user: keep it playful).
7. Optional: a level editor, and daily challenge.

## Design notes for the next person

- The user wants a playful look, a more detailed upgrade of Polybridge's style, and beginner-friendly early levels. Not a nerdy engineering tool.
- The user wants the vehicles to be car, tractor, bus, truck.
- MIT licence is in place.
- Do not copy Polybridge's name, art or levels. Mechanics are fine.
