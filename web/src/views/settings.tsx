/** Settings: who you are, what's connected and what it can see, your classes, planning, notifications, privacy. */
import { useState } from 'preact/hooks';
import { addCourse, connectGoogle, deletePeriod, disconnectGoogle, savePeriod, setCalendarIncluded, syncNow, updateCourse, updatePrefs, updateProfile } from '../data/actions';
import { backend, calendars, courses, now, periods, profile, runs } from '../data/store';
import type { Integration, Service } from '../data/types';
import { courseName } from '../lib/derive';
import { ago, mins } from '../lib/format';
import { COURSE_COLORS } from './colors';
import { DEFAULT_PREFS } from '@core/plan';
import { Icon } from '../ui/icons';
import { Callout, Modal, Switch } from '../ui/kit';
import { href, route } from '../ui/router';
import { integrationFor } from '../data/actions';

const SECTIONS: [string, string][] = [['profile', 'Profile'], ['connections', 'Connections'], ['classes', 'Classes'], ['planning', 'Planning'], ['notifications', 'Notifications'], ['display', 'Display'], ['privacy', 'Privacy and account']];

export function Settings({ section = 'profile' }: { section?: string }) {
  const q = route.value.query;
  return (
    <div>
      <div class="page-head"><div class="grow"><h1>Settings</h1></div></div>
      {q.get('connected') && <div style={{ marginBottom: 14 }}><Callout icon="check">Connected {q.get('connected') === 'classroom' ? 'Google Classroom. Your classes and assignments are importing now.' : q.get('connected') === 'calendar' ? 'Google Calendar.' : 'Google Drive.'}</Callout></div>}
      {q.get('error') && <div style={{ marginBottom: 14 }}><Callout tone="bad">{q.get('error') === 'admin_blocked' ? 'Your school\'s Google admin hasn\'t approved Kestrel yet, so Google blocked the connection. See below for what to send them.' : q.get('error') === 'denied' ? 'The connection was cancelled. Nothing was shared.' : q.get('error') === 'partial' ? 'Some permissions were unchecked. Connect again and leave every box checked so syncing works.' : q.get('error')}</Callout></div>}
      <div class="settings">
        <nav aria-label="Settings sections">{SECTIONS.map(([k, l]) => <a key={k} href={href(`/settings/${k}`)} aria-current={section === k ? 'page' : undefined}>{l}</a>)}</nav>
        <div>
          {section === 'profile' && <ProfileSec />}
          {section === 'connections' && <Connections />}
          {section === 'classes' && <Classes />}
          {section === 'planning' && <Planning />}
          {section === 'notifications' && <Notifs />}
          {section === 'display' && <Display />}
          {section === 'privacy' && <Privacy />}
        </div>
      </div>
    </div>
  );
}

function ProfileSec() {
  const p = profile.value!;
  const zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [p.timezone];
  return (
    <div class="card pad stack">
      <label class="field"><span>Name</span><input class="input" value={p.display_name ?? ''} onChange={e => updateProfile({ display_name: (e.target as HTMLInputElement).value })} /></label>
      <div class="row" style={{ alignItems: 'end' }}>
        <label class="field" style={{ width: 160 }}><span>Graduation year</span><input class="input num" type="number" min={2000} max={2100} value={p.grad_year ?? ''} onChange={e => updateProfile({ grad_year: Number((e.target as HTMLInputElement).value) || null })} /></label>
        <label class="field grow"><span>School (optional)</span><input class="input" value={p.school_name ?? ''} onChange={e => updateProfile({ school_name: (e.target as HTMLInputElement).value || null })} /></label>
      </div>
      <label class="field"><span>Time zone</span><select class="input" value={p.timezone} onChange={e => updateProfile({ timezone: (e.target as HTMLSelectElement).value })}>{zones.map(z => <option key={z}>{z}</option>)}</select>
        <span class="hint">Deadlines land on the right day using this.</span></label>
      <p class="small muted">Signed in as {p.email}.</p>
    </div>
  );
}

const SERVICE_INFO: Record<Service, { name: string; icon: string; reads: string }> = {
  classroom: { name: 'Google Classroom', icon: 'classroom', reads: 'Reads your classes, assignments, due dates, attached materials, and your own submissions and grades. It can\'t see classmates or change anything in Classroom.' },
  calendar: { name: 'Google Calendar', icon: 'calendar', reads: 'Reads events from the calendars you choose so plans fit around them. Writes only to a separate “Kestrel study plan” calendar it creates.' },
  drive: { name: 'Google Drive', icon: 'drive', reads: 'Reads course documents like syllabi that are shared with you, to find grading policies and assignment dates. Never edits or deletes files.' },
};
const STATUS_TEXT: Record<string, string> = { connected: 'Connected', awaiting: 'Waiting for you to finish', expired: 'Access expired', restricted: 'Blocked by your school', failing: 'Having trouble', disconnected: 'Not connected' };

function Connections() {
  return (
    <div class="stack">
      <p class="small muted">Each service is connected separately, and you can disconnect any of them at any time.</p>
      {(['classroom', 'calendar', 'drive'] as Service[]).map(s => <Conn key={s} s={s} i={integrationFor(s)} />)}
      {calendars.value.length > 0 && integrationFor('calendar')?.status === 'connected' && (
        <div class="card pad">
          <h3>Calendars to include</h3>
          <p class="small muted" style={{ margin: '4px 0 8px' }}>Class calendars from Classroom repeat deadlines already shown here, so they start off.</p>
          {calendars.value.filter(c => !c.is_app).map(c => (
            <div key={c.calendar_id} class="set-row"><span class="dot" style={{ '--c': c.color ?? 'var(--ink-3)' }} /><span class="grow">{c.summary}{c.is_primary && <span class="faint small"> (main)</span>}</span>
              <Switch label={`Include ${c.summary}`} on={c.included} onChange={v => setCalendarIncluded(c.calendar_id, v)} /></div>
          ))}
        </div>
      )}
      <SyncLog />
    </div>
  );
}

function Conn({ s, i }: { s: Service; i?: Integration }) {
  const info = SERVICE_INFO[s], st = i?.status ?? 'disconnected';
  const [busy, setBusy] = useState(false);
  const live = st === 'connected' || st === 'failing';
  const drive = s === 'drive';
  return (
    <div class="card conn">
      <span class="ci"><Icon name={info.icon} /></span>
      <div>
        <div class="row"><h3 class="grow">{info.name}</h3><span class={'status ' + st}>{STATUS_TEXT[st]}</span></div>
        <p class="small muted" style={{ marginTop: 4 }}>{info.reads}</p>
        {i?.google_email && live && <p class="small" style={{ marginTop: 6 }}>Account: {i.google_email}{i.last_success_at && <span class="faint"> · last synced {ago(i.last_success_at, now.value)}</span>}</p>}
        {i?.last_error && st !== 'connected' && <p class="small" style={{ marginTop: 6, color: 'var(--warn)' }}>{i.last_error}</p>}
        {st === 'restricted' && <AdminHelp />}
        <div class="conn-actions">
          {!live && <button class="btn primary" disabled={drive} onClick={() => connectGoogle(s)}><Icon name="google" />{st === 'expired' || st === 'restricted' ? 'Reconnect' : 'Connect'}</button>}
          {drive && !live && <span class="small muted" style={{ alignSelf: 'center' }}>Used for reading syllabi, coming in the next update.</span>}
          {live && s !== 'drive' && <button class="btn" disabled={busy} onClick={async () => { setBusy(true); await syncNow([s]); setBusy(false); }}><Icon name="sync" />{busy ? 'Syncing…' : 'Sync now'}</button>}
          {live && <button class="btn ghost danger" onClick={() => confirm(`Disconnect ${info.name}? Data already imported stays until you delete it.`) && disconnectGoogle(s)}>Disconnect</button>}
        </div>
      </div>
    </div>
  );
}

function AdminHelp() {
  const [open, setOpen] = useState(false);
  const cid = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string) || '(the app\'s Google client ID)';
  return (
    <div style={{ marginTop: 8 }}>
      <button class="link" onClick={() => setOpen(!open)}>What to send your school's IT</button>
      {open && <div class="callout" style={{ marginTop: 8 }}><div class="grow small">
        <p>Your school's Google Workspace admin decides which apps students can connect. Ask them to allow Kestrel in the Admin console (Security → API controls → App access control → Configure new app), using this OAuth client ID:</p>
        <p style={{ fontFamily: 'ui-monospace, monospace', wordBreak: 'break-all', margin: '6px 0' }}>{cid}</p>
        <p>Kestrel only reads Classroom data for the student who signs in, and the access can be revoked at any time.</p>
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
  const list = [...courses.value].sort((a, b) => Number(a.archived) - Number(b.archived) || courseName(a).localeCompare(courseName(b)));
  return (
    <div class="stack">
      <div class="card pad">
        {list.map(c => (
          <div key={c.id} class="set-row" style={{ flexWrap: 'wrap', opacity: c.archived ? 0.6 : 1 }}>
            <ColorPick value={c.color} onChange={v => updateCourse(c.id, { color: v })} />
            <div class="grow" style={{ minWidth: 180 }}>
              <input class="input" value={c.nickname ?? ''} placeholder={c.name} aria-label={`Name for ${c.name}`} onChange={e => updateCourse(c.id, { nickname: (e.target as HTMLInputElement).value.trim() || null })} />
              <p class="xs faint" style={{ marginTop: 4 }}>{c.source === 'classroom' ? `From Classroom: ${c.name}` : 'Added by you'}{c.archived ? ' · archived in Classroom' : ''}</p>
            </div>
            <input class="input" style={{ width: 130 }} value={c.term ?? ''} placeholder="Term" aria-label="Term" onChange={e => updateCourse(c.id, { term: (e.target as HTMLInputElement).value || null })} />
            <label class="row small muted" style={{ gap: 6 }}><Switch label={`Show ${courseName(c)}`} on={!c.hidden} onChange={v => updateCourse(c.id, { hidden: !v })} />Show</label>
          </div>
        ))}
        {!list.length && <p class="small muted">No classes yet.</p>}
      </div>
      {adding ? <div class="row"><input class="input grow" value={name} placeholder="Class name" onInput={e => setName((e.target as HTMLInputElement).value)} /><button class="btn primary" disabled={!name.trim()} onClick={async () => { await addCourse(name.trim(), COURSE_COLORS[courses.value.length % COURSE_COLORS.length]); setName(''); setAdding(false); }}>Add</button><button class="btn ghost" onClick={() => setAdding(false)}>Cancel</button></div>
        : <div><button class="btn" onClick={() => setAdding(true)}><Icon name="plus" />Add a class that isn't in Classroom</button></div>}
      <Periods />
    </div>
  );
}

function ColorPick({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <span style={{ position: 'relative' }}>
      <button class="avatar" style={{ background: value, width: 26, height: 26 }} aria-label="Change color" onClick={() => setOpen(!open)} />
      {open && <span class="menu" style={{ position: 'absolute', top: 32, left: 0, display: 'grid', gridTemplateColumns: 'repeat(6, 26px)', gap: 6, minWidth: 0 }}>
        {COURSE_COLORS.map(c => <button key={c} aria-label={c} style={{ width: 26, height: 26, borderRadius: '50%', background: c, padding: 0, boxShadow: c === value ? '0 0 0 2px var(--surface), 0 0 0 4px var(--ink)' : undefined }} onClick={() => { onChange(c); setOpen(false); }} />)}
      </span>}
    </span>
  );
}

function Periods() {
  const [name, setName] = useState(''), [s, setS] = useState(''), [e, setE] = useState('');
  return (
    <div class="card pad stack">
      <div><h3>Grading periods</h3><p class="small muted">Optional. When today falls inside a period, grades only count work from that period.</p></div>
      {periods.value.map(p => <div key={p.id} class="row small"><b class="grow">{p.name}</b><span class="muted">{p.starts_on} to {p.ends_on}</span><button class="iconbtn" aria-label={`Delete ${p.name}`} onClick={() => deletePeriod(p.id)}><Icon name="trash" /></button></div>)}
      <div class="row" style={{ flexWrap: 'wrap', alignItems: 'end' }}>
        <label class="field grow"><span>Name</span><input class="input" value={name} placeholder="Semester 1" onInput={x => setName((x.target as HTMLInputElement).value)} /></label>
        <label class="field"><span>Starts</span><input class="input" type="date" value={s} onInput={x => setS((x.target as HTMLInputElement).value)} /></label>
        <label class="field"><span>Ends</span><input class="input" type="date" value={e} onInput={x => setE((x.target as HTMLInputElement).value)} /></label>
        <button class="btn" disabled={!name || !s || !e || e < s} onClick={() => { savePeriod({ name, starts_on: s, ends_on: e }); setName(''); setS(''); setE(''); }}>Add</button>
      </div>
    </div>
  );
}

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const toM = (s: string) => +s.slice(0, 2) * 60 + +s.slice(3, 5);

function Planning() {
  const p = profile.value!;
  const plan = p.prefs?.planning ?? {};
  const windows = plan.windows ?? DEFAULT_PREFS.windows, budget = plan.dailyBudget ?? DEFAULT_PREFS.dailyBudget;
  const save = (w: typeof windows, b: number[]) => updatePrefs({ planning: { windows: w, dailyBudget: b } });
  return (
    <div class="card pad">
      <p class="small muted" style={{ marginBottom: 6 }}>Suggested times only use these hours, and Balance my week uses the daily limits.</p>
      {DAY_NAMES.map((d, i) => (
        <div key={d} class="set-row" style={{ flexWrap: 'wrap' }}>
          <b style={{ width: 100 }}>{d}</b>
          <Switch label={`Work on ${d}`} on={!!windows[i]} onChange={v => save(windows.map((w, k) => (k === i ? (v ? [930, 1290] : null) : w)), budget)} />
          {windows[i] ? <>
            <input class="input" type="time" style={{ width: 120 }} value={hm(windows[i]![0])} aria-label={`${d} start`} onChange={e => save(windows.map((w, k) => (k === i ? [toM((e.target as HTMLInputElement).value), w![1]] : w)), budget)} />
            <span class="faint">to</span>
            <input class="input" type="time" style={{ width: 120 }} value={hm(windows[i]![1])} aria-label={`${d} end`} onChange={e => save(windows.map((w, k) => (k === i ? [w![0], toM((e.target as HTMLInputElement).value)] : w)), budget)} />
          </> : <span class="small muted">No study time</span>}
          <span class="grow" />
          <label class="row small muted" style={{ gap: 6 }}>Limit <select class="input" style={{ width: 96, height: 32 }} value={budget[i]} onChange={e => save(windows, budget.map((b, k) => (k === i ? Number((e.target as HTMLSelectElement).value) : b)))}>
            {[30, 60, 90, 120, 150, 180, 240, 300, 360].map(m => <option key={m} value={m}>{mins(m)}</option>)}</select></label>
        </div>
      ))}
    </div>
  );
}

const NOTIF_KINDS: [string, string, string][] = [
  ['new_assignment', 'New assignments', 'When a teacher posts new work in Classroom.'],
  ['due_changed', 'Changed deadlines', 'When a teacher moves a due date.'],
  ['graded', 'New grades', 'When a grade appears or changes in Classroom.'],
  ['sync_problem', 'Sync problems', 'When Kestrel can\'t reach Classroom and needs you to reconnect.'],
];
function Notifs() {
  const p = profile.value!, n = p.prefs?.notifications ?? {};
  return (
    <div class="card pad">
      <p class="small muted">Updates appear on your dashboard. Turn off the ones you don't want.</p>
      {NOTIF_KINDS.map(([k, l, d]) => <div key={k} class="set-row"><div class="grow"><b>{l}</b><p class="small muted">{d}</p></div><Switch label={l} on={n[k] !== false} onChange={v => updatePrefs({ notifications: { ...n, [k]: v } })} /></div>)}
    </div>
  );
}

function Display() {
  const p = profile.value!;
  const theme = p.prefs?.theme ?? 'auto';
  return (
    <div class="card pad">
      <div class="set-row"><div class="grow"><b>Appearance</b></div>
        <div class="seg">{(['auto', 'light', 'dark'] as const).map(t => <button key={t} aria-pressed={theme === t} onClick={() => updatePrefs({ theme: t })}>{t === 'auto' ? 'Match device' : t[0].toUpperCase() + t.slice(1)}</button>)}</div></div>
      <div class="set-row"><div class="grow"><b>Tutorial tips</b><p class="small muted">Show the short tips at the top of each page again.</p></div><button class="btn" onClick={() => updatePrefs({ tips: {} })}>Show tips again</button></div>
    </div>
  );
}

function Privacy() {
  const [del, setDel] = useState(false);
  const [typed, setTyped] = useState('');
  const exportData = async () => {
    const data = await backend.fn('account', '/export', undefined, 'GET');
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'kestrel-export.json'; a.click(); URL.revokeObjectURL(url);
  };
  return (
    <div class="stack">
      <div class="card pad stack" style={{ gap: 8 }}>
        <h3>What Kestrel keeps</h3>
        <p class="small muted">Your classes, assignments, grades, plans and settings, so the app works across devices. Each student's data is locked to their own account at the database level; no other student can see it. Google access tokens are encrypted and only used by the server to sync. Kestrel never posts or changes anything in Google Classroom.</p>
      </div>
      <div class="card pad set-row" style={{ borderBottom: 0 }}><div class="grow"><b>Download your data</b><p class="small muted">Everything stored about you, as a JSON file.</p></div><button class="btn" onClick={exportData}><Icon name="download" />Download</button></div>
      <div class="card pad set-row" style={{ borderBottom: 0 }}><div class="grow"><b>Sign out</b></div><button class="btn" onClick={() => backend.signOut()}><Icon name="logout" />Sign out</button></div>
      <div class="card pad set-row" style={{ borderBottom: 0 }}><div class="grow"><b style={{ color: 'var(--bad)' }}>Delete account</b><p class="small muted">Removes your account and all your data, and revokes Google access. This can't be undone.</p></div><button class="btn danger" onClick={() => setDel(true)}>Delete…</button></div>
      {del && <Modal title="Delete your account?" onClose={() => setDel(false)} foot={<><button class="btn ghost" onClick={() => setDel(false)}>Cancel</button><button class="btn primary" style={{ background: 'var(--bad)' }} disabled={typed !== 'DELETE'} onClick={async () => { await backend.fn('account', '/delete', { confirm: 'DELETE' }); await backend.signOut(); location.hash = '/'; location.reload(); }}>Delete everything</button></>}>
        <p class="small">All classes, assignments, grades, plans and settings will be permanently deleted, and Kestrel's access to your Google account will be revoked.</p>
        <label class="field"><span>Type DELETE to confirm</span><input class="input" value={typed} onInput={e => setTyped((e.target as HTMLInputElement).value)} /></label>
      </Modal>}
    </div>
  );
}
