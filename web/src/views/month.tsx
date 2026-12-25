/** The month and the two-week view: every day's deadlines, plans and events, as many as fit. A day opens in the day view. */
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { addDays, weekStart } from '@core/dates';
import { dayLabelOf } from '@core/schooldays';
import { setDone } from '../data/actions';
import { events, tz } from '../data/store';
import type { CalEvent, Session } from '../data/types';
import { courseColor, dueDayOf, dueMsOf, liveAssignments, today } from '../lib/derive';
import { clock, dayLabel, weekdayShort } from '../lib/format';
import { Icon } from '../ui/icons';
import { openAssignment } from './assignment';
import type { Block } from './calendar';
import { schoolDays } from './repeat';

/** Whole weeks, Monday first, covering the month `day` is in. */
export function monthDays(day: string): string[] {
  const first = day.slice(0, 8) + '01', next = addDays(first, 31).slice(0, 8) + '01', out: string[] = [];
  for (let d = weekStart(first); d < next || out.length % 7; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The same day in another month, or that month's last day if it's shorter. */
export function addMonths(day: string, n: number): string {
  const m = +day.slice(0, 4) * 12 + +day.slice(5, 7) - 1 + n, ym = `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}-`;
  const last = addDays(addDays(ym + '01', 31).slice(0, 8) + '01', -1);
  return ym + day.slice(8) > last ? last : ym + day.slice(8);
}

const LINE = 24;

export function MonthGrid({ days, month, wide, blocks, onDay, onEdit, onGoogle }: {
  days: string[]; /** Null for the two weeks, where a phone lists the days instead. */ month: string | null; wide: boolean; blocks: (day: string) => Block[];
  onDay: (day: string) => void; onEdit: (s: Session) => void; onGoogle: (e: MouseEvent, ev: CalEvent) => void;
}) {
  const t = today.value, z = tz.value, cycle = schoolDays.value?.days ?? {}, live = liveAssignments.value;
  const box = useRef<HTMLDivElement>(null);
  const weeks = days.length / 7, list = !wide && !month;
  // How many lines a day has room for, under its number.
  const [fit, setFit] = useState(3);
  useLayoutEffect(() => {
    const el = box.current; if (!el || !wide) return;
    const see = () => setFit(Math.max(1, Math.floor((el.clientHeight / weeks - 40) / LINE)));
    see();
    const o = new ResizeObserver(see); o.observe(el); return () => o.disconnect();
  }, [weeks, wide]);

  return (
    <div class={'mon' + (list ? ' list' : '')} ref={box} style={{ '--weeks': weeks }}>
      {days.map(d => {
        const due = live.filter(a => dueDayOf(a) === d).sort((a, b) => +(a.status === 'done') - +(b.status === 'done') || (dueMsOf(a) ?? 0) - (dueMsOf(b) ?? 0));
        const left = due.filter(a => a.status !== 'done'), done = due.filter(a => a.status === 'done');
        const allDay = events.value.filter(e => e.all_day && e.starts_on && e.starts_on <= d && (e.ends_on ?? e.starts_on) > d && !(cycle[d] && dayLabelOf(e.title)?.extra === false));
        const timed = blocks(d).filter(b => b.kind !== 'suggest').sort((a, b) => a.start - b.start);
        const task = (a: (typeof due)[number]) => (
          <span key={a.id} class={'mon-it due' + (a.status === 'done' ? ' done' : '')} style={{ '--c': courseColor(a.course_id) }}>
            <button class="mini-check" role="checkbox" aria-checked={a.status === 'done'} aria-label={`${a.status === 'done' ? 'Not done' : 'Done'}: ${a.title}`} onClick={() => setDone(a, a.status !== 'done')}><Icon name="check" /></button>
            <button class="mon-t" title={a.title} onClick={() => (openAssignment.value = a.id)}>{a.title}</button></span>);
        const items = [
          ...left.map(task),
          ...allDay.map(e => <button key={e.event_id} class="mon-it all" title={e.title ?? ''} onClick={ev => onGoogle(ev, e)}><span class="mon-t">{e.title}</span></button>),
          ...timed.map(b => <button key={b.id} class={'mon-it ' + (b.kind === 'session' ? 'study' : 'ev-l')} style={{ '--c': b.color }} title={`${b.title}, ${clock(b.start, z)}`}
            onClick={e => (b.kind === 'google' ? onGoogle(e, b.ref as CalEvent) : onEdit(b.ref as Session))}><small>{clock(b.start, z)}</small><span class="mon-t">{b.title}</span></button>),
          ...done.map(task)];
        const room = list ? items.length : items.length > fit ? fit - 1 : fit;
        const n = left.length + allDay.length + timed.length;
        return (
          <div key={d} class={'mon-d' + (d === t ? ' today' : '') + (month && d.slice(0, 7) !== month ? ' other' : '')}
            onClick={e => { if (!(e.target as HTMLElement).closest('button')) onDay(d); }}>
            <button class="mon-n" aria-label={`${dayLabel(d, t, { long: true })}${n ? `, ${n} ${n === 1 ? 'thing' : 'things'}` : ''}`} onClick={() => onDay(d)}>{list && <span>{weekdayShort(d)}</span>}<b>{+d.slice(8)}</b>{cycle[d] && <small>{wide || list ? `Day ${cycle[d]}` : `D${cycle[d]}`}</small>}</button>
            {wide || list ? <>{items.slice(0, room)}{items.length > room && <button class="mon-more" onClick={() => onDay(d)}>{items.length - room} more</button>}</>
              : n > 0 && <span class="mon-dots" aria-hidden="true">{[...left.map(a => courseColor(a.course_id)), ...timed.map(b => b.color ?? 'var(--ink-3)'), ...allDay.map(() => 'var(--ink-3)')].slice(0, 4).map((c, i) => <i key={i} style={{ '--c': c }} />)}</span>}
          </div>);
      })}
    </div>
  );
}
