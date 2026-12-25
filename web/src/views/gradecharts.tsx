/** Grades over time: every class's trend at a glance, or one class with each assignment that moved it. */
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { grades, now, skillScores, tz } from '../data/store';
import { courseColor, courseGrades, courseShort, courseTimeline, type GradePoint, today, visibleCourses } from '../lib/derive';
import { dayLabel, localDate, monthDay, pct } from '../lib/format';
import { DEFAULT_SCALE } from '@core/grades';
import { levelOf, SKILL_SYSTEMS } from '@core/skills';
import { Icon } from '../ui/icons';

const ms = (p: GradePoint) => +new Date(p.at);

function seriesOf(id: string, since: number | null) {
  const full = courseTimeline(id).filter(p => p.percent != null);
  const before = since ? full.filter(p => ms(p) < since).pop() : undefined;
  const pts = full.filter(p => !since || ms(p) >= since);
  const first = before ?? pts[0], last = pts[pts.length - 1] ?? before;
  // Grades are worked out from dates up to the moment Inklein had everything they stand on.
  let known = -Infinity;
  const past = new Set(pts.filter(p => { if (p.until) known = Math.max(known, +new Date(p.until)); return ms(p) < known; }));
  return { id, c: visibleCourses.value.find(x => x.id === id)!, pts, before, last, past, known: Math.min(known, now.value), move: first && last ? last.percent! - first.percent! : 0, scale: courseGrades.value.get(id)?.engine.scale ?? DEFAULT_SCALE };
}
type Series = ReturnType<typeof seriesOf>;

/** What the student got on the work itself, as a percent. */
function scoreOf(p: GradePoint, courseId: string): number | null {
  const g = grades.value.find(x => x.assignment_id === p.itemId);
  const key = courseGrades.value.get(courseId)?.policy?.skill_system;
  if (key) {
    const sys = SKILL_SYSTEMS[key], own = skillScores.value.filter(x => x.assignment_id === p.itemId || x.id === p.itemId).map(x => levelOf(sys, x.level)?.pct).filter((x): x is number => x != null);
    if (own.length) return own.reduce((a, b) => a + b, 0) / own.length;
  }
  return g?.points_earned != null && Number(g.points_possible) > 0 ? (Number(g.points_earned) / Number(g.points_possible)) * 100 : null;
}

/** A curve through every point that never rises above or dips below the grades it joins. */
export function smooth(p: [number, number][]) {
  if (p.length < 2) return p.length ? `M${p[0]}` : '';
  const n = p.length, d = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0] || 1));
  const m = p.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])));
  let out = `M${p[0]}`;
  for (let i = 0; i < n - 1; i++) { const h = (p[i + 1][0] - p[i][0]) / 3; out += `C${p[i][0] + h},${p[i][1] + m[i] * h} ${p[i + 1][0] - h},${p[i + 1][1] - m[i + 1] * h} ${p[i + 1]}`; }
  return out;
}

function Move({ v }: { v: number }) {
  const flat = Math.abs(v) < 0.05;
  return <span class={'gc-move ' + (flat ? '' : v > 0 ? 'up' : 'down')}>{flat ? 'No change' : `${v > 0 ? '▲' : '▼'} ${Math.abs(v).toFixed(1)}`}</span>;
}

const rangeStart = (list: Series[], since: number | null) => since ?? Math.min(...list.flatMap(s => s.pts.map(ms)), now.value - 864e5);
/** The curve's points on screen. Grades on the same day share a spot: the curve goes through the last one. */
function curve(s: Series, t0: number, t1: number, x: (m: number) => number, y: (v: number) => number) {
  const at = new Map<number, number>();
  if (s.before) at.set(x(t0), y(s.before.percent!));
  for (const p of s.pts) at.set(x(ms(p)), y(p.percent!));
  at.set(x(t1), y(s.last.percent!));
  return [...at] as [number, number][];
}
function useWidth(first: number) {
  const box = useRef<HTMLDivElement>(null), [W, setW] = useState(first);
  useLayoutEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => setW(Math.max(80, Math.round(el.clientWidth)))); ro.observe(el); return () => ro.disconnect(); }, []);
  return { box, W };
}
const Fade = ({ id }: { id: string }) => <linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--c)" stop-opacity=".38" /><stop offset="1" stop-color="var(--c)" stop-opacity="0" /></linearGradient>;

export function GradesOverTime({ ids, since }: { ids: string[]; since: number | null }) {
  const list = ids.map(id => seriesOf(id, since)).filter(s => s.last).sort((a, b) => b.last.percent! - a.last.percent!);
  const [on, setOn] = useState<string | null>(null);
  if (!list.length) return <p class="small muted">No grades in this range.</p>;
  const s = list.find(x => x.id === on);
  if (!s) return <Trends list={list} since={since} open={setOn} />;
  return (
    <div class="card pad gchart gc" style={{ '--c': courseColor(s.id) }}>
      <OneClass key={s.id} s={s} since={since} />
      <div class="gc-names">
        <button class="gc-name" onClick={() => setOn(null)}><Icon name="insights" /><span class="grow">All classes</span></button>
        {list.map(x => <button key={x.id} class={'gc-name' + (x === s ? ' on' : '')} aria-pressed={x === s} style={{ '--c': courseColor(x.id) }} onClick={() => setOn(x.id)}><span class="dot" /><span class="grow">{courseShort(x.c)}</span><b>{x.last.letter}</b></button>)}
      </div>
    </div>
  );
}

/** Less than this is a grade holding steady, not going anywhere. */
const STEADY = 0.5;
const way = (s: Series) => (s.move >= STEADY ? 'up' : s.move <= -STEADY ? 'down' : 'flat');

/** Every class in one list: where its grade is and which way it's going. */
function Trends({ list, since, open }: { list: Series[]; since: number | null; open: (id: string) => void }) {
  const n = (w: string) => list.filter(s => way(s) === w).length;
  const sum = ([['up', 'rising'], ['flat', 'steady'], ['down', 'falling']] as const).filter(([w]) => n(w));
  return (
    <div class="card pad gchart">
      <div class="gc-sum">{sum.map(([w, word]) => <span key={w} class={'gc-move ' + w}><b>{n(w)}</b> {word}</span>)}<span class="grow" /><small style={{ whiteSpace: 'nowrap' }}>{since ? 'Last 30 days' : 'Since your first grade'}</small></div>
      <div class="gc-rows">{list.map(s => <Trend key={s.id} s={s} since={since} open={() => open(s.id)} />)}</div>
    </div>
  );
}
function Trend({ s, since, open }: { s: Series; since: number | null; open: () => void }) {
  // Each line fills its row from the class's own first grade, so a new class is as easy to read as an old one.
  const t0 = s.before ? since! : ms(s.pts[0]), t1 = Math.max(now.value, t0 + 1);
  const { box, W } = useWidth(300), H = 46;
  const vals = [...(s.before ? [s.before] : []), ...s.pts].map(p => p.percent!), top = Math.max(...vals), low = Math.min(...vals), pad = Math.max(1, (8 - (top - low)) / 2);
  const x = (m: number) => 2 + ((m - t0) / (t1 - t0)) * (W - 9), y = (v: number) => 6 + ((top + pad - v) / (top - low + 2 * pad)) * (H - 12);
  const pts = curve(s, t0, t1, x, y), d = smooth(pts), w = way(s), id = 'gc-t-' + s.id;
  return (
    <button class="gc-row" style={{ '--c': courseColor(s.id) }} onClick={open} aria-label={`${courseShort(s.c)}, ${s.last.letter ?? ''} ${pct(s.last.percent)}, ${w === 'up' ? 'rising' : w === 'down' ? 'falling' : 'steady'}. Open its chart.`}>
      <span class="gc-who"><span class="dot" /><b>{courseShort(s.c)}</b></span>
      <div ref={box} class="gc-spark"><svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true"><defs><Fade id={id} /></defs>
        <path d={`${d}V${H}H${pts[0][0]}Z`} fill={`url(#${id})`} /><path class="gc-line" d={d} /><circle class="gc-pt" cx={x(t1)} cy={y(s.last.percent!)} r={4.5} /></svg></div>
      <span class={'gc-move ' + w}>{w === 'flat' ? 'Steady' : `${w === 'up' ? '▲' : '▼'} ${Math.abs(s.move).toFixed(1)}`}</span>
      <span class="gc-at"><b>{s.last.letter}</b><small>{pct(s.last.percent)}</small></span>
      <Icon name="chevron" />
    </button>
  );
}

function OneClass({ s, since }: { s: Series; since: number | null }) {
  const [tap, setTap] = useState<string | null>(null);
  const sel = s.pts.find(p => p.itemId === tap) ?? s.pts[s.pts.length - 1], score = sel ? scoreOf(sel, s.id) : null;
  return (
    <div class="gc-main">
      <div class="gc-head"><b>{courseShort(s.c)}</b><span class="gc-letter">{s.last.letter}</span><span class="num">{pct(s.last.percent)}</span><Move v={s.move} /></div>
      <Plot s={s} since={since} sel={sel} pick={p => setTap(p.itemId)} />
      {sel && <div class="gc-read"><span class="grow"><b>{sel.title}</b><small>{dayLabel(localDate(ms(sel), tz.value), today.value)}{sel.how === 'due' ? ', by due date' : sel.how === 'added' ? ', the day it was added' : ''}{score != null && `. You got ${pct(Math.round(score * 10) / 10)}`}</small></span>
        <span class="gc-after"><b>{sel.letter} {pct(sel.percent)}</b>{sel.change != null && <Move v={sel.change} />}</span></div>}
      <p class="chart-key gc-keys"><span><i class="gc-key" />Class grade</span><span><i class="gc-key score" />What you got</span>{s.past.size > 0 && <span><i class="gc-key past" />Worked out later from dates</span>}</p>
    </div>
  );
}

/** Scores much further than this below the grade sit at the bottom edge, so one zero doesn't flatten the curve. */
const FAR = 18;

function Plot({ s, since, sel, pick }: { s: Series; since: number | null; sel?: GradePoint; pick: (p: GradePoint) => void }) {
  const { box, W } = useWidth(600), H = W < 480 ? 230 : 290, L = 32, R = 14, T = 14, B = 28, bottom = H - B;
  const t0 = rangeStart([s], since), t1 = Math.max(now.value, t0 + 864e5);
  const got = s.pts.map(p => scoreOf(p, s.id)), grade = [...(s.before ? [s.before.percent!] : []), ...s.pts.map(p => p.percent!)];
  const floor = Math.min(...grade) - FAR, seen = got.filter((v): v is number => v != null).map(v => Math.max(v, floor));
  const top = Math.max(...grade, ...seen), low = Math.min(...grade, ...seen), pad = Math.max(1.5, (12 - (top - low)) / 2), hi = top + pad, lo = low - pad;
  const x = (m: number) => L + ((m - t0) / (t1 - t0)) * (W - L - R - 6), y = (v: number) => T + (1 - (Math.max(v, low) - lo) / (hi - lo)) * (bottom - T);
  const plain = (l: string) => !/[+-]/.test(l);
  const cuts = s.scale.filter(c => c.min > lo && c.min < hi).sort((a, b) => Number(plain(b.letter)) - Number(plain(a.letter))).reduce<typeof s.scale>((a, c) => (a.every(k => Math.abs(y(k.min) - y(c.min)) >= 20) ? [...a, c] : a), []);
  const pts = curve(s, t0, t1, x, y), d = smooth(pts), split = s.known > t0 ? x(Math.min(s.known, t1)) : 0, xs = s.pts.map(p => x(ms(p)));
  const near = (e: PointerEvent) => { const vx = e.clientX - (e.currentTarget as Element).getBoundingClientRect().left; let b = 0; xs.forEach((v, i) => { if (Math.abs(v - vx) < Math.abs(xs[b] - vx)) b = i; }); if (s.pts[b]) pick(s.pts[b]); };
  const key = (e: KeyboardEvent) => { const i = s.pts.indexOf(sel!), k = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (k && s.pts[i + k]) { e.preventDefault(); pick(s.pts[i + k]); } };
  return (
    <div ref={box} style={{ height: H }}><svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="slider" tabindex={0} aria-label="Grade over time. Use arrow keys to move between grades." aria-valuetext={sel ? `${sel.title}: ${sel.letter ?? ''} ${pct(sel.percent)}` : ''}
      onPointerDown={near} onPointerMove={e => { if (e.buttons || e.pointerType === 'mouse') near(e); }} onKeyDown={key}>
      <defs><Fade id="gc-fade" /><clipPath id="gc-then"><rect x="0" y="0" width={split} height={H} /></clipPath><clipPath id="gc-now"><rect x={split} y="0" width={Math.max(0, W - split)} height={H} /></clipPath></defs>
      {cuts.map(c => <g key={c.letter} class="cut"><line x1={L} x2={W - R} y1={y(c.min)} y2={y(c.min)} /><text x={L - 10} y={y(c.min) + 4} text-anchor="end">{c.letter}</text></g>)}
      <path d={`${d}V${bottom}H${pts[0][0]}Z`} fill="url(#gc-fade)" />
      {/* Each assignment: a short bar at what you got, tied to the grade it pulled up or down. */}
      {s.pts.map((p, i) => got[i] != null && <g key={p.itemId} class={'gc-got' + (p === sel ? ' on' : '')}><line x1={xs[i]} x2={xs[i]} y1={y(p.percent!)} y2={y(got[i]!)} /><rect x={xs[i] - 8} y={y(got[i]!) - 2} width={16} height={4} rx={2} /></g>)}
      <path class="gc-line past" d={d} clip-path="url(#gc-then)" /><path class="gc-line" d={d} clip-path="url(#gc-now)" />
      {s.pts.map((p, i) => <circle key={p.itemId} class="gc-pt" cx={xs[i]} cy={y(p.percent!)} r={p === sel ? 7 : 4} />)}
      <text class="axis" x={L} y={H - 6}>{monthDay(localDate(t0, tz.value))}</text><text class="axis" x={W - R} y={H - 6} text-anchor="end">Today</text>
    </svg></div>
  );
}
