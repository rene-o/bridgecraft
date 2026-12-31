# Bridgecraft

A bridge-building puzzle game that runs in the browser and installs to your iPhone home screen.

## Play

Play at https://rene-o.github.io/bridgecraft/.
To add it to your iPhone home screen: Safari, Share, Add to Home Screen.

## How to play

- Tap an empty spot to place a joint, or slide your finger to the exact spot and lift it. A magnifier shows what is under your finger. Drag from a joint to build a beam: to another joint, or to an empty spot, which adds the joint too.
- Hold a joint for a moment, then drag to move it. Its beams follow.
- From level 21 there are islands. Their edges hold your bridge, and you can build below the road. The heavy truck comes last and weighs as much as three trucks.
- When a bridge breaks, the first break plays in slow motion. Edit bridge marks the beam that broke first.
- Tap a joint (without dragging) to remove it. Tap a member to remove it. Undo takes back the last change.
- Pinch or use + and - to zoom in. When zoomed in, drag from an empty spot, or with two fingers, to move the view.
- Choose wood or steel. Steel is stronger but costs more.
- A beam has a maximum length. Vehicles drive on beams that are not too steep, so keep the road connected from bank to bank.
- Press Test. Vehicles drive from the left bank to the right bank. Every vehicle must cross.
- From level 11 there is weather. Wind: when the wind sock lifts, a gust is about to push the bridge sideways. Snow: piles on the road are heavy. Ice: vehicles slide back on steep beams, so climb in small steps.

## Layout

- `src/physics.js` the truss solver (position-based, breaks members over capacity)
- `src/levels.js` the level list and reference designs used by the tests
- `src/weather.js` wind, snow and ice drawings
- `src/effects.js` splash, dust and splinters
- `src/sound.js` sounds made with WebAudio
- `src/references.js` reference bridges for levels 21 to 30
- `src/game.js` rendering, input and screens
- `test/verify.js` checks that every level's reference bridge passes, fits the budget and can be built by hand
- `test/margin.js` shows how close each reference bridge is to breaking
- `test/playtest.py` builds and tests every level in a real browser (starts `playtest.js`; needs Playwright for Node)

## Test

    node test/verify.js

## Credits

Physics is a simplified approximation written for this game. Art and levels are original.
