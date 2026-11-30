/**
 * Today: the to-do list, first thing you see. Today on top, then every day of this week and next with
 * how full it is, then later work. Drag a task by its handle to any day; its deadline never changes.
 */
import { signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { scoreNeeded } from '@core/grades';
import { pctText } from '@core/priority';
import { planFor, setDone, syncNow, updateAssignment } from '../data/actions';
import { backend, now, put, assignments, tz } from '../data/store';
import { courseById, courseColor, courseGrades, courseShort, lastSync, syncProblem, today, visibleCourses } from '../lib/derive';
import { addDays, ago, clock, mins, monthDay, weekdayLong, weekdayShort } from '../lib/format';
import { attachSortable } from '../lib/drag';
import { capture, play } from '../lib/motion';
import { buildPlan, dayLoad, daysLoad, naturalDay, rows, type Row } from '../lib/work';
import { Bars, Hero, LoadText, Meter } from '../ui/bits';
import { Icon } from '../ui/icons';
import { Panel, openMenu, useLongPress } from '../ui/kit';
import { go, href } from '../ui/router';
import { addOpen, assignmentMenu, openAssignment } from './assignment';
import { Balance } from './balance';

// ---------- small persisted UI state ----------
const lsGet = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) as T : d; } catch { return d; } };
const lsSet = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* fine */ } };
export const filters = signal<string[]>(lsGet('kestrel.filters', []));
const shut = signal<Record<string, boolean>>(lsGet('kestrel.shut', { done: true, later: true }));
const openRow = signal<string | null>(null);
const toggleShut = (k: string) => { shut.value = { ...shut.value, [k]: !shut.value[k] }; lsSet('kestrel.shut', shut.value); };
const setFilters = (f: string[]) => { filters.value = f; lsSet('kestrel.filters', f); };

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

// ---------- the page ----------
export function Today() {
  const t = today.value;
  const all = rows.value;
  const plan = buildPlan(all.filter(r => r.a.status === 'done' || passes(r)), t);
  const root = useRef<HTMLDivElement>(null);
  const [balance, setBalance] = useState<string[] | null>(null);

  useLayoutEffect(() => { play(root.current); });
  useEffect(() => attachSortable(root.current!, {
    check: (id, day) => {
      const r = rows.value.find(x => x.a.id === id);
      if (r?.due && day > r.due) return `After it's due (${weekdayShort(r.due)})`;
      return null;
    },
    label: day => dayName(day, today.value),
    onDrop: ({ id, day, ids }) => {
      const r = rows.value.find(x => x.a.id === id); if (!r) return;
      capture(root.current);
      moveTo(r, day, ids);
    },
  }), []);

  const left = plan.today.length;
  const miss = all.filter(r => r.a.status !== 'done' && (r.missing || r.overdue)).length;
  const nextTest = all.filter(r => r.a.status !== 'done' && (r.a.kind === 'test') && r.due && r.due >= t && r.due <= addDays(t, 6)).sort((x, y) => (x.dueMs ?? 0) - (y.dueMs ?? 0))[0];
  const filtered = filters.value.length > 0;

  return (
    <div>
      <Hero page="today" narrow title={weekdayLong(t)} sub={new Date(now.value).toLocaleDateString('en-US', { timeZone: tz.value, month: 'long', day: 'numeric' })}>
        <p class="summary">
          {left ? <>{left} {left === 1 ? 'thing' : 'things'} to do today</> : 'Nothing left for today'}
          {miss > 0 && <>, <span class="bad">{miss} missing</span></>}.
          {nextTest && <> {courseShort(courseById.value.get(nextTest.a.course_id ?? ''))} test {nextTest.due === addDays(t, 1) ? 'tomorrow' : nextTest.due === t ? 'today' : weekdayLong(nextTest.due!)}.</>}
        </p>
        <SyncLine />
      </Hero>
      <div class="page narrow" ref={root}>
        {backend.kind === 'mock' && <div class="banner"><div><b>This is a preview</b><span>Made-up classes and work. Nothing here is real or saved.</span></div></div>}
        <Filters />
        <div class="stagger">
          <TodayBlock plan={plan} t={t} filtered={filtered} />
          {plan.thisWeek.length > 0 && <WeekBlock k="w:this" title="Rest of this week" days={plan.thisWeek} plan={plan} t={t} onBalance={() => setBalance([t, ...plan.thisWeek])} />}
          <WeekBlock k="w:next" title="Next week" days={plan.nextWeek} plan={plan} t={t} onBalance={() => setBalance(plan.nextWeek)} />
          {plan.later.length > 0 && <ListBlock k="later" title="Later" list={plan.later} t={t} />}
          {plan.noDate.length > 0 && <ListBlock k="nodate" title="No due date" list={plan.noDate} t={t} />}
          {plan.done.length > 0 && <ListBlock k="done" title="Completed" list={plan.done} t={t} />}
        </div>
      </div>
      {balance && <Panel title="Balance my week" sub="Moves work off days that are over your limit. Only your plan changes, never a deadline." onClose={() => setBalance(null)}><Balance days={balance} /></Panel>}
    </div>
  );
}

function SyncLine() {
  const [busy, setBusy] = useState(false);
  const prob = syncProblem.value;
  if (prob) return <a class="updated bad" href={href('/settings/connections')}><Icon name="alert" />{prob.status === 'restricted' ? 'Blocked by your school. Tap for help.' : prob.status === 'expired' ? 'Reconnect Google to keep syncing' : 'Sync problem. Tap for details.'}</a>;
  if (!lastSync.value) return null;
  return <button class={'updated' + (busy ? ' spin' : '')} onClick={async () => { setBusy(true); await syncNow(); setBusy(false); }}><Icon name="sync" />{busy ? 'Syncing with Classroom…' : `Updated ${ago(lastSync.value, now.value)}`}</button>;
}

function Filters() {
  const f = filters.value;
  const on = (k: string) => f.includes(k);
  const flip = (k: string) => setFilters(on(k) ? f.filter(x => x !== k) : [...f, k]);
  return (
    <div class="filters" role="group" aria-label="Show">
      <button class="chip" aria-pressed={!f.length} onClick={() => setFilters([])}>All</button>
      <button class="chip" aria-pressed={on('tests')} onClick={() => flip('tests')}>Tests</button>
      <button class="chip" aria-pressed={on('missing')} onClick={() => flip('missing')}>Missing</button>
      <button class="chip" aria-pressed={on('mine')} onClick={() => flip('mine')}>Added by me</button>
      {visibleCourses.value.map(c => <button key={c.id} class="chip" aria-pressed={on('c:' + c.id)} onClick={() => flip('c:' + c.id)} style={{ '--c': courseColor(c.id) }}><i />{courseShort(c)}</button>)}
    </div>
  );
}

function TodayBlock({ plan, t, filtered }: { plan: ReturnType<typeof buildPlan>; t: string; filtered: boolean }) {
  const list = plan.today, done = plan.doneToday, total = list.length + done.length;
  const l = dayLoad(list, t);
  return (
    <section class={'day today' + (l.level === 4 ? ' heavy' : '')} data-drop={t} style={{ '--i': 0 }}>
      <div class="day-head">
        <span class="dinfo">
          <span class="dline"><span class="d1">Today</span><span class="ddate">{monthDay(t)}</span></span>
          <span class="d2">{total ? `${done.length} of ${total} done` : 'Nothing planned'}{filtered ? ', filtered' : ''}</span>
        </span>
        {list.length > 0 && <LoadText l={l} />}
      </div>
      {total > 0 && <div class="progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done.length} aria-label={`${done.length} of ${total} done`}><i style={{ width: `${(done.length / total) * 100}%` }} /></div>}
      <div class="day-body">
        {list.map((r, i) => <TaskRow key={r.a.id} r={r} t={t} i={i} />)}
        {done.map((r, i) => <TaskRow key={r.a.id} r={r} t={t} i={list.length + i} />)}
      </div>
      {!list.length && <p class="list-empty">{done.length ? `All ${done.length} done for today. Nice.` : 'Nothing to do today.'} Drag something here from below, or add a task.</p>}
      <button class="add-row" onClick={() => (addOpen.value = { planned_on: t })}><Icon name="plus" />Add a task for today</button>
    </section>
  );
}

function WeekBlock({ k, title, days, plan, t, onBalance }: { k: string; title: string; days: string[]; plan: ReturnType<typeof buildPlan>; t: string; onBalance: () => void }) {
  const isShut = !!shut.value[k];
  const inWeek = days.flatMap(d => plan.byDay.get(d) ?? []);
  const l = daysLoad(inWeek, days);
  const heavy = days.some(d => dayLoad(plan.byDay.get(d) ?? [], d).level === 4);
  return (
    <section class={'week' + (isShut ? ' shut' : '')}>
      <div class="week-head">
        <button class="week-title" onClick={() => toggleShut(k)} aria-expanded={!isShut}>{title}<span class="n">{inWeek.length || ''}</span><Icon name="down" class="chev" /></button>
        <span class="week-load"><Meter level={l.level} large /><span><b>{l.score}</b> {l.label.toLowerCase()}{l.minutes > 0 && <>, about {mins(l.minutes)}</>}</span></span>
        {heavy && <div class="week-tools"><button class="link" onClick={onBalance}>Balance this week</button><span class="xs faint">Some days are over your limit.</span></div>}
      </div>
      <div class="collapse"><div>
        {days.map(d => <DayBlock key={d} d={d} list={plan.byDay.get(d) ?? []} t={t} />)}
      </div></div>
    </section>
  );
}

function DayBlock({ d, list, t }: { d: string; list: Row[]; t: string }) {
  const k = 'd:' + d, isShut = !!shut.value[k] && list.length > 0;
  const l = dayLoad(list, d);
  const free = !list.length;
  return (
    <div class={'day' + (free ? ' free' : '') + (isShut ? ' shut' : '') + (l.level === 4 ? ' heavy' : '')} data-drop={d}>
      <button class="day-head" onClick={() => !free && toggleShut(k)} aria-expanded={!isShut} disabled={free}>
        <span class="dinfo">
          <span class="dline"><span class="d1">{dayName(d, t)}</span><span class="ddate">{monthDay(d)}</span></span>
          {!free && <span class="d2">{isShut ? list.slice(0, 2).map(r => r.a.title).join(', ') + (list.length > 2 ? ` and ${list.length - 2} more` : '') : `${list.length} to do`}</span>}
        </span>
        <LoadText l={l} showMins={!free} />
        {!free && <Icon name="down" class="chev" />}
      </button>
      <div class="collapse"><div class="day-body">{list.map((r, i) => <TaskRow key={r.a.id} r={r} t={t} i={i} />)}</div></div>
    </div>
  );
}

function ListBlock({ k, title, list, t }: { k: string; title: string; list: Row[]; t: string }) {
  const isShut = !!shut.value[k];
  const total = list.reduce((m, r) => m + r.minutes, 0);
  return (
    <section class={'week' + (isShut ? ' shut' : '') + (k === 'done' ? ' done-list' : '')}>
      <div class="week-head">
        <button class="week-title" onClick={() => toggleShut(k)} aria-expanded={!isShut}>{title}<span class="n">{list.length}</span><Icon name="down" class="chev" /></button>
        {k !== 'done' && total > 0 && <span class="week-load">about {mins(total)}</span>}
      </div>
      <div class="collapse"><div class="day-body" style={{ paddingTop: 10 }}>{list.map((r, i) => <TaskRow key={r.a.id} r={r} t={t} i={i} />)}</div></div>
    </section>
  );
}

// ---------- one task ----------
export function TaskRow({ r, t, i }: { r: Row; t: string; i: number }) {
  const a = r.a, done = a.status === 'done';
  const c = a.course_id ? courseById.value.get(a.course_id) : null;
  const [leaving, setLeaving] = useState(false);
  const open = openRow.value === a.id;
  const lp = useLongPress(e => openMenu(e, assignmentMenu(a), true));
  const test = testFlag(r, t);
  const shown = done || leaving;
  const toggle = () => {
    if (done) { setDone(a, false); return; }
    setLeaving(true);
    navigator.vibrate?.(8);
    setTimeout(() => { capture(document.querySelector('.page')); setDone(a, true); setLeaving(false); }, 560);
  };
  return (
    <div class={'task' + (shown ? ' done' : '') + (open ? ' open' : '') + (r.missing || r.overdue ? ' missing' : '') + (done ? ' no-handle' : '')}
      data-id={a.id} style={{ '--c': courseColor(a.course_id), '--i': Math.min(i, 14) }}
      onContextMenu={e => openMenu(e, assignmentMenu(a))} {...lp}>
      <button class="check" role="checkbox" aria-checked={shown} aria-label={`${shown ? 'Mark not done' : 'Mark done'}: ${a.title}`} onClick={e => { e.stopPropagation(); toggle(); }}><Icon name="check" /></button>
      <button class="t-body" aria-expanded={open} onClick={() => (openRow.value = open ? null : a.id)}>
        <span class="t-title">{a.title}</span>
        <span class="t-meta">
          {c ? <span class="t-cls">{courseShort(c)}</span> : <span class="t-cls" style={{ color: 'var(--ink-2)' }}>Personal</span>}
          {r.moved && <span class="t-flag plan" title="You put this on this day. The deadline hasn't changed.">Moved here</span>}
          {r.due && <span class={'t-due' + (r.missing || r.overdue ? ' late' : '')}><span class="hide-sm">{r.missing ? '' : 'Due '}</span>{r.overdue && !r.missing ? 'Overdue, ' + dueShort(r, t) : dueShort(r, t)}</span>}
          {test && <span class={'t-flag' + (test.soon ? '' : ' soft')}>{test.text}</span>}
          {r.worth != null && r.worth >= 0.005 && !done && <span class="t-worth hide-sm">{pctText(r.worth)} of grade</span>}
          {a.link && <a class="t-link" href={a.link} target="_blank" rel="noopener" aria-label={`Open ${a.title} in Classroom`} onClick={e => e.stopPropagation()}><Icon name="external" /></a>}
        </span>
      </button>
      {!done ? <span class="t-side">
        <span class="prio" title={`${r.prio.label} priority: ${r.prio.why.join(', ')}`}><Bars level={r.prio.level} /><span>{r.prio.label}</span></span>
        <span class="t-time">{mins(r.minutes).replace(' min', 'm')}</span>
      </span> : <span />}
      {!done && <span class="handle" data-handle role="button" aria-label={`Drag ${a.title} to another day`} title="Drag to move"><i /><i /><i /></span>}
      <div class="t-more"><div>{open && <Details r={r} t={t} />}</div></div>
    </div>
  );
}

function Details({ r, t }: { r: Row; t: string }) {
  const a = r.a, nat = naturalDay(a, t), tom = addDays(t, 1);
  const need = needLine(r);
  const why = r.prio.why.length ? r.prio.why.join(', ') : 'nothing urgent';
  return (
    <div>
      <p class="t-why"><b>{r.prio.label} priority</b> because: {why}. About <b>{mins(r.minutes)}</b> of work{a.est_source !== 'student' ? ' (an estimate, set your own in Details)' : ''}.
        {need && <> {need}</>}
        {r.moved && r.due && <> You put this on {when(a.planned_on!, t)}; it's still due {when(r.due, t)}{a.due_at ? ' at ' + clock(a.due_at, tz.value) : ''}.</>}
      </p>
      <div class="t-acts">
        {a.status !== 'done' && r.day !== t && <button class="btn small" onClick={() => { capture(document.querySelector('.page')); planFor(a, t); }}>Do today</button>}
        {a.status !== 'done' && r.day !== tom && (!r.due || r.due >= tom) && <button class="btn small" onClick={() => { capture(document.querySelector('.page')); planFor(a, tom); }}>Do tomorrow</button>}
        {r.moved && <button class="btn small" onClick={() => { capture(document.querySelector('.page')); planFor(a, null); }}>Back to {when(nat ?? t, t)}</button>}
        <button class="btn small" onClick={() => (openAssignment.value = a.id)}>Details</button>
        {a.course_id && <button class="btn small ghost" onClick={() => go(`/grades/${a.course_id}`)}>Class grade</button>}
      </div>
    </div>
  );
}

/** "82% or better keeps your B+": what this assignment needs for the class's current letter. */
function needLine(r: Row): string {
  const a = r.a;
  if (!a.course_id || !a.max_points || a.status === 'done' || r.worth == null) return '';
  const g = courseGrades.value.get(a.course_id);
  const letter = g?.result.letter, row = g?.engine.scale.find(s => s.letter === letter);
  if (!g || !letter || !row) return '';
  const others = g.items.filter(i => i.id !== a.id);
  const n = scoreNeeded(g.engine, others, row.min, { categoryId: a.category_id, possible: a.max_points, title: a.title });
  if (n.status === 'already') return `Your ${letter} is safe whatever you get on this.`;
  if (n.status === 'impossible') return `Even a perfect score won't hold your ${letter} on its own.`;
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
