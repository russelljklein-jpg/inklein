/**
 * Today: the to-do list, first thing you see. Today on top, then every day of this week and next with
 * how much work it holds, then later work. Tap a task to edit it; hold (or right-click) for quick
 * actions; drag ≡ to move it to another day. Its deadline never changes.
 * A wide window shows today beside the rest of the week.
 */
import { offlineSince } from '../data/offline';
import { haptic } from '../lib/haptics';
import { signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { scoreNeeded } from '@core/grades';
import { pctText } from '@core/priority';
import { forget, remember, type Change } from '../data/undo';
import { okAfterDue, planFor, setDone, setManyDone, setPartDone, syncNow, syncing, updateAssignment } from '../data/actions';
import { backend, now, put, assignments, folders, tz } from '../data/store';
import type { Folder } from '../data/types';
import { courseById, courseColor, courseGrades, courseShort, lastSync, skillInfo, syncProblem, today, visibleCourses } from '../lib/derive';
import { addDays, ago, clock, mins, monthDay, weekdayLong, weekdayShort } from '../lib/format';
import { attachSortable } from '../lib/drag';
import { openBeside } from '../lib/side';
import { doneStyle, finish } from '../lib/finish';
import { capture, play } from '../lib/motion';
import { byDueDay } from '../lib/completed';
import { buildPlan, dayLoad, daysLoad, naturalDay, toWorkOn, workRows, type Plan, type Row } from '../lib/work';
import { Hero, LoadText, Meter } from '../ui/bits';
import { GuideLine } from './guides';
import { Icon } from '../ui/icons';
import { Panel, openMenu, useLongPress, type MenuItem } from '../ui/kit';
import { href } from '../ui/router';
import { addOpen, assignmentMenu, openAssignment } from './assignment';
import { folderMenu, newFolder, selected, selecting, startSelect, toggleSelect } from './folders';
import { newNote } from './notes';
import { viewInApp } from './classroomwin';
import { Spread } from './planning';
import { RecapLine } from './recap';

// ---------- small remembered UI state ----------
const lsGet = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) as T : d; } catch { return d; } };
const lsSet = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* fine */ } };
export const filters = signal<string[]>(lsGet('inklein.filters', []));
// Every section below today starts closed; one that someone opens stays open on this device.
export const shut = signal<Record<string, boolean>>({ 'w:this': true, 'w:next': true, later: true, nodate: true, done: true, ...lsGet<Record<string, boolean>>('inklein.shut', {}) });
/** Closed weeks that a drag opened, so a task can be dropped inside. Not remembered. */
const peeked = signal<string[]>([]);
const openFolders = signal<Set<string>>(new Set());
const toggleShut = (k: string) => { shut.value = { ...shut.value, [k]: !shut.value[k] }; lsSet('inklein.shut', shut.value); };
const setFilters = (f: string[]) => { filters.value = f; lsSet('inklein.filters', f); };

/** Room for two columns. */
const wideMq = typeof matchMedia === 'function' ? matchMedia('(min-width: 1100px)') : null;
const wide = signal(!!wideMq?.matches);
wideMq?.addEventListener('change', () => (wide.value = wideMq.matches));

const TYPES: Record<string, (r: Row) => boolean> = {
  tests: r => r.a.kind === 'test' || r.a.kind === 'quiz',
  missing: r => r.missing || r.overdue,
  mine: r => r.a.source === 'manual',
};
export function passes(r: Row) {
  const f = filters.value, types = f.filter(k => TYPES[k]), cls = f.filter(k => k.startsWith('c:')).map(k => k.slice(2));
  return (!types.length || types.some(k => TYPES[k](r))) && (!cls.length || cls.includes(r.a.course_id ?? 'none'));
}

// ---------- words ----------
/** For after "due": "today 8 AM", "tomorrow", "Thu". On phones the "Due" is hidden and the first letter is raised in CSS. */
export function dueShort(r: Row, t: string): string {
  if (r.due && r.missing) return 'Missing';
  return [dueDay(r, t), dueTime(r)].filter(Boolean).join(' ');
}
const dueTime = (r: Row) => (r.due && r.a.due_at ? clock(r.a.due_at, tz.value) : '');
function dueDay(r: Row, t: string): string {
  if (!r.due) return '';
  const d = r.due;
  return d === t ? 'today' : d === addDays(t, 1) ? 'tomorrow' : d === addDays(t, -1) ? 'yesterday' : d > t && d < addDays(t, 7) ? weekdayShort(d) : monthDay(d);
}
function testFlag(r: Row, t: string): { text: string; soon: boolean } | null {
  if (r.a.status === 'done' || !r.due || (r.a.kind !== 'test' && r.a.kind !== 'quiz')) return null;
  const n = Math.round((Date.parse(r.due) - Date.parse(t)) / 864e5), what = r.a.kind === 'test' ? 'Test' : 'Quiz';
  if (n < 0) return null;
  return { text: `${what} ${n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n}d`}`, soon: n <= 2 };
}
const dayName = (d: string, t: string) => d === t ? 'Today' : d === addDays(t, 1) ? 'Tomorrow' : weekdayLong(d);
/** For the middle of a sentence: "today", "tomorrow", "Thursday", "Dec 14". */
const when = (d: string, t: string) => d === t ? 'today' : d === addDays(t, 1) ? 'tomorrow' : d > t && d < addDays(t, 7) ? weekdayLong(d) : monthDay(d);
/** "2:14 PM" today, otherwise "Mon" or "Nov 28". */
function doneWhen(at: string, t: string): string {
  const d = new Date(at).toLocaleDateString('en-CA', { timeZone: tz.value });
  return d === t ? clock(at, tz.value) : d > addDays(t, -7) ? weekdayShort(d) : monthDay(d);
}
const DIFF: Record<string, string> = { easy: 'easy', moderate: 'medium', challenging: 'hard' };

/** One list item: a task, or several parts of one folder that sit on the same day. */
type Item = { kind: 'task'; r: Row } | { kind: 'folder'; f: Folder; parts: Row[] };
function group(list: Row[]): Item[] {
  const out: Item[] = [], seen = new Map<string, { kind: 'folder'; f: Folder; parts: Row[] }>();
  for (const r of list) {
    const fid = r.a.folder_id, f = fid ? folders.value.find(x => x.id === fid) : null;
    // A folder shows as one row wherever its parts are, even if only one part falls on that day.
    if (f) {
      const g = seen.get(f.id);
      if (g) g.parts.push(r); else { const it = { kind: 'folder' as const, f, parts: [r] }; seen.set(f.id, it); out.push(it); }
    } else out.push({ kind: 'task', r });
  }
  return out;
}

// ---------- the page ----------
export function Today() {
  const t = today.value;
  const all = workRows.value;
  const plan = buildPlan(all.filter(r => r.done || passes(r)), t);
  const root = useRef<HTMLDivElement>(null);
  const [spread, setSpread] = useState<string[] | null>(null);

  useLayoutEffect(() => { play(root.current); });
  // Beside each other, the week's heading takes the height of Today's, so the lines under them meet (list.css, --today-head).
  useLayoutEffect(() => {
    const head = wide.value && root.current!.querySelector<HTMLElement>('.day.today > .day-head');
    if (!head) return;
    const ro = new ResizeObserver(() => root.current?.style.setProperty('--today-head', `${head.getBoundingClientRect().height}px`));
    ro.observe(head, { box: 'border-box' }); return () => ro.disconnect();
  }, [wide.value]);
  useEffect(() => attachSortable(root.current!, {
    check: (id, day) => {
      const r = workRows.value.find(x => x.key === id);
      if (r?.due && day > r.due) return `after it's due ${weekdayShort(r.due)}`;
      return null;
    },
    label: day => dayName(day, today.value),
    onDrop: ({ id, day, ids }) => {
      const r = workRows.value.find(x => x.key === id); if (!r) return;
      const go = () => { capture(root.current); moveTo(r, day, ids.filter(x => !x.startsWith('f:'))); };
      if (r.due && day > r.due) okAfterDue([r.a], day).then(ok => ok && go()); else go();
    },
    openWeek: k => { if (!peeked.value.includes(k)) peeked.value = [...peeked.value, k]; },
  }), []);

  const left = plan.today.length;
  const miss = all.filter(r => r.a.status !== 'done' && (r.missing || r.overdue)).length;
  const nextTest = all.filter(r => r.a.status !== 'done' && r.a.kind === 'test' && r.due && r.due >= t && r.due <= addDays(t, 6)).sort((x, y) => (x.dueMs ?? 0) - (y.dueMs ?? 0))[0];

  const banner = backend.kind === 'mock' && <div class="banner"><div><b>This is a preview</b><span>Made-up classes. Nothing is saved.</span></div></div>;
  const missing = <MissingAll list={all.filter(r => r.a.status !== 'done' && TYPES.missing(r) && passes(r))} />;
  const todayPart = <TodayBlock plan={plan} t={t} />;
  const weekPart = <>
    {plan.thisWeek.length > 0 && <WeekBlock k="w:this" title="Rest of this week" days={plan.thisWeek} plan={plan} t={t} onSpread={() => setSpread([t, ...plan.thisWeek])} />}
    <WeekBlock k="w:next" title="Next week" days={plan.nextWeek} plan={plan} t={t} onSpread={() => setSpread(plan.nextWeek)} />
    {plan.later.length > 0 && <ListBlock k="later" title="Later" list={plan.later} t={t} />}
    {plan.noDate.length > 0 && <ListBlock k="nodate" title="No due date" list={plan.noDate} t={t} />}
    {plan.done.length > 0 && <ListBlock k="done" title="Completed" list={plan.done} t={t} />}
  </>;
  return (
    <div class={wide.value ? 'today-wide' : 'today-narrow'}>
      <Hero page="today" narrow={!wide.value} title={weekdayLong(t)} sub={new Date(now.value).toLocaleDateString('en-US', { timeZone: tz.value, month: 'long', day: 'numeric' })}>
        <p class="summary">
          {left ? <>{left} {left === 1 ? 'thing' : 'things'} to do today</> : 'Nothing left for today'}
          {miss > 0 && <>, <span class="bad">{miss} missing</span></>}.
          {nextTest && <> {courseShort(courseById.value.get(nextTest.a.course_id ?? ''))} test {when(nextTest.due!, t)}.</>}
        </p>
        <SyncLine />
      </Hero>
      <div class={'page' + (wide.value ? '' : ' narrow')} ref={root}>
        {banner}
        <RecapLine /><GuideLine />
        <Filters />
        {missing}
        {wide.value
          ? <div class="today-cols stagger"><div class="now">{todayPart}<GetAhead plan={plan} t={t} /></div><div class="next">{weekPart}</div></div>
          : <div class="stagger">{todayPart}{weekPart}</div>}
      </div>
      {spread && <Panel title="Spread out my work" sub="Moves which day you'll work on things. Deadlines stay put." onClose={() => setSpread(null)}><Spread days={spread} /></Panel>}
    </div>
  );
}

/** "Updated 25 min ago". Tap to sync; the arrows turn smoothly and finish their turn when it's done. */
export function SyncLine() {
  const [busy, setBusy] = useState(false);
  const icon = useRef<HTMLSpanElement>(null);
  const prob = syncProblem.value;
  if (prob) return <a class="updated bad" href={href('/settings/connections')}><Icon name="alert" />{prob.status === 'restricted' ? 'Blocked by your school. Tap for help.' : prob.status === 'expired' ? 'Reconnect Google to keep syncing' : 'Sync problem. Tap for details.'}</a>;
  if (offlineSince.value != null) return <span class="updated bad"><Icon name="cloud-off" />Offline. Not synced since {new Date(offlineSince.value).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span>;
  if (!lastSync.value) return null;
  const go = async () => {
    if (busy) return;
    setBusy(true);
    const el = icon.current!, spin = el.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], { duration: 900, iterations: Infinity, easing: 'linear' });
    const t0 = performance.now();
    await Promise.all([syncNow(), new Promise(r => setTimeout(r, 700))]);
    const turned = ((performance.now() - t0) / 900) % 1;   // how far into the current turn
    spin.cancel();
    el.animate([{ transform: `rotate(${turned * 360}deg)` }, { transform: 'rotate(360deg)' }], { duration: 300 + (1 - turned) * 400, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    setBusy(false);
  };
  const on = busy || syncing.value;
  return <button class={'updated' + (syncing.value && !busy ? ' auto' : '')} onClick={go} aria-live="polite"><span ref={icon} class="sync-ico"><Icon name="sync" /></span><span key={on ? 'b' : 'i'} class="fade-in">{on ? 'Syncing with Classroom…' : `Updated ${ago(lastSync.value, now.value)}`}</span></button>;
}

function Filters() {
  const f = filters.value;
  const on = (k: string) => f.includes(k);
  const flip = (k: string) => setFilters(on(k) ? f.filter(x => x !== k) : [...f, k]);
  const cls = f.filter(k => k.startsWith('c:'));
  const classMenu = (e: MouseEvent) => openMenu(e, [
    ...visibleCourses.value.map(c => ({ label: courseShort(c), on: on('c:' + c.id), run: () => flip('c:' + c.id) })),
    ...(cls.length ? [{ sep: true, label: '' }, { label: 'All classes', icon: 'close', run: () => setFilters(f.filter(k => !k.startsWith('c:'))) }] as MenuItem[] : []),
  ], true);
  const one = cls.length === 1 ? courseById.value.get(cls[0].slice(2)) : null;
  return (
    <div class="filters" role="group" aria-label="Show">
      <button class="chip" aria-pressed={!f.length} onClick={() => setFilters([])}>All</button>
      <button class="chip" aria-pressed={on('tests')} onClick={() => flip('tests')}>Tests</button>
      <button class="chip" aria-pressed={on('missing')} onClick={() => flip('missing')}>Missing</button>
      <button class="chip" aria-pressed={on('mine')} onClick={() => flip('mine')}>Added by me</button>
      <button class="chip" aria-pressed={cls.length > 0} onClick={classMenu} style={one ? { '--c': courseColor(one.id) } : undefined}>{one ? <><i />{courseShort(one)}</> : cls.length ? `${cls.length} classes` : 'Class'}<Icon name="down" /></button>
      <button class="chip quiet" aria-pressed={selecting.value} onClick={() => (selecting.value ? (selecting.value = false, selected.value = new Set()) : startSelect())}>Select</button>
    </div>
  );
}

/** Only when missing work has piled up: one button to clear it. Follows the filters, so one class can be cleared alone. */
const PILE = 5;
function MissingAll({ list }: { list: Row[] }) {
  if (list.length < PILE || selecting.value) return null;
  return (
    <div class="miss-all">
      <span class="grow"><b>{list.length} missing</b><span>Already did them? This won't turn anything in.</span></span>
      <button class="btn small" onClick={() => { haptic('success'); setManyDone(list.map(r => r.a)); }}><Icon name="check" />Mark all as done</button>
    </div>
  );
}

function Items({ list, t }: { list: Row[]; t: string }) {
  return <>{group(list).map((it, i) => it.kind === 'task' ? <TaskRow key={it.r.key} r={it.r} t={t} i={i} /> : <FolderRow key={'f:' + it.f.id} f={it.f} parts={it.parts} t={t} i={i} />)}</>;
}

function TodayBlock({ plan, t }: { plan: Plan; t: string }) {
  const list = plan.today, done = plan.doneToday, total = list.length + done.length;
  const l = dayLoad(list, t);
  return (
    <section class={'day today' + (l.level === 4 ? ' heavy' : '')} data-drop={t} data-flip="today" style={{ '--i': 0 }}>
      <div class="day-head">
        <span class="dinfo">
          <span class="dline"><span class="d1">Today</span><span class="ddate">{monthDay(t)}</span></span>
          <span class="d2">{total ? `${done.length} of ${total} done` : 'Nothing planned'}</span>
        </span>
        {list.length > 0 && <LoadText l={l} />}
      </div>
      {total > 0 && <div class="progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done.length} aria-label={`${done.length} of ${total} done`}><i style={{ width: `${(done.length / total) * 100}%` }} /></div>}
      <div class="day-body">
        <Items list={list} t={t} />
      </div>
      {!list.length && <p class="list-empty">{done.length ? `All ${done.length} done for today.` : 'Nothing to do today.'}</p>}
      <button class="add-row" data-flip="add" onClick={() => (addOpen.value = { planned_on: t })}><Icon name="plus" />Add a task for today</button>
      {done.length > 0 && <DoneToday done={done} t={t} />}
    </section>
  );
}

/** What's finished today folds into one quiet line; open it to see (or undo) any of it. */
function DoneToday({ done, t }: { done: Row[]; t: string }) {
  const open = !!shut.value['done:today:open'];
  return (
    <div class={'done-today' + (open ? '' : ' shut')} data-flip="done-today">
      <button class="done-toggle" onClick={() => { capture(document.querySelector('.page')); toggleShut('done:today:open'); }} aria-expanded={open}>
        <span class="done-pip"><Icon name="check" /></span>{done.length} done today<Icon name="down" class="chev" />
      </button>
      <div class="collapse"><div class="day-body">{done.map((r, i) => <TaskRow key={r.key} r={r} t={t} i={i} />)}</div></div>
    </div>
  );
}

/** One day holds far more than the others, so spreading the work out would help. */
function uneven(plan: Plan, days: string[]): boolean {
  if (!days.length) return false;
  const loads = days.map(d => (plan.byDay.get(d) ?? []).reduce((m, r) => m + r.minutes, 0)), most = Math.max(...loads);
  return most > 90 && most > 2 * (loads.reduce((a, b) => a + b, 0) / days.length);
}

/** Nearly nothing today: the next few things due, one tap from being today's work. Only beside a wide window's week, where there's room. */
const QUIET = 2, AHEAD = 3;
function GetAhead({ plan, t }: { plan: Plan; t: string }) {
  if (plan.today.length > QUIET || selecting.value) return null;
  const next = [...plan.byDay].filter(([d]) => d > t).flatMap(([, l]) => l).concat(plan.later).filter(r => r.due).sort((x, y) => (x.dueMs ?? 9e15) - (y.dueMs ?? 9e15)).slice(0, AHEAD);
  if (!next.length) return null;
  return (
    <div class="get-ahead" data-flip="ahead">
      <h3>{plan.today.length ? 'Room to get ahead' : 'Get ahead'}</h3>
      <ul>{next.map(r => (
        <li key={r.key} style={{ '--c': courseColor(r.a.course_id) }}>
          <button class="ga-name" onClick={() => (openAssignment.value = r.a.id)}><b>{r.a.title}</b><small>{[r.a.course_id ? courseShort(courseById.value.get(r.a.course_id)) : 'Personal', `due ${when(r.due!, t)}`, mins(r.minutes)].join(', ')}</small></button>
          <button class="btn small" onClick={() => { capture(document.querySelector('.page')); planFor(r.a, t, r.part?.k); }}>Do it today</button>
        </li>))}</ul>
    </div>
  );
}

function WeekBlock({ k, title, days, plan, t, onSpread }: { k: string; title: string; days: string[]; plan: Plan; t: string; onSpread: () => void }) {
  const peek = peeked.value.includes(k), isShut = !!shut.value[k] && !peek;
  const toggle = () => { if (peek) peeked.value = peeked.value.filter(x => x !== k); if (!peek || !shut.value[k]) toggleShut(k); };
  const inWeek = days.flatMap(d => plan.byDay.get(d) ?? []);
  const l = daysLoad(inWeek, days);
  return (
    <section class={'week' + (isShut ? ' shut' : '')} data-flip={k} data-week={k}>
      <div class="week-head">
        <button class="week-title" onClick={toggle} aria-expanded={!isShut}>{title}<span class="n">{inWeek.length || ''}</span><Icon name="down" class="chev" /></button>
        <span class="week-load"><Meter level={l.level} large /><span>{l.minutes > 0 ? <><span class="hide-sm"><b>{l.label}</b>, </span>{mins(l.minutes)}</> : <b>{l.label}</b>}</span></span>
        {uneven(plan, days) && <div class="week-tools"><button class="spread-btn" onClick={onSpread}><Icon name="spread" />Spread out<span class="so-long"> this week</span></button></div>}
      </div>
      <div class="collapse"><div>
        {days.map(d => <DayBlock key={d} d={d} list={plan.byDay.get(d) ?? []} t={t} />)}
      </div></div>
    </section>
  );
}

/** "2 due, 1 to work on": what has to be in that day, apart from what's only planned for it. */
function dayCount(list: Row[]): string {
  const work = list.filter(toWorkOn).length, due = list.filter(r => r.due && !toWorkOn(r)).length, other = list.length - work - due;
  return [due && `${due} due`, work && `${work} to work on`, other && `${other} ${work || due ? 'more ' : ''}to do`].filter(Boolean).join(', ');
}

function DayBlock({ d, list, t }: { d: string; list: Row[]; t: string }) {
  const k = 'd:' + d, isShut = !!shut.value[k] && list.length > 0;
  const l = dayLoad(list, d);
  const free = !list.length;
  return (
    <div class={'day' + (free ? ' free' : '') + (isShut ? ' shut' : '') + (l.level === 4 ? ' heavy' : '')} data-drop={d} data-flip={d}>
      <button class="day-head" onClick={() => free ? (addOpen.value = { planned_on: d }) : toggleShut(k)} aria-expanded={free ? undefined : !isShut} title={free ? `Add a task for ${dayName(d, t)}` : undefined}>
        <span class="dinfo">
          <span class="dline"><span class="d1">{dayName(d, t)}</span><span class="ddate">{monthDay(d)}</span></span>
          {!free && <span class="d2">{isShut ? list.slice(0, 2).map(r => r.a.title).join(', ') + (list.length > 2 ? ` and ${list.length - 2} more` : '') : dayCount(list)}</span>}
        </span>
        <LoadText l={l} showMins={!free} />
        <Icon name={free ? 'plus' : 'down'} class="chev" />
      </button>
      <div class="collapse"><div class="day-body"><Items list={list} t={t} /></div></div>
    </div>
  );
}

function ListBlock({ k, title, list, t }: { k: string; title: string; list: Row[]; t: string }) {
  const isShut = !!shut.value[k];
  const total = list.reduce((m, r) => m + r.minutes, 0);
  // Completed holds the whole year, so its rows are only made once it's opened (and stay, so closing still slides).
  const opened = useRef(false);
  if (!isShut) opened.current = true;
  return (
    <section class={'week' + (isShut ? ' shut' : '') + (k === 'done' ? ' done-list' : '')} data-flip={k}>
      <div class="week-head">
        <button class="week-title" onClick={() => toggleShut(k)} aria-expanded={!isShut}>{title}<span class="n">{list.length}</span><Icon name="down" class="chev" /></button>
        {k !== 'done' && total > 0 && <span class="week-load">{mins(total)}</span>}
      </div>
      <div class="collapse"><div class="day-body" style={{ paddingTop: 10 }}>{k === 'done' ? opened.current && byDueDay(list).map(g => <DoneDay key={g.day ?? 'none'} day={g.day} list={g.rows} t={t} />) : <Items list={list} t={t} />}</div></div>
    </section>
  );
}

/** The finished work that was due on one day. */
function DoneDay({ day, list, t }: { day: string | null; list: Row[]; t: string }) {
  return (
    <div class="day">
      <div class="day-head">
        <span class="dinfo"><span class="dline" role="heading" aria-level={3}>
          <span class="d1">{!day ? 'No due date' : day === addDays(t, -1) ? 'Yesterday' : dayName(day, t)}</span>{day && <span class="ddate">{monthDay(day)}</span>}
        </span></span>
      </div>
      <div class="day-body">{list.map((r, i) => <TaskRow key={r.key} r={r} t={t} i={i} />)}</div>
    </div>
  );
}

// ---------- one task ----------
/** How long (and "hard" only when it is); how much of the grade. Two small numbers, nothing else. */
function Stats({ r }: { r: Row }) {
  const a = r.a, hard = a.difficulty === 'challenging';
  const c = a.course_id ? courseById.value.get(a.course_id) : null;
  const sk = a.counts_for_grade ? skillInfo(a) : null;
  return (
    <span class="t-stats">
      <span class="stat" title={`About ${mins(r.minutes)}, ${DIFF[a.difficulty ?? 'moderate']}`}><b>{mins(r.minutes).replace(' min', 'm')}</b>{hard && <small class="hard">hard</small>}</span>
      {sk && sk.standards.length > 0
        ? <span class="stat" title={`Scores ${sk.standards.join(' and ')} in ${courseShort(c)}`}><b>{sk.standards.length}</b><small>{sk.standards.length === 1 ? 'standard' : 'standards'}</small></span>
        : <span class="stat" title={r.worth != null ? `${pctText(r.worth)} of your ${courseShort(c)} grade` : 'Not graded, or its share is unknown'}>{r.worth != null ? <><b>{pctText(r.worth)}</b><small>of grade</small></> : <b class="faint">–</b>}</span>}
    </span>
  );
}

/** `plain`: in a list that isn't by day, where "Work on" would say nothing. */
export function TaskRow({ r, t, i, plain }: { r: Row; t: string; i: number; plain?: boolean }) {
  const a = r.a, done = r.done, part = r.part;
  const c = a.course_id ? courseById.value.get(a.course_id) : null;
  const [leaving, setLeaving] = useState(false);
  const going = useRef<Change | null>(null);
  const row = useRef<HTMLDivElement>(null), stay = useRef(() => {});
  const lp = useLongPress(e => openMenu(e, assignmentMenu(a, part?.k), true));
  const test = testFlag(r, t);
  const shown = done || leaving;
  const late = !done && (!!part || !!a.planned_on) && !!r.day && !!r.due && r.day > r.due && !r.overdue;
  // Under the heading of the day it's due, a phone shows only the time (list.css, .same-day).
  const sameDay = !plain && !r.missing && !r.overdue && !!r.due && r.day === r.due;
  const work = !plain && toWorkOn(r), sel = selected.value.has(a.id);
  const toggle = () => {
    const page = document.querySelector('.page');
    const set = (on: boolean) => { capture(page, r.key); if (part) setPartDone(a, part.k, on); else setDone(a, on); };
    if (done) { set(false); return; }
    // Tapped again before it left: it was a slip, so it stays.
    if (leaving) { forget(going.current); stay.current(); setLeaving(false); return; }
    setLeaving(true);
    haptic('success');
    // ⌘Z while it's still on its way out keeps it too, instead of taking back something older.
    going.current = remember(`Done: ${a.title}`, () => { stay.current(); setLeaving(false); });
    stay.current = finish(row.current!, doneStyle(), () => { forget(going.current); set(true); setLeaving(false); });
  };
  const click = (e: MouseEvent) => {
    if (selecting.value || e.shiftKey || e.metaKey || e.ctrlKey) { e.preventDefault(); toggleSelect(a.id); return; }
    openAssignment.value = a.id;
  };
  return (
    <div class={'task' + (shown ? ' done' : '') + (sel ? ' selected' : '') + (r.missing || r.overdue ? ' missing' : '') + (done ? ' no-handle' : '') + (leaving ? ' done-now' : '') + (work ? ' work-on' : '')}
      ref={row} data-done={leaving ? doneStyle() : undefined} data-id={r.key} style={{ '--c': courseColor(a.course_id), '--i': Math.min(i, 14) }}
      onContextMenu={e => openMenu(e, assignmentMenu(a, part?.k))} {...lp}>
      <button class="check" role="checkbox" aria-checked={shown} aria-label={`${shown ? 'Mark not done' : 'Mark done'}: ${a.title}${part ? `, part ${part.n} of ${part.of}` : ''}`} onClick={e => { e.stopPropagation(); toggle(); }}><Icon name="check" /></button>
      <button class="t-body" onClick={click} aria-label={`${work ? 'Work on ' : ''}${a.title}. Edit`}>
        <span class="t-title"><span class="t-ink">{work && <span class="t-work">Work on </span>}{a.title}</span></span>
        <span class="t-meta">
          {c ? <span class="t-cls cls-label">{courseShort(c)}</span> : <span class="t-cls none">Personal</span>}
          {part && <span class="t-flag soft" title="One of its smaller work times">Part {part.n} of {part.of}</span>}
          {late && <span class="t-flag late" title={`Planned for after its deadline. It's still due ${dueShort(r, t)}.`}>After due date</span>}
          {r.due && <span class={'t-due' + (r.missing || r.overdue ? ' late' : '') + (sameDay ? ' same-day' : '') + (dueTime(r) ? '' : ' no-time')}><span class={work ? undefined : 'hide-sm'}>{r.missing || r.overdue ? '' : 'Due '}</span><span class="t-when">{r.overdue && !r.missing ? 'Overdue, ' + dueShort(r, t) : sameDay ? <><span class="t-day">{dueDay(r, t)} </span>{dueTime(r)}</> : dueShort(r, t)}</span></span>}
          {test && <span class={'t-flag' + (test.soon ? '' : ' soft')}>{test.text}</span>}
          {!done && a.due_time_source === 'unknown' && <span class="t-flag soft hide-sm" title="The syllabus gives the date but no time. Open it to set the time or add class times.">Time?</span>}
          {done && a.completed_at && <span class="faint hide-sm">Done {doneWhen(a.completed_at, t)}</span>}
        </span>
      </button>
      {!done ? <Stats r={r} /> : <span />}
      {!done && <span class="handle" data-handle role="button" aria-label={`Drag ${a.title} to another day`} title="Drag to move"><i /><i /><i /></span>}
      <span class={'t-hover' + (a.link ? ' has-link' : '')}>
        {a.link && <a class="hbtn" href={a.link} target="_blank" rel="noopener" title="Instructions and files, inside Inklein" onClick={e => { e.stopPropagation(); if (!viewInApp(a, e)) openBeside(a.link!, e); }}><Icon name="classroom" />Classroom</a>}
        <button class="hbtn" aria-label={`More for ${a.title}`} onClick={e => { e.stopPropagation(); openMenu(e, assignmentMenu(a, part?.k)); }}><Icon name="more" /></button>
      </span>
    </div>
  );
}

function FolderRow({ f, parts, t, i }: { f: Folder; parts: Row[]; t: string; i: number }) {
  const key = f.id + ':' + (parts[0].day ?? 'none');
  const open = openFolders.value.has(key);
  const all = assignments.value.filter(a => a.folder_id === f.id);
  const doneN = all.filter(a => a.status === 'done').length;
  const c = f.course_id ? courseById.value.get(f.course_id) : parts[0].a.course_id ? courseById.value.get(parts[0].a.course_id) : null;
  const minutes = parts.reduce((m, r) => m + r.minutes, 0);
  const worth = parts.reduce((m, r) => m + (r.worth ?? 0), 0);
  const first = [...parts].sort((x, y) => (x.dueMs ?? 9e15) - (y.dueMs ?? 9e15))[0];
  const toggle = () => { const s = new Set(openFolders.value); if (s.has(key)) s.delete(key); else s.add(key); capture(document.querySelector('.page')); openFolders.value = s; };
  const lp = useLongPress(e => openMenu(e, folderMenu(f, [...new Set(parts.map(p => p.a.id))]), true));
  return (
    <div class={'task folder' + (open ? ' open' : '')} data-id={'f:' + key} style={{ '--c': courseColor(c?.id ?? null), '--i': Math.min(i, 14) }}
      onContextMenu={e => openMenu(e, folderMenu(f, [...new Set(parts.map(p => p.a.id))]))} {...lp}>
      <span class="f-ico" aria-hidden="true"><Icon name="folder" /><i>{parts.length}</i></span>
      <button class="t-body" onClick={toggle} aria-expanded={open}>
        <span class="t-title">{f.name}</span>
        <span class="t-meta">
          {c && <span class="t-cls cls-label">{courseShort(c)}</span>}
          <span class="hide-sm">{parts.length === 1 ? parts[0].a.title : `${parts.length} parts here`}</span>
          {first?.due && <span class="t-due">next due {dueShort(first, t)}</span>}
          <span class="faint hide-sm">{doneN} of {all.length} done</span>
        </span>
      </button>
      <span class="t-stats">
        <span class="stat"><b>{mins(minutes).replace(' min', 'm')}</b><small>total</small></span>
        <span class="stat">{worth > 0 ? <><b>{pctText(worth)}</b><small>of grade</small></> : <b class="faint">–</b>}</span>
      </span>
      <Icon name="down" class="chev f-chev" />
      <div class="f-parts"><div>{open && parts.map((r, k) => <TaskRow key={r.key} r={r} t={t} i={k} />)}</div></div>
    </div>
  );
}

/** "82% or better keeps your B+": what this assignment needs for the class's current letter. */
export function needLine(r: Row): string {
  const a = r.a;
  if (!a.course_id || !a.max_points || a.status === 'done' || r.worth == null) return '';
  const g = courseGrades.value.get(a.course_id);
  const letter = g?.result.letter, row = g?.engine.scale.find(s => s.letter === letter);
  if (!g || !letter || !row) return '';
  const others = g.scope.filter(i => i.id !== a.id);
  const n = scoreNeeded(g.engine, others, row.min, { categoryId: a.category_id, possible: a.max_points, title: a.title });
  if (n.status === 'already') return `Your ${letter} is safe whatever you get on this.`;
  if (n.status === 'impossible') return `This alone can't hold your ${letter}.`;
  return `${Math.ceil(n.percent ?? 0)}% or better keeps your ${letter}.`;
}

/** Move a task to a day (and position). Its deadline stays. Undo puts it back. */
function moveTo(r: Row, day: string, ids: string[]) {
  const a = r.a, t = today.value;
  const planned = day === naturalDay(a, t) ? null : day;
  ids.forEach((id, k) => {
    const x = assignments.value.find(y => y.id === id.split('#')[0]);
    if (x && x.id !== a.id && x.plan_order !== k * 10) { put(assignments, { ...x, plan_order: k * 10 }); backend.update('assignments', { id: x.id }, { plan_order: k * 10 }).catch(() => {}); }
  });
  const order = ids.indexOf(r.key) * 10, undo = day === (r.day ?? '') ? 'Moved' : `Moved to ${when(day, t)}`;
  if (r.part) {
    updateAssignment(a.id, { work_parts: a.work_parts!.map((p, k) => (k === r.part!.k ? { ...p, day } : p)), plan_order: order }, { undo });
    backend.track('assignment.dragged');
    return;
  }
  if (planned === a.planned_on && a.plan_order === order) return;
  updateAssignment(a.id, { planned_on: planned, plan_order: order }, { undo });
  backend.track('assignment.dragged');
}

/** The + button: a task or a folder. */
export function addMenu(e: MouseEvent) {
  openMenu(e, [
    { label: 'Task', icon: 'plus', run: () => (addOpen.value = {}) },
    { label: 'Note', icon: 'doc', run: () => newNote() },
    { label: 'Folder', icon: 'folder', run: () => (newFolder.value = { ids: [], course_id: null }) },
  ]);
}
