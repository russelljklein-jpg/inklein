import { canInstall, installOpen } from '../ui/install';
import { GpaPoints, GradYearField } from './gpa';
import { forget } from '../data/offline';
import { LIVE } from '../config';
/** Settings: who you are, what's connected and what it can see, your classes, planning, notifications, privacy. */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { addCourse, addPhoto, connectGoogle, deletePeriod, disconnectGoogle, removeCourse, removePhoto, savePeriod, setCalendarIncluded, syncNow, updateCourse, updatePrefs, updateProfile } from '../data/actions';
import { backend, calendars, courses, now, periods, photos, policies, profile, runs, toast } from '../data/store';
import { toastUndo } from '../data/undo';
import type { Course, Integration, Service, UserPhoto } from '../data/types';
import { courseColor, courseName, courseShort, gradYear, schoolPeriods, schoolTree, visibleCourses } from '../lib/derive';
import { pointsInUse } from '../lib/gpapoints';
import { cleanTree, leaves, refKey, type PeriodTree } from '@core/periods';
import { PeriodTreeEditor, schoolRowFor, useTreeDraft } from './periods';
import { DEFAULT_LOOK, headerOf, look, photoChoice, photoFor, photoPreview, myPhoto, photoUrl, PHOTOS, THEMES, type LookName, type LookPrefs, type PhotoPage } from '../lib/look';
import { DONE_STYLES, doneStyle, finish, type DoneStyle } from '../lib/finish';
import { haptic } from '../lib/haptics';
import { reduced } from '../lib/motion';
import { Hero } from '../ui/bits';
import { alerts, checkAlerts, checkEmail, emailOn, emailReady, setEmail, turnOffAlerts, turnOnAlerts } from '../lib/alerts';
import { ago, mins, zoneName } from '../lib/format';
import { ACCENTS, COURSE_COLORS } from './colors';
import { DEFAULT_PREFS } from '@core/plan';
import { Icon } from '../ui/icons';
import { Callout, Modal, Switch, askConfirm, askText, openMenu } from '../ui/kit';
import { href, route } from '../ui/router';
import { integrationFor } from '../data/actions';
import { DEFAULT_WIDGETS, WIDGETS } from './dashboard';
import { HelpSec, openReport } from './report';
import { TermsText } from './onboarding';
import { replayAll } from './tour';
import { ListDayRow } from './listday';
import { ClassTimes, meetingText } from './classtimes';

const SECTIONS: [string, string][] = [['look', 'Look'], ['classes', 'Classes'], ['connections', 'Google'], ['planning', 'Study hours'], ['notifications', 'Notifications'], ['general', 'General'], ['profile', 'Profile'], ['privacy', 'Privacy and terms'], ['help', 'Help']];

/** What each section is set to now, for the list a phone opens on. */
function sectionNow(k: string): string {
  const p = profile.value;
  if (k === 'look') { const l = look.value; return `${THEMES[l.theme].name}, ${l.mode === 'auto' ? 'matches device' : l.mode}`; }
  if (k === 'classes') { const mine = courses.value.filter(c => !c.archived), off = mine.filter(c => c.hidden).length; return `${mine.length - off} shown${off ? `, ${off} hidden` : ''}`; }
  if (k === 'connections') { const st = (['classroom', 'calendar', 'drive'] as Service[]).map(s => integrationFor(s)?.status ?? 'disconnected'); return st.some(x => ['expired', 'failing', 'restricted'].includes(x)) ? 'Needs attention' : `${st.filter(x => x === 'connected').length} of 3 connected`; }
  if (k === 'planning') { const n = (p?.prefs?.planning?.windows ?? DEFAULT_PREFS.windows).filter(Boolean).length; return n === 7 ? 'Every day' : `${n} ${n === 1 ? 'day' : 'days'} a week`; }
  if (k === 'notifications') { const on = NOTIF_KINDS.filter(([x]) => p?.prefs?.notifications?.[x] !== false).length; return on === NOTIF_KINDS.length ? 'All on' : on ? `${on} of ${NOTIF_KINDS.length} on` : 'All off'; }
  if (k === 'general') return 'Your list, GPA, home dashboard';
  if (k === 'profile') return 'Name, school, time zone';
  if (k === 'privacy') return 'Your data';
  return 'Report a problem, contact';
}

/** A computer shows the sections beside the open one. A phone opens on the list, then one section at a time. */
export function Settings({ section: at, onClose }: { section?: string; onClose?: () => void }) {
  const section = SECTIONS.some(([k]) => k === at) || at === 'display' ? at! : 'look';   // an old or mistyped address opens Look, not a blank page
  const q = route.value.query;
  return (
    <div class="set-page">
      <Hero page="settings" title="You" sub={profile.value?.display_name ?? profile.value?.email ?? ''}>
        {onClose && <button class="hero-close" onClick={onClose} aria-label="Close settings"><Icon name="close" /><span>Done</span></button>}
      </Hero>
      <div class="page">
      {q.get('connected') && <div style={{ marginTop: 16 }}><Callout icon="check">Connected {q.get('connected') === 'classroom' ? 'Google Classroom. Your classes and assignments are importing now.' : q.get('connected') === 'calendar' ? 'Google Calendar.' : 'class files in Drive. Choose your class files on the Grades page.'}</Callout></div>}
      {q.get('error') && <div style={{ marginTop: 16 }}><Callout tone="bad">{q.get('error') === 'admin_blocked' ? 'Your school\'s Google admin hasn\'t approved Inklein yet, so Google blocked the connection. See below for what to send them.' : q.get('error') === 'denied' ? 'The connection was cancelled. Nothing was shared.' : q.get('error') === 'partial' ? 'Some permissions were unchecked. Connect again and leave every box checked so syncing works.' : q.get('error')}</Callout></div>}
      <div class={'settings ' + (at ? 'one' : 'index')}>
        <nav aria-label="Settings sections">{SECTIONS.map(([k, l]) => <a key={k} href={href(`/settings/${k}`)} aria-current={section === k ? 'page' : undefined}><b>{l}</b><small>{sectionNow(k)}</small><Icon name="chevron" /></a>)}{profile.value?.role === 'admin' && <a href={href('/admin')}>Admin</a>}</nav>
        <div>
          <div class="set-back"><a class="back" href={href('/settings')}><Icon name="back" />All settings</a><h2>{SECTIONS.find(([k]) => k === section)?.[1]}</h2></div>
          {section === 'profile' && <ProfileSec />}
          {section === 'connections' && <Connections />}
          {section === 'classes' && <Classes />}
          {section === 'planning' && <Planning />}
          {section === 'notifications' && <Notifs />}
          {(section === 'look' || section === 'display') && <Look />}
          {section === 'general' && <General />}
          {section === 'privacy' && <Privacy />}
          {section === 'help' && <HelpSec />}
          <SignOutRow />
        </div>
      </div>
      </div>
    </div>
  );
}

/** Two columns side by side on a wide window, both starting at the same height; one after the other everywhere else.
 *  What goes in each is fixed, so opening something never moves a card to the other side. */
function Cols({ gap = 12, children }: { gap?: number; children: [ComponentChildren, ComponentChildren] }) {
  return <div class="set-cols" style={{ '--set-gap': `${gap}px` }}><div>{children[0]}</div><div>{children[1]}</div></div>;
}

/** A closed row that says what's inside. Opens in place. */
function Fold({ title, about, children }: { title: string; about: string; children: ComponentChildren }) {
  return <details class="card pad fine"><summary><b>{title}</b><span class="small muted">{about}</span></summary>{children}</details>;
}

/** At the end of every settings page, so signing out is never more than a scroll away. */
function SignOutRow() {
  const demo = backend.kind === 'mock';
  return (
    <div class="signout-row">
      <span class="small muted">{demo ? 'You\'re in the demo, with sample data.' : `Signed in as ${profile.value?.email ?? ''}`}</span>
      <button class="btn" onClick={signOutNow}><Icon name="logout" />{demo ? 'Leave the demo' : 'Sign out'}</button>
    </div>
  );
}
export async function signOutNow() {
  await forget();   // the copy kept for offline goes with you
  await backend.signOut();
  // Land on the sign-in page at the top of the app, not on whatever page was open.
  if (location.hash && location.hash !== '#/') history.replaceState(null, '', location.pathname + location.search + '#/');
}

function ProfileSec() {
  const p = profile.value!;
  const zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [p.timezone];
  return (
    <div class="card pad stack">
      <label class="field"><span>Name</span><input class="input" value={p.display_name ?? ''} onChange={e => updateProfile({ display_name: (e.target as HTMLInputElement).value })} /></label>
      <div class="row" style={{ alignItems: 'start' }}>
        <div style={{ width: 210 }}><GradYearField value={gradYear.value} onChange={y => updateProfile({ grad_year: y })} /></div>
        <label class="field grow"><span>School (optional)</span><input class="input" value={p.school_name ?? ''} onChange={e => updateProfile({ school_name: (e.target as HTMLInputElement).value || null })} /></label>
      </div>
      <label class="field"><span>Time zone</span><select class="input" value={p.timezone} onChange={e => updateProfile({ timezone: (e.target as HTMLSelectElement).value })}>{zones.map(z => <option key={z} value={z}>{zoneName(z)}</option>)}</select>
        <span class="hint">Deadlines land on the right day using this.</span></label>
      <p class="small muted">Signed in as {p.email}.</p>
    </div>
  );
}

const SERVICE_INFO: Record<Service, { name: string; icon: string; reads: string }> = {
  classroom: { name: 'Google Classroom', icon: 'classroom', reads: 'Reads your classes, assignments, due dates, attached materials, and your own submissions and grades. It can\'t see classmates or change anything in Classroom.' },
  calendar: { name: 'Google Calendar', icon: 'calendar', reads: 'Reads events from the calendars you choose so plans fit around them. Writes only to a separate “Inklein study plan” calendar it creates.' },
  drive: { name: 'Class files in Drive', icon: 'drive', reads: 'Reads the Google Docs, Sheets and Slides attached in your Classroom classes, like syllabi and gradebooks, to set up grading, add dates and fill in grades. PDF and Word files only if you choose them in Google\'s file picker. Never edits anything and never browses your Drive.' },
};
const STATUS_TEXT: Record<string, string> = { connected: 'Connected', awaiting: 'Waiting for you to finish', expired: 'Access expired', restricted: 'Blocked by your school', failing: 'Having trouble', disconnected: 'Not connected' };

function Connections() {
  return (
    <div class="stack">
      <p class="small muted">Disconnect any of these any time.</p>
      <Cols>
      <>
      <Conn s="classroom" i={integrationFor('classroom')} />
      <Conn s="calendar" i={integrationFor('calendar')} />
      {calendars.value.length > 0 && integrationFor('calendar')?.status === 'connected' && (
        <div class="card pad">
          <h3>Calendars to include</h3>
          <p class="small muted" style={{ margin: '4px 0 8px' }}>Class calendars repeat Classroom deadlines, so they start off.</p>
          {calendars.value.filter(c => !c.is_app).map(c => (
            <div key={c.calendar_id} class="set-row"><span class="dot" style={{ '--c': c.color ?? 'var(--ink-3)' }} /><span class="grow">{c.summary}{c.is_primary && <span class="faint small"> (main)</span>}</span>
              <Switch label={`Include ${c.summary}`} on={c.included} onChange={v => setCalendarIncluded(c.calendar_id, v)} /></div>
          ))}
        </div>
      )}
      </>
      <><Conn s="drive" i={integrationFor('drive')} /><SyncLog /></>
      </Cols>
    </div>
  );
}

function Conn({ s, i }: { s: Service; i?: Integration }) {
  const info = SERVICE_INFO[s], st = i?.status ?? 'disconnected';
  const [busy, setBusy] = useState(false);
  const live = st === 'connected' || st === 'failing';
  return (
    <div class="card conn">
      <span class="ci"><Icon name={info.icon} /></span>
      <div>
        <div class="row"><h3 class="grow">{info.name}</h3><span class={'status ' + st}>{STATUS_TEXT[st]}</span></div>
        <p class="small muted" style={{ marginTop: 4 }}>{info.reads}</p>
        {i?.google_email && live && <p class="small" style={{ marginTop: 6 }}>Account: {i.google_email}{i.last_success_at && <span class="faint"> · last synced {ago(i.last_success_at, now.value)}</span>}</p>}
        {i?.last_error && st !== 'connected' && <p class="small" style={{ marginTop: 6, color: 'var(--warn)' }}>{i.last_error}</p>}
        {(st === 'failing' || st === 'expired') && <p class="small muted" style={{ marginTop: 6 }}>Still stuck? <button class="link" onClick={() => openReport()}>Report a problem</button></p>}
        {st === 'restricted' && <AdminHelp />}
        <div class="conn-actions">
          {!live && <button class="btn primary" onClick={() => connectGoogle(s)}><Icon name="google" />{st === 'expired' || st === 'restricted' ? 'Reconnect' : 'Connect'}</button>}
          {live && <button class="btn" disabled={busy} onClick={async () => { setBusy(true); await syncNow([s]); setBusy(false); }}><Icon name="sync" />{busy ? 'Syncing…' : 'Sync now'}</button>}
          {live && <button class="btn ghost danger" onClick={async () => (await askConfirm(`Disconnect ${info.name}?`, { body: 'What was already imported stays until you delete it.', ok: 'Disconnect', danger: true })) && disconnectGoogle(s)}>Disconnect</button>}
        </div>
      </div>
    </div>
  );
}

function AdminHelp() {
  const [open, setOpen] = useState(false);
  const cid = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string) || LIVE.googleClientId;
  return (
    <div style={{ marginTop: 8 }}>
      <button class="link" onClick={() => setOpen(!open)}>What to send your school's IT</button>
      {open && <div class="callout" style={{ marginTop: 8 }}><div class="grow small">
        <p>Your school's Google Workspace admin decides which apps students can connect. Ask them to allow Inklein in the Admin console (Security → API controls → App access control → Configure new app), using this OAuth client ID:</p>
        <p style={{ fontFamily: 'ui-monospace, monospace', wordBreak: 'break-all', margin: '6px 0' }}>{cid}</p>
        <p>Inklein only reads Classroom data for the student who signs in, and the access can be revoked at any time.</p>
      </div></div>}
    </div>
  );
}

function SyncLog() {
  const list = runs.value.slice(0, 6);
  if (!list.length) return null;
  return (
    <details class="card pad"><summary class="link">Sync history</summary>
      <div style={{ marginTop: 10 }}>{list.map(r => (
        <p key={r.id} class="small" style={{ padding: '4px 0' }}><span class={'badge ' + (r.status === 'ok' ? 'good' : r.status === 'partial' ? 'warn' : r.status === 'error' ? 'bad' : '')}>{r.status}</span> {r.service}, {r.trigger}, {ago(r.started_at, now.value)}
          {r.stats && typeof r.stats.created === 'number' && <span class="faint"> · {String(r.stats.created)} new, {String(r.stats.updated ?? 0)} changed</span>}
          {r.error && <span style={{ color: 'var(--warn)' }}> · {r.error}</span>}</p>
      ))}</div>
    </details>
  );
}

function Classes() {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [times, setTimes] = useState<string | null>(null);
  const list = [...courses.value].sort((a, b) => Number(a.archived) - Number(b.archived) || courseName(a).localeCompare(courseName(b)));
  return (
    <Cols>
      <>
      <div class="card pad">
        {list.map(c => <ClassRow key={c.id} c={c} onTimes={() => setTimes(c.id)} />)}
        {times && <ClassTimes courseId={times} onClose={() => setTimes(null)} />}
        {!list.length && <p class="small muted">No classes yet.</p>}
      </div>
      {adding ? <div class="row"><input class="input grow" value={name} placeholder="Class name" onInput={e => setName((e.target as HTMLInputElement).value)} /><button class="btn primary" disabled={!name.trim()} onClick={async () => { await addCourse(name.trim(), COURSE_COLORS[courses.value.length % COURSE_COLORS.length]); setName(''); setAdding(false); }}>Add</button><button class="btn ghost" onClick={() => setAdding(false)}>Cancel</button></div>
        : <div><button class="btn" onClick={() => setAdding(true)}><Icon name="plus" />Add a class that isn't in Classroom</button></div>}
      </>
      <Periods />
    </Cols>
  );
}

/** One class on one line, with its switch. Opens to its name, color, term, times and (when it's the student's own) delete. */
function ClassRow({ c, onTimes }: { c: Course; onTimes: () => void }) {
  const [open, setOpen] = useState(false);
  const meets = meetingText(c.id);
  const note = c.archived ? 'Archived in Classroom' : c.hidden ? 'Hidden' : meets ? `Meets ${meets}` : c.source === 'classroom' ? 'From Classroom' : 'Added by you';
  return (
    <div class={'cls-set' + (open ? ' open' : '') + (c.archived || c.hidden ? ' off' : '')}>
      <div class="cls-line">
        <button class="cls-main" aria-expanded={open} aria-label={`Edit ${courseName(c)}`} onClick={() => setOpen(!open)}>
          <span class="dot" style={{ '--c': courseColor(c.id) }} /><span class="grow"><b>{courseName(c)}</b><small>{note}</small></span><Icon name="down" class="chev" />
        </button>
        <Switch label={`Show ${courseName(c)}`} on={!c.hidden} onChange={v => updateCourse(c.id, { hidden: !v })} />
      </div>
      {open && <div class="cls-edit fade-in">
        <div class="row" style={{ flexWrap: 'wrap', alignItems: 'end' }}>
          <label class="field grow" style={{ minWidth: 180 }}><span>Name</span><input class="input" value={c.nickname ?? ''} placeholder={c.name} aria-label={`Name for ${c.name}`} onChange={e => updateCourse(c.id, { nickname: (e.target as HTMLInputElement).value.trim() || null })} /></label>
          <label class="field" style={{ width: 130 }}><span>Term</span><input class="input" value={c.term ?? ''} placeholder="Semester 1" onChange={e => updateCourse(c.id, { term: (e.target as HTMLInputElement).value || null })} /></label>
        </div>
        <span class="swatches" role="group" aria-label={`Color for ${courseName(c)}`}>{COURSE_COLORS.map(x => <button key={x} class="swatch small" style={{ '--sw': x }} aria-pressed={c.color.toLowerCase() === x} aria-label={`${courseShort(c)} ${x}`} onClick={() => updateCourse(c.id, { color: x })} />)}</span>
        <div class="row" style={{ flexWrap: 'wrap' }}>
          <button class="btn small" onClick={onTimes}><Icon name="clock" />{meets ? 'Change class times' : 'Add class times'}</button>
          {c.source !== 'classroom' && <button class="btn small ghost danger" onClick={async () => {
            if (await askConfirm(`Delete ${courseName(c)}?`, { body: 'Its assignments, grades and grading setup go too. This can\'t be undone.', ok: 'Delete class', danger: true })) removeCourse(c);
          }}><Icon name="trash" />Delete</button>}
        </div>
        {c.source === 'classroom' && <p class="xs faint">{c.name} in Classroom{c.last_seen_at ? `, synced ${ago(c.last_seen_at, now.value)}` : ''}</p>}
      </div>}
    </div>
  );
}

/**
 * The school's grading periods, once for every class: the shape (quarters, semesters…), each period's dates and
 * weight, exams. A class with its own periods (from its course document, or set for it) keeps them.
 */
function Periods() {
  const { tree, latest, put } = useTreeDraft(schoolTree.value, t => updatePrefs({ periods: t }));
  const rows = periods.value;
  // A period's dates also go in the school's list of periods, which course documents' periods are matched against.
  // One at a time, against the list as it is then, so quick edits never add the same period twice.
  const mq = useRef<Promise<void>>(Promise.resolve());
  const mirror = (t: PeriodTree | null) => {
    mq.current = mq.current.then(async () => {
      for (const l of leaves(t)) {
        if (l.exam || !l.start || !l.end || l.end < l.start) continue;
        const r = schoolRowFor(l, periods.value);
        if (!r) await savePeriod({ name: l.name, starts_on: l.start, ends_on: l.end });
        else if (r.starts_on !== l.start || r.ends_on !== l.end) await savePeriod({ id: r.id, starts_on: l.start, ends_on: l.end });
      }
    });
  };
  const used = new Set(leaves(tree).map(l => schoolRowFor(l, rows)?.id).filter(Boolean));
  const others = rows.filter(r => !used.has(r.id));
  const own = courses.value.filter(c => !c.archived && policies.value.find(p => p.course_id === c.id)?.periods != null).length;
  const quarters = !tree && ['q1', 'q2', 'q3', 'q4'].every(k => rows.some(r => refKey(r.name) === k));
  const [name, setName] = useState(''), [s, setS] = useState(''), [e, setE] = useState('');
  return (
    <div class="card pad stack">
      <div><h3>Grading periods</h3>
        <p class="small muted">How your school splits the year. Every class uses this{own ? `, except ${own} with ${own === 1 ? 'its' : 'their'} own (from a course document or set in the class)` : ''}. When a class's course expectations say how its quarters count, that comes first.</p></div>
      {quarters && <p class="small">Your school's quarter dates are already here. Pick "Semesters made of quarters" or "Quarters" to grade by them.</p>}
      <PeriodTreeEditor tree={tree} current={() => latest.current} school={schoolPeriods.value} onChange={(t, o) => {
        const next = t && t.nodes.length ? cleanTree({ ...t, from: 'student' }) : { preset: 'none' as const, nodes: [], from: 'student' as const };   // "whole year", picked on purpose
        put(next, o.save);
        if (o.save && (o.kind === 'dates' || o.kind === 'shape')) mirror(next);
      }} />
      {others.length > 0 && <div class="stack" style={{ gap: 4 }}>
        <span class="label">Other dates</span>
        {others.map(p => <div key={p.id} class="row small"><b class="grow">{p.name}</b><span class="muted">{p.starts_on} to {p.ends_on}</span><button class="iconbtn" aria-label={`Delete ${p.name}`} onClick={() => deletePeriod(p.id)}><Icon name="trash" /></button></div>)}
      </div>}
      <details class="small"><summary class="link">Add other dates</summary>
        <div class="row" style={{ flexWrap: 'wrap', alignItems: 'end', marginTop: 8 }}>
          <label class="field grow"><span>Name</span><input class="input" value={name} placeholder="Exam week" onInput={x => setName((x.target as HTMLInputElement).value)} /></label>
          <label class="field"><span>Starts</span><input class="input" type="date" value={s} onInput={x => setS((x.target as HTMLInputElement).value)} /></label>
          <label class="field"><span>Ends</span><input class="input" type="date" value={e} onInput={x => setE((x.target as HTMLInputElement).value)} /></label>
          <button class="btn" disabled={!name || !s || !e || e < s} onClick={() => { savePeriod({ name, starts_on: s, ends_on: e }); setName(''); setS(''); setE(''); }}>Add</button>
        </div>
      </details>
    </div>
  );
}

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const hmText = (m: number) => `${Math.floor(m / 60) % 12 || 12}${m % 60 ? ':' + String(m % 60).padStart(2, '0') : ''} ${m < 720 || m >= 1440 ? 'AM' : 'PM'}`;
const toM = (s: string) => +s.slice(0, 2) * 60 + +s.slice(3, 5);

function Planning() {
  const p = profile.value!;
  const plan = p.prefs?.planning ?? {};
  const windows = plan.windows ?? DEFAULT_PREFS.windows;
  const save = (w: typeof windows) => updatePrefs({ planning: { ...plan, windows: w } });
  const brk = plan.breakMin ?? DEFAULT_PREFS.breakMin;
  const [edit, setEdit] = useState<number | null>(null);   // the one day whose times are open
  return (
    <Cols>
      <div class="card pad">
        <h3 class="set-h" style={{ fontSize: 18 }}>When you study</h3>
        <p class="small muted" style={{ marginBottom: 6 }}>Find study times only suggests these hours.</p>
        {DAY_NAMES.map((d, i) => (
          <div key={d} class="set-row study-day">
            <b class="sd-name">{d}</b>
            <span class="sd-sw"><Switch label={`Study on ${d}`} on={!!windows[i]} onChange={v => save(windows.map((w, k) => (k === i ? (v ? [930, 1290] : null) : w)))} /></span>
            {windows[i] ? edit !== i ? <button class="link plain sd-off" aria-label={`Change ${d}'s hours`} onClick={() => setEdit(i)}>{hmText(windows[i]![0])} to {hmText(windows[i]![1])}<Icon name="edit" /></button> : <>
              <input class="input sd-time sd-start" type="time" value={hm(windows[i]![0])} aria-label={`${d} start`} onChange={e => save(windows.map((w, k) => (k === i ? [toM((e.target as HTMLInputElement).value), w![1]] : w)))} />
              <span class="faint sd-to">to</span>
              <input class="input sd-time sd-end" type="time" value={hm(windows[i]![1])} aria-label={`${d} end`} onChange={e => save(windows.map((w, k) => (k === i ? [w![0], toM((e.target as HTMLInputElement).value)] : w)))} />
            </> : <span class="small muted sd-off">Off</span>}
          </div>
        ))}
      </div>
      <div class="card pad">
        <div class="set-row" style={{ flexWrap: 'wrap' }}><div class="grow" style={{ minWidth: 200 }}><b>Break between things</b><p class="small muted">Free time Find study times leaves between study blocks.</p></div>
          <div class="seg">{[0, 10, 15, 30].map(b => <button key={b} aria-pressed={brk === b} onClick={() => updatePrefs({ planning: { ...plan, breakMin: b } })}>{b ? `${b} min` : 'None'}</button>)}</div></div>
      </div>
    </Cols>
  );
}

const NOTIF_KINDS: [string, string, string][] = [
  ['new_assignment', 'New assignments', 'When a teacher posts new work in Classroom.'],
  ['due_changed', 'Changed deadlines', 'When a teacher moves a due date.'],
  ['graded', 'New grades', 'When a grade appears or changes in Classroom.'],
  ['recap', 'Weekly recap', 'Sunday evening: how heavy your week was, and the next one.'],
  ['sync_problem', 'Sync problems', 'When Inklein can\'t reach Classroom and needs you to reconnect.'],
];
/** This phone or computer: the weekly recap as a real notification, and by email once Inklein can send it. */
function DeviceAlerts() {
  const a = alerts.value;
  useEffect(() => { checkAlerts(); checkEmail(); }, []);
  const why: Record<string, string> = { install: 'On iPhone and iPad, add Inklein to your Home Screen first, then turn this on from there.', blocked: 'Blocked in this browser. Allow notifications for inklein.app in its settings.', no: 'This browser can\'t show them. Try Chrome, Edge or Safari.' };
  return <>
    <div class="set-row"><div class="grow"><b>Notify this device</b><p class="small muted">{why[a] ?? 'Your weekly recap arrives here on Sunday evening, even with Inklein closed.'}</p></div>
      {a === 'install' ? <button class="btn small" onClick={turnOnAlerts}>Show me how</button> : (a === 'on' || a === 'off') && <Switch label="Notify this device" on={a === 'on'} onChange={v => (v ? turnOnAlerts() : turnOffAlerts())} />}</div>
    {emailReady.value && <div class="set-row"><div class="grow"><b>Email my weekly recap</b><p class="small muted">Monday at 7 AM, to {profile.value!.email}. No class names or grades in it.</p></div><Switch label="Email my weekly recap" on={emailOn.value} onChange={setEmail} /></div>}
  </>;
}
function Notifs() {
  const p = profile.value!, n = p.prefs?.notifications ?? {};
  return (
    <div class="card pad">
      <DeviceAlerts />
      <p class="small muted notif-note">These appear under the bell in Inklein. Turn off the ones you don't want.</p>
      {NOTIF_KINDS.map(([k, l, d]) => <div key={k} class="set-row"><div class="grow"><b>{l}</b><p class="small muted">{d}</p></div><Switch label={l} on={n[k] !== false} onChange={v => updatePrefs({ notifications: { ...n, [k]: v } })} /></div>)}
    </div>
  );
}

const FONTS: [LookPrefs['font'], string][] = [['theme', 'Look default'], ['sans', 'Sans'], ['serif', 'Serif'], ['condensed', 'Condensed']];
const DENS: [LookPrefs['density'], string][] = [['compact', 'Compact'], ['regular', 'Regular'], ['roomy', 'Roomy']];

function Look() {
  const p = look.value;
  const save = (patch: Partial<LookPrefs>) => updatePrefs({ look: { ...((profile.value?.prefs?.look) ?? {}), ...patch } });
  const savedCount = profile.value?.prefs?.themes?.length ?? 0;
  return (
    <Cols gap={26}>
      <>
      <div>
        <h3 class="set-h">Theme</h3>
        <p class="small muted" style={{ marginBottom: 12 }}>Each theme changes layout, type and color.</p>
        <div class="theme-cards">
          {(Object.keys(THEMES) as LookName[]).map(k => (
            <button key={k} class="theme-card" aria-pressed={p.theme === k} onClick={() => save({ theme: k, accent: null, radius: null })}>
              <div class={'pv pv-' + k} style={{ '--pv': `url(${photoUrl(k === 'glass' ? 'art-gallery' : 'building-exterior', true)})` }} />
              <b>{THEMES[k].name}</b><small>{THEMES[k].blurb}</small>
            </button>
          ))}
        </div>
      </div>
      <div class="card pad">
        <div class="set-row"><div class="grow"><b>Light or dark</b></div>
          <div class="seg">{(['auto', 'light', 'dark'] as const).map(m => <button key={m} aria-pressed={p.mode === m} onClick={() => save({ mode: m })}>{m === 'auto' ? 'Match device' : m[0].toUpperCase() + m.slice(1)}</button>)}</div></div>
        <div class="set-row" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 10 }}><b>Accent color</b>
          <div class="swatches">
            <button class="swatch" style={{ '--sw': THEMES[p.theme].accent }} aria-pressed={!p.accent} aria-label="Look default" onClick={() => save({ accent: null })} />
            {ACCENTS.filter(a => a !== THEMES[p.theme].accent).map(a => <button key={a} class="swatch" style={{ '--sw': a }} aria-pressed={p.accent === a} aria-label={a} onClick={() => save({ accent: a })} />)}
            <label class={'swatch custom' + (p.accent && !ACCENTS.includes(p.accent) ? ' on' : '')} style={p.accent && !ACCENTS.includes(p.accent) ? { '--sw': p.accent } : undefined} title="Pick any color">
              <input type="color" aria-label="Pick any accent color" value={p.accent ?? THEMES[p.theme].accent} onChange={e => save({ accent: (e.target as HTMLInputElement).value })} />
              <Icon name="plus" />
            </label>
          </div></div>
      </div>
      </>
      <>
      <div>
        <h3 class="set-h">Make it yours</h3>
        <p class="small muted">None of this needs setting. Open one to change it.</p>
      </div>
      <div class="stack" style={{ gap: 10 }}>
      <Fold title="Header photo" about="One for every tab, or your own"><Photos /></Fold>
      <Fold title="Class colors" about="Pick a color for each class">
        {visibleCourses.value.map(c => (
          <div key={c.id} class="set-row" style={{ flexWrap: 'wrap', gap: 10 }}>
            <span class="grow row" style={{ minWidth: 140 }}><span class="dot" style={{ '--c': courseColor(c.id) }} /><b class="small">{courseShort(c)}</b></span>
            <span class="swatches">{COURSE_COLORS.map(x => <button key={x} class="swatch small" style={{ '--sw': x }} aria-pressed={c.color.toLowerCase() === x} aria-label={`${courseShort(c)} ${x}`} onClick={() => updateCourse(c.id, { color: x })} />)}</span>
          </div>
        ))}
      </Fold>
      <Fold title="Fine-tune" about="Header, headings, text size, spacing, corners, animation">
        <div class="set-row" style={{ alignItems: 'stretch', flexDirection: 'column', gap: 10 }}><b>Header style</b>
          <div class="head-picks">
            {([['bright', p.theme === 'bold' ? 'Bright' : `${THEMES[p.theme].name}'s own`, p.theme === 'bold' ? 'A solid bar in your color, with the photo below it.' : `The header made for the ${THEMES[p.theme].name} look.`], ['deep', 'Deep', 'The photo runs behind the top bar, in a dark shade of your color.']] as const).map(([v, name, about]) => (
              <button key={v} class="head-pick" aria-pressed={headerOf(p) === v} onClick={() => save({ header: v })}>
                <span class={`head-pv ${v} of-${p.theme}`} style={{ '--pv': `url("${photoFor('today')?.small ?? photoUrl('building-exterior', true)}")` }} aria-hidden="true"><i /><b>Today</b></span>
                <b>{name}</b><small>{about}</small>
              </button>))}
          </div></div>
        <div class="set-row" style={{ flexWrap: 'wrap' }}><div class="grow"><b>Headings</b></div>
          <div class="seg">{FONTS.map(([v, l]) => <button key={v} aria-pressed={p.font === v} onClick={() => save({ font: v })}>{l}</button>)}</div></div>
        {p.theme !== 'data' && <div class="set-row" style={{ flexWrap: 'wrap' }}><div class="grow"><b>Text size</b><p class="small muted">Small uses the Data look's sizes and spacing, with this look's colors and fonts.</p></div>
          <div class="seg">{([['look', 'Regular'], ['small', 'Small']] as const).map(([v, l]) => <button key={v} aria-pressed={(p.size ?? 'look') === v} onClick={() => save({ size: v })}>{l}</button>)}</div></div>}
        <div class="set-row" style={{ flexWrap: 'wrap' }}><div class="grow"><b>Spacing</b></div>
          <div class="seg">{DENS.map(([v, l]) => <button key={v} aria-pressed={p.density === v} onClick={() => save({ density: v })}>{l}</button>)}</div></div>
        <div class="set-row"><label class="grow field" style={{ gap: 8 }}><b>Corner roundness</b>
          <input class="range" type="range" min={0} max={26} step={1} value={p.radius ?? (parseInt(getComputedStyle(document.documentElement).getPropertyValue('--radius')) || 0)}
            onInput={e => document.documentElement.style.setProperty('--radius', (e.target as HTMLInputElement).value + 'px')} onChange={e => save({ radius: +(e.target as HTMLInputElement).value })} /></label>
          {p.radius != null && <button class="btn small ghost" onClick={() => save({ radius: null })}>Reset</button>}</div>
        <DonePick />
        <div class="set-row"><div class="grow"><b>Reset the look</b><p class="small muted">Back to {THEMES[p.theme].name} with its own color, type and spacing.</p></div><button class="btn small" onClick={() => save({ accent: null, radius: null, font: 'theme', density: 'regular', photo: 'pages', photos: null, size: 'look', header: null })}>Reset</button></div>
      </Fold>
      <Fold title="Saved looks" about={savedCount ? `${savedCount} saved` : 'Keep this look and switch back any time'}><SavedLooks /></Fold>
      </div>
      </>
    </Cols>
  );
}

/** How a finished task leaves the list. Picking one plays it on a sample card. */
function DonePick() {
  const style = doneStyle();
  const [step, setStep] = useState<'idle' | 'on' | 'gone' | 'back'>('idle'), [count, setCount] = useState(0);
  const card = useRef<HTMLDivElement>(null), pip = useRef<HTMLSpanElement>(null), stop = useRef(() => {}), timer = useRef(0);
  const run = (s: DoneStyle) => {
    stop.current(); clearTimeout(timer.current);
    setStep('idle');
    // A frame at rest first, so playing twice in a row starts over.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!card.current) return;
      setStep('on'); haptic('success');
      stop.current = finish(card.current, s, () => {
        setStep('gone'); setCount(n => n + 1);
        timer.current = window.setTimeout(() => setStep('back'), 1700);
      }, () => pip.current);
    }));
  };
  useEffect(() => () => { stop.current(); clearTimeout(timer.current); }, []);
  const on = step === 'on';
  return (
    <div class="set-row"><div class="grow done-pick">
      <div><b>When you finish a task</b><p class="small muted">{DONE_STYLES.find(x => x.id === style)!.blurb}</p></div>
      {(['Simple', 'Fun'] as const).map(k => (
        <div key={k} class="dp-kind" role="group" aria-label={k}><span class="label">{k}</span>
          <div class="dp-chips">{DONE_STYLES.filter(x => x.kind === k).map(x => <button key={x.id} class="chip" aria-pressed={style === x.id} onClick={() => { updatePrefs({ doneStyle: x.id }); run(x.id); }}>{x.name}</button>)}</div></div>
      ))}
      <div class="dp-stage">
        <div class={'dp-slot ' + step}>
          <div ref={card} class={'task' + (on ? ' done done-now' : '')} data-done={on ? style : undefined} style={{ '--c': 'var(--accent)' }}>
            <button class="check" role="checkbox" aria-checked={on} aria-label="Try it on this sample task" onClick={() => { if (!on) run(style); }}><Icon name="check" /></button>
            <span class="t-body"><span class="t-title"><span class="t-ink">Try it on this one</span></span><span class="t-meta"><span class="t-cls cls-label">Sample task</span></span></span>
          </div>
        </div>
        <div class="dp-foot"><span><span class="done-pip" ref={pip}><Icon name="check" /></span>{count} done</span><button class="btn small" onClick={() => run(style)}>Play</button></div>
      </div>
      {reduced() && <p class="small muted">Your device is set to reduce motion, so finished tasks move without an animation.</p>}
    </div></div>
  );
}

/** How Inklein behaves, as opposed to how it looks. */
function General() {
  const [points, setPoints] = useState(false);
  const pr = profile.value?.prefs;
  return (
    <Cols gap={26}>
      <div class="card pad">
        <ListDayRow />
        <div class="set-row"><div class="grow"><b>Show GPA</b></div><Switch label="Show GPA" on={pr?.showGpa !== false} onChange={v => updatePrefs({ showGpa: v })} /></div>
        <div class="set-row"><div class="grow"><b>GPA points</b><p class="small muted">What each letter counts as. An A- is {pointsInUse(pr?.gpaPoints)['A-']} now.</p></div><button class="btn small" onClick={() => setPoints(true)}>Change</button></div>
        {points && <GpaPoints onClose={() => setPoints(false)} />}
        <div class="set-row"><div class="grow"><b>Vibration</b><p class="small muted">A light tap on phones when you finish a task, drag or flip a switch.</p></div><Switch label="Vibration" on={pr?.haptics !== false} onChange={v => updatePrefs({ haptics: v })} /></div>
        <div class="set-row"><div class="grow"><b>Ask how long work took</b><p class="small muted">One tap in the Done message, while Inklein is still learning your pace. It makes time estimates fit you.</p></div><Switch label="Ask how long work took" on={pr?.askTime !== false} onChange={v => updatePrefs({ askTime: v })} /></div>
        {canInstall() && <div class="set-row"><div class="grow"><b>Get the app</b><p class="small muted">Inklein on your home screen or Dock, in its own window, opening offline.</p></div><button class="btn small" onClick={() => (installOpen.value = true)}><Icon name="download" />Install</button></div>}
        <div class="set-row"><div class="grow"><b>Page tutorials</b><p class="small muted">Each page has a short one the first time you open it. The ? button shows it again.</p></div><button class="btn small" onClick={replayAll}>Show them again</button></div>
      </div>
      <DashboardPrefs />
    </Cols>
  );
}

const samePhotos = (a: LookPrefs['photos'], b: LookPrefs['photos']) => { const x = a ?? {}, y = b ?? {}; return ([...Object.keys(x), ...Object.keys(y)] as PhotoPage[]).every(k => x[k] === y[k]); };

/** Looks saved by name. Tap one to switch; the menu renames, copies, updates or deletes it. */
function SavedLooks() {
  const list = profile.value?.prefs?.themes ?? [];
  const p = look.value;
  const same = (l: LookPrefs) => (Object.keys(DEFAULT_LOOK) as (keyof LookPrefs)[]).every(k => k === 'photos' ? samePhotos(l.photos, p.photos) : (l[k] ?? DEFAULT_LOOK[k]) === p[k]);
  const put = (next: typeof list) => updatePrefs({ themes: next });
  const apply = (l: LookPrefs) => updatePrefs({ look: { ...DEFAULT_LOOK, ...l } });
  const saveNew = async () => {
    const name = await askText('Name this look', `My ${THEMES[p.theme].name.toLowerCase()} look`);
    if (!name) return;
    put([...list, { id: crypto.randomUUID(), name: name.slice(0, 40), look: { ...p } }]);
    toast(`Saved ${name}`);
  };
  const menu = (e: MouseEvent, t: (typeof list)[number]) => openMenu(e, [
    { label: 'Rename', icon: 'edit', run: async () => { const n = await askText('Rename look', t.name); if (n) put(list.map(x => x.id === t.id ? { ...x, name: n.slice(0, 40) } : x)); } },
    { label: 'Duplicate', icon: 'plus', run: () => put([...list, { ...t, id: crypto.randomUUID(), name: `${t.name} copy`.slice(0, 40) }]) },
    ...(!same(t.look) ? [{ label: 'Update to how things look now', icon: 'sync', run: () => { put(list.map(x => x.id === t.id ? { ...x, look: { ...p } } : x)); toast(`Updated ${t.name}`); } }] : []),
    { sep: true, label: '' },
    { label: 'Delete', icon: 'trash', danger: true, run: () => { put(list.filter(x => x.id !== t.id)); toastUndo(`Deleted ${t.name}`, () => put(list)); } },
  ]);
  return (
    <div>
      <p class="small muted" style={{ marginBottom: 12 }}>Save how Inklein looks now, then switch back any time. They follow you to every device.</p>
      <div class="saved-looks">
        {list.map(t => {
          const pc = photoChoice(t.look, 'today'), ph = pc === 'pages' ? null : photoPreview(pc, 'today')?.small;
          return (
            <div key={t.id} class="saved-look" aria-current={same(t.look) ? 'true' : undefined}>
              <button class="sl-main" onClick={() => apply(t.look)} aria-label={`Use ${t.name}`}>
                <span class="sl-pv" style={{ '--sw': t.look.accent ?? THEMES[t.look.theme].accent, backgroundImage: ph ? `url(${ph})` : undefined }}><i /></span>
                <span class="sl-text"><b>{t.name}</b><small>{THEMES[t.look.theme].name}, {t.look.mode === 'auto' ? 'matches device' : t.look.mode}</small></span>
              </button>
              <button class="iconbtn" aria-label={`More for ${t.name}`} onClick={e => menu(e, t)}><Icon name="more" /></button>
            </div>
          );
        })}
        <button class="saved-look add" onClick={saveNew}><Icon name="plus" /><span>Save this look</span></button>
      </div>
    </div>
  );
}

/** Header photos: the built-in ones, plus any the student adds (kept with their account). One for every tab, or a different one on each. */
function Photos() {
  const p = look.value, own = p.photos ?? {};
  const [tab, setTab] = useState<PhotoPage | null>(null);   // null = all tabs
  const fileIn = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0);
  const tabs: [PhotoPage, string][] = [...(profile.value?.prefs?.dashboard?.on ? [['home', 'Home'] as [PhotoPage, string]] : []),
    ['today', 'Today'], ['calendar', 'Calendar'], ['grades', 'Grades'], ['insights', 'Insights'], ['notes', 'Folders'], ['settings', 'You']];
  const put = (patch: Partial<LookPrefs>) => updatePrefs({ look: { ...((profile.value?.prefs?.look) ?? {}), ...patch } });
  /** Pick a photo for one tab, or for all of them. null puts a tab back to what all tabs use. */
  const pick = (photo: string | null, to = tab) => {
    const l = look.value, before = { photo: l.photo, photos: l.photos ?? null };
    if (to) {
      const next = { ...(l.photos ?? {}) };
      if (photo) next[to] = photo; else delete next[to];
      put({ photos: Object.keys(next).length ? next : null });
    } else {
      put({ photo: photo ?? 'pages', photos: null });
      if (before.photos) toastUndo('Every tab changed', () => put(before));
    }
  };
  const add = async (files: FileList | null) => {
    const list = [...(files ?? [])].filter(f => f.type.startsWith('image/')), to = tab;
    if (!list.length) return;
    setBusy(list.length);
    let last = null;
    for (const f of list) { last = (await addPhoto(f, f.name.replace(/\.[a-z0-9]+$/i, ''))) ?? last; setBusy(n => n - 1); }
    if (last) pick('user:' + last.id, to);
  };
  const remove = async (ph: UserPhoto) => {
    if (!(await askConfirm('Remove this photo?', { body: 'It comes off every device. The photo on your computer or phone isn\'t touched.', ok: 'Remove', danger: true }))) return;
    const id = 'user:' + ph.id, l = look.value, left = Object.fromEntries(Object.entries(l.photos ?? {}).filter(([, v]) => v !== id));
    if (l.photo === id || Object.values(l.photos ?? {}).includes(id)) put({ photo: l.photo === id ? 'pages' : l.photo, photos: Object.keys(left).length ? left : null });
    removePhoto(ph);
  };
  const chosen = tab ? own[tab] ?? null : p.photo;
  const name = tab ? tabs.find(([k]) => k === tab)?.[1] : null;
  const bg = (src?: string) => src ? { backgroundImage: `url("${src}")` } : undefined;
  return (
    <div>
      <p class="small muted" style={{ marginBottom: 12 }}>{p.theme === 'data' && headerOf(p) === 'bright' ? 'The Data look shows no photo unless Header style, under Fine-tune, is Deep. ' : ''}Choose a tab, then its photo. Photos you add are saved with your account, so every device has them.</p>
      <div class="photo-tabs" role="group" aria-label="Which tab to change">
        <button class="photo-tab" aria-pressed={!tab} onClick={() => setTab(null)}>
          <span class="all" aria-hidden="true">{tabs.slice(-6, -2).map(([k]) => <i key={k} style={bg(photoPreview(photoChoice(p, k), k)?.small)} />)}</span><b>All tabs</b></button>
        {tabs.map(([k, l]) => (
          <button key={k} class="photo-tab" aria-pressed={tab === k} onClick={() => setTab(k)}>
            <span aria-hidden="true" style={bg(photoPreview(photoChoice(p, k), k)?.small)} /><b>{l}</b></button>))}
      </div>
      <div class="photos" role="group" aria-label={name ? `Photo for ${name}` : 'Photo for all tabs'}>
        <button class="photo-pick" aria-pressed={tab ? !chosen : chosen === 'pages'} onClick={() => pick(null)} style={bg(photoPreview(tab ? p.photo : 'pages', tab ?? 'today')?.small)}><span>{!tab ? 'One per tab' : p.photo === 'pages' ? 'Original' : 'Same as all'}</span></button>
        {photos.value.map(ph => (
          <div key={ph.id} class="photo-wrap">
            <button class="photo-pick" aria-pressed={chosen === 'user:' + ph.id} aria-label={ph.label || 'Your photo'} onClick={() => pick('user:' + ph.id)} style={bg(ph.thumb)} />
            <button class="photo-x" aria-label={`Remove ${ph.label || 'this photo'}`} onClick={() => remove(ph)}><Icon name="close" /></button>
          </div>
        ))}
        {PHOTOS.map(ph => <button key={ph.id} class="photo-pick" aria-pressed={chosen === ph.id} aria-label={ph.label} onClick={() => pick(ph.id)} style={bg(photoUrl(ph.id, true))} />)}
        {!tab && p.photo === 'mine' && myPhoto.value && <button class="photo-pick" aria-pressed style={bg(myPhoto.value)}><span>This device</span></button>}
        <button class="photo-pick add" onClick={() => fileIn.current?.click()} disabled={busy > 0}><span>{busy ? 'Adding…' : <><Icon name="plus" />Add photos</>}</span></button>
        <button class="photo-pick" aria-pressed={chosen === 'none'} onClick={() => pick('none')}><span>None</span></button>
      </div>
      <input ref={fileIn} type="file" accept="image/*" multiple hidden onChange={e => { const el = e.target as HTMLInputElement; add(el.files); el.value = ''; }} />
    </div>
  );
}

function Privacy() {
  const [del, setDel] = useState(false);
  const [typed, setTyped] = useState('');
  const [delBusy, setDelBusy] = useState(false);
  const [delErr, setDelErr] = useState('');
  const exportData = async () => {
    const data = await backend.fn('account', '/export', undefined, 'GET');
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'inklein-export.json'; a.click(); URL.revokeObjectURL(url);
  };
  // Phone keyboards auto-capitalize the first letter and some autocorrect it, so the match is case/trim-insensitive;
  // the input itself asks the keyboard not to touch it.
  const confirmed = typed.trim().toUpperCase() === 'DELETE';
  const openDelete = () => { setDel(true); setTyped(''); setDelErr(''); };
  const deleteAccount = async () => {
    setDelBusy(true); setDelErr('');
    try {
      await backend.fn('account', '/delete', { confirm: 'DELETE' });
      await backend.signOut();
      location.hash = '/'; location.reload();
    } catch (e) {
      setDelBusy(false);
      setDelErr((e as Error).message || 'That didn’t go through. Check your connection and try again.');
    }
  };
  return (
    <Cols>
      <div class="card pad stack" style={{ gap: 8 }}>
        <h3>Terms</h3>
        <TermsText />
        <p class="xs faint">You agreed {profile.value?.prefs?.agreed ? new Date(profile.value.prefs.agreed.at).toLocaleDateString() : 'when you started'}.</p>
      </div>
      <>
      <div class="card pad stack" style={{ gap: 8 }}>
        <h3>What Inklein keeps</h3>
        <p class="small muted">Your classes, work, grades, plans and settings. Only you can see them. Inklein never posts or changes anything in Google Classroom.</p>
      </div>
      <div class="card pad">
        <div class="set-row"><div class="grow"><b>Download your data</b><p class="small muted">Everything stored about you, as a JSON file.</p></div><button class="btn set-btn" onClick={exportData}><Icon name="download" />Download</button></div>
      </div>
      <div class="card pad">
        <div class="set-row"><div class="grow"><b style={{ color: 'var(--bad)' }}>Delete account</b><p class="small muted">Removes your account and all your data, and revokes Google access. This can't be undone.</p></div><button class="btn danger set-btn" onClick={openDelete}><Icon name="trash" />Delete…</button></div>
      </div>
      {del && <Modal title="Delete your account?" onClose={() => (delBusy ? null : setDel(false))} foot={<><button class="btn ghost" disabled={delBusy} onClick={() => setDel(false)}>Cancel</button><button class="btn primary" style={{ background: 'var(--bad)' }} disabled={!confirmed || delBusy} onClick={deleteAccount}>{delBusy ? 'Deleting…' : 'Delete everything'}</button></>}>
        <p class="small">All classes, assignments, grades, plans and settings will be permanently deleted, and Inklein's access to your Google account will be revoked.</p>
        <label class="field"><span>Type DELETE to confirm</span>
          <input class="input" value={typed} autoCapitalize="off" autoCorrect="off" autoComplete="off" spellcheck={false}
            onInput={e => setTyped((e.target as HTMLInputElement).value)} />
        </label>
        {delErr && <Callout tone="bad">{delErr}</Callout>}
      </Modal>}
      </>
    </Cols>
  );
}

function DashboardPrefs() {
  const d = profile.value?.prefs?.dashboard ?? {};
  const list = d.widgets ?? DEFAULT_WIDGETS;
  const save = (patch: Partial<typeof d>) => updatePrefs({ dashboard: { ...d, ...patch } });
  const move = (k: string, by: number) => { const l = [...list], i = l.indexOf(k), j = i + by; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; save({ widgets: l }); };
  return (
    <div class="card pad">
      <div class="set-row"><div class="grow"><b>Home dashboard on computers</b><p class="small muted">A page with the panels you pick. Phones keep the list.</p></div><Switch label="Home dashboard" on={!!d.on} onChange={v => save({ on: v })} /></div>
      {d.on && <div class="stack" style={{ gap: 4, paddingTop: 8 }}>
        {[...list, ...WIDGETS.map(w => w[0]).filter(k => !list.includes(k))].map(k => {
          const on = list.includes(k), label = WIDGETS.find(w => w[0] === k)?.[1] ?? k;
          return (
            <div key={k} class="row">
              <label class="row grow small" style={{ gap: 8 }}><input type="checkbox" checked={on} onChange={() => save({ widgets: on ? list.filter(x => x !== k) : [...list, k] })} />{label}</label>
              {on && <><button class="iconbtn" aria-label={`Move ${label} up`} onClick={() => move(k, -1)}><Icon name="up" /></button><button class="iconbtn" aria-label={`Move ${label} down`} onClick={() => move(k, 1)}><Icon name="down" /></button></>}
            </div>
          );
        })}
      </div>}
    </div>
  );
}
