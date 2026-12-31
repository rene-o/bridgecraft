/*
 * Bridgecraft sound: everything is made with WebAudio, there are no files.
 * iOS only allows sound after a tap, so the audio context is created in the first tap.
 */
(function (root) {
  'use strict';

  var KEY = 'bridgecraft.muted';
  var ctx = null, out = null, noise = null;
  var muted = false;
  var nextCreak = 0;
  try { muted = localStorage.getItem(KEY) === '1'; } catch (e) { /* private mode */ }

  // Runs on every tap: iOS also pauses the sound after a call or when the app was in the background.
  function unlock() {
    if (muted) return;
    try {
      if (!ctx) {
        var Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        ctx = new Audio();
        out = ctx.createGain();
        out.gain.value = 0.5;
        out.connect(ctx.destination);
        noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        var data = noise.getChannelData(0);
        for (var i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      if (ctx.state !== 'running') {
        var p = ctx.resume();
        if (p && p.catch) p.catch(function () { /* the next tap tries again */ });
      }
    } catch (e) { ctx = null; }
  }
  ['touchend', 'pointerup', 'click', 'keydown'].forEach(function (type) {
    window.addEventListener(type, unlock, true);
  });

  function envelope(at, length, volume) {
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(volume, at + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, at + length);
    g.connect(out);
    return g;
  }

  function tone(type, from, to, delay, length, volume) {
    var at = ctx.currentTime + delay;
    var o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(from, at);
    o.frequency.exponentialRampToValueAtTime(to, at + length);
    o.connect(envelope(at, length, volume));
    o.start(at);
    o.stop(at + length + 0.02);
  }

  function hiss(filter, from, to, length, volume) {
    var at = ctx.currentTime;
    var src = ctx.createBufferSource(), f = ctx.createBiquadFilter();
    src.buffer = noise;
    f.type = filter;
    f.frequency.setValueAtTime(from, at);
    f.frequency.exponentialRampToValueAtTime(to, at + length);
    src.connect(f);
    f.connect(envelope(at, length, volume));
    src.start(at, Math.random() * 0.4, length + 0.02);
  }

  var SOUNDS = {
    joint: function () { tone('sine', 520, 700, 0, 0.08, 0.3); },
    beam: function () { tone('triangle', 260, 180, 0, 0.1, 0.5); hiss('bandpass', 1800, 900, 0.05, 0.3); },
    remove: function () { tone('sine', 480, 220, 0, 0.12, 0.3); },
    creak: function () {
      var f = 90 + Math.random() * 60;
      tone('sawtooth', f, f * 1.5, 0, 0.22, 0.1);
      tone('sawtooth', f * 2.02, f * 2.7, 0.05, 0.16, 0.05);
    },
    snap: function () { hiss('highpass', 1200, 500, 0.12, 0.7); tone('square', 190, 60, 0, 0.14, 0.3); },
    splash: function () { hiss('lowpass', 2600, 300, 0.6, 0.7); },
    horn: function () { [0, 0.45].forEach(function (d) { tone('sawtooth', 185, 180, d, 0.36, 0.16); tone('sawtooth', 233, 227, d, 0.36, 0.12); }); },
    rumble: function () { tone('triangle', 62, 50, 0, 0.34, 0.35); hiss('lowpass', 240, 130, 0.3, 0.22); },
    win: function () { [523, 659, 784, 1047].forEach(function (f, i) { tone('triangle', f, f, i * 0.11, 0.32, 0.4); }); }
  };

  function play(name) {
    if (muted || !ctx || ctx.state !== 'running') return;
    SOUNDS[name]();
    api.played[name] = (api.played[name] || 0) + 1;
  }

  // load is the highest load/capacity of all beams; the closer to breaking, the more often it creaks.
  function creak(load) {
    if (muted || !ctx || load < 0.7 || ctx.currentTime < nextCreak) return;
    nextCreak = ctx.currentTime + 0.3 + (1 - Math.min(1, load)) * 2 + Math.random() * 0.25;
    play('creak');
  }

  function setMuted(on) {
    muted = on;
    try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (e) { /* private mode */ }
    if (on && ctx) ctx.suspend();
    if (!on) unlock();
  }

  var api = {
    play: play,
    creak: creak,
    setMuted: setMuted,
    isMuted: function () { return muted; },
    state: function () { return ctx ? ctx.state : 'none'; },
    played: {}   // how often each sound started, for the browser playtest
  };
  root.Sound = api;
})(window);
