/* The Google Classroom grade calculator (grade-calculator.html). No sign-in: what is typed stays in this browser. */
(function () {
  'use strict';
  const KEY = 'inklein.grade-calculator', MAX = 60;
  const $ = id => document.getElementById(id);
  const list = $('classes');
  const MODES = {
    weighted: { row: 'Category', a: 'Grade %', b: 'Weight %', start: ['Tests', 'Quizzes', 'Homework'] },
    points: { row: 'Assignment', a: 'Points earned', b: 'Points possible', start: ['', '', ''] },
  };
  const fresh = m => MODES[m].start.map(name => ({ name, a: '', b: '' }));
  const empty = () => ({ mode: 'weighted', target: '', worth: '', weighted: fresh('weighted'), points: fresh('points') });
  let data = load();

  function load() {
    const d = empty(), text = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (!s) return d;
      if (s.mode === 'points') d.mode = 'points';
      d.target = text(s.target, 8); d.worth = text(s.worth, 8);
      for (const m of ['weighted', 'points']) if (Array.isArray(s[m]) && s[m].length)
        d[m] = s[m].slice(0, MAX).map(r => ({ name: text(r && r.name, 60), a: text(r && r.a, 8), b: text(r && r.b, 8) }));
    } catch (e) { /* nothing saved, or storage is off */ }
    return d;
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* storage is off */ } }

  const num = v => (String(v).trim() === '' || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v));
  const pct = n => String(Math.round((n + 1e-9) * 100) / 100) + '%';

  /** The overall grade, the way Classroom works it out: a category with no grade yet leaves its weight to the others. */
  function overall() {
    let top = 0, bottom = 0, weights = 0;
    for (const r of data[data.mode]) {
      const a = num(r.a), b = num(r.b);
      if (b != null) weights += b;
      if (a == null || b == null) continue;
      if (data.mode === 'weighted') { top += a * b; bottom += b; } else { top += a * 100; bottom += b; }
    }
    return { grade: bottom > 0 ? top / bottom : null, weights };
  }
  function total() {
    const { grade, weights } = overall();
    $('grade').textContent = grade == null ? '–' : pct(grade);
    $('note').textContent = data.mode === 'weighted' && grade != null && Math.abs(weights - 100) > 0.01
      ? 'Your weights add up to ' + pct(weights) + ', not 100%. The grade is scaled to fit.' : '';
    const target = num(data.target), worth = num(data.worth), out = $('need');
    if (grade == null || target == null || worth == null) { out.textContent = 'Add your grades above, then fill in both boxes.'; return; }
    if (worth <= 0 || worth > 100) { out.textContent = 'The final has to be worth between 1% and 100%.'; return; }
    const need = (target - grade * (1 - worth / 100)) / (worth / 100);
    out.textContent = need <= 0 ? 'You\'ll finish with at least ' + pct(target) + ' whatever you get on the final.'
      : need > 100 ? 'You\'d need ' + pct(need) + ' on the final, so you\'d need extra credit to reach ' + pct(target) + '.'
      : 'You need ' + pct(need) + ' on the final to finish with ' + pct(target) + '.';
  }

  function number(label, title, row, key) {
    const wrap = document.createElement('label'), text = document.createElement('span'), el = document.createElement('input');
    wrap.className = 'cell'; text.textContent = title;
    el.type = 'number'; el.min = '0'; el.step = 'any'; el.inputMode = 'decimal'; el.value = row[key]; el.setAttribute('aria-label', label + ' ' + title.toLowerCase());
    el.addEventListener('input', () => { row[key] = el.value; save(); total(); });
    wrap.append(text, el);
    return wrap;
  }
  function draw() {
    const m = MODES[data.mode], rows = data[data.mode];
    for (const r of document.querySelectorAll('[name=mode]')) r.checked = r.value === data.mode;
    $('col-name').textContent = m.row; $('col-a').textContent = m.a; $('col-b').textContent = m.b;
    $('target').value = data.target; $('worth').value = data.worth;
    list.replaceChildren(...rows.map((r, i) => {
      const li = document.createElement('li'), n = m.row + ' ' + (i + 1);
      const name = document.createElement('input');
      name.className = 'name'; name.value = r.name; name.placeholder = n; name.maxLength = 60; name.autocomplete = 'off'; name.setAttribute('aria-label', n + ' name');
      name.addEventListener('input', () => { r.name = name.value; save(); });
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'remove'; remove.textContent = '×'; remove.setAttribute('aria-label', 'Remove ' + n.toLowerCase());
      remove.addEventListener('click', () => { rows.splice(i, 1); if (!rows.length) rows.push({ name: '', a: '', b: '' }); update(); $('add').focus(); });
      li.append(name, number(n, m.a, r, 'a'), number(n, m.b, r, 'b'), remove);
      return li;
    }));
    $('add').disabled = rows.length >= MAX;
  }
  function update() { save(); draw(); total(); }

  for (const r of document.querySelectorAll('[name=mode]')) r.addEventListener('change', () => { data.mode = r.value; update(); });
  for (const key of ['target', 'worth']) $(key).addEventListener('input', e => { data[key] = e.target.value; save(); total(); });
  $('add').addEventListener('click', () => { data[data.mode].push({ name: '', a: '', b: '' }); update(); list.lastElementChild.querySelector('input').focus(); });
  $('clear').addEventListener('click', () => { const mode = data.mode; data = empty(); data.mode = mode; draw(); total(); try { localStorage.removeItem(KEY); } catch (e) { /* storage is off */ } });
  draw(); total();
})();
