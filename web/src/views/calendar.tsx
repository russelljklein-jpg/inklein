/**
 * Calendar, edge to edge. The week sits in the header photo; due dates are in a row under each day, or in the
 * to-do list that slides in beside the hours (a sheet on a phone). Below, the day by the hour: your study time and your own events (drag to move, drag the
 * bottom edge to make longer) and Google Calendar events (read-only here).
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { addSession, connectGoogle, moveSession, planFor, pushPlanToCalendar, removeSession, setDone, updateSession } from '../data/actions';
import { assignments, backend, events, now, reload, sessions, toast, tz } from '../data/store';
import type { Assignment, CalEvent, RecurrenceRule, Session } from '../data/types';
import { calendarConn, courseColor, courseShort, courseById, dueDayOf, dueMsOf, liveAssignments, today } from '../lib/derive';
import { addDays, clock, dayLabel, localDate, mins, monthDay, weekdayLong, weekdayShort } from '../lib/format';
import { weekDays, weekStart, zonedTime, localMinutes } from '@core/dates';
import type { Suggestion } from '@core/plan';
import { dayLabelOf, schoolYearEnd } from '@core/schooldays';
import { Icon } from '../ui/icons';
import { Callout, Modal, Panel, Seg, openMenu } from '../ui/kit';
import { route, setQuery } from '../ui/router';
import { photoFor } from '../lib/look';
import { addOpen, openAssignment } from './assignment';
import { newNote } from './notes';
import { MAX_GUESTS, readEmails } from '@core/invites';
import { MonthGrid, addMonths, monthDays } from './month';
import { Guests } from './guests';
import { CycleDays, addSeries, followSchoolDays, removeSeries, ruleDates, schoolDays, type Repeat } from './repeat';
import { FindTimes, Spread, acceptSuggestion, skipSuggestion, spreadPreview, suggestions } from './planning';

const H0 = 6, H1 = 24;
export const useWide = () => { const [w, setW] = useState(matchMedia('(min-width: 960px)').matches); useEffect(() => { const m = matchMedia('(min-width: 960px)'); const f = () => setW(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []); return w; };

export interface Block { id: string; kind: 'google' | 'session' | 'event' | 'suggest'; start: number; end: number; title: string; color?: string; ref?: unknown; col?: number; cols?: number }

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

type View = 'day' | 'week' | 'two' | 'month';
const VIEW_KEY = 'inklein.calView';
const readView = (): View => { try { const v = localStorage.getItem(VIEW_KEY); return v === 'day' || v === 'two' || v === 'month' ? v : 'week'; } catch { return 'week'; } };

/** What the calendar is showing, for printing it. A phone's three days print as their whole week. */
export const calShown: { current: { view: View; days: string[]; month: string | null } | null } = { current: null };

const looked = new Set<string>();
/** Syncing keeps the week behind and five weeks ahead. Going past that reads those dates from Google Calendar, once each. */
function useGoogleDates(from: string, to: string) {
  const on = calendarConn.value?.status === 'connected';
  useEffect(() => {
    const t = today.value, key = from + to;
    if (!on || looked.has(key) || (from >= addDays(t, -7) && to <= addDays(t, 34))) return;
    const id = setTimeout(async () => {
      looked.add(key);
      try { await backend.fn('calendar', '/refresh', { from: zonedTime(from, 0, tz.value).toISOString(), to: zonedTime(addDays(to, 1), 0, tz.value).toISOString() }); await reload(); }
      catch { looked.delete(key); }   // the rest of the calendar still works; coming back to it tries again
    }, 500);
    return () => clearTimeout(id);
  }, [on, from, to]);
}

export function CalendarView() {
  const wide = useWide();
  const q = route.value.query;
  const t = today.value;
  const sel = q.get('day') ?? t;
  const start = weekStart(q.get('week') ?? sel);
  const days = weekDays(start);
  const day = days.includes(sel) ? sel : days[0];
  const [view, setViewState] = useState<View>(readView);
  const setView = (v: View) => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* storage may be off */ } };
  const openDay = (d: string) => { setView('day'); setQuery({ week: null, day: d === t ? null : d }); };
  const inMonth = view === 'month', grid = inMonth || view === 'two';
  const [tool, setToolState] = useState<Tool>(null);
  // Both tools show what they'd change on the days themselves, which only the day and week have room for.
  const setTool = (x: Tool) => { if (x && grid) setView('week'); setToolState(x); };
  const [newAt, setNewAt] = useState<NewAt | null>(null);
  const cal = calendarConn.value;
  const z = tz.value;
  const defaultStart = () => +zonedTime(day, Math.max(16 * 60, day === t ? Math.ceil(localMinutes(now.value, z) / 30) * 30 : 16 * 60), z);
  const live = liveAssignments.value;
  const cycle = schoolDays.value?.days ?? {};
  useEffect(() => { followSchoolDays(); }, [schoolDays.value]);

  // The to-do list: open or closed is remembered on a computer; on a phone it covers the hours, so it always starts closed.
  const [list, setListState] = useState(() => wide && readList());
  const setList = (on: boolean) => { setListState(on); if (wide) try { localStorage.setItem(LIST_KEY, on ? '1' : '0'); } catch { /* storage may be off */ } };
  const [doneOpen, setDoneOpen] = useState(false);

  const shown = inMonth ? monthDays(day) : view === 'two' ? Array.from({ length: 14 }, (_, i) => addDays(start, i)) : view === 'day' ? [day] : wide ? days : Array.from({ length: 3 }, (_, i) => addDays(day, i));
  calShown.current = { view, days: view === 'week' ? days : shown, month: inMonth ? day.slice(0, 7) : null };
  useGoogleDates(shown[0], shown[shown.length - 1]);
  const go = (dir: 1 | -1) => { const to = inMonth ? addMonths(day, dir) : addDays(view === 'two' || (view === 'week' && wide) ? start : day, dir * (view === 'day' ? 1 : view === 'two' ? 14 : wide ? 7 : 3)); setQuery({ week: weekStart(to), day: to }); };
  const step = view === 'week' ? null : view === 'two' ? '2 weeks' : view;
  const month = (d: string, how: 'long' | 'short') => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: how, timeZone: 'UTC' });
  const last = inMonth ? day : shown[shown.length - 1], split = !inMonth && month(shown[0], 'long') !== month(last, 'long');
  const heading = split ? `${month(shown[0], 'short')} – ${month(last, 'short')}` : month(last, wide ? 'long' : 'short');
  const ph = photoFor('calendar');

  const span = inMonth ? shown.filter(d => d.slice(0, 7) === day.slice(0, 7)) : view === 'two' ? shown : days, during = inMonth ? 'this month' : view === 'two' ? 'in these 2 weeks' : 'this week';
  const week = live.filter(a => span.includes(dueDayOf(a) ?? '')).sort((x, y) => (dueMsOf(x) ?? 0) - (dueMsOf(y) ?? 0));
  const finished = week.filter(a => a.status === 'done'), left = week.length - finished.length;
  const toolBody = tool === 'spread' ? <Spread days={days} /> : tool === 'times' ? <FindTimes /> : null;
  const toolTitle = tool === 'spread' ? 'Spread out my work' : 'Find study times';
  const railOpen = list || (wide && !!tool);
  const plan = (e: MouseEvent) => openMenu(e, [
    { label: 'Spread out my work', icon: 'spread', run: () => setTool('spread') },
    { label: 'Find study times', icon: 'clock', run: () => setTool('times') },
    ...(cal?.status === 'connected' ? [{ label: 'Send to Google Calendar', icon: 'sync', run: () => { pushPlanToCalendar(); } }] : []),
    ...(view === 'two' ? [] : [{ sep: true, label: '' }, { label: 'See two weeks', icon: 'calendar', run: () => { setToolState(null); setView('two'); } }])]);
  const add = (e: MouseEvent) => openMenu(e, [
    { label: 'Study time or event', icon: 'calendar', run: () => setNewAt({ start: defaultStart() }) },
    { label: 'Task', icon: 'plus', run: () => (addOpen.value = {}) },
    { label: 'Note', icon: 'doc', run: () => { newNote(); } }]);
  useEffect(() => {
    if (!railOpen) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !newAt && !openAssignment.value) { if (tool) setTool(null); else setList(false); } };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, [railOpen, tool, newAt]);

  return (
    <div class={'calv ' + (wide ? 'wide' : 'phone') + ' v-' + view + (railOpen ? ' listed' : '') + (ph ? '' : ' nophoto')} style={{ '--days': shown.length }}>
      <header class="cal-head">
        {ph && <div class="cal-photo" aria-hidden="true"><img src={ph.src} alt="" style={{ objectPosition: ph.pos }} /></div>}
        <div class="cal-bar">
          <h1>{heading}{wide && <span>{last.slice(0, 4)}</span>}</h1>
          <button class="iconbtn" aria-label={step ? `Previous ${step}` : wide ? 'Previous week' : 'Earlier days'} onClick={() => go(-1)}><Icon name="back" /></button>
          <button class="iconbtn" aria-label={step ? `Next ${step}` : wide ? 'Next week' : 'Later days'} onClick={() => go(1)}><Icon name="chevron" /></button>
          {!(inMonth ? day.slice(0, 7) === t.slice(0, 7) : shown.includes(t)) && <button class="cal-btn" onClick={() => setQuery({ week: null, day: null })}>Today</button>}
          <span class="grow" />
          <div class="cal-views" role="group" aria-label="View">
            {([['day', 'Day'], ['week', wide ? 'Week' : '3 days'], ...(view === 'two' ? [['two', '2 weeks'] as const] : []), ['month', 'Month']] as const).map(([v, label]) => <button key={v} aria-pressed={view === v} onClick={() => { if (tool && (v === 'month' || v === 'two')) setToolState(null); setView(v); }}>{label}</button>)}
          </div>
          <button class={'cal-btn cal-todo' + (list && !tool ? ' on' : '')} aria-pressed={list} aria-label={`To-do list, ${left} left ${during}`} onClick={() => { if (tool) { setTool(null); setList(true); } else setList(!list); }}><Icon name="list" /><span>To-do</span><i>{left}</i></button>
          <button class="cal-btn cal-plan" aria-label="Plan" onClick={plan}><Icon name="sparkle" /><span>Plan</span></button>
          <button class="cal-btn cal-new" aria-label="New" onClick={add}><Icon name="plus" /></button>
        </div>
        <div class="cal-days">
          {grid ? shown.slice(0, 7).map(d => <div key={d} class="cal-dh"><span>{weekdayShort(d)}</span></div>) : <>
            <div class="cal-dh" />
            {(view === 'day' ? days : shown).map(d => <button key={d} class={'cal-dh' + (d === t ? ' today' : d < t ? ' past' : '')} aria-label={dayLabel(d, t, { long: true })} aria-pressed={view === 'day' ? d === day : undefined} onClick={() => openDay(d)}><span>{weekdayShort(d)}</span><b>{+d.slice(8)}</b>{cycle[d] && <small class="cal-day-n">Day {cycle[d]}</small>}</button>)}
          </>}
        </div>
      </header>
      {(!cal || cal.status === 'disconnected') && <div class="cal-connect"><Callout>See your other plans here too. <button class="link" onClick={() => connectGoogle('calendar', '/calendar')}>Connect Google Calendar</button></Callout></div>}
      <div class="cal-body">
        {grid ? <MonthGrid days={shown} month={inMonth ? day.slice(0, 7) : null} wide={wide} blocks={blocksFor} onDay={openDay} onEdit={s => setNewAt({ start: +new Date(s.starts_at), edit: s })} onGoogle={googleMenu} />
          : <WeekGrid hour={wide ? 52 : 56} days={shown} onNew={(st, en) => setNewAt({ start: st, end: en })} onEdit={s => setNewAt({ start: +new Date(s.starts_at), edit: s })} />}
        {!wide && list && <div class="cal-away" onClick={() => setList(false)} />}
        <aside class="cal-side" aria-label={tool && wide ? toolTitle : 'To-do list'} {...{ inert: !railOpen }}>
          <div class="cal-list">
            {tool && wide ? <>
              <header><h2>{toolTitle}</h2><button class="iconbtn" aria-label="Close" onClick={() => setTool(null)}><Icon name="close" /></button></header>
              <p class="cal-sub">{tool === 'spread' ? 'Changes which day you work on things. Deadlines stay put.' : 'Adds time blocks before deadlines. Add each one, or all.'}</p>
              {toolBody}
            </> : <>
              <header><h2>To-do</h2><button class="iconbtn" aria-label="Hide the list" onClick={() => setList(false)}><Icon name="close" /></button></header>
              {week.length ? <><div class="cal-prog"><i style={{ width: `${(finished.length / week.length) * 100}%` }} /></div>
                <p class="cal-sub">{finished.length} of {week.length} done {during}</p></> : <p class="cal-sub">Nothing is due {during}.</p>}
              {span.map(d => {
                const due = week.filter(a => dueDayOf(a) === d && a.status !== 'done');
                return due.length > 0 && <section key={d}><h3>{d === t ? 'Today' : d === addDays(t, 1) ? 'Tomorrow' : grid ? dayLabel(d, t) : weekdayLong(d)}</h3>{due.map(a => <DueChip key={a.id} a={a} />)}</section>;
              })}
              {finished.length > 0 && <section>
                <button class="cal-done-n" aria-expanded={doneOpen} onClick={() => setDoneOpen(!doneOpen)}><Icon name="check" />{finished.length} done<Icon name={doneOpen ? 'up' : 'down'} /></button>
                {doneOpen && finished.map(a => <DueChip key={a.id} a={a} />)}</section>}
            </>}
          </div>
        </aside>
      </div>
      {!wide && tool && <Panel title={toolTitle} sub={tool === 'spread' ? 'Changes which day you work on things. Deadlines stay put.' : 'Adds time blocks before deadlines. Add each one, or all.'} onClose={() => setTool(null)}>{toolBody}</Panel>}
      {newAt && <NewBlock at={newAt} onClose={() => setNewAt(null)} />}
    </div>
  );
}

const LIST_KEY = 'inklein.calList';
const readList = () => { try { return localStorage.getItem(LIST_KEY) === '1'; } catch { return false; } };

const googleMenu = (e: MouseEvent, ev: CalEvent) => openMenu(e, [{ heading: true, label: 'From Google Calendar' }, ...(ev.html_link ? [{ label: 'Edit in Google Calendar', icon: 'external', href: ev.html_link, external: true }] : [])]);

export function blocksFor(day: string): Block[] {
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

function WeekGrid({ hour: HOUR, days, onNew, onEdit }: { hour: number; days: string[]; onNew: (start: number, end?: number) => void; onEdit: (s: Session) => void }) {
  const t = today.value, z = tz.value;
  // One line of event title (13.5px/1.25) plus a little air. Under SHORT_H the time sits beside the title instead of under it.
  const EV_MIN_H = 22, SHORT_H = 44;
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
  const cycle = schoolDays.value?.days ?? {};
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
        ...(s.guests?.length ? [{ heading: true, label: `Invited: ${s.guests.length > 2 ? `${s.guests.length} people` : s.guests.join(', ')}` }] : []),
        { label: 'Edit', icon: 'edit', run: () => onEdit(s) },
        ...(s.assignment_id ? [{ label: 'Open the assignment', icon: 'chevron', run: () => (openAssignment.value = s.assignment_id) }] : []),
        { label: 'Delete', icon: 'trash', danger: true, run: () => removeSession(s.id) }]);
      return;
    }
    const q = Math.round((e.clientY - d.y0) / (HOUR / 4)) * 15 * 6e4;
    if (d.mode === 'move') { const dd = (days.length > 1 ? Math.round((e.clientX - d.x0) / d.colW) : 0) * 864e5; d.el.style.transform = ''; moveSession(b.id, new Date(d.start + q + dd).toISOString(), new Date(d.end + q + dd).toISOString()); }
    else { d.el.style.height = ''; moveSession(b.id, new Date(d.start).toISOString(), new Date(Math.max(d.start + 15 * 6e4, d.end + q)).toISOString()); }
  };
  // Open near the current time, or the start of the school day in another week. Only the computer layout scrolls in here.
  useEffect(() => {
    const m = days.includes(t) ? localMinutes(now.value, z) - 90 : 7.5 * 60;
    if (scroller.current) scroller.current.scrollTop = Math.max(0, (Math.min(m, 15 * 60) / 60 - H0) * HOUR);
  }, [days[0]]);
  const [showDone, setShowDone] = useState<string | null>(null);
  const nowTop = days.includes(t) ? top(now.value, t) : null;
  return (
    <div class="cal" style={{ '--hour': HOUR + 'px' }}>
      <div class="cal-allday">
        {days.map(d => {
          const due = live.filter(a => dueDayOf(a) === d && dueClockMin(a, z) == null).sort((x, y) => (dueMsOf(x) ?? 0) - (dueMsOf(y) ?? 0));
          const done = due.filter(a => a.status === 'done').length;
          return (
            <div key={d} class={d === t ? 'today' : ''}>
              {due.length > 0 && <div class="cal-due"><div>
                {due.filter(a => a.status !== 'done' || showDone === d).map(a => <DueChip key={a.id} a={a} />)}
                {done > 0 && <button class="cal-done-n" aria-expanded={showDone === d} onClick={() => setShowDone(showDone === d ? null : d)}><Icon name="check" />{done} done</button>}
              </div></div>}
              {moves.filter(m => m.to === d).map(m => <span key={'to' + m.itemId} class="ad-chip ghost" style={{ '--c': courseColor(assignments.value.find(a => a.id === m.itemId)?.course_id ?? null) }}>Work on: {m.title} <small>from {weekdayShort(m.from)}</small></span>)}
              {moves.filter(m => m.from === d).map(m => <span key={'from' + m.itemId} class="ad-chip leaving" style={{ '--c': courseColor(assignments.value.find(a => a.id === m.itemId)?.course_id ?? null) }}>{m.title} <small>→ {weekdayShort(m.to)}</small></span>)}
              {events.value.filter(e => e.all_day && e.starts_on && e.starts_on <= d && (e.ends_on ?? e.starts_on) > d)
                // A plain "Day 3" label is already under the date.
                .filter(e => !(cycle[d] && dayLabelOf(e.title)?.extra === false)).map(e => <span key={e.event_id} class="ad-chip event" title={e.title ?? ''}>{e.title}</span>)}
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
              if (b.kind === 'google') return <div key={b.id} class={'ev google' + (h < SHORT_H ? ' short' : '')} style={style} title={`${b.title}: from Google Calendar`} onClick={e => googleMenu(e, b.ref as CalEvent)}><b>{b.title}</b>{h > 30 && <small>{clock(b.start, z)}</small>}</div>;
              if (b.kind === 'suggest') { const s = b.ref as Suggestion; return <div key={b.id} class="ev suggest" style={style} title={s.reason}><b>{b.title}</b><div class="acts"><button class="yes" onClick={() => acceptSuggestion(s)}>Add</button><button onClick={() => skipSuggestion(s)} aria-label="Skip">Skip</button></div></div>; }
              return <div key={b.id} class={'ev ' + (b.kind === 'event' ? 'own' : 'session') + (h < SHORT_H ? ' short' : '')} style={style} onPointerDown={e => onDown(e, b, 'move')} onPointerMove={onMove} onPointerUp={e => onUp(e, b)}>
                <b>{b.title}</b>{h > 30 && <small>{clock(b.start, z)}–{clock(b.end, z)}</small>}
                <span class="rs" aria-label="Drag to change the end time" onPointerDown={e => onDown(e, b, 'size')} /></div>;
            })}
            {live.filter(a => dueDayOf(a) === day && dueClockMin(a, z) != null).map(a => {
              const y = top(dueMsOf(a)!, day);
              if (y < -8 || y > (H1 - H0) * HOUR) return null;
              return <DueMark key={a.id} a={a} top={y} z={z} />;
            })}
            {day === t && nowTop != null && nowTop > 0 && <div class="now-line" style={{ top: nowTop }} />}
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
  const [repeat, setRepeat] = useState<Repeat>('off');
  const [cycleDays, setCycleDays] = useState<number[]>(() => [schoolDays.value?.days[localDate(st0, z)] ?? 1]);
  const [everyCycle, setEveryCycle] = useState('1');
  const [weekdays, setWeekdays] = useState<number[]>(() => [new Date(day + 'T00:00:00Z').getUTCDay()]);
  const [everyN, setEveryN] = useState('1');
  const [endMode, setEndMode] = useState<'never' | 'on'>('never');
  const [endDate, setEndDate] = useState(() => localDate(+zonedTime(day, 0, z) + 84 * 864e5, z));
  // Editing one occurrence of an existing series: which occurrences the change applies to.
  const [applyTo, setApplyTo] = useState<'this' | 'following' | 'all'>('this');
  const [guests, setGuests] = useState<string[]>(ed?.guests ?? []);
  const [guestText, setGuestText] = useState('');
  const cycleEnd = endMode === 'on' ? endDate : schoolYearEnd(day);
  const rule: RecurrenceRule | null = repeat === 'week' ? { weekdays, interval_weeks: Number(everyN) || 1, start_date: day, end_date: endMode === 'on' ? endDate : null }
    : repeat === 'cycle' ? { weekdays: [], interval_weeks: 1, cycle_days: cycleDays, interval_cycles: Number(everyCycle) || 1, start_date: day, end_date: cycleEnd } : null;
  const ready = !rule || ruleDates(rule).length > 0;
  const typo = !!guestText.trim() && !readEmails(guestText).emails.length;
  const save = async () => {
    // An address still in the box counts too.
    const all = [...new Set([...guests, ...readEmails(guestText).emails])].slice(0, MAX_GUESTS);
    const startMin = +time.slice(0, 2) * 60 + +time.slice(3, 5);
    const st = zonedTime(day, startMin, z);
    const row = { assignment_id: kind === 'study' ? (aid || null) : null, title: kind === 'event' ? (title.trim() || 'Event') : (aid ? null : (title.trim() || 'Study')), starts_at: st.toISOString(), ends_at: new Date(+st + Number(len) * 6e4).toISOString(), source: kind === 'event' ? 'event' as const : 'student' as const, guests: all.length ? all : null };
    if (ed) {
      if (ed.recurrence_id && applyTo !== 'this') {
        // The new occurrences go in before the old ones come out, so a lost connection can't lose the series.
        const was = ed.recurrence_rule, from = applyTo === 'following' ? day : was?.start_date ?? day;
        const rule: RecurrenceRule = { ...(was ?? { weekdays: [0], interval_weeks: 1, end_date: null }), start_date: from };
        if (!ruleDates(rule).length) { toast('No days match before this series ends.'); return; }
        if (applyTo === 'all') { if (!await addSeries(row, rule, startMin, Number(len), ed.recurrence_id)) return; }
        else if (await addSeries(row, rule, startMin, Number(len))) await removeSeries(ed.recurrence_id, ed.starts_at, true);
      } else if (ed.recurrence_id) {
        // Just this one occurrence: detach it from the series so the series itself is untouched.
        await updateSession(ed.id, { ...row, recurrence_id: null, recurrence_rule: null });
      } else {
        await updateSession(ed.id, row);
      }
    } else if (rule) {
      if (!await addSeries(row, rule, startMin, Number(len))) return;
    } else {
      await addSession(row);
      const as = open.find(x => x.id === aid);
      if (kind === 'study' && as && !as.planned_on && !as.work_parts) planFor(as as Assignment, day);
    }
    onClose();
  };
  const del = async () => {
    if (!ed) return;
    if (ed.recurrence_id && applyTo !== 'this') await removeSeries(ed.recurrence_id, applyTo === 'following' ? ed.starts_at : undefined);
    else await removeSession(ed.id);
    onClose();
  };
  return (
    <Modal title={ed ? 'Edit' : 'New'} onClose={onClose} foot={<>{ed && <button class="btn ghost danger" onClick={del}>Delete</button>}<span class="grow" /><button class="btn ghost" onClick={onClose}>Cancel</button><button class="btn primary" disabled={!ready || typo} onClick={save}>{ed ? 'Save' : guests.length ? 'Add and invite' : 'Add'}</button></>}>
      <Seg label="Kind" value={kind} onChange={v => setKind(v)} options={[['study', 'Study time'], ['event', 'Event']]} />
      {kind === 'study' ? <label class="field"><span>Work on</span>
        <select class="input" value={aid} onChange={e => { const v = (e.target as HTMLSelectElement).value; setAid(v); const x = open.find(o => o.id === v); if (x?.est_minutes && !ed) setLen(String(Math.min(90, x.est_minutes))); }}>
          {open.map(x => <option key={x.id} value={x.id}>{x.title} ({courseShort(courseById.value.get(x.course_id ?? ''))}{x.due_at || x.due_date ? `, due ${dayLabel(dueDayOf(x)!, today.value)}` : ''})</option>)}
          <option value="">Something else</option>
        </select></label> : null}
      {(kind === 'event' || !aid) && <label class="field"><span>Title</span><input class="input" value={title} onInput={e => setTitle((e.target as HTMLInputElement).value)} placeholder={kind === 'event' ? 'Soccer practice' : 'Review notes'} /></label>}
      <div class="row" style={{ flexWrap: 'wrap' }}>
        <label class="field grow" style={{ minWidth: 130 }}><span>Day</span><input class="input" type="date" value={day} onInput={e => setDay((e.target as HTMLInputElement).value)} /></label>
        <label class="field" style={{ width: 142 }}><span>Start</span><input class="input" type="time" value={time} onInput={e => setTime((e.target as HTMLInputElement).value)} /></label>
        <label class="field" style={{ width: 96 }}><span>Minutes</span><input class="input num" type="number" min={15} max={720} step={15} value={len} onInput={e => setLen((e.target as HTMLInputElement).value)} /></label>
      </div>
      {kind === 'study' && a?.due_at && <p class="xs faint">Due {dayLabel(dueDayOf(a)!, today.value)} at {clock(a.due_at, z)}. {mins(a.est_minutes ?? 30)} estimated.</p>}
      <details class="more-sec" open={!!ed?.guests?.length}>
      <summary class="link">{ed ? 'Invite people' : 'Repeat or invite people'}</summary>
      <div class="stack">
      {!ed && <div class="field"><span>Repeat</span>
        <Seg label="Repeat" value={repeat === 'week' && everyN === '2' ? 'two' : repeat} onChange={v => { setRepeat(v === 'two' ? 'week' : v); if (v === 'two') setEveryN('2'); else if (v === 'week') setEveryN('1'); }}
          options={[['off', 'Off'], ['week', 'Weekly'], ['two', 'Biweekly'], ['cycle', `${schoolDays.value?.length ?? 7}-day`]]} /></div>}
      {!ed && repeat !== 'off' && (
        <div class="stack repeat-opts" style={{ gap: 10 }}>
          {repeat === 'cycle' && <CycleDays days={cycleDays} every={Number(everyCycle) || 1} onChange={setCycleDays} start={day} end={cycleEnd} />}
          {repeat === 'week' && <div class="row" role="group" aria-label="Days of the week">
            {WEEKDAY_LETTERS.map((w, i) => <button type="button" key={i} class={'daybtn' + (weekdays.includes(i) ? ' on' : '')} aria-pressed={weekdays.includes(i)}
              onClick={() => setWeekdays(weekdays.includes(i) ? weekdays.filter(d => d !== i) : [...weekdays, i].sort())}>{w}</button>)}
          </div>}
          {(repeat === 'week' || schoolDays.value) && <div class="row" style={{ flexWrap: 'wrap' }}>
            {repeat === 'week' && <label class="field" style={{ width: 150 }}><span>Every</span>
              <select class="input" value={everyN} onChange={e => setEveryN((e.target as HTMLSelectElement).value)}>
                <option value="1">Week</option><option value="2">2 weeks</option><option value="3">3 weeks</option>
                <option value="4">4 weeks</option>
              </select></label>}
            {repeat === 'cycle' && <label class="field" style={{ width: 150 }}><span>Every</span>
              <select class="input" value={everyCycle} onChange={e => setEveryCycle((e.target as HTMLSelectElement).value)}>
                <option value="1">Cycle</option><option value="2">Other cycle</option><option value="3">Third cycle</option>
                <option value="4">Fourth cycle</option>
              </select></label>}
            <label class="field grow" style={{ minWidth: 140 }}><span>Ends</span>
              <select class="input" value={endMode} onChange={e => setEndMode((e.target as HTMLSelectElement).value as never)}>
                <option value="never">{repeat === 'cycle' ? 'With the school year' : 'Never'}</option><option value="on">On a date</option>
              </select></label>
            {endMode === 'on' && <label class="field" style={{ width: 150 }}><span>End date</span><input class="input" type="date" value={endDate} onInput={e => setEndDate((e.target as HTMLInputElement).value)} /></label>}
          </div>}
          {repeat === 'week' && <p class="xs faint">{weekdays.length ? recurrencePreview(weekdays, Number(everyN) || 1, ruleDates(rule!)[0]) : 'Pick at least one day.'}</p>}
        </div>
      )}
      <Guests list={guests} onChange={setGuests} text={guestText} onText={setGuestText} />
      </div>
      </details>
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

function recurrencePreview(weekdays: number[], everyN: number, first?: string): string {
  const days = weekdays.map(d => WEEKDAY_NAMES[d]).join(', ');
  return `Every ${everyN > 1 ? `${everyN} weeks` : 'week'} on ${days}${first ? `, starting ${dayLabel(first, today.value).replace(/^To/, 'to')}` : ''}.`;
}
