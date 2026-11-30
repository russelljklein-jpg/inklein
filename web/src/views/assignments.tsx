/** Assignments: a list grouped by deadline, and a Monday–Sunday week where work sits under its real due date. */
import { useState } from 'preact/hooks';
import { planFor } from '../data/actions';
import type { Assignment } from '../data/types';
import { courseColor, courseShort, dueDayOf, dueMsOf, isOverdue, liveAssignments, today, visibleCourses } from '../lib/derive';
import { addDays, dayLabel, monthDay, weekdayShort } from '../lib/format';
import { weekDays, weekStart } from '@core/dates';
import { Icon } from '../ui/icons';
import { Empty, Seg } from '../ui/kit';
import { route, setQuery } from '../ui/router';
import { addOpen, Card, openAssignment } from './assignment';
import { Tip } from './tips';

export function Assignments() {
  const q = route.value.query;
  const mode = (q.get('view') as 'list' | 'week') ?? 'list';
  const filter = q.get('class');
  const showDone = q.get('done') === '1';
  const list = liveAssignments.value.filter(a => !filter || a.course_id === filter || (filter === 'none' && !a.course_id));
  return (
    <div>
      <div class="page-head">
        <div class="grow"><h1>Assignments</h1></div>
        <Seg label="View" value={mode} onChange={v => setQuery({ view: v === 'list' ? null : v })} options={[['list', 'List'], ['week', 'Week']]} />
        <button class="btn primary" onClick={() => (addOpen.value = {})}><Icon name="plus" />Add</button>
      </div>
      <Tip id="assignments" title="Deadlines and plans are separate">
        Work stays under the day it's due. To plan when you'll do it, drag it to another day in Week view, or use its menu (right-click or ⋯). That never changes the deadline.
      </Tip>
      <div class="chips scroll" style={{ marginBottom: 18 }} role="group" aria-label="Filter by class">
        <button class="chip" aria-pressed={!filter} onClick={() => setQuery({ class: null })}>All classes</button>
        {visibleCourses.value.map(c => <button key={c.id} class="chip" aria-pressed={filter === c.id} onClick={() => setQuery({ class: filter === c.id ? null : c.id })} style={{ '--c': c.color }}><i />{courseShort(c)}</button>)}
        {mode === 'list' && <button class="chip" aria-pressed={showDone} onClick={() => setQuery({ done: showDone ? null : '1' })}>Show done</button>}
      </div>
      {mode === 'week' ? <WeekView list={list} /> : <ListView list={list} showDone={showDone} />}
    </div>
  );
}

function ListView({ list, showDone }: { list: Assignment[]; showDone: boolean }) {
  const t = today.value, wkEnd = addDays(weekStart(t), 6), nextEnd = addDays(wkEnd, 7);
  const open = list.filter(a => a.status !== 'done').sort((a, b) => (dueMsOf(a) ?? Infinity) - (dueMsOf(b) ?? Infinity));
  const groups: [string, Assignment[], string?][] = [
    ['Overdue', open.filter(isOverdue), 'bad'],
    ['Today', open.filter(a => !isOverdue(a) && dueDayOf(a) === t)],
    ['Tomorrow', open.filter(a => dueDayOf(a) === addDays(t, 1))],
    ['Later this week', open.filter(a => { const d = dueDayOf(a); return !!d && d > addDays(t, 1) && d <= wkEnd; })],
    ['Next week', open.filter(a => { const d = dueDayOf(a); return !!d && d > wkEnd && d <= nextEnd && d > addDays(t, 1); })],
    ['Later', open.filter(a => { const d = dueDayOf(a); return !!d && d > nextEnd; })],
    ['No due date', open.filter(a => !dueDayOf(a))],
  ];
  const done = showDone ? list.filter(a => a.status === 'done').sort((a, b) => (dueMsOf(b) ?? 0) - (dueMsOf(a) ?? 0)) : [];
  if (!open.length && !done.length) return <Empty title="Nothing to do here" action={<button class="btn" onClick={() => (addOpen.value = {})}><Icon name="plus" />Add assignment</button>}>New work from Google Classroom shows up here on its own.</Empty>;
  return (
    <div>
      {groups.filter(([, l]) => l.length).map(([name, l, tone]) => (
        <section class="group" key={name}>
          <div class={'group-head' + (tone ? ' ' + tone : '')}><h3>{name}</h3><span class="count">{l.length}</span></div>
          <div class="alist">{l.map(a => <Card key={a.id} a={a} />)}</div>
        </section>
      ))}
      {done.length > 0 && <section class="group"><div class="group-head"><h3>Done</h3><span class="count">{done.length}</span></div><div class="alist">{done.slice(0, 60).map(a => <Card key={a.id} a={a} compact />)}</div></section>}
    </div>
  );
}

/** Each day shows what's due that day. Work you planned for a day (due another day) appears below as a dashed reminder. */
export function WeekView({ list }: { list: Assignment[] }) {
  const q = route.value.query;
  const t = today.value;
  const start = weekStart(q.get('week') ?? t);
  const days = weekDays(start);
  const [over, setOver] = useState<string | null>(null);
  const onDrop = (day: string) => (e: DragEvent) => {
    e.preventDefault(); setOver(null);
    const id = e.dataTransfer?.getData('text/plain');
    const a = list.find(x => x.id === id);
    if (a && a.planned_on !== day) planFor(a, day);
  };
  const end = days[6];
  return (
    <div>
      <div class="row" style={{ marginBottom: 14 }}>
        <div class="week-nav">
          <button class="iconbtn" aria-label="Previous week" onClick={() => setQuery({ week: addDays(start, -7) })}><Icon name="back" /></button>
          <span class="label">{monthDay(start)} – {monthDay(end)}</span>
          <button class="iconbtn" aria-label="Next week" onClick={() => setQuery({ week: addDays(start, 7) })}><Icon name="chevron" /></button>
        </div>
        {start !== weekStart(t) && <button class="btn small ghost" onClick={() => setQuery({ week: null })}>This week</button>}
        <span class="grow" />
        <span class="xs faint">Drag work to a day to plan it. Deadlines stay put.</span>
      </div>
      <div class="weekgrid">
        {days.map(day => {
          const due = list.filter(a => dueDayOf(a) === day).sort((a, b) => (dueMsOf(a) ?? 0) - (dueMsOf(b) ?? 0));
          const planned = list.filter(a => a.planned_on === day && dueDayOf(a) !== day && a.status !== 'done');
          const doneN = due.filter(a => a.status === 'done').length;
          return (
            <div key={day} class={'wcol' + (day === t ? ' today' : '') + (over === day ? ' over' : '')}
              onDragOver={e => { e.preventDefault(); if (over !== day) setOver(day); }} onDragLeave={e => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setOver(null); }} onDrop={onDrop(day)}>
              <div class="wcol-head"><b>{weekdayShort(day)}</b><span>{monthDay(day)}</span>
                <span class="cnt">{due.length ? `${doneN}/${due.length} done` : ''}</span></div>
              <div class="alist">
                {due.map(a => <Card key={a.id} a={a} showClass draggable onDragStart={e => { e.dataTransfer!.setData('text/plain', a.id); (e.currentTarget as HTMLElement).classList.add('dragging'); }} />)}
              </div>
              {!due.length && <p class="xs faint" style={{ padding: '4px 4px 0' }}>Nothing due</p>}
              {planned.length > 0 && <>
                <div class="sub">Planned work</div>
                <div class="alist">
                  {planned.map(a => (
                    <button key={a.id} class="plan-chip" style={{ '--c': courseColor(a.course_id) }} draggable onClick={() => (openAssignment.value = a.id)}
                      onDragStart={e => e.dataTransfer!.setData('text/plain', a.id)}>
                      <span class="dot" /><span class="grow clip"><b>{a.title}</b></span><span class="xs faint">due {dayLabel(dueDayOf(a)!, t)}</span>
                    </button>
                  ))}
                </div>
              </>}
              <div class="drop-hint">Plan for {weekdayShort(day)}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
