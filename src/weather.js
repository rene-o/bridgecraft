/*
 * Bridgecraft weather art: wind sock, gust streaks, snow and ice.
 * Only draws; the pushing, weighing and slipping happens in physics.js.
 */
(function (root) {
  'use strict';

  function rng(seed) {
    var x = Math.sin(seed * 91.7) * 24634.6345;
    return x - Math.floor(x);
  }

  // sign: -1..1, direction and strength of the wind. In calm air the sock hangs down.
  function sock(ctx, x, y, sign, t) {
    var lift = Math.min(1, Math.abs(sign));
    var dir = sign < 0 ? -1 : 1;
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = '#6d6a66';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -74);
    ctx.stroke();
    ctx.translate(0, -72);
    ctx.scale(dir, 1);
    ctx.rotate(Math.PI / 2 * (1 - lift) + Math.sin(t * (3 + lift * 9)) * (0.05 + lift * 0.06));
    for (var i = 0; i < 5; i++) {
      var h0 = 8 - i, h1 = 7 - i;
      ctx.fillStyle = i % 2 ? '#fff8ee' : '#e4572e';
      ctx.beginPath();
      ctx.moveTo(i * 9, -h0);
      ctx.lineTo(i * 9 + 9, -h1);
      ctx.lineTo(i * 9 + 9, h1);
      ctx.lineTo(i * 9, h0);
      ctx.fill();
    }
    ctx.restore();
  }

  function streaks(ctx, view, sign, t) {
    var power = Math.min(1, Math.abs(sign));
    if (power < 0.05) return;
    var dir = sign < 0 ? -1 : 1;
    var span = view.x1 - view.x0 + 240;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,' + (0.75 * power).toFixed(2) + ')';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (var i = 0; i < 12; i++) {
      var go = (rng(i + 1) * span + t * (380 + rng(i + 40) * 200)) % span;
      var x = dir > 0 ? view.x0 - 120 + go : view.x1 + 120 - go;
      var y = 255 + i * 19 + Math.sin(t * 2 + i) * 4;
      var len = (50 + rng(i + 20) * 50) * dir;
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + len * 0.5, y - 6, x + len, y);
      if (i % 3 === 0) ctx.arc(x + len, y - 6, 6, Math.PI / 2, dir > 0 ? -Math.PI : Math.PI * 2, dir > 0);
    }
    ctx.stroke();
    ctx.restore();
  }

  function flakes(ctx, view, sign, t) {
    var w = view.x1 - view.x0, h = view.y1 - view.y0;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (var i = 0; i < 45; i++) {
      var x = rng(i + 3) * w + Math.sin(t + i) * 12 + sign * 30;
      var y = (rng(i + 60) * h + t * (22 + rng(i + 90) * 26)) % h;
      var s = 2 + rng(i + 120) * 2;
      ctx.fillRect(view.x0 + ((x % w) + w) % w, view.y0 + y, s, s);
    }
  }

  // A drift lying on the road; a heavier pile is wider and taller.
  function pile(ctx, p, landed) {
    var w = 16 + p.weight * 9, h = 9 + p.weight * 6;
    var y = p.y - (landed ? 3 : 0);
    ctx.save();
    ctx.globalAlpha = landed ? 1 : 0.75;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#7fa3bd';
    ctx.lineWidth = 1.5;
    if (!landed) ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(p.x - w, y);
    ctx.bezierCurveTo(p.x - w * 0.6, y - h * 0.4, p.x - w * 0.5, y - h * 1.2, p.x - w * 0.05, y - h);
    ctx.bezierCurveTo(p.x + w * 0.4, y - h * 1.1, p.x + w * 0.5, y - h * 0.3, p.x + w, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(150,190,215,0.45)';
    ctx.beginPath();
    ctx.ellipse(p.x + w * 0.2, y - h * 0.25, w * 0.5, h * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Glaze on a road beam; red with arrows pointing back when it is too steep to climb.
  function ice(ctx, a, b, steep) {
    if (b.x < a.x) { var swap = a; a = b; b = swap; }
    var dx = b.x - a.x, dy = b.y - a.y;
    ctx.save();
    ctx.translate(a.x, a.y);
    ctx.rotate(Math.atan2(dy, dx));
    var len = Math.hypot(dx, dy);
    ctx.lineCap = 'round';
    ctx.lineWidth = 4;
    ctx.strokeStyle = steep ? '#d8392b' : '#c4f1ff';
    ctx.beginPath();
    ctx.moveTo(8, -4);
    ctx.lineTo(len - 8, -4);
    ctx.stroke();
    ctx.lineWidth = steep ? 3 : 1.5;
    ctx.strokeStyle = steep ? '#d8392b' : '#ffffff';
    ctx.beginPath();
    for (var x = 16; x < len - 10; x += 18) {
      if (steep) {
        ctx.moveTo(x + 6, -19);
        ctx.lineTo(x, -14);
        ctx.lineTo(x + 6, -9);
      } else {
        ctx.moveTo(x, -5);
        ctx.lineTo(x + 6, -5);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  root.Weather = { sock: sock, streaks: streaks, flakes: flakes, pile: pile, ice: ice };
})(window);
