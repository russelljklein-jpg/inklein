/** Grades over time: a stepped line for each class. Drag across it to read any day and see which work changed a grade. */
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { now, tz } from '../data/store';
import { courseColor, courseGrades, courseShort, courseTimeline, type GradePoint, today, visibleCourses } from '../lib/derive';
import { dayLabel, localDate, monthDay, pct } from '../lib/format';
import { DEFAULT_SCALE, fmt } from '@core/grades';
import { gradeScale } from '../lib/gradescale';

const ms = (p: GradePoint) => +new Date(p.at);

function seriesOf(id: string, since: number | null) {
  const all = courseTimeline(id).filter(p => p.percent != null), loose = all.filter(p => p.how === 'undated');
  // Scores with no date all sit in one place, so they're one point.
  const full = loose.length > 1 ? all.filter(p => p.how !== 'undated' || p === loose[loose.length - 1]).map(p => (p.how === 'undated' ? { ...p, itemId: 'undated', title: `${loose.length} scores with no date`, change: null } : p)) : all;
  const before = since ? full.filter(p => ms(p) < since).pop() : undefined;
  return { id, c: visibleCourses.value.find(x => x.id === id)!, pts: full.filter(p => !since || ms(p) >= since), before, scale: courseGrades.value.get(id)?.engine.scale ?? DEFAULT_SCALE };
}
type Series = ReturnType<typeof seriesOf>;

/** How a grade's place on the chart was known, when it isn't the day it was given. */
const placed = (p: GradePoint) => (p.how === 'due' ? ', by due date' : p.how === 'added' ? ', on the day it was added' : p.how === 'undated' && p.itemId !== 'undated' ? ', no date' : '');

export function GradesOverTime({ ids, since }: { ids: string[]; since: number | null }) {
  const [sel, setSel] = useState('all');
  const list = ids.map(id => seriesOf(id, since)).filter(s => s.pts.length || s.before);
  if (!list.length) return <p class="small muted">No grades in this range.</p>;
  const one = list.find(s => s.id === sel);
  return (
    <>
      {list.length > 1 && <div class="filters" style={{ marginTop: 0, marginBottom: 12 }}>
        <button class="chip" aria-pressed={!one} onClick={() => setSel('all')}>All classes</button>
        {list.map(s => <button key={s.id} class="chip" aria-pressed={s === one} style={{ '--c': courseColor(s.id) }} onClick={() => setSel(s.id)}><i />{courseShort(s.c)}</button>)}
      </div>}
      <Chart key={(one?.id ?? 'all') + since} series={one ? [one] : list} since={since} />
    </>
  );
}

/** Dashed parts were worked out afterwards from dates, solid parts recorded as they happened. Lines hold their value until the next grade (a step) and sit on the letter cutoffs. */
function Chart({ series, since }: { series: Series[]; since: number | null }) {
  const svg = useRef<SVGSVGElement>(null), box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<number | null>(null);
  // room: the height the page gives the chart; 0 when the chart sets its own.
  const [{ W, room }, setSize] = useState({ W: 800, room: 0 });
  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setSize({ W: Math.max(280, Math.round(el.clientWidth)), room: getComputedStyle(svg.current!).position === 'absolute' ? el.clientHeight : 0 }));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const all = series.flatMap(s => s.pts);
  const t0 = since ?? Math.min(...all.map(ms)), t1 = Math.max(now.value, t0 + 864e5);
  const vals = [...all.map(p => p.percent!), ...series.flatMap(s => (s.before ? [s.before.percent!] : []))];
  const scale = series.every(s => JSON.stringify(s.scale) === JSON.stringify(series[0].scale)) ? series[0].scale : DEFAULT_SCALE;
  const L = 52, R = 14, T = 12, B = 26, H0 = W < 560 ? 220 : 260;
  const flat = gradeScale(vals, scale, T, H0 - B);
  // Very low and normal grades together need more height to keep the letters apart.
  const own = H0 + (flat.bend != null ? 44 : 0), H = Math.max(own, room);
  const { y, ticks, bend } = H !== H0 ? gradeScale(vals, scale, T, H - B) : flat;
  const x = (m: number) => L + ((m - t0) / (t1 - t0)) * (W - L - R);
  // Every moment a grade changed, for snapping.
  const events = [...new Set(all.map(ms))].sort((a, b) => a - b);
  const valueAt = (s: Series, m: number) => s.pts.filter(p => ms(p) <= m).pop() ?? s.before ?? null;
  // Each line in runs: dashed up to when Inklein had the grades it stands on, solid from there.
  const runs = (s: Series) => {
    const steps = [...(s.before ? [{ m: t0, p: s.before }] : []), ...s.pts.map(p => ({ m: ms(p), p }))];
    const out: { dashed: boolean; d: string }[] = [];
    let known = -Infinity, lastY = y(steps[0].p.percent!);
    const go = (dashed: boolean, from: number, to: number, rise: string) => {
      const run = out[out.length - 1];
      if (run?.dashed === dashed) run.d += `${rise} H${x(to)}`; else out.push({ dashed, d: `M${x(from)},${lastY}${rise} H${x(to)}` });
    };
    steps.forEach(({ m, p }, i) => {
      if (p.until) known = Math.max(known, +new Date(p.until));
      const end = i + 1 < steps.length ? steps[i + 1].m : t1, mid = Math.max(m, Math.min(end, known)), ny = y(p.percent!);
      const rise = ny === lastY ? '' : ` V${ny}`;
      if (mid > m) { go(true, m, mid, rise); lastY = ny; if (end > mid) go(false, mid, end, ''); }
      else { go(false, m, end, rise); lastY = ny; }
    });
    return out;
  };
  const lines = series.map(s => ({ s, runs: runs(s) })), dashed = lines.some(l => l.runs.some(r => r.dashed));
  // Every class starts at the left edge: dotted until its first grade.
  const wait = (s: Series) => !s.before && x(ms(s.pts[0])) > L + 1;
  const cur = at ?? events[events.length - 1] ?? t1;
  const pick = (clientX: number) => {
    const r = svg.current!.getBoundingClientRect(), vx = ((clientX - r.left) / r.width) * W;
    const m = t0 + ((vx - L) / (W - L - R)) * (t1 - t0);
    let best = events[0] ?? m; for (const e of events) if (Math.abs(x(e) - vx) < Math.abs(x(best) - vx)) best = e;
    setAt(Math.abs(x(best) - vx) < 24 ? best : Math.max(t0, Math.min(t1, m)));
  };
  const step = (dir: number) => { const next = dir < 0 ? events.filter(e => e < cur - 1).pop() : events.find(e => e > cur + 1); if (next != null) setAt(next); };
  const curDay = localDate(cur, tz.value);
  const rowsAt = series.map(s => ({ s, p: valueAt(s, cur), hits: s.pts.filter(p => Math.abs(ms(p) - cur) < 1000) }));
  return (
    <div class="card pad gchart">
      <div ref={box} class="chart-box" style={{ '--own': own + 'px' }}><svg ref={svg} class="chart" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="slider" tabIndex={0} aria-label="Grade over time. Use arrow keys to move between grades." aria-valuetext={`${dayLabel(curDay, today.value)}: ${rowsAt.map(r => `${courseShort(r.s.c)} ${pct(r.p?.percent ?? null)}${r.hits.map(h => `, ${h.title}`).join('')}`).join(', ')}`}
        onPointerDown={e => { (e.currentTarget as Element).setPointerCapture(e.pointerId); pick(e.clientX); }}
        onPointerMove={e => { if (e.buttons || e.pointerType === 'mouse') pick(e.clientX); }}
        onKeyDown={e => { if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); } else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); } }}>
        {bend != null && <rect class="low" x={L} y={y(bend)} width={W - L - R} height={H - B - y(bend)} />}
        {ticks.map(k => <g key={k.v} class={'cut' + (k.major ? ' major' : '')}><line x1={L} x2={W - R} y1={k.y} y2={k.y} /><text x={L - 8} y={k.y + 4} text-anchor="end">{k.letter && <tspan class="cl">{k.letter}</tspan>} {fmt(k.v)}</text></g>)}
        <text class="axis" x={L} y={H - 6}>{monthDay(localDate(t0, tz.value))}</text>
        <text class="axis" x={W - R} y={H - 6} text-anchor="end">Today</text>
        {series.filter(wait).map(s => <line key={s.id} class="wait" stroke={courseColor(s.id)} x1={L} x2={x(ms(s.pts[0]))} y1={y(s.pts[0].percent!)} y2={y(s.pts[0].percent!)} />)}
        {lines.map(({ s, runs }) => runs.map((r, i) => <path key={s.id + i} class={'line' + (r.dashed ? ' past' : '')} pathLength={r.dashed ? undefined : 1} stroke={courseColor(s.id)} d={r.d} />))}
        <line class="scrub" x1={x(cur)} x2={x(cur)} y1={T} y2={H - B} />
        {rowsAt.map(({ s, p, hits }) => p && <circle key={s.id} class="pt" cx={x(cur)} cy={y(p.percent!)} r={hits.length ? 7 : 4} fill={courseColor(s.id)} />)}
      </svg></div>
      {(dashed || series.some(wait)) && <p class="chart-key">
        {dashed && <span><svg width="26" height="4" aria-hidden="true"><line class="past" x1="0" x2="26" y1="2" y2="2" /></svg>Worked out later from dates</span>}
        {series.some(wait) && <span><svg width="26" height="4" aria-hidden="true"><line class="wait" x1="1" x2="26" y1="2" y2="2" stroke="currentColor" /></svg>No grades yet</span>}
      </p>}
      <div class="readout" style={{ minHeight: 76 + series.length * 29 }}>
        <b>{dayLabel(curDay, today.value, { long: true })}</b>
        {rowsAt.filter(r => r.p).sort((a, b) => b.hits.length - a.hits.length).map(({ s, p, hits }) => (
          <div key={s.id} class={'ro' + (hits.length ? ' hit' : '')}>
            <span class="dot" style={{ '--c': courseColor(s.id) }} />
            <span class="grow">{courseShort(s.c)}{hits.map(h => <small key={h.itemId}>{h.title}{h.change != null && Math.abs(h.change) >= 0.05 && <> <b class={h.change > 0 ? 'up' : 'down'}>{h.change > 0 ? '+' : '−'}{Math.abs(h.change).toFixed(1)}</b></>}{placed(h)}</small>)}</span>
            <b class="num">{p!.letter ?? ''} {pct(p!.percent)}</b>
          </div>
        ))}
      </div>
    </div>
  );
}
