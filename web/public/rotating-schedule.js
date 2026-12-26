/* The rotating schedule maker (rotating-schedule.html). The calendar file is made in the browser and sent nowhere. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const DAY = 864e5, MAX_DAYS = 800;
  // Dates are handled as UTC midnights, so a clock change can't move a school day.
  const parse = s => (/^\d{4}-\d\d-\d\d$/.test(s) ? Date.parse(s + 'T00:00:00Z') : NaN);
  const iso = t => new Date(t).toISOString().slice(0, 10);
  const show = (t, o) => new Date(t).toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
  const label = i => ($('style').value === 'letter' ? String.fromCharCode(65 + i) + ' Day' : 'Day ' + (i + 1));
  const now = new Date(), today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  let off = [{ from: '', to: '' }];

  /** Every school day with its place in the cycle. */
  function schedule() {
    const start = parse($('start').value), end = parse($('end').value), n = Number($('length').value);
    if (Number.isNaN(start) || Number.isNaN(end)) return { days: [], msg: 'Pick a start and an end date.' };
    if (end < start) return { days: [], msg: 'The end date is before the start date.' };
    if ((end - start) / DAY > MAX_DAYS) return { days: [], msg: 'That\'s more than two years. Pick a shorter time.' };
    const breaks = off.map(o => { const a = parse(o.from), b = parse(o.to); return [a, Number.isNaN(b) ? a : b]; }).filter(b => !Number.isNaN(b[0]));
    const days = [];
    let i = Number($('first').value);
    for (let t = start; t <= end; t += DAY) {
      const wd = new Date(t).getUTCDay();
      if (wd === 0 || wd === 6) continue;
      const isOff = breaks.some(b => t >= b[0] && t <= b[1]);
      if (!isOff) days.push({ t, i });
      if (!isOff || $('after').value === 'skip') i = (i + 1) % n;
    }
    const bad = breaks.some(b => b[1] < b[0]);
    return { days, msg: bad ? 'One of your days off ends before it starts.' : days.length ? days.length + ' school days. Here are the first ' + Math.min(10, days.length) + ':' : 'There are no school days between those dates.' };
  }

  function file(days) {
    const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, ''), d = t => iso(t).replace(/-/g, '');
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Inklein//Rotating schedule//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:School days',
      ...days.flatMap(x => ['BEGIN:VEVENT', 'UID:' + d(x.t) + '-school-day@inklein.app', 'DTSTAMP:' + stamp, 'DTSTART;VALUE=DATE:' + d(x.t),
        'DTEND;VALUE=DATE:' + d(x.t + DAY), 'SUMMARY:' + label(x.i), 'TRANSP:TRANSPARENT', 'END:VEVENT']), 'END:VCALENDAR', ''].join('\r\n');
  }

  function draw() {
    const { days, msg } = schedule();
    $('msg').textContent = msg; $('download').disabled = !days.length;
    $('preview').replaceChildren(...days.slice(0, 10).map(x => {
      const li = document.createElement('li'), b = document.createElement('b');
      b.textContent = label(x.i); li.append(b, show(x.t, { weekday: 'short', month: 'short', day: 'numeric' }));
      return li;
    }));
    const next = days.find(x => x.t >= today);
    $('today').textContent = next ? label(next.i) : '–';
    $('today-label').textContent = !next || next.t === today ? 'Today' : show(next.t, { weekday: 'long', month: 'long', day: 'numeric' });
  }
  function drawFirst() {
    const keep = Number($('first').value) || 0, n = Number($('length').value);
    $('first').replaceChildren(...Array.from({ length: n }, (_, i) => new Option(label(i), i)));
    $('first').value = String(keep < n ? keep : 0);
  }
  function drawOff() {
    $('off').replaceChildren(...off.map((o, i) => {
      const li = document.createElement('li');
      for (const [key, text] of [['from', 'First day off'], ['to', 'Last day off']]) {
        const l = document.createElement('label'), el = document.createElement('input');
        el.type = 'date'; el.value = o[key]; el.addEventListener('input', () => { o[key] = el.value; draw(); });
        l.append(text, el); li.append(l);
      }
      const x = document.createElement('button');
      x.type = 'button'; x.className = 'remove'; x.textContent = '×'; x.setAttribute('aria-label', 'Remove days off ' + (i + 1));
      x.addEventListener('click', () => { off.splice(i, 1); drawOff(); draw(); $('add-off').focus(); });
      li.append(x); return li;
    }));
  }

  $('length').append(...Array.from({ length: 9 }, (_, i) => new Option((i + 2) + ' days', i + 2)));
  $('length').value = '7';
  let monday = today; while (new Date(monday).getUTCDay() !== 1) monday += DAY;
  $('start').value = iso(monday);
  const y = new Date(monday).getUTCFullYear(), june = Date.UTC(y, 5, 15);
  $('end').value = iso(june > monday ? june : Date.UTC(y + 1, 5, 15));
  for (const id of ['start', 'end', 'first', 'after']) $(id).addEventListener('input', draw);
  for (const id of ['length', 'style']) $(id).addEventListener('input', () => { drawFirst(); draw(); });
  $('add-off').addEventListener('click', () => { off.push({ from: '', to: '' }); drawOff(); $('off').lastElementChild.querySelector('input').focus(); });
  $('download').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([file(schedule().days)], { type: 'text/calendar' })), a = document.createElement('a');
    a.href = url; a.download = 'school-days.ics'; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  });
  drawFirst(); drawOff(); draw();
})();
