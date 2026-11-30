import { useEffect, useRef, useState } from 'preact/hooks';
import { loaded, loadError, notifications, profile, reload, user, backend, now, events, sessions, tz } from './data/store';
import { markRead } from './data/actions';
import { addDays, ago, clock, weekdayLong } from './lib/format';
import { liveAssignments, today, visibleCourses } from './lib/derive';
import { page } from './lib/look';
import { rows, buildPlan } from './lib/work';
import { Icon } from './ui/icons';
import { MenuHost, Panel, Toasts } from './ui/kit';
import { href, route } from './ui/router';
import { AddAssignment, AssignmentPanel, addOpen, openAssignment } from './views/assignment';
import { CalendarView } from './views/calendar';
import { Grades } from './views/grades';
import { Insights } from './views/insights';
import { Onboarding, SignIn } from './views/onboarding';
import { Settings } from './views/settings';
import { Today } from './views/today';

const TABS: [string, string][] = [['/', 'Today'], ['/calendar', 'Calendar'], ['/grades', 'Grades'], ['/insights', 'Insights']];

export function App() {
  useEffect(() => { if (loaded.value || user.value === null || loadError.value) hideSplash(); }, [loaded.value, user.value, loadError.value]);
  if (user.value === undefined) return null;
  if (user.value === null) return <><SignIn /><Toasts /></>;
  if (!loaded.value) return loadError.value ? <div class="center"><div class="stack" style={{ maxWidth: 420, textAlign: 'center' }}><h2>Couldn't load your work</h2><p class="muted">{loadError.value}</p><button class="btn primary" onClick={reload}>Try again</button></div></div> : null;
  if (!profile.value?.onboarding?.done && route.value.parts[0] !== 'settings') return <><Onboarding /><Toasts /><MenuHost /></>;
  return <Shell />;
}

/** The boot screen lives in index.html so it shows before any script runs; fade it out once there's something to show. */
function hideSplash() {
  const s = document.getElementById('splash');
  if (!s || s.classList.contains('out')) return;
  s.classList.add('out');
  setTimeout(() => s.remove(), 500);
}

/** One live fact under each tab name. */
function tabFacts(): string[] {
  const t = today.value, plan = buildPlan(rows.value, t);
  const left = plan.today.length;
  const nextEv = [...events.value.filter(e => e.starts_at && !e.all_day).map(e => ({ at: +new Date(e.starts_at!), title: e.title ?? 'Event' })),
    ...sessions.value.map(s => ({ at: +new Date(s.starts_at), title: 'Study' }))].filter(e => e.at > now.value && e.at < now.value + 864e5 * 2).sort((a, b) => a.at - b.at)[0];
  const test = liveAssignments.value.filter(a => a.status !== 'done' && a.kind === 'test' && (a.due_at || a.due_date)).map(a => ({ a, d: a.due_date ?? new Date(a.due_at!).toLocaleDateString('en-CA', { timeZone: tz.value }) }))
    .filter(x => x.d >= t && x.d <= addDays(t, 6)).sort((x, y) => x.d.localeCompare(y.d))[0];
  const n = visibleCourses.value.length;
  return [
    left ? `${left} left` : 'All done',
    nextEv ? `${nextEv.title.split(' ')[0]} ${clock(nextEv.at, tz.value)}` : new Date(now.value).toLocaleDateString('en-US', { timeZone: tz.value, month: 'short', day: 'numeric' }),
    `${n} ${n === 1 ? 'class' : 'classes'}`,
    test ? `Test ${test.d === addDays(t, 1) ? 'tmrw' : test.d === t ? 'today' : weekdayLong(test.d).slice(0, 3)}` : 'Your week',
  ];
}

function Shell() {
  const r = route.value, top = '/' + (r.parts[0] ?? '');
  const [bell, setBell] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  // Entrance animations play when a page opens, not when something on it changes later.
  const key = top + (r.parts[1] ?? '');
  const entered = useRef({ key: '', at: 0 });
  if (entered.current.key !== key) entered.current = { key, at: Date.now() };
  const [, tick] = useState(0);
  const entering = Date.now() - entered.current.at < 1400;
  useEffect(() => { backend.track('view.' + (r.parts[0] ?? 'today')); if (r.parts[0] === 'assignments' && r.parts[1]) openAssignment.value = r.parts[1]; scrollTo(0, 0); const id = setTimeout(() => tick(n => n + 1), 1450); return () => clearTimeout(id); }, [key]);
  useEffect(() => {
    const f = () => { const photoLook = document.documentElement.dataset.look === 'classic' || document.documentElement.dataset.look === 'glass'; setScrolled(scrollY > (photoLook ? 150 : 8)); };
    f(); addEventListener('scroll', f, { passive: true }); return () => removeEventListener('scroll', f);
  }, []);
  const unread = notifications.value.filter(n => !n.read_at).length;
  const initials = (profile.value?.display_name ?? profile.value?.email ?? '?').split(/\s+/).map(s => s[0]).slice(0, 2).join('').toUpperCase();
  let view;
  switch (r.parts[0]) {
    case undefined: case 'assignments': view = <Today />; break;
    case 'calendar': view = <CalendarView />; break;
    case 'grades': view = <Grades courseId={r.parts[1]} />; break;
    case 'insights': view = <Insights />; break;
    case 'settings': view = <Settings section={r.parts[1]} />; break;
    default: view = <div class="page"><div class="empty" style={{ marginTop: 40 }}><h3>Page not found</h3><a class="btn" href="#/">Go to Today</a></div></div>;
  }
  const idx = TABS.findIndex(([p]) => p === top || (p === '/' && top === '/assignments'));
  const facts = tabFacts();
  const title = { today: 'Today', calendar: 'Calendar', grades: 'Grades', insights: 'Insights', settings: 'You' }[page.value];
  return (
    <div class="shell">
      <div class="backdrop" aria-hidden="true" />
      <header class={'appbar' + (scrolled ? ' scrolled' : '') + (r.parts[0] === 'grades' && r.parts[1] ? ' solid' : '')}>
        <a class="mark" href="#/" aria-label="Kestrel, go to Today"><Icon name="logo" /><span>Kestrel</span></a>
        <span class="where" aria-hidden="true">{title}</span>
        <button class="iconbtn" aria-label={`Updates${unread ? `, ${unread} unread` : ''}`} onClick={() => setBell(!bell)}><Icon name="bell" />{unread > 0 && <span class="pip" />}</button>
        <a href={href('/settings')} aria-label="Your settings and look" style={{ color: 'inherit' }}><span class="avatar">{initials}</span></a>
      </header>
      <main class={'main' + (entering ? ' enter' : '')} key={top + (r.parts[1] ?? '')} id="main">{view}</main>
      {page.value !== 'settings' && <button class="fab" aria-label="Add a task" onClick={() => (addOpen.value = {})}><Icon name="plus" /></button>}
      <nav class="tabbar" aria-label="Sections">
        <div class="tabs-in" style={{ '--i': Math.max(0, idx) }}>
          <span class="tab-ind" aria-hidden="true" style={idx < 0 ? { opacity: 0 } : undefined} />
          {TABS.map(([p, l], i) => <a key={p} class="tab" href={href(p)} aria-current={i === idx ? 'page' : undefined}><b>{l}</b><small>{facts[i]}</small></a>)}
        </div>
      </nav>
      {bell && <Panel title="Updates" onClose={() => setBell(false)} actions={unread ? <button class="btn small ghost" onClick={() => markRead(notifications.value.filter(n => !n.read_at).map(n => n.id))}>Mark all read</button> : undefined}>
        {!notifications.value.length ? <p class="small muted">No updates yet. New assignments, changed deadlines and new grades show up here.</p> :
          <div class="notes">{notifications.value.map(n => (
            <a key={n.id} class={'note' + (n.read_at ? '' : ' unread')} href={n.url ? href(n.url) : undefined} onClick={() => { markRead([n.id]); setBell(false); }}>
              <span class="ni"><Icon name={n.kind === 'graded' ? 'grades' : n.kind === 'due_changed' ? 'clock' : n.kind === 'new_assignment' ? 'plus' : 'bell'} /></span>
              <span><b>{n.title}</b><br /><span class="small muted">{n.body}</span> <span class="xs faint">{ago(n.created_at, now.value)}</span></span>
            </a>))}</div>}
      </Panel>}
      <AssignmentPanel />
      {addOpen.value && <AddAssignment />}
      <MenuHost />
      <Toasts />
    </div>
  );
}
