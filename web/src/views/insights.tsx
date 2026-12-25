/** Insights: what would help most, how grades moved, and where the workload bunches up. Real grades only. */
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { now, tz } from '../data/store';
import { courseColor, courseGrades, courseShort, courseTimeline, type GradePoint, skillInfo, today, visibleCourses } from '../lib/derive';
import { dayLoad, daysLoad, rows, type Row } from '../lib/work';
import { Hero, Meter } from '../ui/bits';
import { addDays, dayLabel, localDate, mins, monthDay, pct, weekdayShort } from '../lib/format';
import { weekStart } from '@core/dates';
import { DEFAULT_SCALE, fmt } from '@core/grades';
import { gradeScale } from '../lib/gradescale';
import { pctText } from '@core/priority';
import { Icon } from '../ui/icons';
import { Empty, Panel, Seg } from '../ui/kit';
import { href } from '../ui/router';
import { openAssignment } from './assignment';
import { Spread } from './planning';
import { needLine } from './today';

export function Insights() {
  const courses = visibleCourses.value.filter(c => courseTimeline(c.id).length > 0);
  const [sel, setSel] = useState<string>('all');
  const [span, setSpan] = useState<'term' | '30'>('term');
  return (
    <div class="ins-page">
      <Hero page="insights" title="Insights" />
      <div class="page stagger ins">
      <section class="section ins-chart">
        <div class="section-head"><h2>Grades over time</h2><Seg label="Range" value={span} onChange={setSpan} options={[['term', 'All'], ['30', '30 days']]} /></div>
        {!courses.length ? <Empty title="No grades yet">Each class's grade shows up here after every graded assignment.</Empty> : <>
          <div class="filters" style={{ marginTop: 0, marginBottom: 12 }}>
            <button class="chip" aria-pressed={sel === 'all'} onClick={() => setSel('all')}>All classes</button>
            {courses.map(c => <button key={c.id} class="chip" aria-pressed={sel === c.id} style={{ '--c': courseColor(c.id) }} onClick={() => setSel(c.id)}><i />{courseShort(c)}</button>)}
          </div>
          <Chart key={sel + span} courseIds={sel === 'all' ? courses.map(c => c.id) : [sel]} since={span === '30' ? now.value - 30 * 864e5 : null} />
        </>}
      </section>
      <Helps />
      <Workload />
      </div>
    </div>
  );
}

/** Kinds of work that carry a grade even when the class doesn't say how much each one counts. */
const BIG: Record<string, number> = { test: .12, project: .1, essay: .1, quiz: .05 };
/** The upcoming work that moves grades the most in the next two weeks, heaviest first. */
function bigAhead(t: string): Row[] {
  const weight = (r: Row) => r.worth ?? (r.a.course_id && r.a.counts_for_grade ? BIG[r.a.kind ?? ''] ?? 0 : 0);
  return rows.value.filter(r => r.a.status !== 'done' && !r.missing && !r.overdue && r.due && r.due >= t && r.due <= addDays(t, 14) && weight(r) >= 0.05)
    .sort((x, y) => weight(y) - weight(x) || (x.dueMs ?? 0) - (y.dueMs ?? 0));
}

interface Help { key: string; score: number; icon: string; tone: string; title: string; sub: string; to: string; open?: string; worth?: number | null }
/** At most four things that would move a grade the most, from real numbers only: missing work first, then the upcoming
 *  work that counts most. The hints about cutoffs and weak categories only fill in when nothing big is coming up. */
function Helps() {
  const out: Help[] = [];
  const t = today.value;
  for (const c of visibleCourses.value) {
    const g = courseGrades.value.get(c.id); if (!g) continue;
    const r = g.result, name = courseShort(c), to = href(`/grades/${c.id}`);
    const miss = g.items.filter(i => i.state === 'missing');
    if (miss.length) {
      const drop = r.ifMissingCountsAsZero?.percent != null && r.percent != null ? r.percent - r.ifMissingCountsAsZero.percent : null;
      out.push({ key: 'm' + c.id, score: 100 + (drop ?? 0), icon: 'alert', tone: 'var(--bad)', to,
        title: `${name}: ${miss.length} missing`,
        sub: drop != null && drop > 0.05 ? `As zeros, your grade drops ${drop.toFixed(1)} points to ${pct(r.ifMissingCountsAsZero!.percent)}.` : miss.map(i => i.title).slice(0, 2).join(', ') });
    }
    if (r.percent != null && g.engine.scale.length) {
      const sc = [...g.engine.scale].sort((a, b) => b.min - a.min), i = sc.findIndex(x => r.percent! >= x.min);
      const above = i >= 0 ? r.percent - sc[i].min : null, to2 = i > 0 ? sc[i - 1].min - r.percent : null;
      if (above != null && above < 1) out.push({ key: 'e' + c.id, score: 60 + (1 - above) * 20, icon: 'down', tone: 'var(--warn)', to, title: above < 0.01 ? `${name}: right at the ${sc[i].letter} cutoff` : `${name}: ${above.toFixed(2)} above the ${sc[i].letter} cutoff`, sub: `One low score could drop it to ${sc[i + 1]?.letter ?? 'the next letter'}.` });
      else if (to2 != null && to2 < 1.5) out.push({ key: 'u' + c.id, score: 55 + (1.5 - to2) * 10, icon: 'up', tone: 'var(--good)', to, title: `${name}: ${to2.toFixed(2)} from ${sc[i - 1].letter}`, sub: 'A strong next grade gets you there.' });
    }
    if (r.method === 'weighted' || r.method === 'standards') {
      const cats = r.categories.filter(x => x.average != null && x.share && !x.isExtraCredit);
      const weak = cats.sort((x, y) => (y.share! * (100 - y.average!)) - (x.share! * (100 - x.average!)))[0];
      if (weak && weak.average! < 88 && cats.length > 1) out.push({ key: 'w' + c.id, score: weak.share! * (100 - weak.average!), icon: 'scale', tone: 'var(--ink-2)', to,
        title: `${name} ${weak.name.toLowerCase()}: ${pct(weak.average)}`,
        sub: `${Math.round(weak.share! * 100)}% of the grade. Every 5 points here adds ${(weak.share! * 5).toFixed(1)} to the class.` });
    }
  }
  const ahead = bigAhead(t);
  const missing = out.filter(h => h.icon === 'alert').sort((a, b) => b.score - a.score).slice(0, ahead.length ? 1 : 4);
  const big = ahead.slice(0, 4 - missing.length).map((x): Help => {
    const c = visibleCourses.value.find(k => k.id === x.a.course_id), sk = skillInfo(x.a);
    return { key: 'b' + x.a.id, score: 0, icon: 'flag', tone: courseColor(x.a.course_id), to: href('/'), open: x.a.id, worth: x.worth, title: x.a.title,
      sub: [`${c ? `${courseShort(c)}, due` : 'Due'} ${dayLabel(x.due!, t)}.`, sk?.standards.length ? `Scores ${sk.standards.join(' and ')}.` : needLine(x)].filter(Boolean).join(' ') };
  });
  const top = ahead.length ? [...missing, ...big] : out.sort((a, b) => b.score - a.score).slice(0, 4);
  if (!top.length) return null;
  return (
    <section class="section ins-help">
      <div class="section-head"><h2>What would help most</h2></div>
      <div class="helps">
        {top.map(h => (
          <a key={h.key} class="card help" href={h.to} onClick={h.open ? (e => { e.preventDefault(); openAssignment.value = h.open!; }) : undefined}>
            <span class="ii" style={{ color: h.tone }}><Icon name={h.icon} /></span>
            <span class="grow"><b>{h.title}</b><small>{h.sub}</small></span>
            {h.worth != null && <span class="stat"><b>{pctText(h.worth)}</b><small>of grade</small></span>}
            <Icon name="chevron" />
          </a>
        ))}
      </div>
    </section>
  );
}

/** How a grade's place on the chart was known, when it isn't the day it was given. */
const placed = (p: GradePoint) => (p.how === 'due' ? ', by due date' : p.how === 'added' ? ', on the day it was added' : '');

/** Grade over time. Dashed parts were worked out afterwards from dates, solid parts recorded as they happened. Lines hold their value until the next grade (a step), start at the class's first grade, and sit on the letter cutoffs. Drag anywhere to read a date. */
function Chart({ courseIds, since }: { courseIds: string[]; since: number | null }) {
  const svg = useRef<SVGSVGElement>(null), box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<number | null>(null);
  const [W, setW] = useState(800), [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => { setW(Math.max(280, Math.round(el.clientWidth))); setRoom(getComputedStyle(el).position === 'relative' ? Math.round(el.clientHeight) : 0); });
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const series = courseIds.map(id => {
    const full = courseTimeline(id).filter(p => p.percent != null);
    const before = since ? full.filter(p => +new Date(p.at) < since).pop() : undefined;
    const pts = full.filter(p => !since || +new Date(p.at) >= since);
    return { id, c: visibleCourses.value.find(x => x.id === id)!, pts, before, scale: courseGrades.value.get(id)?.engine.scale ?? DEFAULT_SCALE };
  }).filter(s => s.pts.length || s.before);
  if (!series.length) return <p class="small muted">No grades in this range.</p>;
  const all = series.flatMap(s => s.pts);
  const firstMs = Math.min(...all.map(p => +new Date(p.at)));
  const t0 = since ?? firstMs, t1 = Math.max(now.value, t0 + 864e5);
  const vals = [...all.map(p => p.percent!), ...series.flatMap(s => (s.before ? [s.before.percent!] : []))];
  const scale = series.length === 1 || series.every(s => JSON.stringify(s.scale) === JSON.stringify(series[0].scale)) ? series[0].scale : DEFAULT_SCALE;
  const small = W < 560, L = 52, R = 14, T = 12, B = 26;
  const base = room || (small ? 220 : 260);   // beside the workload the chart takes whatever height its card has
  const flat = gradeScale(vals, scale, T, base - B);
  // Very low and normal grades together need more height to keep the letters apart.
  const H = base + (flat.bend != null && !room ? 44 : 0);
  const { y, ticks, bend } = flat.bend != null ? gradeScale(vals, scale, T, H - B) : flat;
  const x = (ms: number) => L + ((ms - t0) / (t1 - t0)) * (W - L - R);
  // Every moment a grade changed, for snapping.
  const events = [...new Set(all.map(p => +new Date(p.at)))].sort((a, b) => a - b);
  const valueAt = (s: typeof series[number], ms: number) => { let v = s.before ?? null; for (const p of s.pts) { if (+new Date(p.at) <= ms) v = p; else break; } return v; };
  // Each line in runs: dashed up to when Inklein had the grades it stands on, solid from there.
  const runs = (s: typeof series[number]) => {
    const steps = [...(s.before ? [{ ms: t0, p: s.before }] : []), ...s.pts.map(p => ({ ms: +new Date(p.at), p }))];
    const out: { dashed: boolean; d: string }[] = [];
    let known = -Infinity, lastY = y(steps[0].p.percent!);
    const go = (dashed: boolean, from: number, to: number, rise: string) => {
      const run = out[out.length - 1];
      if (run?.dashed === dashed) run.d += `${rise} H${x(to)}`; else out.push({ dashed, d: `M${x(from)},${lastY}${rise} H${x(to)}` });
    };
    steps.forEach(({ ms, p }, i) => {
      if (p.until) known = Math.max(known, +new Date(p.until));
      const end = i + 1 < steps.length ? steps[i + 1].ms : t1, mid = Math.max(ms, Math.min(end, known)), ny = y(p.percent!);
      const rise = ny === lastY ? '' : ` V${ny}`;
      if (mid > ms) { go(true, ms, mid, rise); lastY = ny; if (end > mid) go(false, mid, end, ''); }
      else { go(false, ms, end, rise); lastY = ny; }
    });
    return out;
  };
  const lines = series.map(s => ({ s, runs: runs(s) })), dashed = lines.some(l => l.runs.some(r => r.dashed));
  const cur = at ?? events[events.length - 1] ?? t1;
  const pick = (clientX: number) => {
    const r = svg.current!.getBoundingClientRect(), vx = ((clientX - r.left) / r.width) * W;
    const ms = t0 + ((vx - L) / (W - L - R)) * (t1 - t0);
    let best = events[0] ?? ms; for (const e of events) if (Math.abs(x(e) - vx) < Math.abs(x(best) - vx)) best = e;
    setAt(Math.abs(x(best) - vx) < 24 ? best : Math.max(t0, Math.min(t1, ms)));
  };
  const step = (dir: number) => { const i = events.findIndex(e => e >= cur - 1); setAt(events[Math.max(0, Math.min(events.length - 1, (i < 0 ? events.length - 1 : i) + dir))]); };
  const curDay = localDate(cur, tz.value);
  const rowsAt = series.map(s => ({ s, p: valueAt(s, cur), hits: s.pts.filter(p => Math.abs(+new Date(p.at) - cur) < 1000) }));
  return (
    <div class="card pad gchart">
      <div ref={box} class="chart-box"><svg ref={svg} class="chart" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="slider" tabIndex={0} aria-label="Grade over time. Use arrow keys to move between grades." aria-valuetext={`${dayLabel(curDay, today.value)}: ${rowsAt.map(r => `${courseShort(r.s.c)} ${pct(r.p?.percent ?? null)}`).join(', ')}`}
        onPointerDown={e => { (e.currentTarget as Element).setPointerCapture(e.pointerId); pick(e.clientX); }}
        onPointerMove={e => { if (e.buttons || e.pointerType === 'mouse') pick(e.clientX); }}
        onKeyDown={e => { if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); } else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); } }}>
        {bend != null && <rect class="low" x={L} y={y(bend)} width={W - L - R} height={H - B - y(bend)} />}
        {ticks.map(k => <g key={k.v} class={'cut' + (k.major ? ' major' : '')}><line x1={L} x2={W - R} y1={k.y} y2={k.y} /><text x={L - 8} y={k.y + 4} text-anchor="end">{k.letter && <tspan class="cl">{k.letter}</tspan>} {fmt(k.v)}</text></g>)}
        <text class="axis" x={L} y={H - 6}>{monthDay(localDate(t0, tz.value))}</text>
        <text class="axis" x={W - R} y={H - 6} text-anchor="end">Today</text>
        {lines.map(({ s, runs }) => runs.map((r, i) => <path key={s.id + i} class={'line' + (r.dashed ? ' past' : '')} pathLength={r.dashed ? undefined : 1} stroke={courseColor(s.id)} d={r.d} />))}
        <line class="scrub" x1={x(cur)} x2={x(cur)} y1={T} y2={H - B} />
        {rowsAt.map(({ s, p }) => p && <circle key={s.id} class="pt" cx={x(cur)} cy={y(p.percent!)} r={5} fill={courseColor(s.id)} />)}
      </svg></div>
      {series.length > 1 && <div class="legend">{series.map(s => <span key={s.id}><span class="dot" style={{ '--c': courseColor(s.id) }} />{courseShort(s.c)}</span>)}</div>}
      {dashed && <p class="chart-key"><svg width="26" height="4" aria-hidden="true"><line x1="0" x2="26" y1="2" y2="2" /></svg>Worked out later from dates</p>}
      <div class="readout" style={room ? { minHeight: 58 + Math.ceil(series.length / Math.max(1, Math.floor((W + 28) / 248))) * 40 } : undefined}>
        <b>{dayLabel(curDay, today.value, { long: true })}</b>
        {rowsAt.filter(r => r.p).sort((a, b) => b.hits.length - a.hits.length).map(({ s, p, hits }) => (
          <div key={s.id} class={'ro' + (hits.length ? ' hit' : '')}>
            <span class="dot" style={{ '--c': courseColor(s.id) }} />
            <span class="grow">{courseShort(s.c)}{hits.map(h => <small key={h.itemId}>{h.title}{h.change != null && Math.abs(h.change) >= 0.05 && <> ({h.change >= 0 ? '+' : ''}{h.change.toFixed(1)})</>}{placed(h)}</small>)}</span>
            <b class="num">{p!.letter ?? ''} {pct(p!.percent)}</b>
          </div>
        ))}
      </div>
    </div>
  );
}

function Workload() {
  const t = today.value, start = weekStart(t);
  const open = rows.value.filter(r => r.a.status !== 'done');
  const weeks = [0, 1, 2].map(w => {
    const s = addDays(start, w * 7), days = Array.from({ length: 7 }, (_, i) => addDays(s, i)).filter(d => d >= t);
    const list = open.filter(r => r.day && days.includes(r.day));
    return { s, list, l: daysLoad(list, days.length ? days : [s]), big: list.filter(r => r.a.kind === 'test' || r.a.kind === 'project' || r.a.importance === 'critical').length };
  });
  const days = Array.from({ length: 14 }, (_, i) => addDays(t, i)).map(d => { const list = open.filter(r => r.day === d); return { d, list, l: dayLoad(list, d) }; });
  const busiest = [...days].sort((a, b) => b.l.minutes - a.l.minutes)[0];
  const maxM = Math.max(60, ...days.map(d => Math.max(d.l.minutes, d.l.budget)));
  const [balance, setBalance] = useState<'this' | 'next' | null>(null);
  const from = (s: string) => Array.from({ length: 7 }, (_, i) => addDays(s, i)).filter(d => d >= t);
  const thisDays = from(start), canThis = thisDays.length > 1;   // on the week's last day there's nowhere left to move things
  return (
    <section class="section ins-work">
      <div class="section-head"><h2>Workload</h2><a class="link plain" href={href('/')}>Open your list</a><button class="spread-btn" onClick={() => setBalance(canThis ? 'this' : 'next')}><Icon name="spread" />Balance my week</button></div>
      {balance && <Panel title="Balance my week" sub="Moves which day you'll work on things. Deadlines stay put." onClose={() => setBalance(null)}>
        <div class="stack" style={{ gap: 14 }}>
          {canThis && <Seg label="Week" value={balance} onChange={setBalance} options={[['this', 'This week'], ['next', 'Next week']]} />}
          <Spread key={balance} days={balance === 'this' ? thisDays : from(addDays(start, 7))} />
        </div>
      </Panel>}
      <div class="impact" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}>
        {weeks.map((w, i) => (
          <div key={w.s} style={{ display: 'grid', gap: 6, padding: 16, alignContent: 'start' }}>
            <span class="label">{i === 0 ? 'Rest of this week' : i === 1 ? 'Next week' : `Week of ${monthDay(w.s)}`}</span>
            <b>{w.l.label}</b>
            <span class="row small muted" style={{ gap: 8 }}><Meter level={w.l.level} large />{w.list.length ? <>{w.list.length} to do, about {mins(w.l.minutes)}{w.big ? `, ${w.big} big` : ''}</> : 'Nothing planned yet'}</span>
          </div>
        ))}
      </div>
      <div class="card pad ins-days" style={{ marginTop: 12 }}>
        <div class="label" style={{ marginBottom: 10 }}>Next two weeks</div>
        <div style={{ position: 'relative', display: 'grid', gridTemplateColumns: 'repeat(14, 1fr)', gap: 4, alignItems: 'end', height: 110 }}>
          {days.map((x, i) => <div key={x.d} title={`${dayLabel(x.d, t)}: ${x.l.label}, ${mins(x.l.minutes)}`} style={{ height: `${Math.max(3, (x.l.minutes / maxM) * 100)}%`, borderRadius: 'min(4px, var(--radius))', background: x.l.level === 4 ? 'var(--bad)' : x.l.level === 3 ? 'var(--warn)' : 'var(--ink-2)', opacity: x.l.minutes ? 1 : .25, transformOrigin: 'bottom', animation: `grow .6s ${i * 30}ms var(--spring) both` }} />)}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(14, 1fr)', gap: 4, marginTop: 4 }}>{days.map(x => <span key={x.d} class="xs faint" style={{ textAlign: 'center', fontWeight: x.d === t ? 800 : 500, color: x.d === t ? 'var(--ink)' : undefined }}>{weekdayShort(x.d)[0]}</span>)}</div>
        {busiest.l.minutes > 0 && <p class="small" style={{ marginTop: 12 }}><b>{dayLabel(busiest.d, t, { long: true })}</b> is the fullest day ({busiest.l.label.toLowerCase()}, {mins(busiest.l.minutes)}): {busiest.list.map(r => r.a.title).slice(0, 3).join(', ')}{busiest.list.length > 3 ? ` and ${busiest.list.length - 3} more` : ''}.</p>}
      </div>
    </section>
  );
}
