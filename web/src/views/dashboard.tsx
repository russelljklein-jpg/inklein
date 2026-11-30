/** Dashboard: what to focus on right now. Today first, then the week, then grades and recent changes. */
import { useState } from 'preact/hooks';
import { markRead, syncNow, updatePrefs } from '../data/actions';
import { notifications, now, profile, sessions, tz } from '../data/store';
import { courseGrades, courseShort, displayName, dueDayOf, dueMsOf, isOverdue, lastSync, liveAssignments, syncProblem, today, visibleCourses, courseColor, courseTimeline } from '../lib/derive';
import { addDays, ago, clock, dayLabel, greeting, mins, pct, weekdayShort } from '../lib/format';
import { weekDays } from '@core/dates';
import { weekLoad, DEFAULT_PREFS } from '@core/plan';
import { Icon } from '../ui/icons';
import { Empty, Switch } from '../ui/kit';
import { go, href } from '../ui/router';
import { addOpen, Card, openAssignment } from './assignment';
import { Tip } from './tips';
import { assignments } from '../data/store';

export function SyncPill() {
  const [busy, setBusy] = useState(false);
  const prob = syncProblem.value;
  if (prob) return <a class="sync-pill bad" href={href('/settings/connections')}><Icon name="alert" />{prob.status === 'restricted' ? 'Blocked by school' : prob.status === 'expired' ? 'Reconnect Google' : 'Sync problem'}</a>;
  if (!lastSync.value) return null;
  return (
    <button class={'sync-pill' + (busy ? ' spin' : '')} title="Sync now" onClick={async () => { setBusy(true); await syncNow(); setBusy(false); }}>
      <Icon name="sync" />{busy ? 'Syncing…' : `Synced ${ago(lastSync.value, now.value)}`}
    </button>
  );
}

export function Dashboard() {
  const t = today.value, p = profile.value;
  const dash = { grades: true, updates: true, week: true, ...(p?.prefs?.dashboard ?? {}) };
  const [customize, setCustomize] = useState(false);
  const live = liveAssignments.value;
  const open = live.filter(a => a.status !== 'done');
  const overdue = open.filter(isOverdue).sort((a, b) => (dueMsOf(a) ?? 0) - (dueMsOf(b) ?? 0));
  const dueToday = live.filter(a => dueDayOf(a) === t && !isOverdue(a)).sort((a, b) => (dueMsOf(a) ?? 0) - (dueMsOf(b) ?? 0));
  const plannedToday = open.filter(a => a.planned_on === t && dueDayOf(a) !== t && !isOverdue(a));
  const soon = open.filter(a => { const d = dueDayOf(a); return d && d > t && d <= addDays(t, 3) && a.planned_on !== t && (a.importance === 'high' || a.importance === 'critical'); });
  const mySessions = sessions.value.filter(s => s.starts_at.slice(0, 10) >= addDays(t, -1) && new Date(s.starts_at).toLocaleDateString('en-CA', { timeZone: tz.value }) === t).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const doneToday = dueToday.filter(a => a.status === 'done').length;
  const leftToday = [...dueToday.filter(a => a.status !== 'done'), ...plannedToday].reduce((m, a) => m + (a.est_minutes ?? 0), 0);
  const nothing = !overdue.length && !dueToday.length && !plannedToday.length && !mySessions.length;
  return (
    <div>
      <div class="page-head greet">
        <div class="grow">
          <h1>{greeting(now.value, tz.value)}{displayName.value ? `, ${displayName.value}` : ''}</h1>
          <p class="muted">{new Date(now.value).toLocaleDateString('en-US', { timeZone: tz.value, weekday: 'long', month: 'long', day: 'numeric' })}
            {leftToday > 0 && <>. About {mins(leftToday)} of work today.</>}</p>
        </div>
        <SyncPill />
      </div>
      <Tip id="dashboard" title="Your day at a glance">Today shows what's due today, anything overdue, and work you planned for today. Tap the box to mark something done, or ⋯ for more options.</Tip>
      <div class="dash">
        <div>
          <section>
            <div class="section-head"><h2>Today</h2>{dueToday.length > 0 && <span class="small muted">{doneToday}/{dueToday.length} due today done</span>}</div>
            {nothing ? <Empty title="Nothing due today">{open.length ? 'Get ahead on something coming up, or take the night off.' : 'You\'re all caught up.'}</Empty> : (
              <div class="stack" style={{ gap: 14 }}>
                {overdue.length > 0 && <div><div class="group-head bad"><h3>Overdue</h3><span class="count">{overdue.length}</span></div><div class="alist">{overdue.slice(0, 6).map(a => <Card key={a.id} a={a} />)}</div></div>}
                {dueToday.length > 0 && <div><div class="group-head"><h3>Due today</h3></div><div class="alist">{dueToday.map(a => <Card key={a.id} a={a} />)}</div></div>}
                {plannedToday.length > 0 && <div><div class="group-head"><h3>Planned for today</h3><span class="count">due later</span></div><div class="alist">{plannedToday.map(a => <Card key={a.id} a={a} />)}</div></div>}
                {mySessions.length > 0 && <div><div class="group-head"><h3>Study sessions</h3></div><div class="alist">{mySessions.map(s => {
                  const a = assignments.value.find(x => x.id === s.assignment_id);
                  return <button key={s.id} class="ag-item session" style={{ '--c': courseColor(a?.course_id ?? null) }} onClick={() => a ? (openAssignment.value = a.id) : go('/calendar')}>
                    <time>{clock(s.starts_at, tz.value)}</time><span class="clip"><b>{s.title ?? a?.title ?? 'Study'}</b></span><span class="xs faint">{mins(Math.round((+new Date(s.ends_at) - +new Date(s.starts_at)) / 6e4))}</span></button>;
                })}</div></div>}
              </div>
            )}
            {soon.length > 0 && <div style={{ marginTop: 18 }}><div class="group-head"><h3>Coming up soon</h3><span class="count">important, in the next 3 days</span></div><div class="alist">{soon.slice(0, 4).map(a => <Card key={a.id} a={a} compact />)}</div></div>}
            <button class="btn ghost small" style={{ marginTop: 10 }} onClick={() => (addOpen.value = { due_date: t })}><Icon name="plus" />Add something</button>
          </section>
          {dash.week && <WeekStrip />}
        </div>
        <div>
          {dash.grades && <GradesMini />}
          {dash.updates && <Updates />}
          <div class="section"><button class="link" onClick={() => setCustomize(!customize)}>{customize ? 'Done customizing' : 'Customize this page'}</button>
            {customize && <div class="card pad" style={{ marginTop: 10 }}>
              {([['week', 'This week'], ['grades', 'Grades'], ['updates', 'Recent updates']] as const).map(([k, l]) => (
                <div class="set-row" key={k}><span class="grow">{l}</span><Switch label={`Show ${l}`} on={dash[k]} onChange={v => updatePrefs({ dashboard: { ...dash, [k]: v } })} /></div>))}
            </div>}
          </div>
        </div>
      </div>
    </div>
  );
}

function WeekStrip() {
  const t = today.value, days = weekDays(t);
  const live = liveAssignments.value;
  const budget = DEFAULT_PREFS.dailyBudget;
  const load = weekLoad(live.filter(a => dueDayOf(a)).map(a => ({ id: a.id, title: a.title, dueDay: dueDayOf(a)!, plannedOn: a.planned_on, minutes: a.est_minutes ?? 30, importance: a.importance ?? 'normal', done: a.status === 'done' })), days, t, { dailyBudget: profile.value?.prefs?.planning?.dailyBudget ?? budget });
  return (
    <section class="section">
      <div class="section-head"><h2>This week</h2><a class="link" href={href('/assignments?view=week')}>Open week</a></div>
      <div class="weekstrip">
        {days.map((d, i) => {
          const due = live.filter(a => dueDayOf(a) === d), done = due.filter(a => a.status === 'done').length, l = load[i];
          return (
            <a key={d} class={'wday' + (d === t ? ' today' : '') + (d < t ? ' past' : '')} href={href('/assignments?view=week')} aria-label={`${dayLabel(d, t, { long: true })}: ${due.length} due, ${done} done`} style={{ color: 'inherit', textDecoration: 'none' }}>
              <span class="d1">{weekdayShort(d)}</span><span class="d2">{+d.slice(8)}</span>
              <span class="bar" title={`${mins(l.minutes)} of work`}><i class={l.level === 'heavy' ? 'heavy' : ''} style={{ width: `${Math.min(100, (l.minutes / l.budget) * 100)}%` }} /></span>
              <span class="n">{due.length ? `${done}/${due.length}` : '–'}</span>
            </a>
          );
        })}
      </div>
      <p class="xs faint" style={{ marginTop: 8 }}>Numbers are work due each day (done/total). Bars show planned work against your daily limit.</p>
    </section>
  );
}

function GradesMini() {
  const rows = visibleCourses.value.map(c => ({ c, g: courseGrades.value.get(c.id)! })).filter(x => x.g && (x.g.result.percent != null || x.g.policy?.method === 'manual'));
  if (!rows.length) return null;
  return (
    <section>
      <div class="section-head"><h2>Grades</h2><a class="link" href={href('/grades')}>All grades</a></div>
      <div class="card glist" style={{ padding: '2px 14px' }}>
        {rows.map(({ c, g }) => {
          const tl = courseTimeline(c.id), recent = tl.filter(p => +new Date(p.at) > now.value - 7 * 864e5);
          const delta = recent.length && tl.length > recent.length ? (g.result.percent ?? 0) - (tl[tl.length - recent.length - 1].percent ?? 0) : null;
          return (
            <a key={c.id} class="grow-row" href={href(`/grades/${c.id}`)}>
              <span class="dot" style={{ '--c': c.color }} />
              <span class="g-name clip">{courseShort(c)}{g.result.provisional && <span class="badge outline" style={{ marginLeft: 8 }}>estimate</span>}</span>
              <span class="g-val num"><b>{g.result.letter ?? '–'}</b> <span class="small muted">{pct(g.result.percent)}</span>
                {delta != null && Math.abs(delta) >= 0.1 && <span class={'trend ' + (delta > 0 ? 'up' : 'down')}> {delta > 0 ? '▲' : '▼'}{Math.abs(delta).toFixed(1)}</span>}</span>
            </a>
          );
        })}
      </div>
    </section>
  );
}

function Updates() {
  const list = notifications.value.slice(0, 5);
  if (!list.length) return null;
  const unread = list.filter(n => !n.read_at).map(n => n.id);
  return (
    <section class="section">
      <div class="section-head"><h2>Recent updates</h2>{unread.length > 0 && <button class="link" onClick={() => markRead(unread)}>Mark all read</button>}</div>
      <div class="notes">
        {list.map(n => (
          <a key={n.id} class={'note' + (n.read_at ? '' : ' unread')} href={n.url ? href(n.url) : undefined} onClick={() => markRead([n.id])}>
            <span class="ni"><Icon name={n.kind === 'graded' ? 'grades' : n.kind === 'due_changed' ? 'clock' : n.kind === 'new_assignment' ? 'plus' : 'bell'} /></span>
            <span><b>{n.title}</b><br /><span class="small muted">{n.body}</span> <span class="xs faint">· {ago(n.created_at, now.value)}</span></span>
          </a>
        ))}
      </div>
    </section>
  );
}
