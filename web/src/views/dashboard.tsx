/** Home: an optional computer dashboard. Pick the panels and their order in Settings → Look. */
import { pctText } from '@core/priority';
import { profile, events, sessions, notifications, now, tz } from '../data/store';
import { courseColor, courseGrades, courseName, courseShort, gpa, today, visibleCourses } from '../lib/derive';
import { addDays, ago, clock, mins, monthDay, weekdayLong, weekdayShort } from '../lib/format';
import { buildPlan, dayLoad, rows, workRows } from '../lib/work';
import { Hero, Meter } from '../ui/bits';
import { href } from '../ui/router';
import { openAssignment } from './assignment';
import { dueShort, TaskRow } from './today';

export const WIDGETS: [string, string][] = [['today', 'Today\'s list'], ['week', 'This week'], ['soon', 'Big things coming'], ['grades', 'Grades'], ['schedule', 'Today\'s schedule'], ['updates', 'Updates']];
export const DEFAULT_WIDGETS = ['today', 'week', 'soon', 'grades'];

const bigSoon = (t: string) => rows.value.filter(r => r.a.status !== 'done' && r.due && r.due >= t && r.due <= addDays(t, 14) && (r.a.kind === 'test' || r.a.kind === 'project' || r.a.kind === 'essay' || (r.worth ?? 0) >= 0.08))
  .sort((x, y) => (x.dueMs ?? 0) - (y.dueMs ?? 0)).slice(0, 6);

export function Dashboard() {
  const t = today.value;
  const list = profile.value?.prefs?.dashboard?.widgets ?? DEFAULT_WIDGETS;
  const plan = buildPlan(workRows.value, t);
  const W: Record<string, () => preact.JSX.Element> = {
    today: () => (
      <section class="card widget wide">
        <div class="w-head"><h3>Today</h3><a class="link plain" href={href('/')}>Open list</a></div>
        {plan.today.length ? plan.today.slice(0, 6).map((r, i) => <TaskRow key={r.key} r={r} t={t} i={i} />) : <p class="small muted">Nothing left today.</p>}
        {plan.today.length > 6 && <a class="more-row" href={href('/')}>{plan.today.length - 6} more</a>}
      </section>
    ),
    week: () => {
      const days = Array.from({ length: 7 }, (_, i) => addDays(t, i));
      return (
        <section class="card widget">
          <div class="w-head"><h3>This week</h3></div>
          <div class="wk">{days.map(d => { const l = dayLoad(plan.byDay.get(d) ?? (d === t ? plan.today : []), d); return (
            <a key={d} class="wk-d" href={href('/')}><b>{d === t ? 'Today' : weekdayShort(d)}</b><Meter level={l.level} large /><span>{l.minutes ? mins(l.minutes) : 'Free'}</span></a>); })}</div>
        </section>
      );
    },
    soon: () => {
      const big = bigSoon(t);
      return (
        <section class="card widget">
          <div class="w-head"><h3>Big things coming</h3></div>
          {big.length ? big.map(r => <button key={r.a.id} class="w-row" style={{ '--c': courseColor(r.a.course_id) }} onClick={() => (openAssignment.value = r.a.id)}>
            <span class="grow"><b>{r.a.title}</b><small>{courseShort(courseGrades.value.get(r.a.course_id ?? '')?.course)}, due {dueShort(r, t)}</small></span>
            {r.worth != null && <span class="stat"><b>{pctText(r.worth)}</b><small>grade</small></span>}</button>) : <p class="small muted">Nothing big in the next two weeks.</p>}
        </section>
      );
    },
    grades: () => (
      <section class="card widget">
        <div class="w-head"><h3>Grades</h3>{gpa.value && profile.value?.prefs?.showGpa !== false && <span class="small"><b>{gpa.value.value.toFixed(2)}</b> GPA</span>}</div>
        {visibleCourses.value.map(c => { const g = courseGrades.value.get(c.id)!.shown; return (
          <a key={c.id} class="w-row" href={href(`/grades/${c.id}`)} style={{ '--c': courseColor(c.id) }}><span class="grow"><b>{courseName(c)}</b></span><span class="small muted">{g.percent != null ? g.percent.toFixed(1) + '%' : ''}</span><b class="w-letter">{g.letter ?? '–'}</b></a>); })}
      </section>
    ),
    schedule: () => {
      const z = tz.value;
      const items = [...events.value.filter(e => e.starts_at && !e.all_day && new Date(e.starts_at).toLocaleDateString('en-CA', { timeZone: z }) === t).map(e => ({ at: +new Date(e.starts_at!), end: +new Date(e.ends_at!), title: e.title ?? 'Event' })),
        ...sessions.value.filter(s => new Date(s.starts_at).toLocaleDateString('en-CA', { timeZone: z }) === t).map(s => ({ at: +new Date(s.starts_at), end: +new Date(s.ends_at), title: s.title ?? 'Study' }))].sort((a, b) => a.at - b.at);
      return (
        <section class="card widget">
          <div class="w-head"><h3>{weekdayLong(t)}, {monthDay(t)}</h3><a class="link plain" href={href('/calendar')}>Calendar</a></div>
          {items.length ? items.map((e, i) => <div key={i} class="w-row" style={{ '--c': 'var(--ink-3)' }}><span class="small muted" style={{ width: 120 }}>{clock(e.at, z)}–{clock(e.end, z)}</span><b class="grow">{e.title}</b></div>) : <p class="small muted">Nothing on the calendar today.</p>}
        </section>
      );
    },
    updates: () => (
      <section class="card widget">
        <div class="w-head"><h3>Updates</h3></div>
        {notifications.value.slice(0, 5).map(n => <a key={n.id} class="w-row" href={n.url ? href(n.url) : undefined} style={{ '--c': 'var(--ink-3)' }}><b class="grow">{n.title}</b><span class="xs faint">{ago(n.created_at, now.value)}</span></a>)}
        {!notifications.value.length && <p class="small muted">Nothing new.</p>}
      </section>
    ),
  };
  // Two independent columns so a tall panel never leaves a hole beside it. Each panel goes to the shorter column.
  const keys = list.filter(k => W[k]);
  // Rough heights in pixels: header plus rows.
  const est: Record<string, number> = {
    today: 64 + Math.max(1, Math.min(plan.today.length, 6)) * 82 + (plan.today.length > 6 ? 40 : 0), week: 150,
    soon: 64 + Math.max(1, Math.min(bigSoon(t).length, 6)) * 62, grades: 64 + visibleCourses.value.length * 44,
    schedule: 64 + 3 * 40, updates: 64 + Math.max(1, Math.min(notifications.value.length, 5)) * 40,
  };
  const cols: string[][] = [[], []], h = [0, 0];
  for (const k of keys) { const c = h[0] <= h[1] ? 0 : 1; cols[c].push(k); h[c] += est[k] ?? 3; }
  return (
    <div>
      <Hero page="home" title="Home" sub={`${weekdayLong(t)}, ${monthDay(t)}`} />
      <div class="page"><div class="dash stagger">{cols.map((col, ci) => <div key={ci} class="dash-col">{col.map(k => <div key={k} class="dash-w" style={{ '--i': keys.indexOf(k), order: keys.indexOf(k) }}>{W[k]()}</div>)}</div>)}</div></div>
    </div>
  );
}
