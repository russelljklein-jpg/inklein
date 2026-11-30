/** Insights: how grades moved and why, and where the workload bunches up. Only recorded data; nothing smoothed or invented. */
import { useState } from 'preact/hooks';
import { now, periods, profile } from '../data/store';
import { courseGrades, courseShort, courseTimeline, dueDayOf, liveAssignments, today, visibleCourses } from '../lib/derive';
import { addDays, dayLabel, mins, monthDay, pct, weekdayShort } from '../lib/format';
import { weekStart } from '@core/dates';
import { DEFAULT_PREFS } from '@core/plan';
import type { TimelinePoint } from '@core/grades';
import { Icon } from '../ui/icons';
import { Empty, Seg } from '../ui/kit';
import { href } from '../ui/router';

export function Insights() {
  const courses = visibleCourses.value.filter(c => courseTimeline(c.id).length > 0);
  const [sel, setSel] = useState<string>('all');
  const [span, setSpan] = useState<'term' | '30'>('term');
  return (
    <div>
      <div class="page-head"><div class="grow"><h1>Insights</h1><p class="muted">What's changing, and what to pay attention to.</p></div></div>
      <Changes />
      <section class="section">
        <div class="section-head"><h2>Grades over time</h2><Seg label="Range" value={span} onChange={setSpan} options={[['term', 'All'], ['30', '30 days']]} /></div>
        {!courses.length ? <Empty title="No grades yet">Once grades come in, you'll see each class's grade after every graded assignment.</Empty> : <>
          <div class="chips scroll" style={{ marginBottom: 12 }}>
            <button class="chip" aria-pressed={sel === 'all'} onClick={() => setSel('all')}>All classes</button>
            {courses.map(c => <button key={c.id} class="chip" aria-pressed={sel === c.id} style={{ '--c': c.color }} onClick={() => setSel(c.id)}><i />{courseShort(c)}</button>)}
          </div>
          <Chart courseIds={sel === 'all' ? courses.map(c => c.id) : [sel]} since={span === '30' ? now.value - 30 * 864e5 : null} />
        </>}
      </section>
      <Workload />
    </div>
  );
}

function Changes() {
  const out: { id: string; color: string; name: string; p: TimelinePoint }[] = [];
  for (const c of visibleCourses.value) {
    const tl = courseTimeline(c.id); const last = tl[tl.length - 1];
    if (last && last.change != null && Math.abs(last.change) >= 0.3 && +new Date(last.at) > now.value - 21 * 864e5) out.push({ id: c.id, color: c.color, name: courseShort(c), p: last });
  }
  const missing = visibleCourses.value.map(c => ({ c, g: courseGrades.value.get(c.id)! })).filter(x => x.g?.result.ifMissingCountsAsZero || x.g?.items.some(i => i.state === 'missing'));
  if (!out.length && !missing.length) return null;
  return (
    <section>
      <div class="section-head"><h2>Recent changes</h2></div>
      <div class="stack" style={{ gap: 8 }}>
        {out.sort((a, b) => Math.abs(b.p.change!) - Math.abs(a.p.change!)).map(x => (
          <a key={x.id} class="card insight" href={href(`/grades/${x.id}`)} style={{ color: 'inherit' }}>
            <span class="ii" style={{ color: x.p.change! > 0 ? 'var(--good)' : 'var(--bad)' }}><Icon name={x.p.change! > 0 ? 'up' : 'down'} /></span>
            <span><b>{x.name}: {x.p.change! > 0 ? 'up' : 'down'} {Math.abs(x.p.change!).toFixed(1)} points, now {pct(x.p.percent)}</b><br /><span class="small muted">{x.p.why}</span></span>
          </a>
        ))}
        {missing.map(({ c, g }) => {
          const n = g.items.filter(i => i.state === 'missing').length;
          return (
            <a key={c.id} class="card insight" href={href(`/grades/${c.id}`)} style={{ color: 'inherit' }}>
              <span class="ii" style={{ color: 'var(--warn)' }}><Icon name="alert" /></span>
              <span><b>{courseShort(c)}: {n} missing</b><br /><span class="small muted">
                {g.result.ifMissingCountsAsZero ? `If missing work counts as zero, the grade would be ${pct(g.result.ifMissingCountsAsZero.percent)} instead of ${pct(g.result.percent)}.` : g.policy?.missing_policy === 'zero' ? 'Missing work counts as zero in this class, so turning it in raises your grade.' : 'Missing work isn\'t counted in this class until it\'s graded.'}
              </span></span>
            </a>
          );
        })}
      </div>
    </section>
  );
}

/** A plain line chart of recorded grades. Click a point to see what changed it. */
function Chart({ courseIds, since }: { courseIds: string[]; since: number | null }) {
  const [pick, setPick] = useState<{ cid: string; i: number } | null>(null);
  const series = courseIds.map(id => ({ id, c: visibleCourses.value.find(x => x.id === id)!, pts: courseTimeline(id).filter(p => p.percent != null && (!since || +new Date(p.at) >= since)) })).filter(s => s.pts.length);
  if (!series.length) return <p class="small muted">No grades in this range.</p>;
  const all = series.flatMap(s => s.pts);
  const t0 = Math.min(...all.map(p => +new Date(p.at))), t1 = Math.max(...all.map(p => +new Date(p.at)), t0 + 864e5);
  const vals = all.map(p => p.percent!);
  const lo = Math.max(0, Math.floor((Math.min(...vals) - 3) / 5) * 5), hi = Math.min(Math.max(100, Math.ceil(Math.max(...vals))), Math.ceil((Math.max(...vals) + 2) / 5) * 5);
  const W = 800, H = 240, L = 40, R = 12, T = 10, B = 26;
  const x = (ms: number) => L + ((ms - t0) / (t1 - t0)) * (W - L - R), y = (v: number) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const ticks: number[] = []; for (let v = lo; v <= hi; v += (hi - lo) > 30 ? 10 : 5) ticks.push(v);
  const per = periods.value.filter(p => +new Date(p.starts_on) > t0 && +new Date(p.starts_on) < t1);
  const sel = pick ? series.find(s => s.id === pick.cid)?.pts[pick.i] : null;
  return (
    <div class="card pad">
      <svg class="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Grade over time">
        {ticks.map(v => <g key={v}><line class="gridline" x1={L} x2={W - R} y1={y(v)} y2={y(v)} /><text class="axis" x={L - 6} y={y(v) + 4} text-anchor="end">{v}</text></g>)}
        {per.map(p => <g key={p.id}><line x1={x(+new Date(p.starts_on))} x2={x(+new Date(p.starts_on))} y1={T} y2={H - B} stroke="var(--line-2)" stroke-dasharray="4 4" /><text class="axis" x={x(+new Date(p.starts_on)) + 4} y={T + 10}>{p.name}</text></g>)}
        <text class="axis" x={L} y={H - 6}>{monthDay(new Date(t0).toISOString().slice(0, 10))}</text>
        <text class="axis" x={W - R} y={H - 6} text-anchor="end">{monthDay(new Date(t1).toISOString().slice(0, 10))}</text>
        {series.map(s => <g key={s.id}>
          <polyline class="line" stroke={s.c.color} points={s.pts.map(p => `${x(+new Date(p.at))},${y(p.percent!)}`).join(' ')} />
          {s.pts.map((p, i) => <circle key={i} class={'pt' + (pick?.cid === s.id && pick.i === i ? ' sel' : '')} cx={x(+new Date(p.at))} cy={y(p.percent!)} r={pick?.cid === s.id && pick.i === i ? 6 : 4.5} fill={s.c.color}
            tabIndex={0} role="button" aria-label={`${courseShort(s.c)} ${pct(p.percent)} after ${p.title}`} onClick={() => setPick({ cid: s.id, i })} onKeyDown={e => e.key === 'Enter' && setPick({ cid: s.id, i })} />)}
        </g>)}
      </svg>
      {series.length > 1 && <div class="row small" style={{ flexWrap: 'wrap', gap: 12, marginTop: 6 }}>{series.map(s => <span key={s.id} class="row" style={{ gap: 6 }}><span class="dot" style={{ '--c': s.c.color }} />{courseShort(s.c)}</span>)}</div>}
      <p class="small" style={{ marginTop: 10, minHeight: 40 }}>{sel ? <><b>{pct(sel.percent)} on {dayLabel(sel.at.slice(0, 10), today.value)}</b>{sel.change != null && <> ({sel.change >= 0 ? '+' : ''}{sel.change.toFixed(1)})</>}. {sel.why}</> : <span class="muted">Select a point to see which assignment changed the grade and why.</span>}</p>
    </div>
  );
}

function Workload() {
  const t = today.value, start = weekStart(t);
  const budget = profile.value?.prefs?.planning?.dailyBudget ?? DEFAULT_PREFS.dailyBudget;
  const weeks = [0, 1, 2].map(w => {
    const s = addDays(start, w * 7), e = addDays(s, 6);
    const due = liveAssignments.value.filter(a => { const d = dueDayOf(a); return d && d >= s && d <= e; });
    return { s, e, n: due.length, minutes: due.reduce((m, a) => m + (a.est_minutes ?? 30), 0), tests: due.filter(a => a.kind === 'test' || a.kind === 'project' || a.importance === 'critical').length };
  });
  const cap = budget.reduce((a, b) => a + b, 0);
  const days = Array.from({ length: 14 }, (_, i) => addDays(t, i)).map(d => ({ d, items: liveAssignments.value.filter(a => dueDayOf(a) === d && a.status !== 'done') }));
  const busiest = [...days].sort((a, b) => b.items.length - a.items.length)[0];
  const maxN = Math.max(1, ...days.map(d => d.items.length));
  return (
    <section class="section">
      <div class="section-head"><h2>Workload</h2></div>
      <div class="gcards" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))' }}>
        {weeks.map((w, i) => (
          <div key={w.s} class="card pad stack" style={{ gap: 4 }}>
            <span class="label">{i === 0 ? 'This week' : i === 1 ? 'Next week' : `Week of ${monthDay(w.s)}`}</span>
            <b style={{ fontSize: 22 }}>{w.n} due</b>
            <span class="small muted">about {mins(w.minutes)} of work{w.tests ? `, ${w.tests} big` : ''}</span>
            {w.minutes > cap && <span class="badge warn" style={{ justifySelf: 'start' }}>Above your weekly limit</span>}
          </div>
        ))}
      </div>
      <div class="card pad" style={{ marginTop: 12 }}>
        <div class="label" style={{ marginBottom: 10 }}>Due in the next two weeks</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(14, 1fr)', gap: 4, alignItems: 'end', height: 90 }}>
          {days.map(x => <div key={x.d} title={`${dayLabel(x.d, t)}: ${x.items.length} due`} style={{ height: `${Math.max(4, (x.items.length / maxN) * 100)}%`, borderRadius: 4, background: x.d === busiest.d && x.items.length > 1 ? 'var(--warn)' : 'var(--line-2)' }} />)}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(14, 1fr)', gap: 4, marginTop: 4 }}>{days.map(x => <span key={x.d} class="xs faint" style={{ textAlign: 'center' }}>{weekdayShort(x.d)[0]}</span>)}</div>
        {busiest.items.length > 1 && <p class="small" style={{ marginTop: 10 }}><b>{dayLabel(busiest.d, t, { long: true })}</b> is the busiest day: {busiest.items.map(a => a.title).slice(0, 3).join(', ')}{busiest.items.length > 3 ? ` and ${busiest.items.length - 3} more` : ''}. <a class="link" href={href('/calendar')}>Plan ahead</a></p>}
      </div>
    </section>
  );
}
