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
- `test/margin.js` peak load / capacity per reference bridge (aim below ~0.8)

## Run the checks

    node test/verify.js
    node test/margin.js

Browser smoke test: open index.html, pick level 1, and the reference bridge from `src/levels.js` should pass. A headless Chrome playtest was used before (it placed joints by mouse, then pressed Test).

## Current state

- Commits on `main`: prototype, vehicle types + level 4 rebalance, bank art.
- All 10 levels pass their reference bridges. Peak margins 0.23 to 0.73.
- Vehicles: car (0.4), tractor (0.7), bus (1.2), truck (2.0) weight in joint self-weight units.
- Materials: wood capacity 6, steel 18 (same units). Steel costs 2.5x wood per px.
- Budget = reference cost x 1.3, computed in levels.js.
- Rules: a vehicle fails if no joint or anchor is within 60 px of its x ("no road"). Joints must sit between y=110 and the deck (y=430). Fall into the river (y>470) fails.

## Not done yet

1. Publish: push to github.com/rene-o/bridgecraft (private now; make public, enable Pages from main, root). This chat could not push, because the GitHub connection did not include the repo.
2. Test on a real iPhone in Safari (touch, layout, home-screen install).
3. Art pass: deck planks, anchor plates, vehicle wheels turning, dust/particles, sound, title art.
4. Physics feel: playtest levels 5 to 10 with humans. Adjust `ITERATIONS`, `GRAVITY`, capacities or budgets as needed.
5. UI: result card and HUD sizes on small phones; landscape only.
6. Levels 11 to 20: wind (gusts you can see coming), moving loads, snow piles on the deck, ice slipperiness. Avoid real thermal math (decided with the user: keep it playful).
7. Optional: a level editor, and daily challenge.

## Design notes for the next person

- The user wants a playful look, a more detailed upgrade of Polybridge's style, and beginner-friendly early levels. Not a nerdy engineering tool.
- The user wants the vehicles to be car, tractor, bus, truck.
- MIT licence is in place.
- Do not copy Polybridge's name, art or levels. Mechanics are fine.
