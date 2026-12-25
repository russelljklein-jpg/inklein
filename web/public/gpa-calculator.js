/* The free GPA calculator (gpa-calculator.html). A plain page with no sign-in: what is typed stays in this browser. */
(function () {
  'use strict';
  const POINTS = { 'A+': 4, A: 4, 'A-': 3.67, 'B+': 3.33, B: 3, 'B-': 2.67, 'C+': 2.33, C: 2, 'C-': 1.67, 'D+': 1.33, D: 1, 'D-': 0.67, F: 0 }; // same as the app's default (web/src/lib/gpapoints.ts)
  const LEVELS = { Regular: 0, Honors: 0.5, 'AP / IB': 1 };
  const KEY = 'inklein.gpa-calculator', MAX = 40;
  const list = document.getElementById('classes');
  const blank = () => ({ name: '', grade: '', level: 'Regular', credits: '1' });
  let rows = load();

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY));
      if (Array.isArray(saved) && saved.length) return saved.slice(0, MAX).map(r => ({
        name: String((r && r.name) || '').slice(0, 60),
        grade: r && Object.hasOwn(POINTS, r.grade) ? r.grade : '',
        level: r && Object.hasOwn(LEVELS, r.level) ? r.level : 'Regular',
        credits: String((r && r.credits) ?? '1').slice(0, 6),
      }));
    } catch (e) { /* nothing saved, or storage is off */ }
    return [blank(), blank(), blank(), blank(), blank()];
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(rows)); } catch (e) { /* storage is off */ } }

  function total() {
    let credits = 0, plain = 0, extra = 0;
    for (const r of rows) {
      const c = Number(r.credits);
      if (!r.grade || !(c > 0)) continue;
      const p = POINTS[r.grade];
      credits += c; plain += p * c; extra += (p > 0 ? p + LEVELS[r.level] : 0) * c;
    }
    const show = n => credits ? (Math.round((n / credits + 1e-9) * 100) / 100).toFixed(2) : '–';
    document.getElementById('unweighted').textContent = show(plain);
    document.getElementById('weighted').textContent = show(extra);
  }

  function field(tag, label, row, key, options) {
    const el = document.createElement(tag);
    el.className = key; el.setAttribute('aria-label', label);
    if (options) for (const [value, text] of options) el.append(new Option(text, value));
    el.value = row[key];
    el.addEventListener('input', () => { row[key] = el.value; save(); total(); });
    return el;
  }
  function draw() {
    list.replaceChildren(...rows.map((r, i) => {
      const li = document.createElement('li'), n = 'Class ' + (i + 1);
      const name = field('input', n + ' name', r, 'name'); name.placeholder = n; name.maxLength = 60; name.autocomplete = 'off';
      const credits = field('input', n + ' credits', r, 'credits'); credits.type = 'number'; credits.min = '0'; credits.step = '0.25'; credits.inputMode = 'decimal';
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'remove'; remove.textContent = '×'; remove.setAttribute('aria-label', 'Remove ' + n.toLowerCase());
      remove.addEventListener('click', () => { rows.splice(i, 1); if (!rows.length) rows.push(blank()); update(); document.getElementById('add').focus(); });
      li.append(name, field('select', n + ' grade', r, 'grade', [['', 'Grade'], ...Object.keys(POINTS).map(g => [g, g])]),
        field('select', n + ' level', r, 'level', Object.keys(LEVELS).map(l => [l, l])), credits, remove);
      return li;
    }));
    document.getElementById('add').disabled = rows.length >= MAX;
  }
  function update() { save(); draw(); total(); }

  document.getElementById('add').addEventListener('click', () => { rows.push(blank()); update(); list.lastElementChild.querySelector('input').focus(); });
  document.getElementById('clear').addEventListener('click', () => {
    rows = [blank(), blank(), blank(), blank(), blank()]; draw(); total();
    try { localStorage.removeItem(KEY); } catch (e) { /* storage is off */ }
  });
  draw(); total();
})();
