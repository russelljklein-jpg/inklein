/** Grades over time: a hill for every class over the letters it crosses (or all their lines together), or one class with each assignment that moved it and a line you can pull to a goal. */
import { type ComponentChildren, Fragment } from 'preact';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { grades, now, skillScores, tz } from '../data/store';
import { courseColor, courseGrades, courseShort, courseTimeline, type GradePoint, today, visibleCourses } from '../lib/derive';
import { dayLabel, localDate, monthDay, pct } from '../lib/format';
import { DEFAULT_SCALE, itemWorth } from '@core/grades';
import { pullOf, stepFor } from '../lib/pull';
import { gradeScale } from '../lib/gradescale';
import { levelOf, SKILL_SYSTEMS } from '@core/skills';
import { Icon } from '../ui/icons';
import { Seg } from '../ui/kit';

const ms = (p: GradePoint) => +new Date(p.at);

function seriesOf(id: string, since: number | null) {
  const all = courseTimeline(id).filter(p => p.percent != null), loose = all.filter(p => p.how === 'undated');
  // Scores with no date all sit in one place, so they're one point.
  const full = loose.length > 1 ? all.filter(p => p.how !== 'undated' || p === loose[loose.length - 1]).map(p => (p.how === 'undated' ? { ...p, itemId: 'undated', title: `${loose.length} scores with no date`, change: null } : p)) : all;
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

/** The work that counts for a lot: at least 5% of the grade and clearly more than the class's usual assignment. At most eight, biggest first. */
export function bigOnes(worth: Map<string, number>): Set<string> {
  const all = [...worth.values()], total = all.reduce((a, b) => a + b, 0), usual = total / all.length;
  return new Set([...worth].filter(([, w]) => w / total >= 0.05 && w >= usual * 1.25).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id]) => id));
}
/** How much each graded assignment counts. In a skills class, that's how many skills it was scored on. */
function worthOf(s: Series): Map<string, number> {
  const g = courseGrades.value.get(s.id), out = new Map<string, number>();
  if (!g) return out;
  const done = new Set(courseTimeline(s.id).map(p => p.itemId)), items = g.items.filter(i => done.has(i.id));
  const policy = g.engine.method === 'unset' ? { ...g.engine, method: 'points' as const } : g.engine;
  for (const id of done) {
    const w = g.skills ? skillScores.value.filter(x => x.assignment_id === id || x.id === id).length : itemWorth(policy, items, id);
    if (w) out.set(id, w);
  }
  return out;
}

/** How steep the curve is at each point: flat at every peak and dip, so it never swings past the grades it joins. */
function slopes(p: [number, number][]) {
  const n = p.length, d = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0] || 1));
  return p.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])));
}
/** A smooth curve through every point. */
export function smooth(p: [number, number][]) {
  if (p.length < 2) return p.length ? `M${p[0]}` : '';
  const m = slopes(p);
  let out = `M${p[0]}`;
  for (let i = 0; i < p.length - 1; i++) { const h = (p[i + 1][0] - p[i][0]) / 3; out += `C${p[i][0] + h},${p[i][1] + m[i] * h} ${p[i + 1][0] - h},${p[i + 1][1] - m[i + 1] * h} ${p[i + 1]}`; }
  return out;
}
/** Where that curve is at one x. Null before it starts. */
export function curveAt(p: [number, number][], x: number): number | null {
  if (!p.length || x < p[0][0] - 0.01) return null;
  const i = p.findIndex(q => q[0] >= x);
  if (i < 0) return p[p.length - 1][1];
  if (i === 0) return p[0][1];
  const m = slopes(p), [x0, y0] = p[i - 1], [x1, y1] = p[i], h = x1 - x0, t = (x - x0) / h;
  return (2 * t ** 3 - 3 * t ** 2 + 1) * y0 + (t ** 3 - 2 * t ** 2 + t) * h * m[i - 1] + (-2 * t ** 3 + 3 * t ** 2) * y1 + (t ** 3 - t ** 2) * h * m[i];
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
/** How wide the chart's box is, and how tall when the page stretches it (room; 0 when the chart sets its own height). */
function useWidth(first: number) {
  const box = useRef<HTMLDivElement>(null), [W, setW] = useState(first), [room, setRoom] = useState(0);
  useLayoutEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => { setW(Math.max(80, Math.round(el.clientWidth))); setRoom(el.firstElementChild && getComputedStyle(el.firstElementChild).position === 'absolute' ? el.clientHeight : 0); }); ro.observe(el); return () => ro.disconnect(); }, []);
  return { box, W, room };
}
const Fade = ({ id }: { id: string }) => <linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--c)" stop-opacity=".38" /><stop offset="1" stop-color="var(--c)" stop-opacity="0" /></linearGradient>;

/** Small choices about this chart, kept on this device. */
const kept = (k: string) => { try { return localStorage.getItem('inklein.' + k); } catch { return null; } };
const keep = (k: string, v: string) => { try { localStorage.setItem('inklein.' + k, v); } catch { /* fine */ } };

export function GradesOverTime({ ids, since }: { ids: string[]; since: number | null }) {
  const list = ids.map(id => seriesOf(id, since)).filter(s => s.last).sort((a, b) => b.last.percent! - a.last.percent!);
  const [on, setOn] = useState<string | null>(null), [view, setView] = useState(kept('gradeView') === 'lines' ? 'lines' : 'hills');
  if (!list.length) return <p class="small muted">No grades in this range.</p>;
  const s = list.find(x => x.id === on);
  if (!s) {
    const pick = <Seg label="Show classes" value={view} onChange={v => { setView(v); keep('gradeView', v); }} options={[['hills', 'Hills'], ['lines', 'Together']]} />;
    return view === 'lines' ? <Together list={list} since={since} open={setOn} pick={pick} /> : <Hills list={list} since={since} open={setOn} pick={pick} />;
  }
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

interface All { list: Series[]; since: number | null; open: (id: string) => void; pick: ComponentChildren }

/** How many classes are going which way, and how to look at them. */
function Summary({ list, pick, day }: { list: Series[]; pick: ComponentChildren; day: number | null }) {
  const n = (w: string) => list.filter(s => way(s) === w).length;
  return <div class="gc-sum">{([['up', 'rising'], ['flat', 'steady'], ['down', 'falling']] as const).filter(([w]) => n(w)).map(([w, word]) => <span key={w} class={'gc-move ' + w}><b>{n(w)}</b> {word}</span>)}
    <span class="grow" />{day != null && <b class="gc-on">{dayLabel(localDate(day, tz.value), today.value)}</b>}{pick}</div>;
}

/** The letter ranges between two grades, top first. With no room for A, A- and B+, whole letters: tight says how many points a range needs. */
export function letterBands(scale: { letter: string; min: number }[], lo: number, hi: number, tight: number) {
  const cuts = [...scale].sort((a, b) => b.min - a.min), all = cuts.map((c, i) => ({ letter: c.letter, from: c.min, to: cuts[i - 1]?.min ?? Infinity }));
  const seen = (l: typeof all) => l.map((b, i) => ({ letter: b.letter, from: Math.max(lo, b.from), to: Math.min(hi, b.to), alt: i % 2 === 0 })).filter(b => b.to > b.from);
  if (!all.some(b => b.from < hi && b.to > lo && b.to - b.from < tight)) return seen(all);
  return seen(all.reduce<typeof all>((a, b) => { const l = a[a.length - 1], whole = b.letter.replace(/[+-]/g, ''); if (l?.letter === whole) l.from = b.from; else a.push({ ...b, letter: whole }); return a; }, []));
}

/** Where a hill sits in its row: names on the left and grades on the right on a computer, both above it on a phone. */
const hillSides = (W: number) => (W < 560 ? { phone: true, L: 26, R: 62, T: 22 } : { phone: false, L: 160, R: 190, T: 5 });

/** A hill for every class, one above the other and lined up by date. Pull the button at the end of one to a grade. */
function Hills({ list, since, open, pick }: All) {
  const { box, W } = useWidth(700), [at, setAt] = useState<number | null>(null), [hot, setHot] = useState<string | null>(null), [new_, setNew] = useState(() => !kept('pulled'));
  const { L, R, phone } = hillSides(W), t0 = rangeStart(list, since), t1 = Math.max(now.value, t0 + 864e5), x = (m: number) => L + ((m - t0) / (t1 - t0)) * (W - L - R);
  const days = [...new Set(list.flatMap(s => s.pts.map(ms)))];
  const near = (e: PointerEvent) => {
    const vx = e.clientX - box.current!.getBoundingClientRect().left;
    if (vx < L - 4 || vx > W - R + 4) return setAt(null);
    const best = days.reduce((a, b) => (Math.abs(x(b) - vx) < Math.abs(x(a) - vx) ? b : a), t1);
    setAt(best === t1 ? null : best);
  };
  const grab = (id: string) => { setAt(null); setHot(id); if (new_) { setNew(false); keep('pulled', '1'); } };
  const past = list.some(s => s.past.size > 0), late = list.some(s => !s.before && ms(s.pts[0]) - t0 > 864e5);
  return (
    <div class="card pad gchart">
      <Summary list={list} pick={pick} day={at} />
      <div ref={box} class="gc-hills" onPointerDown={near} onPointerMove={e => { if (e.pointerType === 'mouse' && !e.buttons) near(e); }} onPointerLeave={() => setAt(null)}>
        {list.map((s, i) => <Hill key={s.id} s={s} i={i} t0={t0} t1={t1} at={at} hint={new_} active={hot === s.id} grab={() => grab(s.id)} open={() => open(s.id)} />)}
        <div class="gc-dates" style={{ paddingLeft: L, paddingRight: phone ? 8 : R - 78 }}><span>{monthDay(localDate(t0, tz.value))}</span><span class="grow" /><span>Today</span><b style={{ width: phone ? 46 : 78 }}>{hot ? 'Next' : 'Pull'}</b></div>
        {!hot && <div class="gc-read gc-tip">Pull a round button to the grade you want, and see the score it takes.</div>}
      </div>
      {(past || late) && <p class="chart-key gc-keys">{past && <span><i class="gc-key past" />Worked out later from dates</span>}{late && <span><i class="gc-key none" />No grades yet</span>}</p>}
    </div>
  );
}

function Hill({ s, i, t0, t1, at, hint, active, grab, open }: { s: Series; i: number; t0: number; t1: number; at: number | null; hint: boolean; active: boolean; grab: () => void; open: () => void }) {
  const { box, W, room } = useWidth(700), H = room || 72, { L, R, T, phone } = hillSides(W), B = H - 5, { pull, goal } = usePull(s);
  const vals = [...(s.before ? [s.before] : []), ...s.pts].map(p => p.percent!), top = Math.max(...vals, pull ? pull.high : 0, pull?.at ?? 0), low = Math.max(Math.min(...vals), s.last.percent! - 40);
  const hi = top + 0.8, lo = Math.min(low - 1.2, hi - 9), y = (v: number) => T + (1 - (Math.max(v, lo) - lo) / (hi - lo)) * (B - T);
  const x = (m: number) => L + ((m - t0) / (t1 - t0)) * (W - L - R), pts = curve(s, t0, t1, x, y), d = smooth(pts), split = s.known > t0 ? x(Math.min(s.known, t1)) : 0;
  const end = pts[pts.length - 1], first = pts[0], right = W - R + (phone ? 54 : 78), hx = W - R + (phone ? 31 : 43), hy = pull ? y(pull.at) : 0, mid = (end[0] + hx) / 2;
  const then = at == null ? s.last : [...(s.before ? [s.before] : []), ...s.pts].filter(p => p === s.before || ms(p) <= at + 1000).pop(), dot = at == null ? null : curveAt(pts, x(at));
  const next = at == null && pull?.letter, name = courseShort(s.c), id = 'gc-h-' + s.id;
  return <>
    <div ref={box} class={'gc-hill' + (phone ? ' small' : '')} style={{ '--c': courseColor(s.id) }}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        <defs><Fade id={id} /><clipPath id={id + 'p'}><rect x="0" y="0" width={split} height={H} /></clipPath><clipPath id={id + 'n'}><rect x={split} y="0" width={Math.max(0, W - split)} height={H} /></clipPath></defs>
        {letterBands(s.scale, lo, hi, (10 / (B - T)) * (hi - lo)).map(b => { const by = y(b.to), h = y(b.from) - by; return <g key={b.letter} class={'gc-band' + (b.alt ? ' alt' : '')}><rect x={L} y={by} width={right - L} height={h} />{h >= 9 && <text x={L - 7} y={by + h / 2 + 4} text-anchor="end">{b.letter}</text>}</g>; })}
        <path d={`${d}V${B}H${first[0]}Z`} fill={`url(#${id})`} />
        {pull && <path d={`M${end}C${mid},${end[1]} ${mid},${hy} ${hx},${hy}V${B}H${end[0]}Z`} fill={`url(#${id})`} opacity=".45" />}
        {first[0] > L + 1 && <path class="gc-lead-in" d={`M${L},${first[1]}H${first[0]}`} />}
        <path class="gc-line past" d={d} clip-path={`url(#${id}p)`} /><path class="gc-line" d={d} clip-path={`url(#${id}n)`} />
        {pull && <path class="gc-next" d={`M${end}C${mid},${end[1]} ${mid},${hy} ${hx},${hy}`} />}
        {at != null && <line class="gc-day" x1={x(at)} x2={x(at)} y1={phone ? T : 0} y2={H} />}
        {dot != null && <circle class="gc-pt" cx={x(at!)} cy={dot} r={5} />}
      </svg>
      {pull && <Grip pull={pull} x={hx} y={y} v={py => lo + (1 - (py - T) / (B - T)) * (hi - lo)} scale={s.scale} name={name} hint={hint ? i : undefined} onGrab={grab} />}
      <button class="gc-hname" onClick={open} aria-label={`${name}, ${then?.letter ?? 'no grade yet'} ${then ? pct(then.percent) : ''}. Open its chart.`}><span class="dot" /><span>{name}</span></button>
      <div class="gc-hnow"><b>{next || (then?.letter ?? '–')}</b><small>{next ? `Get ${pull!.score}` : then ? pct(then.percent) : ''}</small>{at == null && !next && !phone && <Way s={s} />}</div>
    </div>
    {active && goal}
  </>;
}

/** Every class on one chart, over the letter each grade falls in. Move along it to read a day; a name opens its class. */
function Together({ list, since, open, pick }: All) {
  const { box, W, room } = useWidth(800), [at, setAt] = useState<number | null>(null), [hot, setHot] = useState<string | null>(null);
  const phone = W < 560, L = 34, R = phone ? 10 : 262, T = 8, B = 28, H0 = phone ? 300 : Math.max(360, list.length * 36 + T + B);
  const t0 = rangeStart(list, since), t1 = Math.max(now.value, t0 + 864e5);
  const vals = list.flatMap(s => [...(s.before ? [s.before] : []), ...s.pts].map(p => p.percent!));
  const same = list.every(s => JSON.stringify(s.scale) === JSON.stringify(list[0].scale)), scale = same ? list[0].scale : DEFAULT_SCALE;
  // One very low grade makes the chart taller rather than squeezing every letter together.
  const flat = gradeScale(vals, scale, T, H0 - B), own = H0 + (flat.bend != null ? 60 : 0), H = Math.max(own, room), bottom = H - B;
  const { y, lo, hi } = H !== H0 ? gradeScale(vals, scale, T, bottom) : flat;
  const x = (m: number) => L + ((m - t0) / (t1 - t0)) * (W - L - R - 5);
  const cuts = [...scale].sort((a, b) => b.min - a.min);
  const bands = cuts.map((c, i) => ({ letter: c.letter, from: Math.max(lo, c.min), to: Math.min(hi, cuts[i - 1]?.min ?? Infinity), i })).filter(b => b.to > b.from);
  const lines = list.map(s => { const pts = curve(s, t0, t1, x, y); return { s, pts, d: smooth(pts), split: s.known > t0 ? x(Math.min(s.known, t1)) : 0 }; });
  const events = [...new Set(list.flatMap(s => s.pts.map(ms)))].sort((a, b) => a - b);
  // Names sit by the end of their lines, in the same order, and never touch.
  const gap = 36, names = list.map(s => ({ s, y: y(s.last.percent!) }));
  names.forEach((n, i) => { n.y = Math.max(n.y, i ? names[i - 1].y + gap : T + gap / 2); });
  for (let i = names.length - 1, end = bottom - gap / 2; i >= 0; i--, end -= gap) names[i].y = Math.min(names[i].y, end);
  const from = (p: [number, number][]) => p[0]?.[0] > L + 1 && `M${L},${p[0][1]}H${p[0][0]}`;
  const day = at ?? t1, then = (s: Series) => (at == null ? s.last : [...(s.before ? [s.before] : []), ...s.pts].filter(p => p === s.before || ms(p) <= at + 1000).pop());
  const near = (e: PointerEvent) => {
    const vx = e.clientX - (e.currentTarget as Element).getBoundingClientRect().left;
    if (vx > W - R + 6) return;
    const m = Math.max(t0, Math.min(t1, t0 + ((vx - L) / (W - L - R - 5)) * (t1 - t0)));
    const best = events.reduce((a, b) => (Math.abs(b - m) < Math.abs(a - m) ? b : a), t1);
    setAt(best === t1 ? null : best);
  };
  const key = (e: KeyboardEvent) => {
    const k = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (!k) return;
    e.preventDefault();
    const i = (at == null ? events.length : events.indexOf(at)) + k;
    setAt(events[Math.max(0, i)] ?? null);
  };
  const name = (s: Series, style: object) => { const p = then(s); return (
    <button key={s.id} class={'gc-name gc-tag' + (hot === s.id ? ' on' : '')} style={{ ...style, '--c': courseColor(s.id) }} onClick={() => open(s.id)} onPointerEnter={e => { if (e.pointerType === 'mouse') setHot(s.id); }} onPointerLeave={() => setHot(null)} onFocus={() => setHot(s.id)} onBlur={() => setHot(null)}
      aria-label={`${courseShort(s.c)}, ${p?.letter ?? 'no grade yet'} ${p ? pct(p.percent) : ''}. Open its chart.`}>
      <span class="dot" /><span class="grow">{courseShort(s.c)}</span>{at == null && !phone && <Way s={s} />}<b>{p?.letter ?? '–'}</b>{!phone && <small>{p ? pct(p.percent) : ''}</small>}</button>); };
  return (
    <div class="card pad gchart">
      <Summary list={list} pick={pick} day={at == null ? null : day} />
      <div ref={box} class="gc-all" style={room ? { minHeight: own } : { height: H }} onPointerLeave={() => setAt(null)}>
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="slider" tabindex={0} aria-label="Every class's grade over time. Use arrow keys to move between days." aria-valuetext={`${dayLabel(localDate(day, tz.value), today.value)}: ${list.map(s => `${courseShort(s.c)} ${then(s)?.letter ?? 'none'}`).join(', ')}`}
          onPointerDown={near} onPointerMove={e => { if (e.buttons || e.pointerType === 'mouse') near(e); }} onKeyDown={key}>
          <defs>{lines.map(l => <Fragment key={l.s.id}><clipPath id={'gc-p-' + l.s.id}><rect x="0" y="0" width={l.split} height={H} /></clipPath><clipPath id={'gc-n-' + l.s.id}><rect x={l.split} y="0" width={Math.max(0, W - l.split)} height={H} /></clipPath></Fragment>)}</defs>
          {bands.map(b => { const top = y(b.to), h = y(b.from) - top; return <g key={b.letter} class={'gc-band' + (b.i % 2 ? '' : ' alt')}><rect x={L} y={top} width={W - L - R} height={h} />{h >= 12 && <text x={L - 9} y={top + h / 2 + 4} text-anchor="end">{b.letter}</text>}</g>; })}
          {at != null && <line class="gc-day" x1={x(at)} x2={x(at)} y1={T} y2={bottom} />}
          {[...lines].sort((a, b) => Number(a.s.id === hot) - Number(b.s.id === hot)).map(({ s, pts, d }) => { const cy = curveAt(pts, x(day)); return (
            <g key={s.id} class={'gc-one' + (hot && hot !== s.id ? ' off' : hot ? ' on' : '')} style={{ '--c': courseColor(s.id) }}>
              {from(pts) && <path class="gc-lead-in" d={from(pts) as string} />}
              <path class="gc-line past" d={d} clip-path={`url(#gc-p-${s.id})`} /><path class="gc-line" d={d} clip-path={`url(#gc-n-${s.id})`} />
              {cy != null && <circle class="gc-pt" cx={x(day)} cy={cy} r={5} />}
            </g>); })}
          {!phone && at == null && names.map(({ s, y: ny }) => <path key={s.id} class={'gc-lead' + (hot === s.id ? ' on' : '')} style={{ '--c': courseColor(s.id) }} d={`M${W - R + 5},${y(s.last.percent!)}L${W - R + 20},${ny}`} />)}
          <text class="axis" x={L} y={H - 6}>{monthDay(localDate(t0, tz.value))}</text><text class="axis" x={W - R} y={H - 6} text-anchor="end">Today</text>
        </svg>
        {!phone && names.map(m => name(m.s, { position: 'absolute', top: m.y - 16, left: W - R + 22, width: R - 22 }))}
      </div>
      {phone && <div class="gc-names">{list.map(s => name(s, {}))}</div>}
      {(list.some(s => s.past.size > 0) || lines.some(l => from(l.pts))) && <p class="chart-key gc-keys">{list.some(s => s.past.size > 0) && <span><i class="gc-key past" />Worked out later from dates</span>}{lines.some(l => from(l.pts)) && <span><i class="gc-key none" />No grades yet</span>}</p>}
    </div>
  );
}
function Way({ s }: { s: Series }) {
  const w = way(s);
  return w === 'flat' ? null : <span class={'gc-move ' + w}>{w === 'up' ? '▲' : '▼'} {Math.abs(s.move).toFixed(1)}</span>;
}

/** Dragging the end of a class's line picks a grade; the steps say which score gets there. goal: that score in words, once one is picked. */
function usePull(s: Series) {
  const g = courseGrades.value.get(s.id), pull = useMemo(() => pullOf(s.id), [s.id, g]);
  const [want, setGoal] = useState<number | null>(null), [work, setWork] = useState<string | null>(null);
  const on = pull?.options.find(o => o.id === work)?.id ?? pull?.first;
  const steps = useMemo(() => (pull && on ? pull.steps(on) : []), [pull, on]);
  const now0 = g?.shown.percent ?? s.last.percent!, best = steps[steps.length - 1], step = want != null ? stepFor(steps, want) : null;
  const handle: Handle | null = steps.length > 1 ? { at: want == null ? now0 : Math.max(steps[0].percent, Math.min(best.percent, want)), low: steps[0].percent, high: best.percent, letter: step?.letter ?? null, score: step?.score ?? null, say: step ? `${step.letter ?? ''} ${pct(step.percent)}, with ${step.score}` : `${pct(now0)} now`, set: setGoal } : null;
  const goal = step && pull && <div class="gc-read gc-goal" style={{ '--c': courseColor(s.id) }}><span class="grow"><span>Get <b>{step.score}</b> on</span>
    {pull.options.length > 1 ? <select class="input" value={on} aria-label="Which work" onChange={e => setWork((e.target as HTMLSelectElement).value)}>{pull.options.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}</select> : <b>{pull.options[0].label}</b>}
    {want! > best.percent + 0.05 && <small>That's the most this can do.</small>}</span>
    <span class="gc-after"><b>{pull.name && `${pull.name} `}{step.letter} {pct(step.percent)}</b><Move v={step.percent - now0} /></span></div>;
  return { pull: handle, goal, setGoal };
}

function OneClass({ s, since }: { s: Series; since: number | null }) {
  const [tap, setTap] = useState<string | null>(null), big = bigOnes(worthOf(s));
  const { pull, goal, setGoal } = usePull(s);
  const sel = s.pts.find(p => p.itemId === tap) ?? s.pts[s.pts.length - 1], score = sel ? scoreOf(sel, s.id) : null;
  return (
    <div class="gc-main">
      <div class="gc-head"><b>{courseShort(s.c)}</b><span class="gc-letter">{s.last.letter}</span><span class="num">{pct(s.last.percent)}</span><Move v={s.move} /></div>
      <Plot s={s} since={since} sel={sel} big={big} pick={(p, press) => { setTap(p.itemId); if (press) setGoal(null); }}
        pull={pull} />
      {goal}
      {!goal && sel && <div class="gc-read"><span class="grow"><b>{sel.title}</b><small>{dayLabel(localDate(ms(sel), tz.value), today.value)}{sel.how === 'due' ? ', by due date' : sel.how === 'added' ? ', the day it was added' : sel.how === 'undated' ? '. No date, so counted from the start' : ''}{score != null && `. You got ${pct(Math.round(score * 10) / 10)}`}</small></span>
        <span class="gc-after"><b>{sel.letter} {pct(sel.percent)}</b>{sel.change != null && <Move v={sel.change} />}</span></div>}
      <p class="chart-key gc-keys"><span><i class="gc-key" />Class grade</span>{s.pts.some(p => big.has(p.itemId) && scoreOf(p, s.id) != null) && <span><i class="gc-key score" />What you got on big assignments</span>}{s.past.size > 0 && <span><i class="gc-key past" />Worked out later from dates</span>}</p>
    </div>
  );
}

/** Scores much further than this below the grade sit at the bottom edge, so one zero doesn't flatten the curve. */
const FAR = 18;

interface Handle { at: number; low: number; high: number; letter: string | null; score: string | null; say: string; set: (v: number) => void }

/** The button at the end of a line. Pulling it catches on each letter it passes. v: the grade at a height. */
function Grip({ pull, x, y, v, scale, name, hint, onGrab }: { pull: Handle; x: number; y: (v: number) => number; v: (py: number) => number; scale: Series['scale']; name?: string; hint?: number; onGrab?: () => void }) {
  const hy = y(pull.at), grab = useRef(0), top = (e: PointerEvent) => (e.currentTarget as Element).parentElement!.getBoundingClientRect().top;
  const drag = (e: PointerEvent) => {
    const py = e.clientY - top(e) - grab.current, c = scale.find(k => Math.abs(y(k.min) - py) < (name ? 3 : 7) && k.min >= pull.low && k.min <= pull.high);
    pull.set(c ? c.min : v(py));
  };
  const lift = (e: KeyboardEvent) => { const k = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0; if (!k) return; e.preventDefault(); onGrab?.(); pull.set(Math.max(pull.low, Math.min(pull.high, pull.at + k * 0.5))); };
  return (
    <div class={'gc-pull' + (hint != null ? ' hint' : '')} style={{ left: x, top: hy, animationDelay: hint != null ? `${-hint * 0.2}s` : undefined }} role="slider" tabIndex={0} aria-orientation="vertical" aria-label={name ? `Pull your ${name} grade` : 'Pull your grade'} aria-valuemin={Math.round(pull.low)} aria-valuemax={Math.round(pull.high)} aria-valuenow={Math.round(pull.at)} aria-valuetext={pull.say}
      onPointerDown={e => { (e.currentTarget as Element).setPointerCapture(e.pointerId); grab.current = e.clientY - top(e) - hy; onGrab?.(); }} onPointerMove={e => { if (e.buttons) drag(e); }} onKeyDown={lift}>
      <span>{pull.letter ?? <Icon name="updown" />}</span></div>
  );
}

function Plot({ s, since, sel, big, pick, pull }: { s: Series; since: number | null; sel?: GradePoint; big: Set<string>; pick: (p: GradePoint, press?: boolean) => void; pull: Handle | null }) {
  const { box, W, room } = useWidth(600), H = room || (W < 480 ? 260 : 290), L = 32, ahead = pull ? (W < 480 ? 84 : 140) : 0, R = 14 + ahead, T = 14, B = 28, bottom = H - B;
  const t0 = rangeStart([s], since), t1 = Math.max(now.value, t0 + 864e5);
  const got = s.pts.map(p => (big.has(p.itemId) ? scoreOf(p, s.id) : null)), grade = [...(s.before ? [s.before.percent!] : []), ...s.pts.map(p => p.percent!), ...(pull ? [pull.high] : [])];
  const floor = Math.min(...grade) - FAR, seen = [...got.filter((v): v is number => v != null), ...(pull ? [pull.low] : [])].map(v => Math.max(v, floor));
  const top = Math.max(...grade, ...seen), low = Math.min(...grade, ...seen), pad = Math.max(1.5, (12 - (top - low)) / 2), hi = top + pad, lo = low - pad;
  const x = (m: number) => L + ((m - t0) / (t1 - t0)) * (W - L - R - 6), y = (v: number) => T + (1 - (Math.max(v, low) - lo) / (hi - lo)) * (bottom - T);
  const plain = (l: string) => !/[+-]/.test(l);
  const cuts = s.scale.filter(c => c.min > lo && c.min < hi).sort((a, b) => Number(plain(b.letter)) - Number(plain(a.letter))).reduce<typeof s.scale>((a, c) => (a.every(k => Math.abs(y(k.min) - y(c.min)) >= 20) ? [...a, c] : a), []);
  const pts = curve(s, t0, t1, x, y), d = smooth(pts), split = s.known > t0 ? x(Math.min(s.known, t1)) : 0, xs = s.pts.map(p => x(ms(p)));
  const near = (e: PointerEvent, press = false) => { const vx = e.clientX - (e.currentTarget as Element).getBoundingClientRect().left; if (vx > W - R + 8) return; let b = 0; xs.forEach((v, i) => { if (Math.abs(v - vx) < Math.abs(xs[b] - vx)) b = i; }); if (s.pts[b]) pick(s.pts[b], press); };
  const key = (e: KeyboardEvent) => { const i = s.pts.indexOf(sel!), k = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (k && s.pts[i + k]) { e.preventDefault(); pick(s.pts[i + k], true); } };
  const hx = W - 14 - ahead / 2, hy = pull ? y(pull.at) : 0, end = pts[pts.length - 1];
  return (
    <div ref={box} class="gc-plot" style={room ? undefined : { height: H }}><svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="slider" tabindex={0} aria-label="Grade over time. Use arrow keys to move between grades." aria-valuetext={sel ? `${sel.title}: ${sel.letter ?? ''} ${pct(sel.percent)}` : ''}
      onPointerDown={e => near(e, true)} onPointerMove={e => { if (e.buttons || e.pointerType === 'mouse') near(e); }} onKeyDown={key}>
      <defs><Fade id="gc-fade" /><clipPath id="gc-then"><rect x="0" y="0" width={split} height={H} /></clipPath><clipPath id="gc-now"><rect x={split} y="0" width={Math.max(0, W - split)} height={H} /></clipPath></defs>
      {pull && <rect class="gc-ahead" x={W - R} y={T} width={ahead} height={bottom - T} />}
      {cuts.map(c => <g key={c.letter} class="cut"><line x1={L} x2={W - 14} y1={y(c.min)} y2={y(c.min)} /><text x={L - 10} y={y(c.min) + 4} text-anchor="end">{c.letter}</text></g>)}
      <path d={`${d}V${bottom}H${pts[0][0]}Z`} fill="url(#gc-fade)" />
      {/* Work that counts for a lot: a short bar at what you got, tied to the grade it pulled up or down. */}
      {s.pts.map((p, i) => got[i] != null && <g key={p.itemId} class={'gc-got' + (p === sel ? ' on' : '')}><line x1={xs[i]} x2={xs[i]} y1={y(p.percent!)} y2={y(got[i]!)} /><rect x={xs[i] - 8} y={y(got[i]!) - 2} width={16} height={4} rx={2} /></g>)}
      <path class="gc-line past" d={d} clip-path="url(#gc-then)" /><path class="gc-line" d={d} clip-path="url(#gc-now)" />
      {s.pts.map((p, i) => <circle key={p.itemId} class={'gc-pt' + (p === sel || big.has(p.itemId) ? '' : ' small')} cx={xs[i]} cy={y(p.percent!)} r={p === sel ? 7 : big.has(p.itemId) ? 5 : 3} />)}
      <text class="axis" x={L} y={H - 6}>{monthDay(localDate(t0, tz.value))}</text><text class="axis" x={W - R} y={H - 6} text-anchor="end">Today</text>
      {pull && <><path class="gc-next" d={`M${end}C${(end[0] + hx) / 2},${end[1]} ${(end[0] + hx) / 2},${hy} ${hx},${hy}`} /><text class="axis" x={hx} y={H - 6} text-anchor="middle">{pull.letter ? 'Next' : 'Drag'}</text></>}
    </svg>
      {pull && <Grip pull={pull} x={hx} y={y} v={py => lo + (1 - (py - T) / (bottom - T)) * (hi - lo)} scale={s.scale} />}
    </div>
  );
}
