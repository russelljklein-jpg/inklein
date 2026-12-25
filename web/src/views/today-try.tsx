/** Prototypes of a calmer Today that uses a wide window: ?today=1|2|3 in the mock build only. */
import { useState } from 'preact/hooks';
import { setDone } from '../data/actions';
import { now, tz } from '../data/store';
import { courseById, courseColor, courseShort, today, visibleCourses } from '../lib/derive';
import { addDays, mins, monthDay, weekdayLong, weekdayShort } from '../lib/format';
import { buildPlan, dayLoad, rows, type Row } from '../lib/work';
import { Hero, Meter } from '../ui/bits';
import { Icon } from '../ui/icons';
import { openMenu } from '../ui/kit';
import { addOpen, openAssignment } from './assignment';
import { startSelect } from './folders';
import { dayName, filters, Items, ListBlock, passes, setFilters, SyncLine } from './today';

export const TRY = import.meta.env.VITE_MOCK === '1' ? new URLSearchParams(location.search).get('today') : null;

/** Every filter in one menu, so the page opens with one button instead of six. */
function FilterBtn() {
  const f = filters.value, on = (k: string) => f.includes(k), flip = (k: string) => setFilters(on(k) ? f.filter(x => x !== k) : [...f, k]);
  return <button class="ty-filter" aria-pressed={f.length > 0} onClick={(e: MouseEvent) => openMenu(e, [
    { label: 'Tests', on: on('tests'), run: () => flip('tests') }, { label: 'Missing', on: on('missing'), run: () => flip('missing') }, { label: 'Added by me', on: on('mine'), run: () => flip('mine') },
    { sep: true, label: '' }, ...visibleCourses.value.map(c => ({ label: courseShort(c), on: on('c:' + c.id), run: () => flip('c:' + c.id) })),
    { sep: true, label: '' }, { label: 'Select several', icon: 'check', run: () => startSelect() },
  ], true)}><Icon name="list" />{f.length ? `Filter (${f.length})` : 'Filter'}</button>;
}

function Mini({ r }: { r: Row }) {
  const done = r.a.status === 'done', c = r.a.course_id ? courseById.value.get(r.a.course_id) : null;
  return (
    <div class={'mini' + (done ? ' done' : '')} style={{ '--c': courseColor(r.a.course_id) }}>
      <button class="check" role="checkbox" aria-checked={done} aria-label={`Mark done: ${r.a.title}`} onClick={() => setDone(r.a, !done)}><Icon name="check" /></button>
      <button class="mini-b" onClick={() => (openAssignment.value = r.a.id)}><b>{r.a.title}</b><small>{c ? courseShort(c) : 'Personal'}{(r.a.kind === 'test' || r.a.kind === 'quiz') && <em>{r.a.kind === 'test' ? 'Test' : 'Quiz'}</em>}</small></button>
    </div>
  );
}
const AddTile = ({ d, t }: { d: string; t: string }) => <button class="ty-add" onClick={() => (addOpen.value = { planned_on: d })}><Icon name="plus" />Add a task for {d === t ? 'today' : dayName(d, t)}</button>;

export function TryToday() {
  const t = today.value, plan = buildPlan(rows.value.filter(r => r.a.status === 'done' || passes(r)), t);
  const [day, setDay] = useState(t), [open, setOpen] = useState<string | null>(null);
  const on = (d: string) => plan.byDay.get(d) ?? [];
  const left = plan.today.length, total = left + plan.doneToday.length;
  const miss = rows.value.filter(r => r.a.status !== 'done' && (r.missing || r.overdue)).length;
  const week = Array.from({ length: 7 }, (_, i) => addDays(t, i));
  const rest = [...plan.byDay].filter(([d]) => d > week[6]).flatMap(([, l]) => l).length + plan.later.length + plan.noDate.length;
  const late = <>{plan.later.length > 0 && <ListBlock k="later" title="Later" list={plan.later} t={t} />}</>;
  const progress = total > 0 && <span class="ty-prog"><i style={{ width: `${(plan.doneToday.length / total) * 100}%` }} /></span>;
  const hero = (
    <Hero page="today" title={weekdayLong(t)} sub={new Date(now.value).toLocaleDateString('en-US', { timeZone: tz.value, month: 'long', day: 'numeric' })}>
      <p class="summary">{left ? `${left} to do today` : 'Nothing left for today'}{miss > 0 && <>, <span class="bad">{miss} missing</span></>}.</p><SyncLine />
    </Hero>
  );
  if (TRY === '1') return (
    <div class="ty ty1">{hero}
      <div class="ty-strip" role="tablist">
        {week.map(d => { const l = on(d), load = dayLoad(l, d); return (
          <button key={d} role="tab" aria-selected={d === day} onClick={() => setDay(d)}><b>{d === t ? 'Today' : weekdayLong(d)}</b><small>{l.length ? `${l.length} to do` : 'Free'}</small><Meter level={load.level} large /></button>); })}
        <button role="tab" aria-selected={day === 'rest'} onClick={() => setDay('rest')}><b>After that</b><small>{rest} to do</small></button>
      </div>
      <div class="page">
        <div class="ty-head"><h2>{day === 'rest' ? 'After that' : dayName(day, t)}</h2>{day !== 'rest' && <span>{on(day).length ? `About ${mins(dayLoad(on(day), day).minutes)}` : 'Nothing planned'}</span>}<FilterBtn /></div>
        {day === t && progress}
        {day === 'rest' ? <div class="day-body ty-grid"><Items list={[...[...plan.byDay].filter(([d]) => d > week[6]).sort().flatMap(([, l]) => l), ...plan.later, ...plan.noDate]} t={t} /></div>
          : <div class="day-body ty-grid"><Items list={on(day)} t={t} /><AddTile d={day} t={t} /></div>}
      </div>
    </div>
  );
  if (TRY === '2') return (
    <div class="ty ty2">{hero}
      <div class="page"><div class="ty-cols">
        <section class="ty-now"><div class="ty-head"><h2>Today</h2><span>{total ? `${plan.doneToday.length} of ${total} done` : ''}</span><FilterBtn /></div>{progress}
          <div class="day-body"><Items list={plan.today} t={t} /></div><AddTile d={t} t={t} /></section>
        <section class="ty-next"><div class="ty-head"><h2>Coming up</h2></div>
          {week.slice(1).map(d => { const l = on(d), load = dayLoad(l, d), isOpen = open === d; return (
            <div key={d} class={'ty-line' + (l.length ? '' : ' free') + (isOpen ? ' open' : '')}>
              <button onClick={() => l.length && setOpen(isOpen ? null : d)} aria-expanded={isOpen}><b>{dayName(d, t)}</b><span class="what">{l.length ? l.slice(0, 2).map(r => r.a.title).join(', ') + (l.length > 2 ? `, ${l.length - 2} more` : '') : 'Free'}</span><Meter level={load.level} />{l.length > 0 && <Icon name="down" class="chev" />}</button>
              {isOpen && <div class="day-body"><Items list={l} t={t} /></div>}
            </div>); })}
          <div class="ty-line"><button onClick={() => setOpen(open === 'rest' ? null : 'rest')}><b>After that</b><span class="what">{rest} to do</span><span /><Icon name="down" class="chev" /></button>{open === 'rest' && late}</div>
        </section>
      </div></div>
    </div>
  );
  return (
    <div class="ty ty3">{hero}
      <div class="ty-plan">
        <section class="now"><div class="ty-head"><h2>Today</h2><span>{total ? `${plan.doneToday.length} of ${total} done` : ''}</span><FilterBtn /></div>{progress}
          <div class="day-body"><Items list={plan.today} t={t} /></div><AddTile d={t} t={t} /></section>
        {week.slice(1, 6).map(d => <section key={d}><div class="ty-head"><h2>{weekdayShort(d)}</h2><span>{monthDay(d)}</span></div>
          {on(d).slice(0, 5).map(r => <Mini key={r.a.id} r={r} />)}{on(d).length > 5 && <small class="faint">{on(d).length - 5} more</small>}{!on(d).length && <p class="small faint">Free</p>}</section>)}
      </div>
    </div>
  );
}
