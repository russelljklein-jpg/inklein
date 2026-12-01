import { LIVE } from '../config';
/** Settings: who you are, what's connected and what it can see, your classes, planning, notifications, privacy. */
import { useRef, useState } from 'preact/hooks';
import { addCourse, connectGoogle, deletePeriod, disconnectGoogle, savePeriod, setCalendarIncluded, syncNow, updateCourse, updatePrefs, updateProfile } from '../data/actions';
import { backend, calendars, courses, now, periods, profile, runs, toast } from '../data/store';
import type { Integration, Service } from '../data/types';
import { courseColor, courseName, courseShort, visibleCourses } from '../lib/derive';
import { look, myPhoto, photoUrl, PHOTOS, setMyPhoto, THEMES, type LookName, type LookPrefs } from '../lib/look';
import { Hero } from '../ui/bits';
import { ago, mins } from '../lib/format';
import { ACCENTS, COURSE_COLORS } from './colors';
import { DEFAULT_PREFS } from '@core/plan';
import { Icon } from '../ui/icons';
import { Callout, Modal, Switch, askConfirm } from '../ui/kit';
import { href, route } from '../ui/router';
import { integrationFor } from '../data/actions';
import { DEFAULT_WIDGETS, WIDGETS } from './dashboard';
import { TermsText } from './onboarding';
import { replayAll } from './tour';

const SECTIONS: [string, string][] = [['look', 'Look'], ['profile', 'Profile'], ['connections', 'Connections'], ['classes', 'Classes'], ['planning', 'Planning'], ['notifications', 'Notifications'], ['privacy', 'Privacy and terms']];

export function Settings({ section = 'look', onClose }: { section?: string; onClose?: () => void }) {
  const q = route.value.query;
  return (
    <div>
      <Hero page="settings" title="You" sub={profile.value?.display_name ?? profile.value?.email ?? ''}>
        {onClose && <button class="hero-close" onClick={onClose} aria-label="Close settings"><Icon name="close" /><span>Done</span></button>}
      </Hero>
      <div class="page">
      {q.get('connected') && <div style={{ marginTop: 16 }}><Callout icon="check">Connected {q.get('connected') === 'classroom' ? 'Google Classroom. Your classes and assignments are importing now.' : q.get('connected') === 'calendar' ? 'Google Calendar.' : 'Google Drive.'}</Callout></div>}
      {q.get('error') && <div style={{ marginTop: 16 }}><Callout tone="bad">{q.get('error') === 'admin_blocked' ? 'Your school\'s Google admin hasn\'t approved Kestrel yet, so Google blocked the connection. See below for what to send them.' : q.get('error') === 'denied' ? 'The connection was cancelled. Nothing was shared.' : q.get('error') === 'partial' ? 'Some permissions were unchecked. Connect again and leave every box checked so syncing works.' : q.get('error')}</Callout></div>}
      <div class="settings">
        <nav aria-label="Settings sections">{SECTIONS.map(([k, l]) => <a key={k} href={href(`/settings/${k}`)} aria-current={section === k ? 'page' : undefined}>{l}</a>)}{profile.value?.role === 'admin' && <a href={href('/admin')}>Admin</a>}</nav>
        <div>
          {section === 'profile' && <ProfileSec />}
          {section === 'connections' && <Connections />}
          {section === 'classes' && <Classes />}
          {section === 'planning' && <Planning />}
          {section === 'notifications' && <Notifs />}
          {(section === 'look' || section === 'display') && <Look />}
          {section === 'privacy' && <Privacy />}
        </div>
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
      <p class="small muted">Disconnect any of these any time.</p>
      {(['classroom', 'calendar', 'drive'] as Service[]).map(s => <Conn key={s} s={s} i={integrationFor(s)} />)}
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
      <div><h3>Grading periods</h3><p class="small muted">Optional. Grades count only work from the current period.</p></div>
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
  const windows = plan.windows ?? DEFAULT_PREFS.windows;
  const save = (w: typeof windows) => updatePrefs({ planning: { ...plan, windows: w } });
  const brk = plan.breakMin ?? DEFAULT_PREFS.breakMin;
  return (
    <div class="stack">
      <div class="card pad">
        <h3 class="set-h" style={{ fontSize: 18 }}>When you study</h3>
        <p class="small muted" style={{ marginBottom: 6 }}>Find study times only suggests these hours.</p>
        {DAY_NAMES.map((d, i) => (
          <div key={d} class="set-row" style={{ flexWrap: 'wrap' }}>
            <b style={{ width: 100 }}>{d}</b>
            <Switch label={`Study on ${d}`} on={!!windows[i]} onChange={v => save(windows.map((w, k) => (k === i ? (v ? [930, 1290] : null) : w)))} />
            {windows[i] ? <>
              <input class="input" type="time" style={{ width: 120 }} value={hm(windows[i]![0])} aria-label={`${d} start`} onChange={e => save(windows.map((w, k) => (k === i ? [toM((e.target as HTMLInputElement).value), w![1]] : w)))} />
              <span class="faint">to</span>
              <input class="input" type="time" style={{ width: 120 }} value={hm(windows[i]![1])} aria-label={`${d} end`} onChange={e => save(windows.map((w, k) => (k === i ? [w![0], toM((e.target as HTMLInputElement).value)] : w)))} />
            </> : <span class="small muted">Off</span>}
          </div>
        ))}
      </div>
      <div class="card pad set-row" style={{ flexWrap: 'wrap' }}><div class="grow"><b>Break between things</b></div>
        <div class="seg">{[0, 10, 15, 30].map(b => <button key={b} aria-pressed={brk === b} onClick={() => updatePrefs({ planning: { ...plan, breakMin: b } })}>{b ? `${b} min` : 'None'}</button>)}</div></div>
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

const FONTS: [LookPrefs['font'], string][] = [['theme', 'Look default'], ['sans', 'Sans'], ['serif', 'Serif'], ['condensed', 'Condensed']];
const DENS: [LookPrefs['density'], string][] = [['compact', 'Compact'], ['regular', 'Regular'], ['roomy', 'Roomy']];

function Look() {
  const p = look.value;
  const save = (patch: Partial<LookPrefs>) => updatePrefs({ look: { ...((profile.value?.prefs?.look) ?? {}), ...patch } });
  const fileIn = useRef<HTMLInputElement>(null);
  const pick = async (f: File) => {
    const img = await createImageBitmap(f), w = 1400, h = Math.round(img.height * w / img.width);
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    c.getContext('2d')!.drawImage(img, 0, 0, w, h);
    setMyPhoto(c.toDataURL('image/jpeg', 0.78)); save({ photo: 'mine' });
  };
  return (
    <div class="stack" style={{ gap: 26 }}>
      <div>
        <h3 class="set-h">Look</h3>
        <p class="small muted" style={{ marginBottom: 12 }}>Each look changes layout, type and color.</p>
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
          </div></div>
        <div class="set-row" style={{ flexWrap: 'wrap' }}><div class="grow"><b>Headings</b></div>
          <div class="seg">{FONTS.map(([v, l]) => <button key={v} aria-pressed={p.font === v} onClick={() => save({ font: v })}>{l}</button>)}</div></div>
        <div class="set-row" style={{ flexWrap: 'wrap' }}><div class="grow"><b>Spacing</b></div>
          <div class="seg">{DENS.map(([v, l]) => <button key={v} aria-pressed={p.density === v} onClick={() => save({ density: v })}>{l}</button>)}</div></div>
        <div class="set-row"><label class="grow field" style={{ gap: 8 }}><b>Corner roundness</b>
          <input class="range" type="range" min={0} max={26} step={1} value={p.radius ?? (parseInt(getComputedStyle(document.documentElement).getPropertyValue('--radius')) || 0)}
            onInput={e => document.documentElement.style.setProperty('--radius', (e.target as HTMLInputElement).value + 'px')} onChange={e => save({ radius: +(e.target as HTMLInputElement).value })} /></label>
          {p.radius != null && <button class="btn small ghost" onClick={() => save({ radius: null })}>Reset</button>}</div>
      </div>
      <div>
        <h3 class="set-h">Header photo</h3>
        <p class="small muted" style={{ marginBottom: 12 }}>Bold, Glass and Classic only. Your own photo stays on this device.</p>
        <div class="photos">
          <button class="photo-pick" aria-pressed={p.photo === 'pages'} onClick={() => save({ photo: 'pages' })} style={{ backgroundImage: `url(${photoUrl('building-exterior', true)})` }}><span>One per page</span></button>
          {PHOTOS.map(ph => <button key={ph.id} class="photo-pick" aria-pressed={p.photo === ph.id} aria-label={ph.label} onClick={() => save({ photo: ph.id })} style={{ backgroundImage: `url(${photoUrl(ph.id, true)})` }} />)}
          <button class="photo-pick" aria-pressed={p.photo === 'mine'} onClick={() => fileIn.current?.click()} style={myPhoto.value ? { backgroundImage: `url(${myPhoto.value})` } : undefined}><span>{myPhoto.value ? 'Your photo' : 'Add yours'}</span></button>
          <button class="photo-pick" aria-pressed={p.photo === 'none'} onClick={() => save({ photo: 'none' })}><span>None</span></button>
        </div>
        <input ref={fileIn} type="file" accept="image/*" hidden onChange={e => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) pick(f); }} />
      </div>
      <div class="card pad">
        <h3 class="set-h" style={{ fontSize: 18 }}>Class colors</h3>
        <p class="small muted" style={{ marginBottom: 6 }}>Red always means something needs attention.</p>
        {visibleCourses.value.map(c => (
          <div key={c.id} class="set-row" style={{ flexWrap: 'wrap', gap: 10 }}>
            <span class="grow row" style={{ minWidth: 140 }}><span class="dot" style={{ '--c': courseColor(c.id) }} /><b class="small">{courseShort(c)}</b></span>
            <span class="swatches">{COURSE_COLORS.map(x => <button key={x} class="swatch small" style={{ '--sw': x }} aria-pressed={c.color.toLowerCase() === x} aria-label={`${courseShort(c)} ${x}`} onClick={() => updateCourse(c.id, { color: x })} />)}</span>
          </div>
        ))}
      </div>
      <div class="card pad">
        <div class="set-row"><div class="grow"><b>Show GPA</b></div><Switch label="Show GPA" on={profile.value?.prefs?.showGpa !== false} onChange={v => updatePrefs({ showGpa: v })} /></div>
        <div class="set-row"><div class="grow"><b>Tips</b><p class="small muted">The short pop-ups that point things out.</p></div><button class="btn small" onClick={() => { replayAll(); toast('Tips will show again on each page'); }}>Show them again</button></div>
      </div>
      <DashboardPrefs />
      <div class="card pad"><div class="set-row"><div class="grow"><b>Reset the look</b><p class="small muted">Back to {THEMES[p.theme].name} with its own color, type and spacing.</p></div><button class="btn" onClick={() => save({ accent: null, radius: null, font: 'theme', density: 'regular', photo: 'pages' })}>Reset</button></div></div>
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
        <h3>Terms</h3>
        <TermsText />
        <p class="xs faint">You agreed {profile.value?.prefs?.agreed ? new Date(profile.value.prefs.agreed.at).toLocaleDateString() : 'when you started'}.</p>
      </div>
      <div class="card pad stack" style={{ gap: 8 }}>
        <h3>What Kestrel keeps</h3>
        <p class="small muted">Your classes, work, grades, plans and settings. Only you can see them. Kestrel never posts or changes anything in Google Classroom.</p>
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
