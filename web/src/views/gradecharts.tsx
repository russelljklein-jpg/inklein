/** Ways to see every class's grade over time at once, without lines running over each other. */
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { now, tz } from '../data/store';
import { courseColor, courseGrades, courseShort, courseTimeline, type GradePoint, visibleCourses } from '../lib/derive';
import { localDate, monthDay, pct } from '../lib/format';
import { letterFor, DEFAULT_SCALE } from '@core/grades';
import { Icon } from '../ui/icons';

const ms = (p: GradePoint) => +new Date(p.at);

/** What a class did in the range: its points, the grade it came in with, where it is and how far it moved. */
export function seriesOf(id: string, since: number | null) {
  const full = courseTimeline(id).filter(p => p.percent != null);
  const before = since ? full.filter(p => ms(p) < since).pop() : undefined;
  const pts = full.filter(p => !since || ms(p) >= since);
  const first = before ?? pts[0], last = pts[pts.length - 1] ?? before;
  return { id, c: visibleCourses.value.find(x => x.id === id)!, pts, before, first, last, move: first && last ? last.percent! - first.percent! : 0, scale: courseGrades.value.get(id)?.engine.scale ?? DEFAULT_SCALE };
}
type Series = ReturnType<typeof seriesOf>;

/** Each stretch of a grade: when it started and ended, and whether it was worked out later from dates. */
function stretches(s: Series, t0: number, t1: number) {
  const steps = [...(s.before ? [{ at: t0, p: s.before }] : []), ...s.pts.map(p => ({ at: ms(p), p }))];
  let known = -Infinity;
  return steps.map(({ at, p }, i) => {
    if (p.until) known = Math.max(known, +new Date(p.until));
    const end = steps[i + 1]?.at ?? t1;
    return { p, from: at, to: end, past: Math.max(at, Math.min(end, known)) };
  });
}
function paths(s: Series, t0: number, t1: number, x: (m: number) => number, y: (v: number) => number) {
  const st = stretches(s, t0, t1);
  let past = '', solid = '', prev: number | null = null;
  for (const k of st) {
    const yy = y(k.p.percent!), rise = prev == null ? `M${x(k.from)},${yy}` : `M${x(k.from)},${prev}V${yy}`;
    if (k.past > k.from) { past += `${rise}H${x(k.past)}`; if (k.to > k.past) solid += `M${x(k.past)},${yy}H${x(k.to)}`; }
    else solid += `${rise}H${x(k.to)}`;
    prev = yy;
  }
  let area = '';
  if (st.length) { area = `M${x(st[0].from)},${y(st[0].p.percent!)}`; for (const k of st) area += `V${y(k.p.percent!)}H${x(k.to)}`; }
  return { past, solid, area, start: st.length ? x(st[0].from) : 0 };
}
function useWidth(first: number) {
  const box = useRef<HTMLDivElement>(null), [W, setW] = useState(first);
  useLayoutEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => setW(Math.max(120, Math.round(el.clientWidth)))); ro.observe(el); return () => ro.disconnect(); }, []);
  return { box, W };
}
function Move({ v }: { v: number }) {
  const flat = Math.abs(v) < 0.05;
  return <span class={'gc-move ' + (flat ? '' : v > 0 ? 'up' : 'down')}>{flat ? 'No change' : `${v > 0 ? '▲' : '▼'} ${Math.abs(v).toFixed(1)}`}</span>;
}
const Key = () => <p class="chart-key"><svg width="26" height="4" aria-hidden="true"><line x1="0" x2="26" y1="2" y2="2" /></svg>Worked out later from dates</p>;
const useRange = (ids: string[], since: number | null) => {
  const list = ids.map(id => seriesOf(id, since)).filter(s => s.last);
  const t0 = since ?? Math.min(...list.flatMap(s => s.pts.map(ms)));
  return { list, t0, t1: Math.max(now.value, t0 + 864e5), dashed: list.some(s => [s.before, ...s.pts].some(p => p?.until)) };
};
interface Props { ids: string[]; since: number | null; open: (id: string) => void }

/** One small chart per class. */
export function MiniCharts({ ids, since, open }: Props) {
  const { list, t0, t1, dashed } = useRange(ids, since);
  return <><div class="gc-grid">{list.map(s => <Mini key={s.id} s={s} t0={t0} t1={t1} open={() => open(s.id)} />)}</div>{dashed && <Key />}</>;
}
function Mini({ s, t0, t1, open }: { s: Series; t0: number; t1: number; open: () => void }) {
  const { box, W } = useWidth(260), H = 84, L = 24, R = 7, T = 8, B = 8;
  const vals = [...(s.before ? [s.before] : []), ...s.pts].map(p => p.percent!), top = Math.max(...vals), low = Math.min(...vals), pad = Math.max(2, (12 - (top - low)) / 2);
  const hi = top + pad, lo = low - pad, y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B), x = (m: number) => L + ((m - t0) / (t1 - t0)) * (W - L - R);
  const cuts = s.scale.filter(c => c.min > lo && c.min < hi).sort((a, b) => Number(/[+-]/.test(a.letter)) - Number(/[+-]/.test(b.letter))).reduce<typeof s.scale>((a, c) => (a.every(k => Math.abs(y(k.min) - y(c.min)) >= 14) ? [...a, c] : a), []);
  const d = paths(s, t0, t1, x, y), lastPt = s.pts[s.pts.length - 1];
  return (
    <button class="card gc-mini" style={{ '--c': courseColor(s.id) }} onClick={open} aria-label={`${courseShort(s.c)}, ${s.last.letter ?? ''} ${pct(s.last.percent)}. Open its chart.`}>
      <span class="gc-top"><span class="dot" /><b class="grow">{courseShort(s.c)}</b><b class="gc-letter">{s.last.letter}</b></span>
      <span class="gc-sub"><Move v={s.move} /><span class="num">{pct(s.last.percent)}</span></span>
      <div ref={box}><svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        {cuts.map(c => <g key={c.letter} class="cut"><line x1={L} x2={W - R} y1={y(c.min)} y2={y(c.min)} /><text x={L - 6} y={y(c.min) + 4} text-anchor="end">{c.letter}</text></g>)}
        <path class="gc-area" d={`${d.area}V${H - 2}H${d.start}Z`} /><path class="gc-line past" d={d.past} /><path class="gc-line" d={d.solid} />
        <circle class="gc-end" cx={x(t1)} cy={y(s.last.percent!)} r={4.5} />
      </svg></div>
      <small class="gc-last">{lastPt ? `Last: ${lastPt.title}` : 'No new grades in this range'}</small>
    </button>
  );
}

/** One chart, one class in color at a time, names at the end of the lines. */
export function Spotlight({ ids, since }: Props) {
  const { list, t0, t1, dashed } = useRange(ids, since), [on, setOn] = useState<string | null>(null);
  const { box, W } = useWidth(800), phone = W < 560, H = phone ? 220 : Math.max(300, list.length * 30 + 40), L = 30, R = phone ? 10 : 190, T = 14, B = 26;
  const cur = list.find(s => s.id === on) ?? [...list].sort((a, b) => Math.abs(b.move) - Math.abs(a.move))[0];
  if (!cur) return null;
  const vals = list.flatMap(s => [...(s.before ? [s.before] : []), ...s.pts].map(p => p.percent!)), hi = Math.max(...vals) + 1.5, lo = Math.min(...vals) - 2;
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B), x = (m: number) => L + ((m - t0) / (t1 - t0)) * (W - L - R);
  const cuts = cur.scale.filter(c => c.min > lo && c.min < hi).sort((a, b) => Number(/[+-]/.test(a.letter)) - Number(/[+-]/.test(b.letter))).reduce<typeof cur.scale>((a, c) => (a.every(k => Math.abs(y(k.min) - y(c.min)) >= 16) ? [...a, c] : a), []);
  // Names keep the order of the lines and never touch.
  const gap = 30, names = [...list].sort((a, b) => b.last.percent! - a.last.percent!).map(s => ({ s, y: y(s.last.percent!) }));
  names.forEach((n, i) => { n.y = Math.max(n.y, i ? names[i - 1].y + gap : T + 8); });
  for (let i = names.length - 1, floor = H - B; i >= 0; i--, floor -= gap) names[i].y = Math.min(names[i].y, floor);
  const name = (s: Series, style: object) => <button key={s.id} class={'gc-name' + (s === cur ? ' on' : '')} aria-pressed={s === cur} style={{ ...style, '--c': courseColor(s.id) }} onClick={() => setOn(s.id)}><span class="dot" /><span class="grow">{courseShort(s.c)}</span><b>{s.last.letter}</b></button>;
  const d = paths(cur, t0, t1, x, y), others = list.filter(s => s !== cur);
  return (
    <div class="card pad gc-spot" style={{ '--c': courseColor(cur.id) }}>
      <div class="gc-head"><span class="dot" /><b>{courseShort(cur.c)}</b><span class="gc-letter">{cur.last.letter}</span><span class="num">{pct(cur.last.percent)}</span><Move v={cur.move} /></div>
      <div ref={box} style={{ position: 'relative', height: H }}><svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        {cuts.map(c => <g key={c.letter} class="cut"><line x1={L} x2={W - R} y1={y(c.min)} y2={y(c.min)} /><text x={L - 8} y={y(c.min) + 4} text-anchor="end">{c.letter}</text></g>)}
        {others.map(s => { const o = paths(s, t0, t1, x, y); return <path key={s.id} class="gc-dim" d={o.past + o.solid} />; })}
        <path class="gc-area" d={`${d.area}V${H - B}H${d.start}Z`} /><path class="gc-line past" d={d.past} /><path class="gc-line big" d={d.solid} />
        {cur.pts.map(p => <circle key={p.itemId} class="gc-end" cx={x(ms(p))} cy={y(p.percent!)} r={4} />)}
        {!phone && names.map(n => <path key={n.s.id} class={'gc-lead' + (n.s === cur ? ' on' : '')} d={`M${W - R + 3},${y(n.s.last.percent!)}L${W - R + 16},${n.y}`} />)}
        <text class="axis" x={L} y={H - 6}>{monthDay(localDate(t0, tz.value))}</text><text class="axis" x={W - R} y={H - 6} text-anchor="end">Today</text>
      </svg>
      {!phone && names.map(n => name(n.s, { top: n.y - 14, left: W - R + 18, width: R - 18 }))}</div>
      {phone && <div class="gc-names">{names.map(n => name(n.s, {}))}</div>}
      {dashed && <Key />}
    </div>
  );
}

/** One bar per class, cut where the letter changed. */
export function LetterBars({ ids, since, open }: Props) {
  const { list, t0, t1, dashed } = useRange(ids, since);
  const at = (m: number) => ((m - t0) / (t1 - t0)) * 100;
  return (
    <div class="card pad gc-bars">
      {list.map(s => {
        const segs: { letter: string; from: number; to: number; past: number }[] = [];
        for (const k of stretches(s, t0, t1)) {
          const letter = k.p.letter ?? letterFor(k.p.percent, s.scale, null)?.letter ?? '', run = segs[segs.length - 1];
          if (run?.letter === letter) { run.to = k.to; if (k.past > k.from) run.past = k.past; } else segs.push({ letter, from: k.from, to: k.to, past: k.past });
        }
        const tone = (l: string) => ({ A: 92, B: 64, C: 40, D: 24 }[l[0]] ?? 14) - (l[1] === '-' ? 10 : 0) + (l[1] === '+' ? 8 : 0);
        return (
          <button key={s.id} class="gc-bar" style={{ '--c': courseColor(s.id) }} onClick={() => open(s.id)}>
            <b class="gc-who">{courseShort(s.c)}</b>
            <span class="gc-track">{segs.map((g, i) => <span key={i} class="gc-seg" title={`${g.letter}, ${monthDay(localDate(g.from, tz.value))}`}
              style={{ left: at(g.from) + '%', width: `calc(${at(g.to) - at(g.from)}% - 2px)`, '--t': Math.min(100, tone(g.letter)) + '%' }}>{g.past > g.from && <i style={{ width: `${((Math.min(g.past, g.to) - g.from) / (g.to - g.from)) * 100}%` }} />}<span>{at(g.to) - at(g.from) > 7 ? g.letter : ''}</span></span>)}</span>
            <span class="gc-now"><b>{s.last.letter}</b><Move v={s.move} /></span><Icon name="chevron" />
          </button>
        );
      })}
      <div class="gc-axis"><span>{monthDay(localDate(t0, tz.value))}</span><span>Today</span></div>
      {dashed && <p class="chart-key"><span class="gc-seg gc-sw"><i style={{ width: '100%' }} /></span>Worked out later from dates</p>}
    </div>
  );
}
