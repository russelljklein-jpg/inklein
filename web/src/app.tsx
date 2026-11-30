import { useEffect, useState } from 'preact/hooks';
import { loaded, loadError, notifications, profile, reload, user, backend, now } from './data/store';
import { markRead } from './data/actions';
import { ago } from './lib/format';
import { Icon } from './ui/icons';
import { MenuHost, Panel, Toasts } from './ui/kit';
import { href, route } from './ui/router';
import { AddAssignment, AssignmentPanel, addOpen, openAssignment } from './views/assignment';
import { Assignments } from './views/assignments';
import { CalendarView } from './views/calendar';
import { Dashboard } from './views/dashboard';
import { Grades } from './views/grades';
import { Insights } from './views/insights';
import { Onboarding, SignIn } from './views/onboarding';
import { Settings } from './views/settings';

const NAV: [string, string, string][] = [['/', 'Dashboard', 'home'], ['/assignments', 'Assignments', 'list'], ['/calendar', 'Calendar', 'calendar'], ['/grades', 'Grades', 'grades'], ['/insights', 'Insights', 'insights']];

function useTheme() {
  const t = profile.value?.prefs?.theme ?? 'auto';
  useEffect(() => {
    const m = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => { document.documentElement.dataset.theme = t === 'auto' ? (m.matches ? 'dark' : 'light') : t; };
    apply(); m.addEventListener('change', apply); return () => m.removeEventListener('change', apply);
  }, [t]);
}

export function App() {
  useTheme();
  if (user.value === undefined) return <Splash />;
  if (user.value === null) return <><SignIn /><Toasts /></>;
  if (!loaded.value) return loadError.value ? <div class="center"><div class="stack" style={{ maxWidth: 420, textAlign: 'center' }}><h2>Couldn't load your data</h2><p class="muted">{loadError.value}</p><button class="btn" onClick={reload}>Try again</button></div></div> : <Splash />;
  if (!profile.value?.onboarding?.done && route.value.parts[0] !== 'settings') return <><Onboarding /><Toasts /><MenuHost /></>;
  return <Shell />;
}

function Splash() {
  return <div class="center" aria-busy="true"><div class="brand" style={{ fontSize: 22 }}><Icon name="logo" />Kestrel</div></div>;
}

function Shell() {
  const r = route.value, top = '/' + (r.parts[0] ?? '');
  const [bell, setBell] = useState(false);
  useEffect(() => { backend.track('view.' + (r.parts[0] ?? 'dashboard')); if (r.parts[0] === 'assignments' && r.parts[1]) openAssignment.value = r.parts[1]; }, [r.parts[0]]);
  const unread = notifications.value.filter(n => !n.read_at).length;
  const initials = (profile.value?.display_name ?? profile.value?.email ?? '?').split(/\s+/).map(s => s[0]).slice(0, 2).join('').toUpperCase();
  let view;
  switch (r.parts[0]) {
    case undefined: view = <Dashboard />; break;
    case 'assignments': view = <Assignments />; break;
    case 'calendar': view = <CalendarView />; break;
    case 'grades': view = <Grades courseId={r.parts[1]} />; break;
    case 'insights': view = <Insights />; break;
    case 'settings': view = <Settings section={r.parts[1]} />; break;
    default: view = <div class="empty"><h3>Page not found</h3><a class="btn" href="#/">Go to dashboard</a></div>;
  }
  const bellBtn = (
    <button class="iconbtn" aria-label={`Updates${unread ? `, ${unread} unread` : ''}`} onClick={() => setBell(!bell)} style={{ position: 'relative' }}>
      <Icon name="bell" />{unread > 0 && <span style={{ position: 'absolute', top: 6, right: 7, width: 8, height: 8, borderRadius: '50%', background: 'var(--accent)' }} />}
    </button>
  );
  return (
    <div class="shell">
      <aside class="side">
        <a class="brand" href="#/" style={{ color: 'inherit', textDecoration: 'none' }}><Icon name="logo" />Kestrel</a>
        <nav class="nav" aria-label="Main">{NAV.map(([p, l, i]) => <a key={p} href={href(p)} aria-current={top === p ? 'page' : undefined}><Icon name={i} />{l}</a>)}</nav>
        <div class="side-foot">
          <button class="nav" style={{ display: 'contents' }} />
          <div class="nav"><a href="#" onClick={e => { e.preventDefault(); setBell(!bell); }}><Icon name="bell" />Updates{unread > 0 && <span class="badge accent" style={{ marginLeft: 'auto' }}>{unread}</span>}</a></div>
          <a class="me-btn" href={href('/settings')} aria-current={top === '/settings' ? 'page' : undefined} style={{ color: 'inherit', textDecoration: 'none' }}><span class="avatar">{initials}</span><span class="grow clip small"><b>{profile.value?.display_name ?? 'You'}</b><br /><span class="faint">Settings</span></span></a>
        </div>
      </aside>
      <header class="topbar">
        <a class="brand grow" href="#/" style={{ color: 'inherit', textDecoration: 'none' }}><Icon name="logo" />Kestrel</a>
        {bellBtn}
        <a href={href('/settings')} aria-label="Settings"><span class="avatar">{initials}</span></a>
      </header>
      <main class="main view-enter" key={r.parts[0] ?? 'home'} id="main">{view}</main>
      <nav class="tabbar" aria-label="Main">{NAV.map(([p, l, i]) => <a key={p} href={href(p)} aria-current={top === p ? 'page' : undefined}><Icon name={i} />{l === 'Assignments' ? 'Work' : l}</a>)}</nav>
      {bell && <Panel title="Updates" onClose={() => setBell(false)} actions={unread ? <button class="btn small ghost" onClick={() => markRead(notifications.value.filter(n => !n.read_at).map(n => n.id))}>Mark all read</button> : undefined}>
        {!notifications.value.length ? <p class="small muted">No updates yet. New assignments, changed deadlines and new grades will show here.</p> :
          <div class="notes">{notifications.value.map(n => (
            <a key={n.id} class={'note' + (n.read_at ? '' : ' unread')} href={n.url ? href(n.url) : undefined} onClick={() => { markRead([n.id]); setBell(false); }}>
              <span class="ni"><Icon name={n.kind === 'graded' ? 'grades' : n.kind === 'due_changed' ? 'clock' : n.kind === 'new_assignment' ? 'plus' : 'bell'} /></span>
              <span><b>{n.title}</b><br /><span class="small muted">{n.body}</span> <span class="xs faint">· {ago(n.created_at, now.value)}</span></span>
            </a>))}</div>}
      </Panel>}
      <AssignmentPanel />
      {addOpen.value && <AddAssignment />}
      <MenuHost />
      <Toasts />
    </div>
  );
}
