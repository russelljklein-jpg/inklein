/**
 * Calendar. Due dates sit in a row at the top of each day, like tasks: check them off and Today
 * updates. Below, the day by the hour: your study time and your own events (drag to move, drag the
 * bottom edge to make longer) and Google Calendar events (read-only here).
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { addSession, connectGoogle, moveSession, planFor, pushPlanToCalendar, removeSession, setDone, updateSession } from '../data/actions';
import { assignments, backend, events, now, sessions, tz } from '../data/store';
import type { Assignment, CalEvent, RecurrenceRule, Session } from '../data/types';
import { calendarConn, courseColor, courseShort, courseById, dueDayOf, dueMsOf, liveAssignments, today } from '../lib/derive';
import { addDays, clock, dayLabel, localDate, mins, monthDay, weekdayLong, weekdayShort } from '../lib/format';
import { weekDays, weekStart, zonedTime, localMinutes } from '@core/dates';
import type { Suggestion } from '@core/plan';
import { Hero } from '../ui/bits';
import { Icon } from '../ui/icons';
import { photoFor } from '../lib/look';
import { Callout, Modal, Panel, Seg, openMenu } from '../ui/kit';
import { route, setQuery } from '../ui/router';
import { openAssignment } from './assignment';
import { FindTimes, Spread, acceptSuggestion, skipSuggestion, spreadPreview, suggestions } from './planning';

const H0 = 6, H1 = 24;
export const useWide = () => { const [w, setW] = useState(matchMedia('(min-width: 960px)').matches); useEffect(() => { const m = matchMedia('(min-width: 960px)'); const f = () => setW(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []); return w; };

interface Block { id: string; kind: 'google' | 'session' | 'event' | 'suggest'; start: number; end: number; title: string; color?: string; ref?: unknown; col?: number; cols?: number }

function lanes(bs: Block[]) {
  const sorted = [...bs].sort((a, b) => a.start - b.start || b.end - a.end);
  let group: Block[] = [], end = -Infinity;
  const flush = () => { const cols: number[] = []; for (const b of group) { let c = cols.findIndex(e => e <= b.start); if (c < 0) { c = cols.length; cols.push(0); } cols[c] = b.end; b.col = c; } group.forEach(b => (b.cols = cols.length)); group = []; };
  for (const b of sorted) { if (b.start >= end) { flush(); end = -Infinity; } group.push(b); end = Math.max(end, b.end); }
  flush();
  return sorted;
}

type Tool = 'spread' | 'times' | null;
type NewAt = { start: number; end?: number; aid?: string; edit?: Session; kind?: 'study' | 'event' };

export function CalendarView() {
  const wide = useWide();
  const q = route.value.query;
  const t = today.value;
  const sel = q.get('day') ?? t;
  const start = weekStart(q.get('week') ?? sel);
  const days = weekDays(start);
  const day = days.includes(sel) ? sel : days[0];
  const [tool, setTool] = useState<Tool>(null);
  const [newAt, setNewAt] = useState<NewAt | null>(null);
  const cal = calendarConn.value;
  const z = tz.value;
  const defaultStart = () => +zonedTime(day, Math.max(16 * 60, day === t ? Math.ceil(localMinutes(now.value, z) / 30) * 30 : 16 * 60), z);
  const live = liveAssignments.value;

  const opt = new URLSearchParams(location.search).get('cal');
  const [list, setList] = useState(new URLSearchParams(location.search).has('list'));
  if (opt) {
    const shown = wide ? days : Array.from({ length: 3 }, (_, i) => addDays(day, i));
    const step = wide ? 7 : 3, base = wide ? start : day;
    const go = (n: number) => setQuery({ week: addDays(base, n), day: addDays(base, n) });
    const long = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: wide ? 'long' : 'short', timeZone: 'UTC' });
    const months = [...new Set([long(shown[0]), long(shown[shown.length - 1])])].map((m, _, all) => all.length > 1 ? m.slice(0, 3) : m);
    const inWeek = live.filter(a => days.includes(dueDayOf(a) ?? '')), doneN = inWeek.filter(a => a.status === 'done').length;
    const ph = photoFor('calendar');
    const plan = (e: MouseEvent) => openMenu(e, [
      { label: 'Spread out my work', icon: 'spread', run: () => setTool('spread') },
      { label: 'Find study times', icon: 'clock', run: () => setTool('times') },
      ...(cal?.status === 'connected' ? [{ label: 'Send to Google Calendar', icon: 'sync' as const, run: pushPlanToCalendar }] : [])]);
    const cols = shown.map(d => opt === 'f' && wide && d === t ? 'minmax(0, 2.1fr)' : 'minmax(0, 1fr)').join(' ');
    return (
      <div class={`ce ce-${opt} ${wide ? 'wide' : 'phone'}${list ? ' listed' : ''}`} style={{ '--cols': cols }}>
        {opt === 'e' && ph && <div class="ce-photo" aria-hidden="true"><img src={ph.src} alt="" style={{ objectPosition: ph.pos }} /></div>}
        <div class="ce-bar">
          <h1>{months.join(' – ')}{wide && <span>{start.slice(0, 4)}</span>}</h1>
          <button class="iconbtn" aria-label="Back" onClick={() => go(-step)}><Icon name="back" /></button>
          <button class="iconbtn" aria-label="Forward" onClick={() => go(step)}><Icon name="chevron" /></button>
          <span class="grow" />
          <button class={'ce-act ce-toggle' + (list ? ' on' : '')} aria-pressed={list} aria-label="To-do list" onClick={() => setList(!list)}><Icon name="list" /><span>To-do</span><i>{inWeek.length - doneN}</i></button>
          <button class="ce-act" aria-label="Plan" onClick={plan}><Icon name="sparkle" /><span>Plan</span></button>
          <button class="ce-new" aria-label="New" onClick={() => setNewAt({ start: defaultStart() })}><Icon name="plus" /></button>
        </div>
        <div class="ce-body">
          <WeekGrid hour={wide ? 52 : 56} days={shown} onNew={(st, en) => setNewAt({ start: st, end: en })} onEdit={s => setNewAt({ start: +new Date(s.starts_at), edit: s })} />
          <aside class="ce-side" inert={!list}><div class="ce-list">
            <header><h2>To-do</h2><button class="iconbtn" aria-label="Hide the list" onClick={() => setList(false)}><Icon name="close" /></button></header>
            <div class="ce-prog"><i style={{ width: `${(doneN / Math.max(1, inWeek.length)) * 100}%` }} /></div><p>{doneN} of {inWeek.length} done this week</p>
            {days.map(d => { const due = inWeek.filter(a => dueDayOf(a) === d && a.status !== 'done').sort((x, y) => (dueMsOf(x) ?? 0) - (dueMsOf(y) ?? 0)); return due.length > 0 && <section key={d}>
              <h3>{d === t ? 'Today' : d === addDays(t, 1) ? 'Tomorrow' : weekdayLong(d)}</h3>{due.map(a => <DueChip key={a.id} a={a} />)}</section>; })}
          </div></aside>
        </div>
        {tool && <Panel title={tool === 'spread' ? 'Spread out my work' : 'Find study times'} sub="" onClose={() => setTool(null)}>{tool === 'spread' ? <Spread days={days} /> : <FindTimes />}</Panel>}
        {newAt && <NewBlock at={newAt} onClose={() => setNewAt(null)} />}
      </div>
    );
  }

  const nav = (
    <div class="cal-nav">
      <button class="iconbtn" aria-label="Previous week" onClick={() => setQuery({ week: addDays(start, -7), day: addDays(start, -7) })}><Icon name="back" /></button>
      <span class="label">{monthDay(start)} – {monthDay(days[6])}</span>
      <button class="iconbtn" aria-label="Next week" onClick={() => setQuery({ week: addDays(start, 7), day: addDays(start, 7) })}><Icon name="chevron" /></button>
      <span class="grow" />
      {start !== weekStart(t) && <button class="btn small" onClick={() => setQuery({ week: null, day: null })}>This week</button>}
      <button class="btn small primary" onClick={() => setNewAt({ start: defaultStart() })}><Icon name="plus" />New</button>
    </div>
  );
  // Two different tools, shown as two different things.
  const tools = (
    <div class="tools">
      <button class={'tool' + (tool === 'spread' ? ' on' : '')} onClick={() => setTool(tool === 'spread' ? null : 'spread')} aria-expanded={tool === 'spread'}>
        <Icon name="spread" /><span><b>Spread out my work</b><small>Changes which day you work on things</small></span></button>
      <button class={'tool' + (tool === 'times' ? ' on' : '')} onClick={() => setTool(tool === 'times' ? null : 'times')} aria-expanded={tool === 'times'}>
        <Icon name="clock" /><span><b>Find study times</b><small>Adds time blocks to your calendar</small></span></button>
    </div>
  );
  const toolBody = tool === 'spread' ? <Spread days={days} /> : tool === 'times' ? <FindTimes /> : null;

  return (
    <div>
      <Hero page="calendar" title="Calendar" sub={`${monthDay(start)} – ${monthDay(days[6])}`} />
      <div class="page">
        {(!cal || cal.status === 'disconnected') && <div style={{ marginTop: 16 }}><Callout>See your other plans here too. <button class="link" onClick={() => connectGoogle('calendar', '/calendar')}>Connect Google Calendar</button></Callout></div>}
        {nav}
        {wide ? (
          <div class="cal-layout">
            <WeekGrid days={days} onNew={(st, en) => setNewAt({ start: st, end: en })} onEdit={s => setNewAt({ start: +new Date(s.starts_at), edit: s })} />
            <div class="stack">
              {tools}
              {toolBody && <div class="card side-card fade-in">{toolBody}</div>}
              {cal?.status === 'connected' && <div class="card side-card"><h3>Google Calendar</h3><p class="small muted">Study time goes to its own “Inklein study plan” calendar.</p><button class="btn" onClick={pushPlanToCalendar}><Icon name="sync" />Send to Google Calendar</button></div>}
            </div>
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
            <div style={{ '--i': 2, marginBottom: 14 }}>{tools}</div>
            <div style={{ '--i': 3 }}><WeekGrid days={[day]} onNew={(st, en) => setNewAt({ start: st, end: en })} onEdit={s => setNewAt({ start: +new Date(s.starts_at), edit: s })} /></div>
          </div>
        )}
      </div>
      {!wide && tool && <Panel title={tool === 'spread' ? 'Spread out my work' : 'Find study times'} sub={tool === 'spread' ? 'Changes which day you work on things. Deadlines stay put.' : 'Adds time blocks before deadlines. Add each one, or all.'} onClose={() => setTool(null)}>{toolBody}</Panel>}
      {newAt && <NewBlock at={newAt} onClose={() => setNewAt(null)} />}
    </div>
  );
}

function blocksFor(day: string): Block[] {
  const z = tz.value, bs: Block[] = [];
  for (const e of events.value) if (!e.all_day && e.starts_at && e.ends_at && localDate(e.starts_at, z) === day) bs.push({ id: e.event_id, kind: 'google', start: +new Date(e.starts_at), end: +new Date(e.ends_at), title: e.title ?? 'Busy', ref: e });
  for (const s of sessions.value) if (localDate(s.starts_at, z) === day) {
    const a = assignments.value.find(x => x.id === s.assignment_id);
    bs.push({ id: s.id, kind: s.source === 'event' ? 'event' : 'session', start: +new Date(s.starts_at), end: +new Date(s.ends_at), title: s.title ?? a?.title ?? 'Study', color: s.source === 'event' ? undefined : courseColor(a?.course_id ?? null), ref: s });
  }
  for (const s of suggestions.value ?? []) if (localDate(s.start, z) === day) {
    const a = assignments.value.find(x => x.id === s.taskId);
    bs.push({ id: 'sug' + s.start + s.taskId, kind: 'suggest', start: s.start, end: s.end, title: a?.title ?? 'Study', color: courseColor(a?.course_id ?? null), ref: s });
  }
  return lanes(bs);
}

/** The local minute-of-day an assignment is due, or null when it's end-of-day / all-day (those sit in the Due row). */
function dueClockMin(a: Assignment, z: string): number | null {
  if (!a.due_at) return null;
  const m = localMinutes(+new Date(a.due_at), z);
  return m <= 1 || m >= 1439 ? null : m;
}

/** A deadline as a checkable chip. Checking it marks the work done everywhere. */
function DueChip({ a }: { a: Assignment }) {
  const done = a.status === 'done';
  const t = a.due_at ? clock(a.due_at, tz.value) : null;
  return (
    <span class={'due-chip' + (done ? ' done' : '')} style={{ '--c': courseColor(a.course_id) }}>
      <button class="mini-check" role="checkbox" aria-checked={done} aria-label={`${done ? 'Not done' : 'Done'}: ${a.title}`} onClick={() => setDone(a, !done)}><Icon name="check" /></button>
      <button class="dc-t" onClick={() => (openAssignment.value = a.id)} title={`${a.title}${t ? ', due ' + t : ''}`}>{a.title}{t && !/^11:59/.test(t) && <small> {t}</small>}<em>{courseShort(courseById.value.get(a.course_id ?? ''))}</em></button>
    </span>
  );
}

/** A timed deadline, pinned on the grid at its due time. Checkable, like the Due row chips. */
function DueMark({ a, top: y, z }: { a: Assignment; top: number; z: string }) {
  const done = a.status === 'done';
  return (
    <div class={'due-mark' + (done ? ' done' : '')} style={{ top: y, '--c': courseColor(a.course_id) }} onClick={e => e.stopPropagation()}>
      <button class="mini-check" role="checkbox" aria-checked={done} aria-label={`${done ? 'Not done' : 'Done'}: ${a.title}`} onClick={() => setDone(a, !done)}><Icon name="check" /></button>
      <button class="dm-t" onClick={() => (openAssignment.value = a.id)} title={`${a.title}, due ${clock(a.due_at!, z)}`}>{a.title}<small> due {clock(a.due_at!, z)}</small></button>
    </div>
  );
}

function WeekGrid({ hour = 48, days, onNew, onEdit }: { hour?: number; days: string[]; onNew: (start: number, end?: number) => void; onEdit: (s: Session) => void }) {
  const t = today.value, z = tz.value, HOUR = hour;
  // One line of event title (11.5px/1.25) plus its box's own top+bottom padding, rounded up a touch for safety.
  const EV_MIN_H = 22;
  const top = (ms: number, day: string) => ((ms - +zonedTime(day, 0, z)) / 36e5 - H0) * HOUR;
  const drag = useRef<{ id: string; y0: number; x0: number; start: number; end: number; mode: 'move' | 'size'; moved: boolean; el: HTMLElement; colW: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // Click-and-drag to create an event, Google-Calendar style: press sets the start, drag sets the end, a
  // preview box follows the pointer, and nothing saves until the New/Edit modal's own Add button is pressed.
  const [creating, setCreating] = useState<{ day: string; startMs: number; curMs: number } | null>(null);
  // A click's trailing synthetic "click" event is suppressed right after a pointer-drag creates an event,
  // so a plain mouse click isn't double-counted (once from the drag, once from the click that follows it).
  const justCreated = useRef(false);
  const snapMs = (day: string, clientY: number, top0: number) => {
    const mins = Math.round((((clientY - top0) / HOUR) * 60) / 15) * 15;
    return +zonedTime(day, Math.max(0, H0 * 60 + mins), z);
  };
  const beginCreate = (e: PointerEvent, day: string) => {
    // Touch keeps the plain tap-to-add behavior below (onClick): capturing the pointer here would also
    // swallow the finger's vertical scroll gesture, breaking scrolling through the day on a phone.
    if (e.pointerType === 'touch' || (e.target as HTMLElement).closest('.ev')) return;
    const col = (e.currentTarget as HTMLElement);
    const top0 = col.getBoundingClientRect().top;
    try { col.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    const ms = snapMs(day, e.clientY, top0);
    setCreating({ day, startMs: ms, curMs: ms });
  };
  const moveCreate = (e: PointerEvent, day: string) => {
    if (!creating || creating.day !== day) return;
    const top0 = (e.currentTarget as HTMLElement).getBoundingClientRect().top;
    setCreating({ ...creating, curMs: snapMs(day, e.clientY, top0) });
  };
  const endCreate = () => {
    if (!creating) return;
    const a = Math.min(creating.startMs, creating.curMs), b = Math.max(creating.startMs, creating.curMs);
    justCreated.current = true; setTimeout(() => { justCreated.current = false; }, 0);
    setCreating(null);
    // A plain tap (no real drag) keeps the old behavior: open the modal with its own sensible default length.
    onNew(a, b > a ? b : undefined);
  };
  const live = liveAssignments.value;
  const moves = spreadPreview.value;
  const onDown = (e: PointerEvent, b: Block, mode: 'move' | 'size') => {
    e.stopPropagation();
    const el = (e.currentTarget as HTMLElement).closest('.ev') as HTMLElement;
    const col = el.parentElement!.getBoundingClientRect();
    try { el.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    drag.current = { id: b.id, y0: e.clientY, x0: e.clientX, start: b.start, end: b.end, mode, moved: false, el, colW: col.width };
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current; if (!d) return;
    const dy = e.clientY - d.y0, dx = e.clientX - d.x0;
    if (Math.abs(dy) > 4 || Math.abs(dx) > 4) { d.moved = true; d.el.classList.add('dragging'); }
    const q = Math.round(dy / (HOUR / 4)) * 15 * 6e4, dd = d.mode === 'move' && days.length > 1 ? Math.round(dx / d.colW) : 0;
    if (d.mode === 'move') { d.el.style.transform = `translate(${dd * d.colW}px, ${(q / 36e5) * HOUR}px)`; d.el.dataset.time = `${clock(d.start + q, z)}–${clock(d.end + q, z)}`; }
    else { d.el.style.height = Math.max(EV_MIN_H, ((d.end - d.start + q) / 36e5) * HOUR - 2) + 'px'; d.el.dataset.time = `${clock(d.start, z)}–${clock(Math.max(d.start + 9e5, d.end + q), z)}`; }
  };
  const onUp = (e: PointerEvent, b: Block) => {
    const d = drag.current; drag.current = null; if (!d) return;
    d.el.classList.remove('dragging'); delete d.el.dataset.time;
    const s = b.ref as Session;
    if (!d.moved) {
      openMenu(e, [
        { label: 'Edit', icon: 'edit', run: () => onEdit(s) },
        ...(s.assignment_id ? [{ label: 'Open the assignment', icon: 'chevron', run: () => (openAssignment.value = s.assignment_id) }] : []),
        { label: 'Delete', icon: 'trash', danger: true, run: () => removeSession(s.id) }]);
      return;
    }
    const q = Math.round((e.clientY - d.y0) / (HOUR / 4)) * 15 * 6e4;
    if (d.mode === 'move') { const dd = (days.length > 1 ? Math.round((e.clientX - d.x0) / d.colW) : 0) * 864e5; d.el.style.transform = ''; moveSession(b.id, new Date(d.start + q + dd).toISOString(), new Date(d.end + q + dd).toISOString()); }
    else { d.el.style.height = ''; moveSession(b.id, new Date(d.start).toISOString(), new Date(Math.max(d.start + 15 * 6e4, d.end + q)).toISOString()); }
  };
  const nowTop = days.includes(t) ? top(now.value, t) : null;
  const googleMenu = (e: MouseEvent, ev: CalEvent) => openMenu(e, [{ heading: true, label: 'From Google Calendar' }, ...(ev.html_link ? [{ label: 'Edit in Google Calendar', icon: 'external', href: ev.html_link, external: true }] : [])]);
  return (
    <div class={'cal' + (days.length === 1 ? ' one' : '')} style={{ '--hour': HOUR + 'px', '--days': days.length }}>
      <div class="cal-dh" style={{ borderLeft: 0 }} />
      {days.map(d => <div key={d} class={'cal-dh' + (d === t ? ' today' : d < t ? ' past' : '')}>{weekdayShort(d)}<b>{+d.slice(8)}</b></div>)}
      <div class="cal-ad-label">Due</div>
      <div class="cal-allday">
        {days.map(d => {
          const due = live.filter(a => dueDayOf(a) === d && dueClockMin(a, z) == null).sort((x, y) => (dueMsOf(x) ?? 0) - (dueMsOf(y) ?? 0));
          return (
            <div key={d} class={d === t ? 'today' : ''}>
              {due.map(a => <DueChip key={a.id} a={a} />)}
              {due.some(a => a.status === 'done') && <span class="ce-alldone"><Icon name="check" />{due.filter(a => a.status === 'done').length} done</span>}
              {moves.filter(m => m.to === d).map(m => <span key={'to' + m.itemId} class="ad-chip ghost" style={{ '--c': courseColor(assignments.value.find(a => a.id === m.itemId)?.course_id ?? null) }}>Work on: {m.title} <small>from {weekdayShort(m.from)}</small></span>)}
              {moves.filter(m => m.from === d).map(m => <span key={'from' + m.itemId} class="ad-chip leaving" style={{ '--c': courseColor(assignments.value.find(a => a.id === m.itemId)?.course_id ?? null) }}>{m.title} <small>→ {weekdayShort(m.to)}</small></span>)}
              {events.value.filter(e => e.all_day && e.starts_on && e.starts_on <= d && (e.ends_on ?? e.starts_on) > d).map(e => <span key={e.event_id} class="ad-chip event" title={e.title ?? ''}>{e.title}</span>)}
            </div>
          );
        })}
      </div>
      <div class="cal-scroll" ref={scroller}>
        <div class="cal-hours" style={{ height: (H1 - H0) * HOUR }}>{Array.from({ length: H1 - H0 }, (_, i) => i > 0 && <span key={i} style={{ top: i * HOUR }}>{((H0 + i) % 12 || 12) + ((H0 + i) < 12 ? ' AM' : ' PM')}</span>)}</div>
        {days.map(day => (
          <div key={day} class={'cal-col' + (day === t ? ' today' : '')} style={{ height: (H1 - H0) * HOUR }}
            onPointerDown={e => beginCreate(e, day)} onPointerMove={e => moveCreate(e, day)} onPointerUp={endCreate} onPointerCancel={() => setCreating(null)}
            onClick={e => { if (justCreated.current || creating || (e.target as HTMLElement).closest('.ev')) return; const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); const m = Math.floor(((e.clientY - r.top) / HOUR) * 4) * 15 + H0 * 60; onNew(+zonedTime(day, m, tz.value)); }}>
            {creating?.day === day && (() => {
              const a = Math.min(creating.startMs, creating.curMs), b = Math.max(creating.startMs, creating.curMs);
              const y = top(a, day), h = Math.max(EV_MIN_H, b > a ? ((b - a) / 36e5) * HOUR : HOUR / 2);
              return <div class="ev creating" style={{ top: Math.max(0, y), height: h, left: '2px', right: '3px' }}>
                <b>New event</b><small>{clock(a, z)}{b > a ? `–${clock(b, z)}` : ''}</small></div>;
            })()}
            {blocksFor(day).map(b => {
              // Never shorter than one full line of its own text can need, however brief the event is, so the
              // title is never cut off mid-letter; a sub-20-minute event just renders a taller box than its
              // true span and truncates its title with an ellipsis instead.
              const y = top(b.start, day), h = Math.max(EV_MIN_H, ((b.end - b.start) / 36e5) * HOUR - 2);
              if (y + h < 0 || y > (H1 - H0) * HOUR) return null;
              const w = 100 / (b.cols ?? 1), style = { top: Math.max(0, y), height: h, left: `calc(${(b.col ?? 0) * w}% + 2px)`, width: `calc(${w}% - 4px)`, right: 'auto', '--c': b.color };
              if (b.kind === 'google') return <div key={b.id} class="ev google" style={style} title={`${b.title}: from Google Calendar`} onClick={e => googleMenu(e, b.ref as CalEvent)}><b>{b.title}</b>{h > 30 && <small>{clock(b.start, z)}</small>}</div>;
              if (b.kind === 'suggest') { const s = b.ref as Suggestion; return <div key={b.id} class="ev suggest" style={style} title={s.reason}><b>{b.title}</b><div class="acts"><button class="yes" onClick={() => acceptSuggestion(s)}>Add</button><button onClick={() => skipSuggestion(s)} aria-label="Skip">Skip</button></div></div>; }
              return <div key={b.id} class={'ev ' + (b.kind === 'event' ? 'own' : 'session') + (h < 44 ? ' short' : '')} style={style} onPointerDown={e => onDown(e, b, 'move')} onPointerMove={onMove} onPointerUp={e => onUp(e, b)}>
                <b>{b.title}</b>{h > 30 && <small>{clock(b.start, z)}–{clock(b.end, z)}</small>}
                <span class="rs" aria-label="Drag to change the end time" onPointerDown={e => onDown(e, b, 'size')} /></div>;
            })}
            {live.filter(a => dueDayOf(a) === day && dueClockMin(a, z) != null).map(a => {
              const y = top(dueMsOf(a)!, day);
              if (y < -8 || y > (H1 - H0) * HOUR) return null;
              return <DueMark key={a.id} a={a} top={y} z={z} />;
            })}
            {day === t && nowTop != null && nowTop > 0 && <div class="now-line" data-t={clock(now.value, z)} style={{ top: nowTop }} />}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Add (or edit) study time or one of your own events. */
function NewBlock({ at, onClose }: { at: NewAt; onClose: () => void }) {
  const z = tz.value, ed = at.edit;
  const open = liveAssignments.value.filter(a => a.status !== 'done').sort((a, b) => (dueMsOf(a) ?? Infinity) - (dueMsOf(b) ?? Infinity));
  const [kind, setKind] = useState<'study' | 'event'>(ed ? (ed.source === 'event' ? 'event' : 'study') : at.kind ?? 'study');
  const [aid, setAid] = useState(ed?.assignment_id ?? at.aid ?? open[0]?.id ?? '');
  const [title, setTitle] = useState(ed?.title ?? '');
  const st0 = ed ? +new Date(ed.starts_at) : at.start;
  const [day, setDay] = useState(localDate(st0, z));
  const [time, setTime] = useState(new Date(st0).toLocaleTimeString('en-GB', { timeZone: z, hour: '2-digit', minute: '2-digit' }));
  const a = open.find(x => x.id === aid);
  const [len, setLen] = useState(String(ed ? Math.round((+new Date(ed.ends_at) - +new Date(ed.starts_at)) / 6e4)
    : at.end ? Math.max(15, Math.round((at.end - at.start) / 6e4)) : Math.min(90, a?.est_minutes ?? 45)));
  // Repeat (new events/study times only; editing a series occurrence asks "apply to" instead, below).
  const [repeat, setRepeat] = useState(false);
  const [weekdays, setWeekdays] = useState<number[]>(() => [new Date(day + 'T00:00:00Z').getUTCDay()]);
  const [everyN, setEveryN] = useState('1');
  const [endMode, setEndMode] = useState<'never' | 'on'>('never');
  const [endDate, setEndDate] = useState(() => localDate(+zonedTime(day, 0, z) + 84 * 864e5, z));
  // Editing one occurrence of an existing series: which occurrences the change applies to.
  const [applyTo, setApplyTo] = useState<'this' | 'following' | 'all'>('this');
  const save = async () => {
    const startMin = +time.slice(0, 2) * 60 + +time.slice(3, 5);
    const st = zonedTime(day, startMin, z);
    const row = { assignment_id: kind === 'study' ? (aid || null) : null, title: kind === 'event' ? (title.trim() || 'Event') : (aid ? null : (title.trim() || 'Study')), starts_at: st.toISOString(), ends_at: new Date(+st + Number(len) * 6e4).toISOString(), source: kind === 'event' ? 'event' as const : 'student' as const };
    if (ed) {
      if (ed.recurrence_id && applyTo !== 'this') {
        await backend.removeWhere('study_sessions', { recurrence_id: ed.recurrence_id }, applyTo === 'following' ? { gte: ['starts_at', ed.starts_at] } : undefined);
        const rows = recurrenceRows({ ...row, recurrence_id: null, recurrence_rule: null }, weekdaysOf(ed.recurrence_rule), ed.recurrence_rule?.interval_weeks ?? 1,
          applyTo === 'following' ? day : ed.recurrence_rule?.start_date ?? day, ed.recurrence_rule?.end_date ?? null, startMin, Number(len), z, crypto.randomUUID());
        await backend.insertMany('study_sessions', rows);
      } else if (ed.recurrence_id) {
        // Just this one occurrence: detach it from the series so the series itself is untouched.
        await updateSession(ed.id, { ...row, recurrence_id: null, recurrence_rule: null });
      } else {
        await updateSession(ed.id, row);
      }
    } else if (repeat && weekdays.length) {
      const rid = crypto.randomUUID();
      const rows = recurrenceRows(row, weekdays, Number(everyN) || 1, day, endMode === 'on' ? endDate : null, startMin, Number(len), z, rid);
      await backend.insertMany('study_sessions', rows);
    } else {
      await addSession(row);
      const as = open.find(x => x.id === aid);
      if (kind === 'study' && as && !as.planned_on) planFor(as as Assignment, day);
    }
    onClose();
  };
  const del = async () => {
    if (!ed) return;
    if (ed.recurrence_id && applyTo !== 'this') await backend.removeWhere('study_sessions', { recurrence_id: ed.recurrence_id }, applyTo === 'following' ? { gte: ['starts_at', ed.starts_at] } : undefined);
    else await removeSession(ed.id);
    onClose();
  };
  return (
    <Modal title={ed ? 'Edit' : 'New'} onClose={onClose} foot={<>{ed && <button class="btn ghost danger" onClick={del}>Delete</button>}<span class="grow" /><button class="btn ghost" onClick={onClose}>Cancel</button><button class="btn primary" onClick={save}>{ed ? 'Save' : 'Add'}</button></>}>
      <Seg label="Kind" value={kind} onChange={v => setKind(v)} options={[['study', 'Study time'], ['event', 'Event']]} />
      {kind === 'study' ? <label class="field"><span>Work on</span>
        <select class="input" value={aid} onChange={e => { const v = (e.target as HTMLSelectElement).value; setAid(v); const x = open.find(o => o.id === v); if (x?.est_minutes && !ed) setLen(String(Math.min(90, x.est_minutes))); }}>
          {open.map(x => <option key={x.id} value={x.id}>{x.title} ({courseShort(courseById.value.get(x.course_id ?? ''))}{x.due_at || x.due_date ? `, due ${dayLabel(dueDayOf(x)!, today.value)}` : ''})</option>)}
          <option value="">Something else</option>
        </select></label> : null}
      {(kind === 'event' || !aid) && <label class="field"><span>Title</span><input class="input" value={title} onInput={e => setTitle((e.target as HTMLInputElement).value)} placeholder={kind === 'event' ? 'Soccer practice' : 'Review notes'} /></label>}
      <div class="row" style={{ flexWrap: 'wrap' }}>
        <label class="field grow" style={{ minWidth: 140 }}><span>Day</span><input class="input" type="date" value={day} onInput={e => setDay((e.target as HTMLInputElement).value)} /></label>
        <label class="field" style={{ width: 118 }}><span>Start</span><input class="input" type="time" value={time} onInput={e => setTime((e.target as HTMLInputElement).value)} /></label>
        <label class="field" style={{ width: 96 }}><span>Minutes</span><input class="input num" type="number" min={15} max={720} step={15} value={len} onInput={e => setLen((e.target as HTMLInputElement).value)} /></label>
      </div>
      {kind === 'study' && a?.due_at && <p class="xs faint">Due {dayLabel(dueDayOf(a)!, today.value)} at {clock(a.due_at, z)}. {mins(a.est_minutes ?? 30)} estimated.</p>}
      {!ed && (
        <label class="row" style={{ alignItems: 'center', gap: 8 }}><input type="checkbox" checked={repeat} onChange={e => setRepeat((e.target as HTMLInputElement).checked)} /><span>Repeat weekly</span></label>
      )}
      {!ed && repeat && (
        <div class="stack" style={{ gap: 10, padding: '2px 0 0 24px' }}>
          <div class="row" role="group" aria-label="Days of the week">
            {WEEKDAY_LETTERS.map((w, i) => <button type="button" key={i} class={'daybtn' + (weekdays.includes(i) ? ' on' : '')} aria-pressed={weekdays.includes(i)}
              onClick={() => setWeekdays(weekdays.includes(i) ? weekdays.filter(d => d !== i) : [...weekdays, i].sort())}>{w}</button>)}
          </div>
          <div class="row" style={{ flexWrap: 'wrap' }}>
            <label class="field" style={{ width: 150 }}><span>Every</span>
              <select class="input" value={everyN} onChange={e => setEveryN((e.target as HTMLSelectElement).value)}>
                <option value="1">Week</option><option value="2">2 weeks</option><option value="3">3 weeks</option>
                <option value="4">4 weeks</option>
              </select></label>
            <label class="field grow" style={{ minWidth: 140 }}><span>Ends</span>
              <select class="input" value={endMode} onChange={e => setEndMode((e.target as HTMLSelectElement).value as never)}>
                <option value="never">Never</option><option value="on">On a date</option>
              </select></label>
            {endMode === 'on' && <label class="field" style={{ width: 150 }}><span>End date</span><input class="input" type="date" value={endDate} onInput={e => setEndDate((e.target as HTMLInputElement).value)} /></label>}
          </div>
          <p class="xs faint">{weekdays.length ? recurrencePreview(weekdays, Number(everyN) || 1) : 'Pick at least one day.'}</p>
        </div>
      )}
      {ed?.recurrence_id && (
        <label class="field"><span>Apply to</span>
          <select class="input" value={applyTo} onChange={e => setApplyTo((e.target as HTMLSelectElement).value as never)}>
            <option value="this">This event</option>
            <option value="following">This and following events</option>
            <option value="all">All events in the series</option>
          </select></label>
      )}
    </Modal>
  );
}

const WEEKDAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function recurrencePreview(weekdays: number[], everyN: number): string {
  const days = weekdays.map(d => WEEKDAY_NAMES[d]).join(', ');
  return `Every ${everyN > 1 ? `${everyN} weeks` : 'week'} on ${days}.`;
}

function weekdaysOf(rule: RecurrenceRule | null | undefined): number[] {
  return rule?.weekdays?.length ? rule.weekdays : [0];
}

/**
 * One row per occurrence from `startDay` through `endDate` (or a two-year cap if there's no end), for the given
 * weekdays every `everyN` weeks. Every occurrence keeps the same time of day and length as the base row and
 * shares `recurrenceId`, so editing or deleting "the series" later just means finding rows with that id.
 */
function recurrenceRows<T extends Record<string, unknown>>(
  base: T, weekdays: number[], everyN: number, startDay: string, endDate: string | null,
  startMin: number, lenMin: number, z: string, recurrenceId: string,
): (T & { recurrence_id: string; recurrence_rule: RecurrenceRule })[] {
  const rule: RecurrenceRule = { weekdays: [...weekdays].sort(), interval_weeks: everyN, start_date: startDay, end_date: endDate };
  const cap = endDate ? new Date(endDate + 'T23:59:59').getTime() : Date.now() + 2 * 365 * 864e5;
  const startWd = new Date(startDay + 'T00:00:00Z').getUTCDay();
  const weekStartMs = +zonedTime(startDay, 0, z) - startWd * 864e5;
  const out: (T & { recurrence_id: string; recurrence_rule: RecurrenceRule })[] = [];
  for (let week = 0; out.length < 500; week += everyN) {
    const weekMs = weekStartMs + week * 7 * 864e5;
    if (weekMs > cap) break;
    for (const wd of [...weekdays].sort()) {
      const dayMs = weekMs + wd * 864e5;
      if (dayMs < +zonedTime(startDay, 0, z) || dayMs > cap) continue;
      const st = dayMs + startMin * 6e4;
      out.push({ ...base, starts_at: new Date(st).toISOString(), ends_at: new Date(st + lenMin * 6e4).toISOString(), recurrence_id: recurrenceId, recurrence_rule: rule });
    }
  }
  return out;
}
