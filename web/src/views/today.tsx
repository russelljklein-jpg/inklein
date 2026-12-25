/**
 * Today: the to-do list, first thing you see. Today on top, then every day of this week and next with
 * how much work it holds, then later work. Tap a task to edit it; hold (or right-click) for quick
 * actions; drag ≡ to move it to another day. Its deadline never changes.
 * A wide window shows today beside the days ahead, one line each, so the page is full but there's only one list to read.
 */
import { offlineSince } from '../data/offline';
import { haptic } from '../lib/haptics';
import { signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { scoreNeeded } from '@core/grades';
import { pctText } from '@core/priority';
import { okAfterDue, setDone, setManyDone, syncNow, syncing, updateAssignment } from '../data/actions';
import { backend, now, put, assignments, folders, tz } from '../data/store';
import type { Folder } from '../data/types';
import { courseById, courseColor, courseGrades, courseShort, lastSync, skillInfo, syncProblem, today, visibleCourses } from '../lib/derive';
import { addDays, ago, clock, mins, monthDay, weekdayLong, weekdayShort } from '../lib/format';
import { attachSortable } from '../lib/drag';
import { openBeside } from '../lib/side';
import { doneStyle, finish } from '../lib/finish';
import { capture, play } from '../lib/motion';
import { buildPlan, dayLoad, daysLoad, naturalDay, rows, type Plan, type Row } from '../lib/work';
import { Hero, LoadText, Meter } from '../ui/bits';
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
const shut = signal<Record<string, boolean>>(lsGet('inklein.shut', { done: true, later: true }));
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
function passes(r: Row) {
  const f = filters.value, types = f.filter(k => TYPES[k]), cls = f.filter(k => k.startsWith('c:')).map(k => k.slice(2));
  return (!types.length || types.some(k => TYPES[k](r))) && (!cls.length || cls.includes(r.a.course_id ?? 'none'));
}

// ---------- words ----------
export function dueShort(r: Row, t: string): string {
  const a = r.a;
  if (!r.due) return '';
  if (r.missing) return 'Missing';
  const d = r.due, g = d === t ? 'Today' : d === addDays(t, 1) ? 'Tmrw' : d === addDays(t, -1) ? 'Yesterday' : d > t && d < addDays(t, 7) ? weekdayShort(d) : monthDay(d);
  return g + (a.due_at ? ' ' + clock(a.due_at, tz.value) : '');
}
function testFlag(r: Row, t: string): { text: string; soon: boolean } | null {
  if (r.a.status === 'done' || !r.due || (r.a.kind !== 'test' && r.a.kind !== 'quiz')) return null;
  const n = Math.round((Date.parse(r.due) - Date.parse(t)) / 864e5), what = r.a.kind === 'test' ? 'Test' : 'Quiz';
  if (n < 0) return null;
  return { text: `${what} ${n === 0 ? 'today' : n === 1 ? 'tmrw' : n + 'd'}`, soon: n <= 2 };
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
  const all = rows.value;
  const plan = buildPlan(all.filter(r => r.a.status === 'done' || passes(r)), t);
  const root = useRef<HTMLDivElement>(null);
  const [spread, setSpread] = useState<string[] | null>(null);

  useLayoutEffect(() => { play(root.current); });
  useEffect(() => attachSortable(root.current!, {
    check: (id, day) => {
      const r = rows.value.find(x => x.a.id === id);
      if (r?.due && day > r.due) return `after it's due ${weekdayShort(r.due)}`;
      return null;
    },
    label: day => dayName(day, today.value),
    onDrop: ({ id, day, ids }) => {
      const r = rows.value.find(x => x.a.id === id); if (!r) return;
      const go = () => { capture(root.current); moveTo(r, day, ids.filter(x => !x.startsWith('f:'))); };
      if (r.due && day > r.due) okAfterDue([r.a], day).then(ok => ok && go()); else go();
    },
  }), []);

  const left = plan.today.length;
  const miss = all.filter(r => r.a.status !== 'done' && (r.missing || r.overdue)).length;
  const nextTest = all.filter(r => r.a.status !== 'done' && r.a.kind === 'test' && r.due && r.due >= t && r.due <= addDays(t, 6)).sort((x, y) => (x.dueMs ?? 0) - (y.dueMs ?? 0))[0];

  const banner = backend.kind === 'mock' && <div class="banner"><div><b>This is a preview</b><span>Made-up classes. Nothing is saved.</span></div></div>;
  const missing = <MissingAll list={all.filter(r => r.a.status !== 'done' && TYPES.missing(r) && passes(r))} />;
  return (
    <div class={wide.value ? 'today-wide' : undefined}>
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
        <RecapLine />
        {wide.value ? <>
          {missing}
          <div class="today-cols">
            <TodayBlock plan={plan} t={t} />
            <Ahead plan={plan} t={t} onSpread={setSpread} />
          </div>
        </> : <>
          <Filters />
          {missing}
          <div class="stagger">
            <TodayBlock plan={plan} t={t} />
            {plan.thisWeek.length > 0 && <WeekBlock k="w:this" title="Rest of this week" days={plan.thisWeek} plan={plan} t={t} onSpread={() => setSpread([t, ...plan.thisWeek])} />}
            <WeekBlock k="w:next" title="Next week" days={plan.nextWeek} plan={plan} t={t} onSpread={() => setSpread(plan.nextWeek)} />
            {plan.later.length > 0 && <ListBlock k="later" title="Later" list={plan.later} t={t} />}
            {plan.noDate.length > 0 && <ListBlock k="nodate" title="No due date" list={plan.noDate} t={t} />}
            {plan.done.length > 0 && <ListBlock k="done" title="Completed" list={plan.done} t={t} />}
          </div>
        </>}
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

/** The same filters in one menu: a wide window opens with one button instead of six. */
function FilterButton() {
  const f = filters.value;
  const flip = (k: string) => setFilters(f.includes(k) ? f.filter(x => x !== k) : [...f, k]);
  const pick = (label: string, k: string): MenuItem => ({ label, on: f.includes(k), run: () => flip(k) });
  const NAMES: Record<string, string> = { tests: 'Tests', missing: 'Missing', mine: 'Added by me' };
  const name = f.length === 1 ? NAMES[f[0]] ?? courseShort(courseById.value.get(f[0].slice(2))) : f.length ? `${f.length} filters` : 'Filter';
  const open = (e: MouseEvent) => openMenu(e, [
    ...(f.length ? [{ label: 'Show everything', icon: 'close', run: () => setFilters([]) }, { sep: true, label: '' }] as MenuItem[] : []),
    ...Object.keys(NAMES).map(k => pick(NAMES[k], k)),
    { sep: true, label: '' },
    ...visibleCourses.value.map(c => pick(courseShort(c), 'c:' + c.id)),
    { sep: true, label: '' },
    { label: 'Select several', icon: 'check', run: () => startSelect() },
  ]);
  return <button class="chip filter-btn" aria-haspopup="menu" aria-pressed={f.length > 0} onClick={open}>{name}<Icon name="down" /></button>;
}

function Items({ list, t }: { list: Row[]; t: string }) {
  return <>{group(list).map((it, i) => it.kind === 'task' ? <TaskRow key={it.r.a.id} r={it.r} t={t} i={i} /> : <FolderRow key={'f:' + it.f.id} f={it.f} parts={it.parts} t={t} i={i} />)}</>;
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
      <div class="collapse"><div class="day-body">{done.map((r, i) => <TaskRow key={r.a.id} r={r} t={t} i={i} />)}</div></div>
    </div>
  );
}

/** One day holds far more than the others, so spreading the work out would help. */
function uneven(plan: Plan, days: string[]): boolean {
  if (!days.length) return false;
  const loads = days.map(d => (plan.byDay.get(d) ?? []).reduce((m, r) => m + r.minutes, 0)), most = Math.max(...loads);
  return most > 90 && most > 2 * (loads.reduce((a, b) => a + b, 0) / days.length);
}

/** Beside today in a wide window: the next six days, one line each. Open a line to see its work; everything further off is in the last ones. */
const AHEAD = 6;
function Ahead({ plan, t, onSpread }: { plan: Plan; t: string; onSpread: (days: string[]) => void }) {
  const days = [...plan.thisWeek, ...plan.nextWeek], near = days.slice(0, AHEAD), far = days.slice(AHEAD);
  const count = (ds: string[]) => ds.reduce((n, d) => n + (plan.byDay.get(d)?.length ?? 0), 0);
  const week = count(near), rest = count(far) + plan.later.length + plan.noDate.length;
  const isShut = !shut.value['after:open'];
  const spread = uneven(plan, plan.thisWeek) ? { label: 'Spread out this week', days: [t, ...plan.thisWeek] } : uneven(plan, plan.nextWeek) ? { label: 'Spread out next week', days: plan.nextWeek } : null;
  return (
    <div class="ahead">
      <div class="day today">
        <div class="day-head">
          <span class="dinfo">
            <span class="dline"><span class="d1">Coming up</span><span class="ddate" aria-hidden="true">{'\u00a0'}</span></span>
            <span class="d2">{week ? `${week} to do by ${weekdayLong(near[near.length - 1])}` : 'Nothing in the next six days'}</span>
          </span>
          <span class="ahead-tools">
            {spread && <button class="spread-btn" onClick={() => onSpread(spread.days)}><Icon name="spread" />{spread.label}</button>}
            <FilterButton />
          </span>
        </div>
      </div>
      {near.map(d => <DayBlock key={d} d={d} list={plan.byDay.get(d) ?? []} t={t} line />)}
      {rest > 0 && (
        <section class={'week after' + (isShut ? ' shut' : '')} data-flip="after">
          <div class="week-head"><button class="week-title" onClick={() => toggleShut('after:open')} aria-expanded={!isShut}>After that<span class="n">{rest} to do</span><Icon name="down" class="chev" /></button></div>
          <div class="collapse"><div>
            {far.map(d => <DayBlock key={d} d={d} list={plan.byDay.get(d) ?? []} t={t} line />)}
            {plan.later.length > 0 && <ListBlock k="later" title="Later" list={plan.later} t={t} />}
            {plan.noDate.length > 0 && <ListBlock k="nodate" title="No due date" list={plan.noDate} t={t} />}
          </div></div>
        </section>
      )}
      {plan.done.length > 0 && <ListBlock k="done" title="Completed" list={plan.done} t={t} />}
    </div>
  );
}

function WeekBlock({ k, title, days, plan, t, onSpread }: { k: string; title: string; days: string[]; plan: Plan; t: string; onSpread: () => void }) {
  const isShut = !!shut.value[k];
  const inWeek = days.flatMap(d => plan.byDay.get(d) ?? []);
  const l = daysLoad(inWeek, days);
  return (
    <section class={'week' + (isShut ? ' shut' : '')} data-flip={k}>
      <div class="week-head">
        <button class="week-title" onClick={() => toggleShut(k)} aria-expanded={!isShut}>{title}<span class="n">{inWeek.length || ''}</span><Icon name="down" class="chev" /></button>
        <span class="week-load"><Meter level={l.level} large /><span><b>{l.label}</b>{l.minutes > 0 && <>, {mins(l.minutes)}</>}</span></span>
        {uneven(plan, days) && <div class="week-tools"><button class="spread-btn" onClick={onSpread}><Icon name="spread" />Spread out this week</button></div>}
      </div>
      <div class="collapse"><div>
        {days.map(d => <DayBlock key={d} d={d} list={plan.byDay.get(d) ?? []} t={t} />)}
      </div></div>
    </section>
  );
}

/** line: starts closed, as one line naming its work (wide windows). */
function DayBlock({ d, list, t, line }: { d: string; list: Row[]; t: string; line?: boolean }) {
  const k = (line ? 'o:' : 'd:') + d, isShut = !!shut.value[k] !== !!line && list.length > 0;
  const l = dayLoad(list, d);
  const free = !list.length;
  return (
    <div class={'day' + (line ? ' line' : '') + (free ? ' free' : '') + (isShut ? ' shut' : '') + (l.level === 4 ? ' heavy' : '')} data-drop={d} data-flip={d}>
      <button class="day-head" onClick={() => !free && toggleShut(k)} aria-expanded={!isShut} disabled={free}>
        <span class="dinfo">
          <span class="dline"><span class="d1">{dayName(d, t)}</span><span class="ddate">{monthDay(d)}</span></span>
          {!free && <span class="d2">{isShut ? list.slice(0, 2).map(r => r.a.title).join(', ') + (list.length > 2 ? ` and ${list.length - 2} more` : '') : `${list.length} to do`}</span>}
        </span>
        <LoadText l={l} showMins={!free} />
        {!free && <Icon name="down" class="chev" />}
      </button>
      <div class="collapse"><div class="day-body"><Items list={list} t={t} /></div></div>
    </div>
  );
}

function ListBlock({ k, title, list, t }: { k: string; title: string; list: Row[]; t: string }) {
  const isShut = !!shut.value[k];
  const total = list.reduce((m, r) => m + r.minutes, 0);
  return (
    <section class={'week' + (isShut ? ' shut' : '') + (k === 'done' ? ' done-list' : '')} data-flip={k}>
      <div class="week-head">
        <button class="week-title" onClick={() => toggleShut(k)} aria-expanded={!isShut}>{title}<span class="n">{list.length}</span><Icon name="down" class="chev" /></button>
        {k !== 'done' && total > 0 && <span class="week-load">{mins(total)}</span>}
      </div>
      <div class="collapse"><div class="day-body" style={{ paddingTop: 10 }}>{k === 'done' ? list.map((r, i) => <TaskRow key={r.a.id} r={r} t={t} i={i} />) : <Items list={list} t={t} />}</div></div>
    </section>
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

export function TaskRow({ r, t, i }: { r: Row; t: string; i: number }) {
  const a = r.a, done = a.status === 'done';
  const c = a.course_id ? courseById.value.get(a.course_id) : null;
  const [leaving, setLeaving] = useState(false);
  const row = useRef<HTMLDivElement>(null), stay = useRef(() => {});
  const lp = useLongPress(e => openMenu(e, assignmentMenu(a), true));
  const test = testFlag(r, t);
  const shown = done || leaving;
  const late = !done && !!a.planned_on && !!r.day && !!r.due && r.day > r.due && !r.overdue;
  const sel = selected.value.has(a.id);
  const toggle = () => {
    const page = document.querySelector('.page');
    if (done) { capture(page, a.id); setDone(a, false); return; }
    // Tapped again before it left: it was a slip, so it stays.
    if (leaving) { stay.current(); setLeaving(false); return; }
    setLeaving(true);
    haptic('success');
    stay.current = finish(row.current!, doneStyle(), () => { capture(page, a.id); setDone(a, true); setLeaving(false); });
  };
  const click = (e: MouseEvent) => {
    if (selecting.value || e.shiftKey || e.metaKey || e.ctrlKey) { e.preventDefault(); toggleSelect(a.id); return; }
    openAssignment.value = a.id;
  };
  return (
    <div class={'task' + (shown ? ' done' : '') + (sel ? ' selected' : '') + (r.missing || r.overdue ? ' missing' : '') + (done ? ' no-handle' : '') + (leaving ? ' done-now' : '')}
      ref={row} data-done={leaving ? doneStyle() : undefined} data-id={a.id} style={{ '--c': courseColor(a.course_id), '--i': Math.min(i, 14) }}
      onContextMenu={e => openMenu(e, assignmentMenu(a))} {...lp}>
      <button class="check" role="checkbox" aria-checked={shown} aria-label={`${shown ? 'Mark not done' : 'Mark done'}: ${a.title}`} onClick={e => { e.stopPropagation(); toggle(); }}><Icon name="check" /></button>
      <button class="t-body" onClick={click} aria-label={`${a.title}. Edit`}>
        <span class="t-title"><span class="t-ink">{a.title}</span></span>
        <span class="t-meta">
          {c ? <span class="t-cls cls-label">{courseShort(c)}</span> : <span class="t-cls none">Personal</span>}
          {late ? <span class="t-flag late" title={`Planned for after its deadline. It's still due ${dueShort(r, t)}.`}>After due date</span>
            : r.moved && <span class="t-flag plan" title="You put this on this day. The deadline hasn't changed.">Moved here</span>}
          {r.due && <span class={'t-due' + (r.missing || r.overdue ? ' late' : '')}><span class="hide-sm">{r.missing ? '' : 'Due '}</span>{r.overdue && !r.missing ? 'Overdue, ' + dueShort(r, t) : dueShort(r, t)}</span>}
          {test && <span class={'t-flag' + (test.soon ? '' : ' soft')}>{test.text}</span>}
          {!done && a.due_time_source === 'unknown' && <span class="t-flag soft" title="The syllabus gives the date but no time. Open it to set the time or add class times.">Time?</span>}
          {done && a.completed_at && <span class="faint hide-sm">Done {doneWhen(a.completed_at, t)}</span>}
        </span>
      </button>
      {!done ? <Stats r={r} /> : <span />}
      {!done && <span class="handle" data-handle role="button" aria-label={`Drag ${a.title} to another day`} title="Drag to move"><i /><i /><i /></span>}
      <span class={'t-hover' + (a.link ? ' has-link' : '')}>
        {a.link && <a class="hbtn" href={a.link} target="_blank" rel="noopener" title="Instructions and files, inside Inklein" onClick={e => { e.stopPropagation(); if (!viewInApp(a, e)) openBeside(a.link!, e); }}><Icon name="classroom" />Classroom</a>}
        <button class="hbtn" aria-label={`More for ${a.title}`} onClick={e => { e.stopPropagation(); openMenu(e, assignmentMenu(a)); }}><Icon name="more" /></button>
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
  const lp = useLongPress(e => openMenu(e, folderMenu(f, parts.map(p => p.a.id)), true));
  return (
    <div class={'task folder' + (open ? ' open' : '')} data-id={'f:' + key} style={{ '--c': courseColor(c?.id ?? null), '--i': Math.min(i, 14) }}
      onContextMenu={e => openMenu(e, folderMenu(f, parts.map(p => p.a.id)))} {...lp}>
      <span class="f-ico" aria-hidden="true"><Icon name="folder" /><i>{parts.length}</i></span>
      <button class="t-body" onClick={toggle} aria-expanded={open}>
        <span class="t-title">{f.name}</span>
        <span class="t-meta">
          {c && <span class="t-cls cls-label">{courseShort(c)}</span>}
          <span>{parts.length === 1 ? parts[0].a.title : `${parts.length} parts here`}</span>
          {first?.due && <span class="t-due">next due {dueShort(first, t)}</span>}
          <span class="faint hide-sm">{doneN} of {all.length} done</span>
        </span>
      </button>
      <span class="t-stats">
        <span class="stat"><b>{mins(minutes).replace(' min', 'm')}</b><small>total</small></span>
        <span class="stat">{worth > 0 ? <><b>{pctText(worth)}</b><small>of grade</small></> : <b class="faint">–</b>}</span>
      </span>
      <Icon name="down" class="chev f-chev" />
      <div class="f-parts"><div>{open && parts.map((r, k) => <TaskRow key={r.a.id} r={r} t={t} i={k} />)}</div></div>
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
    const x = assignments.value.find(y => y.id === id);
    if (x && id !== a.id && x.plan_order !== k * 10) { put(assignments, { ...x, plan_order: k * 10 }); backend.update('assignments', { id }, { plan_order: k * 10 }).catch(() => {}); }
  });
  if (planned === a.planned_on && a.plan_order === ids.indexOf(a.id) * 10) return;
  updateAssignment(a.id, { planned_on: planned, plan_order: ids.indexOf(a.id) * 10 }, { undo: day === (r.day ?? '') ? 'Moved' : `Moved to ${when(day, t)}` });
  backend.track('assignment.dragged');
}

/** The + button: a task or a folder. */
export function addMenu(e: MouseEvent) {
  openMenu(e, [
    { label: 'Task', icon: 'plus', run: () => (addOpen.value = {}) },
    { label: 'Note', icon: 'doc', run: () => newNote() },
    { label: 'Folder', icon: 'folder', run: () => (newFolder.value = { ids: [], course_id: null }) },
  ], true);
}
