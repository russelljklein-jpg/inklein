/**
 * What Today and Calendar look like on paper. Printing either one (Ctrl+P, ⌘P, Share > Print) prints a page made for
 * paper instead of the screen: Today as a checklist, Calendar as the day, week or month being looked at.
 * The page is drawn the moment printing starts, and is never shown on screen (styles/print.css).
 */
import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { dayLabelOf } from '@core/schooldays';
import { events, folders, tz } from '../data/store';
import type { Assignment } from '../data/types';
import { courseById, courseShort, dueDayOf, dueMsOf, liveAssignments, today } from '../lib/derive';
import { clock, localDate, mins, monthDay, weekdayLong, weekdayShort } from '../lib/format';
import { buildPlan, toWorkOn, workRows, type Row } from '../lib/work';
import { Icon } from '../ui/icons';
import { Wordmark } from '../ui/brand';
import { route } from '../ui/router';
import { openAssignment } from './assignment';
import { blocksFor, calShown } from './calendar';
import { filters, passes, shut } from './today';
import { schoolDays } from './repeat';

/** The class's own color, as in light mode: the paper is white even when the screen is dark. */
const inkOf = (id: string | null) => (id ? courseById.value.get(id)?.color : null) ?? '#6b6560';
const long = (d: string, o: Intl.DateTimeFormatOptions) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
/** End-of-day deadlines go without a time, as on the calendar. */
const timeOf = (a: Assignment) => { const c = a.due_at ? clock(a.due_at, tz.value) : ''; return /^(11:59|12 ?AM)/.test(c) ? '' : c; };

const Box = ({ on }: { on?: boolean }) => <span class={'pr-box' + (on ? ' on' : '')}>{on && <Icon name="check" />}</span>;
const Head = ({ title, sub }: { title: string; sub: string }) => <header class="pr-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div><Wordmark /></header>;

// ---------- Today ----------
function Task({ r }: { r: Row }) {
  const a = r.a, late = r.missing || r.overdue, time = timeOf(a);
  const folder = a.folder_id ? folders.value.find(f => f.id === a.folder_id) : null;
  // Real dates, not "tomorrow": the paper is still around the next day.
  const date = r.due ? `${weekdayShort(r.due)}, ${monthDay(r.due)}${time ? `, ${time}` : ''}` : '';
  const more = [folder?.name, r.part && `Part ${r.part.n} of ${r.part.of}`].filter(Boolean).join(', ');
  return (
    <li style={{ '--c': inkOf(a.course_id) }}>
      <Box />
      <span class="pr-name"><b>{toWorkOn(r) && 'Work on '}{a.title}</b>{more && <small>{more}</small>}</span>
      <span class="pr-cls">{a.course_id ? courseShort(courseById.value.get(a.course_id)) : 'Personal'}</span>
      <span class={'pr-due' + (late ? ' late' : '')}>{late && <b>{r.missing ? 'Missing' : 'Overdue'}</b>}{date && `Due ${date}`}</span>
      <span class="pr-min">{r.minutes ? mins(r.minutes) : ''}</span>
    </li>
  );
}

function TodaySheet() {
  const t = today.value, plan = buildPlan(workRows.value.filter(r => r.done || passes(r)), t);
  const open = (k: string) => !shut.value[k];
  const time = plan.today.reduce((m, r) => m + r.minutes, 0), n = plan.today.length;
  const Days = ({ title, days }: { title: string; days: string[] }) => {
    const busy = days.filter(d => plan.byDay.get(d)?.length);
    return busy.length ? <section><h2>{title}</h2>{busy.map(d => <div key={d} class="pr-day"><h3>{weekdayLong(d)}<span>{monthDay(d)}</span></h3><ul>{plan.byDay.get(d)!.map(r => <Task key={r.key} r={r} />)}</ul></div>)}</section> : null;
  };
  const List = ({ title, list }: { title: string; list: Row[] }) => list.length ? <section><h2>{title}</h2><ul>{list.map(r => <Task key={r.key} r={r} />)}</ul></section> : null;
  // Today and the rest of the week always print. Anything further out prints when it's open on the screen.
  return (
    <div class="pr-today">
      <Head title={long(t, { weekday: 'long', month: 'long', day: 'numeric' })} sub={[n ? `${n} ${n === 1 ? 'thing' : 'things'} to do today${time ? `, about ${mins(time)}` : ''}` : '', filters.value.length ? 'Only what your filters show' : ''].filter(Boolean).join('. ')} />
      {n ? <List title="Today" list={plan.today} /> : <section><h2>Today</h2><p class="pr-none">Nothing to do today.</p></section>}
      <Days title="Rest of this week" days={plan.thisWeek} />
      {(open('w:next') || !plan.thisWeek.length) && <Days title="Next week" days={plan.nextWeek} />}
      {open('later') && <List title="Later" list={plan.later} />}
      {open('nodate') && <List title="No due date" list={plan.noDate} />}
    </div>
  );
}

// ---------- Calendar ----------
function dayThings(d: string) {
  const cycle = schoolDays.value?.days ?? {};
  return {
    n: cycle[d],
    due: liveAssignments.value.filter(a => dueDayOf(a) === d).sort((a, b) => +(a.status === 'done') - +(b.status === 'done') || (dueMsOf(a) ?? 0) - (dueMsOf(b) ?? 0)),
    allDay: events.value.filter(e => e.all_day && e.starts_on && e.starts_on <= d && (e.ends_on ?? e.starts_on) > d && !(cycle[d] && dayLabelOf(e.title)?.extra === false)),
    timed: blocksFor(d).filter(b => b.kind !== 'suggest').sort((a, b) => a.start - b.start),
  };
}

function Due({ a, cls }: { a: Assignment; cls?: boolean }) {
  const done = a.status === 'done', time = timeOf(a);
  return <div class={'pr-it due' + (done ? ' done' : '')} style={{ '--c': inkOf(a.course_id) }}><Box on={done} /><span><b>{a.title}</b>{cls && <small>{[a.course_id ? courseShort(courseById.value.get(a.course_id)) : 'Personal', time].filter(Boolean).join(', ')}</small>}</span></div>;
}
type Timed = ReturnType<typeof dayThings>['timed'][number];
const colorOf = (b: Timed) => { const id = (b.ref as { assignment_id?: string | null }).assignment_id; return b.kind === 'session' && id ? inkOf(liveAssignments.value.find(a => a.id === id)?.course_id ?? null) : '#8a847e'; };
const Ev = ({ b, end }: { b: Timed; end?: boolean }) => <div class="pr-it pr-ev" style={{ '--c': colorOf(b) }}><small>{clock(b.start, tz.value)}{end && `–${clock(b.end, tz.value)}`}</small> <b>{b.title}</b></div>;

function DaySheet({ d }: { d: string }) {
  const { n, due, allDay, timed } = dayThings(d), z = tz.value;
  const hourOf = (ms: number) => (localDate(ms, z) > d ? 24 : +new Date(ms).toLocaleString('en-US', { timeZone: z, hour: 'numeric', hourCycle: 'h23' }));
  const from = Math.min(8, ...timed.map(b => hourOf(b.start))), to = Math.max(20, ...timed.map(b => hourOf(b.start)));
  return (
    <div class="pr-one">
      <Head title={long(d, { weekday: 'long', month: 'long', day: 'numeric' })} sub={[n && `Day ${n}`, ...allDay.map(e => e.title)].filter(Boolean).join(', ')} />
      <div class="pr-cols">
        <section><h2>Schedule</h2>{Array.from({ length: to - from + 1 }, (_, i) => from + i).map(h => <div key={h} class="pr-hour"><span>{h % 12 || 12} {h < 12 ? 'AM' : 'PM'}</span><div>{timed.filter(b => hourOf(b.start) === h).map(b => <Ev key={b.id} b={b} end />)}</div></div>)}</section>
        <section><h2>Due</h2>{due.length ? due.map(a => <Due key={a.id} a={a} cls />) : <p class="pr-none">Nothing due.</p>}</section>
      </div>
    </div>
  );
}

function WeekSheet({ days }: { days: string[] }) {
  return (
    <div class="pr-week">
      <Head title={`${long(days[0], { month: 'long', day: 'numeric' })} – ${long(days[6], days[0].slice(0, 7) === days[6].slice(0, 7) ? { day: 'numeric' } : { month: 'long', day: 'numeric' })}`} sub="" />
      <div class="pr-grid">{days.map(d => {
        const { n, due, allDay, timed } = dayThings(d);
        return (
          <div key={d} class={'pr-col' + (d === today.value ? ' today' : '')}>
            <div class="pr-dh"><span>{weekdayShort(d)}</span><b>{+d.slice(8)}</b>{n && <small>Day {n}</small>}</div>
            {due.length > 0 && <div class="pr-part"><h3>Due</h3>{due.map(a => <Due key={a.id} a={a} cls />)}</div>}
            {(allDay.length > 0 || timed.length > 0) && <div class="pr-part"><h3>Schedule</h3>{allDay.map(e => <div key={e.event_id} class="pr-it all"><b>{e.title}</b></div>)}{timed.map(b => <Ev key={b.id} b={b} end />)}</div>}
          </div>);
      })}</div>
    </div>
  );
}

function MonthSheet({ days, month }: { days: string[]; month: string | null }) {
  const weeks = Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7)), last = days[days.length - 1];
  return (
    <div class="pr-month" style={{ '--weeks': weeks.length }}>
      <Head title={month ? long(month + '-01', { month: 'long', year: 'numeric' }) : `${long(days[0], { month: 'long', day: 'numeric' })} – ${long(last, { month: 'long', day: 'numeric' })}`} sub="" />
      <table>
        <thead><tr>{weeks[0].map(d => <th key={d}>{weekdayLong(d)}</th>)}</tr></thead>
        <tbody>{weeks.map(w => <tr key={w[0]}>{w.map(d => {
          const { n, due, allDay, timed } = dayThings(d);
          return (
            <td key={d} class={(d === today.value ? 'today' : '') + (month && d.slice(0, 7) !== month ? ' other' : '')}>
              <div class="pr-n"><b>{+d.slice(8)}</b>{n && <small>Day {n}</small>}</div>
              {due.map(a => <Due key={a.id} a={a} />)}
              {allDay.map(e => <div key={e.event_id} class="pr-it all"><b>{e.title}</b></div>)}
              {timed.map(b => <Ev key={b.id} b={b} />)}
            </td>);
        })}</tr>)}</tbody>
      </table>
    </div>
  );
}

// ---------- printing ----------
/** Inside the margins, whichever of US Letter and A4 is smaller. */
const PAPER = { tall: { w: 7.3, h: 9.9 }, wide: { w: 10, h: 7.3 } };

/** Draws the page for paper, or clears it when this screen has none. Everything here has to finish before the browser takes its picture. */
function draw() {
  const p = route.value.parts, cal = p[0] === 'calendar' ? calShown.current : null;
  const isToday = !p[0] || p[0] === 'assignments' || (p[0] === 'notes' && !p[1]);
  clear();
  // With an assignment open on top, that is what's being looked at, not the list behind it.
  if (openAssignment.value || (!cal && !isToday)) return;
  const wide = !!cal && cal.view !== 'day', size = PAPER[wide ? 'wide' : 'tall'];
  const box = document.createElement('div'), css = document.createElement('style');
  box.id = 'print-sheet'; css.id = 'print-page';
  box.setAttribute('aria-hidden', 'true');
  css.textContent = `@page { size: ${wide ? 'landscape' : 'portrait'}; margin: .45in; }`;
  document.head.append(css); document.body.append(box);
  render(!cal ? <TodaySheet /> : cal.view === 'day' ? <DaySheet d={cal.days[0]} /> : cal.view === 'week' ? <WeekSheet days={cal.days} /> : <MonthSheet days={cal.days} month={cal.month} />, box);
  // A little too much for one page: smaller type, down to what's still easy to read. More than that takes another page.
  box.style.width = size.w + 'in'; box.classList.add('measure');
  const SIZES = [10.5, 10, 9.5, 9, 8.5, 8], fits = SIZES.find(pt => { box.style.fontSize = pt + 'pt'; return box.offsetHeight <= size.h * 96; });
  box.style.fontSize = (fits ?? (wide ? 8.5 : SIZES[0])) + 'pt';
  box.classList.remove('measure'); box.style.width = '';
  document.documentElement.classList.add('has-sheet');
}
function clear() {
  const box = document.getElementById('print-sheet');
  if (box) { render(null, box); box.remove(); }
  document.getElementById('print-page')?.remove();
  document.documentElement.classList.remove('has-sheet');
}

/** The sheet stays (unseen) after printing: iPhones say printing is over while the preview is still being made. */
export function PrintHost() {
  useEffect(() => { addEventListener('beforeprint', draw); return () => { removeEventListener('beforeprint', draw); clear(); }; }, []);
  return null;
}
