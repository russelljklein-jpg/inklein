/* "How much will a 0 affect my grade?" (zero-grade-calculator.html). Nothing typed here is kept or sent. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const num = id => { const v = $(id).value.trim(), n = Number(v); return v === '' || !Number.isFinite(n) || n < 0 ? null : n; };
  const round = n => Math.round((n + 1e-9) * 100) / 100;
  const mode = () => document.querySelector('[name=mode]:checked').value;

  /** The grade now, and a function that gives the grade after one more score (0 to 100). Null until the boxes are filled. */
  function setup() {
    if (mode() === 'points') {
      const e = num('earned'), p = num('possible'), w = num('worth');
      if (e == null || !p || !w) return null;
      return { now: e / p * 100, after: s => (e + s / 100 * w) / (p + w) * 100 };
    }
    const now = num('now'), w = num('weight'), n = num('count'), avg = num('average');
    if (now == null || w == null || w > 100 || n == null || (n > 0 && avg == null)) return null;
    // An empty category wasn't counted yet, so its first grade takes its weight from the rest.
    if (n === 0) return { now, after: s => now * (1 - w / 100) + s * w / 100 };
    return { now, after: s => now + ((avg * n + s) / (n + 1) - avg) * w / 100 };
  }
  function change(from, to) {
    const d = round(round(to) - round(from));
    return d === 0 ? 'No change' : (d > 0 ? 'Up ' : 'Down ') + Math.abs(d);
  }
  function draw() {
    const m = mode(), g = setup();
    $('weighted').hidden = m !== 'weighted'; $('points').hidden = m !== 'points';
    $('table').hidden = !g;
    $('msg').textContent = g ? '' : m === 'weighted' && num('weight') > 100 ? 'The weight can\'t be more than 100%.' : 'Fill in the boxes to see what a 0 would do.';
    $('result').textContent = g ? round(g.after(0)) + '%' : '–';
    $('drop').textContent = g ? 'With a 0, from ' + round(g.now) + '%' : 'Your grade with a 0';
    $('table').tBodies[0].replaceChildren(...(g ? [0, 50, 70, 85, 100] : []).map(s => {
      const tr = document.createElement('tr');
      for (const t of [s + '%', round(g.after(s)) + '%', change(g.now, g.after(s))]) { const td = document.createElement('td'); td.textContent = t; tr.append(td); }
      return tr;
    }));
  }
  document.querySelector('.card').addEventListener('input', draw);
  draw();
})();
