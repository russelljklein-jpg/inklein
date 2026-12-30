import { DesktopHandoff } from './views/desktop';
import { isDesktop } from './lib/desktop';
import { InstallSheet, IosInstallBanner } from './ui/install';
import { offlineSince } from './data/offline';
import { signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { loaded, loadError, notifications, profile, reload, user, backend, now, events, sessions, settings, tz, notes } from './data/store';
import { autoSync, markRead, moveDevicePhoto } from './data/actions';
import { addDays, ago, clock, weekdayLong } from './lib/format';
import { courseShort, courseTimeline, liveAssignments, today, visibleCourses } from './lib/derive';
import { look, page, photoData, preloadPhotos } from './lib/look';
import { workRows, buildPlan } from './lib/work';
import { Mark, Wordmark } from './ui/brand';
import { Icon } from './ui/icons';
import { AskHost, MenuHost, Panel, Toasts, openMenu } from './ui/kit';
import { go, href, route } from './ui/router';
import { SplitHost } from './views/split';
import { AddAssignment, AssignmentPanel, addOpen, openAssignment } from './views/assignment';
import { CalendarView, useWide } from './views/calendar';
import { Dashboard } from './views/dashboard';
import { FolderPicker, NewFolder, SelectBar, clearSelect, selecting } from './views/folders';
import { Grades } from './views/grades';
import { Insights } from './views/insights';
import { RecapPage } from './views/recap';
import { FolderPage, NotesButton, NotesWindow, newNote, notesOpen } from './views/notes';
import { ClassroomWindow } from './views/classroomwin';
import { Onboarding, Terms, needsTerms } from './views/onboarding';
import { Landing } from './views/landing';
import { HELP, guideFor } from './views/guides';
import { PrintHost } from './views/print';
import { ReportHost, SupportLink, openReport, supportMail } from './views/report';
import { Search, searchOpen } from './views/search';
import { Settings } from './views/settings';
import { Admin } from './views/admin';
import { Today, addMenu } from './views/today';
import { TourHost, replayAll, startTour, tourKey, toursOff, turnToursOff, useAutoTour } from './views/tour';

const maint = () => { const m = settings.value.maintenance as { on?: boolean; message?: string } | undefined; return m?.on ? (m.message || 'Inklein is being updated. Syncing may pause for a bit.') : ''; };

export function App() {
  const handoff = route.value.parts[0] === 'desktop' && !isDesktop;
  useEffect(() => { if (handoff || loaded.value || user.value === null || loadError.value) hideSplash(); }, [handoff, loaded.value, user.value, loadError.value]);
  if (handoff) return <DesktopHandoff />;   // a browser tab finishing for the desktop app
  if (user.value === undefined) return null;
  if (user.value === null) return <><Landing /><Toasts /></>;
  if (!loaded.value) return loadError.value ? <div class="center"><div class="stack" style={{ maxWidth: 420, textAlign: 'center' }}><h2>Couldn't load your work</h2><p class="muted">{loadError.value}</p><button class="btn primary" onClick={reload}>Try again</button><p class="small muted">Keeps happening? Email <SupportLink subject="Inklein won't load" /></p></div></div> : null;
  if (needsTerms()) return <><Terms /><Toasts /></>;
  if (!profile.value?.onboarding?.done && route.value.parts[0] !== 'settings') return <><Onboarding /><ReportHost /><Toasts /><MenuHost /><AskHost /></>;
  return <Shell />;
}

/** The boot screen lives in index.html so it shows before any script runs; fade it out once there's something to show. */
function hideSplash() {
  const s = document.getElementById('splash');
  if (!s || s.dataset.leaving) return;
  s.dataset.leaving = '1';
  // Wait for the type (so nothing reflows when the fonts swap in) and for the first frame of the app to be drawn,
  // then fade. Never longer than a second and a half.
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  const ready = Promise.race([fonts ? fonts.ready : Promise.resolve(), new Promise(r => setTimeout(r, 1500))]);
  ready.then(() => requestAnimationFrame(() => requestAnimationFrame(() => {
    // Finish the bar, then fade. The page underneath gets one short welcome as the boot screen lifts.
    const bar = s.querySelector<HTMLElement>('.ld-bar i');
    if (bar) { bar.dataset.done = '1'; bar.style.transition = 'transform .26s cubic-bezier(.3, 0, .2, 1)'; bar.style.transform = 'scaleX(1)'; }
    setTimeout(() => {
      const root = document.documentElement;
      // The welcome never gets in the way: any touch, click or key ends it on the spot.
      const end = () => { root.classList.remove('intro'); removeEventListener('pointerdown', end, true); removeEventListener('keydown', end, true); };
      root.classList.add('intro'); setTimeout(end, 1400);
      addEventListener('pointerdown', end, true); addEventListener('keydown', end, true);
      s.classList.add('out');
      setTimeout(() => s.remove(), 500);
    }, bar ? 240 : 0);
  })));
}

function fmtKept(at: number) {
  const d = new Date(at), sameDay = d.toDateString() === new Date().toDateString();
  const t = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return sameDay ? t : `${d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}, ${t}`;
}

/** Where to go back to when leaving Settings. */
const lastPage = signal('/');

/** One live fact under each tab name. */
function tabFacts(): Record<string, string> {
  const t = today.value, plan = buildPlan(workRows.value, t);
  const left = plan.today.length;
  const nextEv = [...events.value.filter(e => e.starts_at && !e.all_day).map(e => ({ at: +new Date(e.starts_at!), title: e.title ?? 'Event' })),
    ...sessions.value.map(s => ({ at: +new Date(s.starts_at), title: s.title ?? 'Study' }))].filter(e => e.at > now.value && e.at < now.value + 864e5 * 2).sort((a, b) => a.at - b.at)[0];
  const test = liveAssignments.value.filter(a => a.status !== 'done' && a.kind === 'test' && (a.due_at || a.due_date)).map(a => ({ a, d: a.due_date ?? new Date(a.due_at!).toLocaleDateString('en-CA', { timeZone: tz.value }) }))
    .filter(x => x.d >= t && x.d <= addDays(t, 6)).sort((x, y) => x.d.localeCompare(y.d))[0];
  const n = visibleCourses.value.length;
  return {
    '/dashboard': 'Overview',
    '/': left ? `${left} left` : 'All done',
    '/calendar': nextEv ? `${nextEv.title.split(' ')[0]} ${clock(nextEv.at, tz.value)}` : new Date(now.value).toLocaleDateString('en-US', { timeZone: tz.value, month: 'short', day: 'numeric' }),
    '/grades': `${n} ${n === 1 ? 'class' : 'classes'}`,
    '/insights': test ? `Test ${test.d === addDays(t, 1) ? 'tmrw' : test.d === t ? 'today' : weekdayLong(test.d).slice(0, 3)}` : 'Your week',
    '/notes': `${notes.value.length} ${notes.value.length === 1 ? 'note' : 'notes'}`,
  };
}

function Shell() {
  const r = route.value, top = '/' + (r.parts[0] ?? '');
  const wide = useWide();
  const dash = wide && !!profile.value?.prefs?.dashboard?.on;
  const [bell, setBell] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  // Entrance animations play when a page opens, not when something on it changes later.
  const key = top + (r.parts[1] ?? '');
  const entered = useRef({ key: '', at: 0 });
  if (entered.current.key !== key) entered.current = { key, at: Date.now() };
  const [, tick] = useState(0);
  const entering = Date.now() - entered.current.at < 1400;
  // The old Notes page now opens the notes window over Today.
  useEffect(() => { if (r.parts[0] === 'notes' && !r.parts[1]) { notesOpen.value = true; go('/'); } }, [key]);
  // A new page opens at the top, set before the browser draws it, so it never shows at the old page's scroll and then jumps.
  useLayoutEffect(() => { if (scrollY) scrollTo(0, 0); }, [key]);
  // Again when a photo is picked or its full-size copy arrives, so every tab's photo is ready before it's opened.
  useEffect(() => { preloadPhotos(); }, [look.value.photo, look.value.photos, photoData.value]);
  useEffect(() => {
    backend.track('view.' + (r.parts[0] ?? 'today'));
    if (r.parts[0] === 'assignments' && r.parts[1]) openAssignment.value = r.parts[1];
    if (r.parts[0] !== 'settings') lastPage.value = location.hash.slice(1) || '/';
    if (dash && !r.parts[0]) { let once = false; try { once = !!sessionStorage.getItem('inklein.dashOnce'); sessionStorage.setItem('inklein.dashOnce', '1'); } catch { /* fine */ } if (!once) go('/dashboard'); }
    clearSelect();
    autoSync('page');
    const id = setTimeout(() => tick(n => n + 1), 1450); return () => clearTimeout(id);
  }, [key]);
  useEffect(() => {
    const f = () => { const photoLook = document.documentElement.dataset.look === 'classic' || document.documentElement.dataset.look === 'glass'; setScrolled(scrollY > (document.documentElement.dataset.header === 'deep' ? 24 : photoLook ? 150 : 8)); };
    f(); addEventListener('scroll', f, { passive: true }); return () => removeEventListener('scroll', f);
  }, []);
  useAutoTour();
  useEffect(() => { moveDevicePhoto().catch(() => {}); }, []);
  const unread = notifications.value.filter(n => !n.read_at).length;
  const initials = (profile.value?.display_name ?? profile.value?.email ?? '?').split(/\s+/).map(s => s[0]).slice(0, 2).join('').toUpperCase();
  let view;
  switch (r.parts[0]) {
    case undefined: case 'assignments': view = <Today />; break;
    case 'dashboard': view = <Dashboard />; break;
    case 'calendar': view = <CalendarView />; break;
    case 'grades': view = <Grades courseId={r.parts[1]} />; break;
    case 'insights': view = <Insights />; break;
    case 'recap': view = <RecapPage play={r.parts[1] === 'play'} />; break;
    case 'notes': view = r.parts[1] ? <FolderPage folderId={r.parts[1]} /> : <Today />; break;
    case 'settings': view = <Settings section={r.parts[1]} onClose={() => go(lastPage.value)} />; break;
    case 'admin': view = profile.value?.role === 'admin' ? <Admin section={r.parts[1]} /> : <div class="page"><div class="empty" style={{ marginTop: 40 }}><h3>Admins only</h3></div></div>; break;
    default: view = <div class="page"><div class="empty" style={{ marginTop: 40 }}><h3>Page not found</h3><a class="btn" href="#/">Go to Today</a></div></div>;
  }
  const TABS: [string, string][] = [...(dash ? [['/dashboard', 'Home'] as [string, string]] : []), ['/', 'Today'], ['/calendar', 'Calendar'], ['/grades', 'Grades'], ['/insights', 'Insights']];
  const idx = TABS.findIndex(([p]) => p === top || (p === '/' && top === '/assignments') || (p === '/insights' && top === '/recap'));
  const facts = tabFacts();
  const title = r.parts[0] === 'dashboard' ? 'Home' : r.parts[0] === 'recap' ? 'Weekly recap' : { today: 'Today', calendar: 'Calendar', grades: 'Grades', insights: 'Insights', notes: 'Notes', settings: 'You' }[page.value];
  const guide = guideFor(tourKey());
  const help = (e: MouseEvent) => openMenu(e, [
    ...(guide ? [{ label: `Guide: ${guide.title}`, icon: 'doc', href: guide.path, external: true }] : []),
    { label: 'All guides and answers', icon: 'help', href: HELP, external: true },
    { sep: true, label: '' },
    ...(tourKey() ? [{ label: 'Show me this page', icon: 'sparkle', run: () => startTour() }] : []),
    toursOff() ? { label: 'Turn page tutorials on', icon: 'check', run: replayAll } : { label: 'Turn page tutorials off', icon: 'close', run: turnToursOff },
    { sep: true, label: '' },
    { label: 'Report a problem', icon: 'flag', run: () => openReport() },
    { label: 'Email support', icon: 'mail', href: supportMail() },
  ]);
  return (
    <div class={'shell' + (r.parts[0] === 'calendar' ? ' on-cal' : '') + (maint() || offlineSince.value != null ? '' : ' flush')}>
      <div class="backdrop" aria-hidden="true" />
      <header class={'appbar' + (scrolled ? ' scrolled' : '')}>
        <a class="mark" href="#/" aria-label="Inklein, go to Today"><Wordmark /><Mark small /></a>
        <span class="where" aria-hidden="true">{title}</span>
        <NotesButton />
        <button class="iconbtn" aria-label="Search" title="Search (/)" onClick={() => (searchOpen.value = true)}><Icon name="search" /></button>
        <button class="iconbtn" aria-label="Help and tips" onClick={help}><Icon name="help" /></button>
        <button class="iconbtn" aria-label={`Updates${unread ? `, ${unread} unread` : ''}`} onClick={() => setBell(!bell)}><Icon name="bell" />{unread > 0 && <span class="pip" />}</button>
        <a href={href('/settings')} aria-label="Your settings and look" style={{ color: 'inherit' }}><span class="avatar">{initials}</span></a>
      </header>
      {maint() && <div class="maint" role="status"><Icon name="alert" />{maint()}</div>}
      {offlineSince.value != null && <div class="maint offline" role="status"><Icon name="cloud-off" />You're offline. Nothing has synced since {fmtKept(offlineSince.value)}, so grades and assignments may be out of date.</div>}
      <main class={'main' + (entering ? ' enter' : '')} key={key} id="main">{view}</main>
      {page.value !== 'settings' && r.parts[0] !== 'admin' && r.parts[0] !== 'calendar' && !selecting.value && (page.value === 'notes'
        ? <button class="fab" aria-label="New note" onClick={() => newNote(r.parts[1] ?? null)}><Icon name="plus" /></button>
        : <button class="fab" aria-label="Add a task, note or folder" onClick={addMenu}><Icon name="plus" /></button>)}
      <nav class="tabbar" aria-label="Sections">
        <div class="tabs-in" style={{ '--i': Math.max(0, idx), '--n': TABS.length }}>
          <span class="tab-ind" aria-hidden="true" style={idx < 0 ? { opacity: 0 } : undefined} />
          {TABS.map(([p, l], i) => <a key={p} class="tab" href={href(p)} aria-current={i === idx ? 'page' : undefined}><b>{l}</b><small>{facts[p]}</small></a>)}
        </div>
      </nav>
      {bell && <Updates onClose={() => setBell(false)} />}
      <AssignmentPanel /><SplitHost />
      <NotesWindow /><InstallSheet /><IosInstallBanner />
      <ClassroomWindow />
      {addOpen.value && <AddAssignment />}
      <SelectBar /><FolderPicker /><NewFolder />
      <Search />
      <ReportHost />
      <TourHost />
      <PrintHost />
      <MenuHost />
      <AskHost />
      <Toasts />
    </div>
  );
}

/** Updates: from Classroom, plus grade moves. Just the title until you tap it. */
function Updates({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const moves = visibleCourses.value.flatMap(c => {
    const tl = courseTimeline(c.id), last = tl[tl.length - 1];
    return last && last.change != null && Math.abs(last.change) >= 0.3 && +new Date(last.at) > now.value - 14 * 864e5
      ? [{ id: 'g' + c.id, title: `${courseShort(c)} ${last.change > 0 ? 'up' : 'down'} ${Math.abs(last.change).toFixed(1)}, now ${last.percent?.toFixed(1)}%`, body: last.why, at: last.at, url: `/grades/${c.id}`, read: true, icon: last.change > 0 ? 'up' : 'down' }] : [];
  });
  const items = [...notifications.value.map(n => ({ id: n.id, title: n.title, body: n.body, at: n.created_at, url: n.url, read: !!n.read_at, icon: n.kind === 'graded' ? 'grades' : n.kind === 'due_changed' ? 'clock' : n.kind === 'new_assignment' ? 'plus' : n.kind === 'recap' ? 'insights' : 'bell' })), ...moves]
    .sort((a, b) => b.at.localeCompare(a.at));
  const unread = items.filter(i => !i.read).map(i => i.id);
  return (
    <Panel title="Updates" onClose={onClose} actions={unread.length ? <button class="btn small ghost" onClick={() => markRead(unread)}>Mark all read</button> : undefined}>
      {!items.length ? <p class="small muted">Nothing new.</p> :
        <div class="notes">{items.map(n => (
          <div key={n.id} class={'note' + (n.read ? '' : ' unread') + (open === n.id ? ' open' : '')}>
            <button class="note-h" aria-expanded={open === n.id} onClick={() => { setOpen(open === n.id ? null : n.id); if (!n.read && !n.id.startsWith('g')) markRead([n.id]); }}>
              <span class="ni"><Icon name={n.icon} /></span><b class="grow">{n.title}</b><span class="xs faint">{ago(n.at, now.value)}</span>
            </button>
            {open === n.id && <div class="note-b fade-in"><p class="small muted">{n.body}</p>{n.url && <a class="link" href={href(n.url)} onClick={onClose}>Open</a>}</div>}
          </div>))}</div>}
    </Panel>
  );
}
