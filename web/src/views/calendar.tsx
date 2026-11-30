/** Calendar: the week as a grid on desktop; on phones a date row and the chosen day as a timeline. Google events, deadlines and study sessions, each drawn differently. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { addSession, connectGoogle, moveSession, planFor, pushPlanToCalendar, removeSession } from '../data/actions';
import { assignments, events, now, sessions, tz } from '../data/store';
import type { Assignment } from '../data/types';
import { calendarConn, courseColor, courseShort, courseById, dueDayOf, dueMsOf, liveAssignments, today } from '../lib/derive';
import { addDays, clock, dayLabel, localDate, mins, monthDay, weekdayLong, weekdayShort } from '../lib/format';
import { weekDays, weekStart, zonedTime, localMinutes } from '@core/dates';
import { suggestSessions, type Suggestion } from '@core/plan';
import { Hero } from '../ui/bits';
import { Icon } from '../ui/icons';
import { Callout, Modal, openMenu } from '../ui/kit';
import { route, setQuery } from '../ui/router';
import { openAssignment } from './assignment';
import { Balance, planPrefs } from './balance';

const H0 = 7, H1 = 24;   // to midnight, so 11:59 PM deadlines show
const useWide = () => { const [w, setW] = useState(matchMedia('(min-width: 960px)').matches); useEffect(() => { const m = matchMedia('(min-width: 960px)'); const f = () => setW(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []); return w; };

interface Block { id: string; kind: 'google' | 'session' | 'suggest'; start: number; end: number; title: string; color?: string; ref?: unknown; col?: number; cols?: number }

function lanes(bs: Block[]) {
  const sorted = [...bs].sort((a, b) => a.start - b.start || b.end - a.end);
  let group: Block[] = [], end = -Infinity;
  const flush = () => { const cols: number[] = []; for (const b of group) { let c = cols.findIndex(e => e <= b.start); if (c < 0) { c = cols.length; cols.push(0); } cols[c] = b.end; b.col = c; } group.forEach(b => (b.cols = cols.length)); group = []; };
  for (const b of sorted) { if (b.start >= end) { flush(); end = -Infinity; } group.push(b); end = Math.max(end, b.end); }
  flush();
  return sorted;
}

export function CalendarView() {
  const wide = useWide();
  const q = route.value.query;
  const t = today.value;
  const sel = q.get('day') ?? t;
  const start = weekStart(q.get('week') ?? sel);
  const days = weekDays(start);
  const day = days.includes(sel) ? sel : days[0];
  const [sugs, setSugs] = useState<Suggestion[] | null>(null);
  const [unplaced, setUnplaced] = useState<{ taskId: string; minutes: number; reason: string }[]>([]);
  const [newAt, setNewAt] = useState<{ start: number; aid?: string } | null>(null);
  const cal = calendarConn.value;
  const live = liveAssignments.value;
  const z = tz.value;

  const runSuggest = () => {
    const open = live.filter(a => a.status !== 'done' && dueMsOf(a) != null && dueMsOf(a)! > now.value && dueMsOf(a)! < now.value + 14 * 864e5);
    const scheduled = new Map<string, number>();
    for (const s of sessions.value) if (s.assignment_id && +new Date(s.ends_at) > now.value) scheduled.set(s.assignment_id, (scheduled.get(s.assignment_id) ?? 0) + (+new Date(s.ends_at) - +new Date(s.starts_at)) / 6e4);
    const tasks = open.map(a => ({ id: a.id, title: a.title, dueMs: dueMsOf(a)!, minutes: Math.max(0, (a.est_minutes ?? 30) - (scheduled.get(a.id) ?? 0)), importance: a.importance ?? 'normal', kind: a.kind }));
    const busy = [...events.value.filter(e => e.starts_at && e.ends_at).map(e => ({ start: +new Date(e.starts_at!), end: +new Date(e.ends_at!) })),
      ...sessions.value.map(s => ({ start: +new Date(s.starts_at), end: +new Date(s.ends_at) }))];
    const r = suggestSessions(tasks, busy, planPrefs(), now.value);
    setSugs(r.sessions); setUnplaced(r.unplaced);
  };
  const accept = async (s: Suggestion) => { await addSession({ assignment_id: s.taskId, starts_at: new Date(s.start).toISOString(), ends_at: new Date(s.end).toISOString(), source: 'suggested' }); setSugs(x => x?.filter(y => y !== s) ?? null); };
  const newAtDefault = () => setNewAt({ start: +zonedTime(day, Math.max(16 * 60, day === t ? Math.ceil(localMinutes(now.value, z) / 30) * 30 : 16 * 60), z) });

  // Work due soon with no study time on the calendar yet: tap one to fit it in.
  const scheduledIds = new Set(sessions.value.filter(s => +new Date(s.ends_at) > now.value).map(s => s.assignment_id));
  const tray = live.filter(a => a.status !== 'done' && !scheduledIds.has(a.id) && dueDayOf(a) && dueDayOf(a)! >= day && dueDayOf(a)! <= addDays(day, 3))
    .sort((a, b) => (dueMsOf(a) ?? 0) - (dueMsOf(b) ?? 0)).slice(0, 8);

  const nav = (
    <div class="cal-nav">
      <button class="iconbtn" aria-label="Previous week" onClick={() => setQuery({ week: addDays(start, -7), day: addDays(start, -7) })}><Icon name="back" /></button>
      <span class="label">{monthDay(start)} – {monthDay(days[6])}</span>
      <button class="iconbtn" aria-label="Next week" onClick={() => setQuery({ week: addDays(start, 7), day: addDays(start, 7) })}><Icon name="chevron" /></button>
      <span class="grow" />
      {start !== weekStart(t) && <button class="btn small" onClick={() => setQuery({ week: null, day: null })}>This week</button>}
      <button class="btn small primary" onClick={newAtDefault}><Icon name="plus" />Plan time</button>
    </div>
  );
  const side = (
    <div class="stack">
      <div class="card side-card">
        <h3>Suggested times</h3>
        <p class="small muted">Fits your open work into free time before each deadline, spread across days. Nothing is added until you say so.</p>
        {sugs == null ? <button class="btn" onClick={runSuggest}><Icon name="clock" />Suggest times</button> : <>
          <p class="small">{sugs.length ? `${sugs.length} sessions suggested. They're dashed on the calendar.` : 'Nothing to suggest right now.'}</p>
          {unplaced.map(u => <p key={u.taskId} class="small" style={{ color: 'var(--warn)' }}>{assignments.value.find(a => a.id === u.taskId)?.title}: {u.reason}</p>)}
          <div class="row">{sugs.length > 0 && <button class="btn primary small" onClick={async () => { for (const s of sugs) await accept(s); }}>Add all</button>}<button class="btn small ghost" onClick={() => setSugs(null)}>Clear</button></div>
        </>}
      </div>
      <div class="card side-card"><h3>Balance my week</h3><Balance days={days} /></div>
      {cal?.status === 'connected' && <div class="card side-card"><h3>Google Calendar</h3><p class="small muted">Copies your study sessions to a separate “Kestrel study plan” calendar. Nothing else in your Google Calendar is touched.</p><button class="btn" onClick={pushPlanToCalendar}><Icon name="sync" />Update Google Calendar</button></div>}
    </div>
  );

  return (
    <div>
      <Hero page="calendar" title="Calendar" sub="What's due, and when you'll do it" />
      <div class="page">
        {(!cal || cal.status === 'disconnected') && <div style={{ marginTop: 16 }}><Callout>Connect Google Calendar to see your other plans here and copy study sessions to your phone's calendar. <button class="link" onClick={() => connectGoogle('calendar', '/calendar')}>Connect</button></Callout></div>}
        {nav}
        {wide ? (
          <div class="cal-layout">
            <WeekGrid days={days} sugs={sugs} onAccept={accept} onDismiss={s => setSugs(x => x?.filter(y => y !== s) ?? null)} onNew={st => setNewAt({ start: st })} />
            {side}
          </div>
        ) : (
          <div class="stagger">
            <div class="daterow" role="group" aria-label="Day" style={{ '--i': 0 }}>
              {days.map(d => {
                const cols = [...new Set(live.filter(a => a.status !== 'done' && dueDayOf(a) === d).map(a => courseColor(a.course_id)))].slice(0, 4);
                return <button key={d} class={d === t ? 'today' : ''} aria-pressed={d === day} aria-label={dayLabel(d, t, { long: true })} onClick={() => setQuery({ day: d === t ? null : d, week: weekStart(d) === weekStart(t) ? null : weekStart(d) })}>
                  <span class="wd">{weekdayShort(d)[0]}</span><span class="dn">{+d.slice(8)}</span><span class="dots">{cols.map(c => <i key={c} style={{ '--c': c }} />)}</span></button>;
              })}
            </div>
            <div class="dayhead" style={{ '--i': 1 }}><h2>{day === t ? 'Today' : day === addDays(t, 1) ? 'Tomorrow' : weekdayLong(day)}</h2><p>{new Date(zonedTime(day, 720, z)).toLocaleDateString('en-US', { timeZone: z, weekday: 'long', month: 'short', day: 'numeric' })}</p></div>
            {tray.length > 0 && <div class="tray" style={{ '--i': 2 }}>
              <p>Not on your calendar yet. Tap one to fit it in.</p>
              <div class="tray-row">{tray.map(a => <button key={a.id} class="pchip" style={{ '--c': courseColor(a.course_id) }} onClick={() => setNewAt({ start: +zonedTime(day, Math.max(16 * 60, day === t ? Math.ceil(localMinutes(now.value, z) / 30) * 30 : 16 * 60), z), aid: a.id })}>
                <b>{a.title}</b><span>{courseShort(courseById.value.get(a.course_id ?? ''))}, due {dayLabel(dueDayOf(a)!, t).toLowerCase()}, {mins(a.est_minutes ?? 30)}</span></button>)}</div>
            </div>}
            <div style={{ '--i': 3 }}><WeekGrid days={[day]} sugs={sugs} onAccept={accept} onDismiss={s => setSugs(x => x?.filter(y => y !== s) ?? null)} onNew={st => setNewAt({ start: st })} /></div>
            <div style={{ marginTop: 22, '--i': 4 }}>{side}</div>
          </div>
        )}
      </div>
      {newAt && <NewSession start={newAt.start} aid={newAt.aid} onClose={() => setNewAt(null)} />}
    </div>
  );
}

function blocksFor(day: string, sugs: Suggestion[] | null): Block[] {
  const z = tz.value, bs: Block[] = [];
  for (const e of events.value) if (!e.all_day && e.starts_at && e.ends_at && localDate(e.starts_at, z) === day) bs.push({ id: e.event_id, kind: 'google', start: +new Date(e.starts_at), end: +new Date(e.ends_at), title: e.title ?? 'Busy', ref: e });
  for (const s of sessions.value) if (localDate(s.starts_at, z) === day) {
    const a = assignments.value.find(x => x.id === s.assignment_id);
    bs.push({ id: s.id, kind: 'session', start: +new Date(s.starts_at), end: +new Date(s.ends_at), title: s.title ?? a?.title ?? 'Study', color: courseColor(a?.course_id ?? null), ref: s });
  }
  for (const s of sugs ?? []) if (localDate(s.start, z) === day) {
    const a = assignments.value.find(x => x.id === s.taskId);
    bs.push({ id: 'sug' + s.start, kind: 'suggest', start: s.start, end: s.end, title: a?.title ?? 'Study', color: courseColor(a?.course_id ?? null), ref: s });
  }
  return lanes(bs);
}

function WeekGrid({ days, sugs, onAccept, onDismiss, onNew }: { days: string[]; sugs: Suggestion[] | null; onAccept: (s: Suggestion) => void; onDismiss: (s: Suggestion) => void; onNew: (start: number) => void }) {
  const t = today.value, z = tz.value, HOUR = 48;
  const top = (ms: number, day: string) => ((ms - +zonedTime(day, 0, z)) / 36e5 - H0) * HOUR;
  const drag = useRef<{ id: string; day: string; y0: number; x0: number; start: number; end: number; mode: 'move' | 'size'; moved: boolean; el: HTMLElement; colW: number } | null>(null);
  const live = liveAssignments.value;
  const onDown = (e: PointerEvent, b: Block, day: string, mode: 'move' | 'size') => {
    e.stopPropagation();
    const el = (e.currentTarget as HTMLElement).closest('.ev') as HTMLElement;
    const col = el.parentElement!.getBoundingClientRect();
    el.setPointerCapture(e.pointerId);
    drag.current = { id: b.id, day, y0: e.clientY, x0: e.clientX, start: b.start, end: b.end, mode, moved: false, el, colW: col.width };
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current; if (!d) return;
    const dy = e.clientY - d.y0, dx = e.clientX - d.x0;
    if (Math.abs(dy) > 4 || Math.abs(dx) > 4) d.moved = true;
    const q = Math.round(dy / (HOUR / 4)) * 15 * 6e4, dd = d.mode === 'move' ? Math.round(dx / d.colW) : 0;
    if (d.mode === 'move') { d.el.style.transform = `translate(${dd * d.colW}px, ${(q / 36e5) * HOUR}px)`; }
    else d.el.style.height = Math.max(HOUR / 4, ((d.end - d.start + q) / 36e5) * HOUR - 2) + 'px';
  };
  const onUp = (e: PointerEvent, b: Block) => {
    const d = drag.current; drag.current = null; if (!d) return;
    if (!d.moved) { const s = sessionOf(b); openMenu(e, [
      ...(s.assignment_id ? [{ label: 'Open assignment', icon: 'chevron', run: () => (openAssignment.value = s.assignment_id) }] : []),
      { label: 'Remove session', icon: 'trash', danger: true, run: () => removeSession(s.id) }]); return; }
    const dy = e.clientY - d.y0, q = Math.round(dy / (HOUR / 4)) * 15 * 6e4;
    if (d.mode === 'move') { const dd = Math.round((e.clientX - d.x0) / d.colW) * 864e5; d.el.style.transform = ''; moveSession(b.id, new Date(d.start + q + dd).toISOString(), new Date(d.end + q + dd).toISOString()); }
    else moveSession(b.id, new Date(d.start).toISOString(), new Date(Math.max(d.start + 15 * 6e4, d.end + q)).toISOString());
  };
  const sessionOf = (b: Block) => b.ref as { id: string; assignment_id: string | null };
  const nowTop = days.includes(t) ? top(now.value, t) : null;
  return (
    <div class={'cal' + (days.length === 1 ? ' one' : '')} style={{ '--hour': HOUR + 'px', '--days': days.length }}>
      <div class="cal-dh" style={{ borderLeft: 0 }} />
      {days.map(d => <div key={d} class={'cal-dh' + (d === t ? ' today' : '')}>{weekdayShort(d)}<b>{+d.slice(8)}</b></div>)}
      <div class="cal-ad-label">due / all day</div>
      <div class="cal-allday">
        {days.map(d => (
          <div key={d}>
            {live.filter(a => a.due_date === d).map(a => <button key={a.id} class="ad-chip" style={{ '--c': courseColor(a.course_id) }} onClick={() => (openAssignment.value = a.id)} title={a.title}>{a.title}</button>)}
            {events.value.filter(e => e.all_day && e.starts_on && e.starts_on <= d && (e.ends_on ?? e.starts_on) > d).map(e => <span key={e.event_id} class="ad-chip event" title={e.title ?? ''}>{e.title}</span>)}
          </div>
        ))}
      </div>
      <div class="cal-hours" style={{ height: (H1 - H0) * HOUR }}>{Array.from({ length: H1 - H0 }, (_, i) => i > 0 && <span key={i} style={{ top: i * HOUR }}>{((H0 + i) % 12 || 12) + ((H0 + i) < 12 ? ' AM' : ' PM')}</span>)}</div>
      {days.map(day => (
        <div key={day} class={'cal-col' + (day === t ? ' today' : '')} style={{ height: (H1 - H0) * HOUR }}
          onClick={e => { if ((e.target as HTMLElement).closest('.ev, .deadline')) return; const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); const m = Math.floor(((e.clientY - r.top) / HOUR) * 4) * 15 + H0 * 60; onNew(+zonedTime(day, m, tz.value)); }}>
          {blocksFor(day, sugs).map(b => {
            const y = top(b.start, day), h = Math.max(HOUR / 4, ((b.end - b.start) / 36e5) * HOUR - 2);
            if (y + h < 0 || y > (H1 - H0) * HOUR) return null;
            const w = 100 / (b.cols ?? 1), style = { top: Math.max(0, y), height: h, left: `calc(${(b.col ?? 0) * w}% + 2px)`, width: `calc(${w}% - 4px)`, right: 'auto', '--c': b.color };
            if (b.kind === 'google') return <div key={b.id} class="ev google" style={style} title={b.title}><b>{b.title}</b>{h > 30 && <small>{clock(b.start, z)}</small>}</div>;
            if (b.kind === 'suggest') { const s = b.ref as Suggestion; return <div key={b.id} class="ev suggest" style={style} title={s.reason}><b>{b.title}</b><div class="acts"><button class="yes" onClick={() => onAccept(s)}>Add</button><button onClick={() => onDismiss(s)} aria-label="Dismiss">✕</button></div></div>; }
            return <div key={b.id} class="ev session" style={style} onPointerDown={e => onDown(e, b, day, 'move')} onPointerMove={onMove} onPointerUp={e => onUp(e, b)}>
              <b>{b.title}</b>{h > 30 && <small>{clock(b.start, z)}–{clock(b.end, z)}</small>}
              <span class="rs" onPointerDown={e => onDown(e, b, day, 'size')} /></div>;
          })}
          {live.filter(a => a.due_at && localDate(a.due_at, z) === day).map(a => {
            const y = top(+new Date(a.due_at!), day);
            if (y < 0 || y > (H1 - H0) * HOUR) return null;
            return <div key={a.id} class="deadline" style={{ top: y, '--c': courseColor(a.course_id) }}><span onClick={() => (openAssignment.value = a.id)} style={{ cursor: 'pointer' }}>Due: {a.title}</span></div>;
          })}
          {day === t && nowTop != null && nowTop > 0 && <div class="now-line" style={{ top: nowTop }} />}
        </div>
      ))}
    </div>
  );
}

function NewSession({ start, aid: preset, onClose }: { start: number; aid?: string; onClose: () => void }) {
  const z = tz.value;
  const open = liveAssignments.value.filter(a => a.status !== 'done').sort((a, b) => (dueMsOf(a) ?? Infinity) - (dueMsOf(b) ?? Infinity));
  const [aid, setAid] = useState(preset ?? open[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [day, setDay] = useState(localDate(start, z));
  const [time, setTime] = useState(new Date(start).toLocaleTimeString('en-GB', { timeZone: z, hour: '2-digit', minute: '2-digit' }));
  const a = open.find(x => x.id === aid);
  const [len, setLen] = useState(String(Math.min(90, a?.est_minutes ?? 45)));
  const save = async () => {
    const st = zonedTime(day, +time.slice(0, 2) * 60 + +time.slice(3, 5), z);
    await addSession({ assignment_id: aid || null, title: aid ? null : (title.trim() || 'Study'), starts_at: st.toISOString(), ends_at: new Date(+st + Number(len) * 6e4).toISOString(), source: 'student' });
    const as = open.find(x => x.id === aid);
    if (as && !as.planned_on) planFor(as as Assignment, day);
    onClose();
  };
  return (
    <Modal title="Plan a study session" onClose={onClose} foot={<><button class="btn ghost" onClick={onClose}>Cancel</button><button class="btn primary" onClick={save}>Add session</button></>}>
      <label class="field"><span>Work on</span>
        <select class="input" value={aid} onChange={e => { const v = (e.target as HTMLSelectElement).value; setAid(v); const x = open.find(o => o.id === v); if (x?.est_minutes) setLen(String(Math.min(90, x.est_minutes))); }}>
          {open.map(x => <option key={x.id} value={x.id}>{x.title} ({courseShort(courseById.value.get(x.course_id ?? ''))}, due {x.due_at || x.due_date ? dayLabel(dueDayOf(x)!, today.value) : 'any time'})</option>)}
          <option value="">Something else…</option>
        </select></label>
      {!aid && <label class="field"><span>Title</span><input class="input" value={title} onInput={e => setTitle((e.target as HTMLInputElement).value)} placeholder="Review notes" /></label>}
      <div class="row">
        <label class="field grow"><span>Day</span><input class="input" type="date" value={day} onInput={e => setDay((e.target as HTMLInputElement).value)} /></label>
        <label class="field" style={{ width: 120 }}><span>Start</span><input class="input" type="time" value={time} onInput={e => setTime((e.target as HTMLInputElement).value)} /></label>
        <label class="field" style={{ width: 110 }}><span>Minutes</span><input class="input num" type="number" min={15} max={720} step={15} value={len} onInput={e => setLen((e.target as HTMLInputElement).value)} /></label>
      </div>
      {a && a.due_at && <p class="hint">Due {dayLabel(dueDayOf(a)!, today.value)} at {clock(a.due_at, z)}. A session is your plan; it doesn't change the deadline.</p>}
    </Modal>
  );
}
