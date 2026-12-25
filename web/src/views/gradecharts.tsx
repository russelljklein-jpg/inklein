/** Grades over time, one class at a time: pick a class, tap a grade to see what it did. */
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { grades, now, skillScores, tz } from '../data/store';
import { courseColor, courseGrades, courseShort, courseTimeline, type GradePoint, today, visibleCourses } from '../lib/derive';
import { dayLabel, localDate, monthDay, pct } from '../lib/format';
import { DEFAULT_SCALE } from '@core/grades';
import { levelOf, SKILL_SYSTEMS } from '@core/skills';

const ms = (p: GradePoint) => +new Date(p.at);
export type ChartStyle = 'curve' | 'moves' | 'dots';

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
function smooth(p: [number, number][]) {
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

export function PickChart({ ids, since, kind }: { ids: string[]; since: number | null; kind: ChartStyle }) {
  const list = ids.map(id => seriesOf(id, since)).filter(s => s.last).sort((a, b) => b.last.percent! - a.last.percent!);
  const [on, setOn] = useState<string | null>(null), [tap, setTap] = useState<string | null>(null);
  // Start on the class with the most to see.
  const s = list.find(x => x.id === on) ?? [...list].sort((a, b) => b.pts.length - a.pts.length)[0];
  if (!s) return <p class="small muted">No grades in this range.</p>;
  const sel = s.pts.find(p => p.itemId === tap) ?? s.pts[s.pts.length - 1], score = sel ? scoreOf(sel, s.id) : null;
  return (
    <div class="card pad gc" style={{ '--c': courseColor(s.id) }}>
      <div class="gc-main">
        <div class="gc-head"><b>{courseShort(s.c)}</b><span class="gc-letter">{s.last.letter}</span><span class="num">{pct(s.last.percent)}</span><Move v={s.move} /></div>
        <Plot key={s.id} s={s} since={since} kind={kind} sel={sel} pick={p => setTap(p.itemId)} />
        {sel && <div class="gc-read"><span class="grow"><b>{sel.title}</b><small>{dayLabel(localDate(ms(sel), tz.value), today.value)}{sel.how === 'due' ? ', by due date' : sel.how === 'added' ? ', the day it was added' : ''}{score != null && `. You got ${pct(Math.round(score * 10) / 10)}`}</small></span>
          <span class="gc-after"><b>{sel.letter} {pct(sel.percent)}</b>{sel.change != null && <Move v={sel.change} />}</span></div>}
        {kind === 'dots' && <p class="chart-key"><span class="gc-key score" />Your score<span class="gc-key" />Class grade</p>}
        {s.past.size > 0 && <p class="chart-key"><span class={'gc-key past ' + kind} />Worked out later from dates</p>}
      </div>
      <div class="gc-names">{list.map(x => <button key={x.id} class={'gc-name' + (x === s ? ' on' : '')} aria-pressed={x === s} style={{ '--c': courseColor(x.id) }} onClick={() => { setOn(x.id); setTap(null); }}><span class="dot" /><span class="grow">{courseShort(x.c)}</span><b>{x.last.letter}</b></button>)}</div>
    </div>
  );
}

function Plot({ s, since, kind, sel, pick }: { s: Series; since: number | null; kind: ChartStyle; sel?: GradePoint; pick: (p: GradePoint) => void }) {
  const box = useRef<HTMLDivElement>(null), [W, setW] = useState(600);
  useLayoutEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => setW(Math.max(200, Math.round(el.clientWidth)))); ro.observe(el); return () => ro.disconnect(); }, []);
  const H = W < 480 ? 220 : 270, L = 32, R = 12, T = 14, B = 28, bottom = H - B;
  const t0 = since ?? (s.pts.length ? ms(s.pts[0]) : now.value - 864e5), t1 = Math.max(now.value, t0 + 864e5);
  const axis = <><text class="axis" x={L} y={H - 6}>{monthDay(localDate(t0, tz.value))}</text><text class="axis" x={W - R} y={H - 6} text-anchor="end">Today</text></>;
  const key = (e: KeyboardEvent) => { const i = s.pts.indexOf(sel!), d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (d && s.pts[i + d]) { e.preventDefault(); pick(s.pts[i + d]); } };
  const wrap = (xs: number[], inner: preact.ComponentChildren) => {
    const near = (e: PointerEvent) => { const r = (e.currentTarget as Element).getBoundingClientRect(), vx = e.clientX - r.left; let b = 0; xs.forEach((v, i) => { if (Math.abs(v - vx) < Math.abs(xs[b] - vx)) b = i; }); if (s.pts[b]) pick(s.pts[b]); };
    return <div ref={box} style={{ height: H }}><svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="slider" tabIndex={0} aria-label="Grade over time. Use arrow keys to move between grades." aria-valuetext={sel ? `${sel.title}: ${sel.letter ?? ''} ${pct(sel.percent)}` : ''}
      onPointerDown={near} onPointerMove={e => { if (e.buttons || e.pointerType === 'mouse') near(e); }} onKeyDown={key}>{inner}</svg></div>;
  };

  if (kind === 'moves') {
    // One bar per grade: how far it pushed the class grade up or down.
    const moves = s.pts.filter(p => p.change != null), top = Math.max(1, ...moves.map(p => Math.abs(p.change!)));
    const mid = T + (bottom - T) / 2, step = (W - L - R) / s.pts.length, bw = Math.min(44, step * 0.68), h = (v: number) => (Math.abs(v) / top) * ((bottom - T) / 2 - 18);
    const cx = (i: number) => L + step * (i + 0.5);
    return wrap(s.pts.map((_, i) => cx(i)), <>
      <line class="gc-zero" x1={L} x2={W - R} y1={mid} y2={mid} />
      {s.pts.map((p, i) => {
        const v = p.change ?? 0, flat = Math.abs(v) < 0.05, x = cx(i);
        const showDate = step >= 48 || i % Math.ceil(48 / step) === 0;
        return <g key={p.itemId} class={'gc-mv' + (p === sel ? ' on' : '') + (s.past.has(p) ? ' past' : '')}>
          {flat ? <circle class="gc-flat" cx={x} cy={mid} r={5} /> : <rect class={v > 0 ? 'up' : 'down'} x={x - bw / 2} y={v > 0 ? mid - 1 - Math.max(3, h(v)) : mid + 1} width={bw} height={Math.max(3, h(v))} rx={4} />}
          {!flat && (step >= 34 || p === sel) && <text x={x} y={v > 0 ? mid - h(v) - 8 : mid + h(v) + 16} text-anchor="middle">{v > 0 ? '+' : '−'}{Math.abs(v).toFixed(1)}</text>}
          {flat && p.change == null && <text x={x} y={mid - 12} text-anchor="middle">{pct(p.percent)}</text>}
          {showDate && <text class="axis" x={x} y={H - 6} text-anchor="middle">{monthDay(localDate(ms(p), tz.value))}</text>}
        </g>;
      })}
    </>);
  }

  const dots = kind === 'dots' ? s.pts.map(p => scoreOf(p, s.id)) : [];
  const vals = [...(s.before ? [s.before.percent!] : []), ...s.pts.map(p => p.percent!), ...dots.filter((v): v is number => v != null)];
  const top = Math.max(...vals), low = Math.min(...vals), pad = Math.max(1.5, (12 - (top - low)) / 2), hi = top + pad, lo = low - pad;
  const x = (m: number) => L + ((m - t0) / (t1 - t0)) * (W - L - R - 6), y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (bottom - T);
  const plain = (l: string) => !/[+-]/.test(l);
  const cuts = s.scale.filter(c => c.min > lo && c.min < hi && (kind === 'curve' || plain(c.letter))).sort((a, b) => Number(plain(b.letter)) - Number(plain(a.letter))).reduce<typeof s.scale>((a, c) => (a.every(k => Math.abs(y(k.min) - y(c.min)) >= 18) ? [...a, c] : a), []);
  // Grades on the same day share a spot: the curve goes through the last one.
  const at = new Map<number, number>();
  if (s.before) at.set(L, y(s.before.percent!));
  for (const p of s.pts) at.set(x(ms(p)), y(p.percent!));
  at.set(x(t1), y(s.last.percent!));
  const line = [...at] as [number, number][], d = smooth(line), split = s.known > t0 ? x(Math.min(s.known, t1)) : 0;
  const sx = sel ? x(ms(sel)) : 0;
  return wrap(s.pts.map(p => x(ms(p))), <>
    <defs><linearGradient id="gc-fade" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--c)" stop-opacity=".38" /><stop offset="1" stop-color="var(--c)" stop-opacity="0" /></linearGradient>
      <clipPath id="gc-then"><rect x="0" y="0" width={split} height={H} /></clipPath><clipPath id="gc-now"><rect x={split} y="0" width={W} height={H} /></clipPath></defs>
    {cuts.map(c => <g key={c.letter} class="cut"><line x1={L} x2={W - R} y1={y(c.min)} y2={y(c.min)} /><text x={L - 10} y={y(c.min) + 4} text-anchor="end">{c.letter}</text></g>)}
    {kind === 'curve' && <path d={`${d}V${bottom}H${line[0][0]}Z`} fill="url(#gc-fade)" />}
    {sel && <line class="gc-stem" x1={sx} x2={sx} y1={T} y2={bottom} />}
    <path class={'gc-line past ' + kind} d={d} clip-path="url(#gc-then)" /><path class={'gc-line ' + kind} d={d} clip-path="url(#gc-now)" />
    {kind === 'curve' && s.pts.map(p => <circle key={p.itemId} class={'gc-pt' + (p === sel ? ' on' : '')} cx={x(ms(p))} cy={y(p.percent!)} r={p === sel ? 7 : 4} />)}
    {kind === 'dots' && s.pts.map((p, i) => dots[i] != null && <circle key={p.itemId} class={'gc-score' + (p === sel ? ' on' : '') + (s.past.has(p) ? ' past' : '')} cx={x(ms(p))} cy={y(dots[i]!)} r={p === sel ? 9 : 6.5} />)}
    {axis}
  </>);
}
