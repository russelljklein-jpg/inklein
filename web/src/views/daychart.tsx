/** The next two weeks as bars you can use: tap a day to see its work, then drag a piece of it onto another day. */
import { useRef, useState } from 'preact/hooks';
import { planFor } from '../data/actions';
import { courseColor, courseById, courseShort, dueDayOf, today } from '../lib/derive';
import { dayLabel, mins, weekdayShort } from '../lib/format';
import { haptic } from '../lib/haptics';
import type { Row } from '../lib/work';
import type { Load } from '@core/priority';
import { Icon } from '../ui/icons';
import { openMenu } from '../ui/kit';
import { addOpen, openAssignment } from './assignment';
import { dayMenu } from './helpnow';

export interface DayBar { d: string; list: Row[]; l: Load }
const SHOW = 4;

export function DayChart({ days }: { days: DayBar[] }) {
  const t = today.value;
  const busiest = days.reduce((a, b) => (b.l.minutes > a.l.minutes ? b : a));
  const [pick, setPick] = useState<string | null>(null), [all, setAll] = useState(false), [over, setOver] = useState<{ row: Row; day: string | null } | null>(null);
  const bars = useRef<HTMLDivElement>(null);
  const on = days.find(x => x.d === pick) ?? busiest;
  const maxM = Math.max(60, ...days.map(d => Math.max(d.l.minutes, d.l.budget)));
  const okFor = (r: Row, d: string) => d !== r.day && (!dueDayOf(r.a) || dueDayOf(r.a)! < t || d <= dueDayOf(r.a)!);
  const look = (d: string) => { setPick(d); setAll(false); };

  /** Drag a row by its handle: the bar under the pointer lights up, and dropping there plans it for that day. */
  const grab = (e: PointerEvent, r: Row) => {
    if (e.button > 0) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement, row = handle.closest<HTMLElement>('li')!, x0 = e.clientX, y0 = e.clientY;
    try { handle.setPointerCapture(e.pointerId); } catch { /* synthetic events have no live pointer */ }
    let day: string | null = null, moved = false;
    const at = (x: number, y: number) => {
      const box = bars.current!.getBoundingClientRect();
      if (y > box.bottom + 8 || y < box.top - 40) return null;
      const hit = [...bars.current!.children].find(b => { const q = b.getBoundingClientRect(); return x >= q.left - 2 && x <= q.right + 2; }) as HTMLElement | undefined;
      return hit?.dataset.day && okFor(r, hit.dataset.day) ? hit.dataset.day : null;
    };
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      if (!moved) { moved = true; haptic(); row.classList.add('lifted'); document.body.classList.add('dragging'); setOver({ row: r, day: null }); }
      row.style.transform = `translate(${ev.clientX - x0}px, ${ev.clientY - y0}px)`;
      const next = at(ev.clientX, ev.clientY);
      if (next !== day) { day = next; setOver({ row: r, day }); }
    };
    const up = (ev: PointerEvent) => {
      handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up);
      row.classList.remove('lifted'); row.style.transform = ''; document.body.classList.remove('dragging'); setOver(null);
      if (moved && day && ev.type === 'pointerup') { setPick(on.d); planFor(r.a, day, r.part?.k); }
    };
    handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
  };

  const list = all ? on.list : on.list.slice(0, SHOW);
  return (
    <div class="card pad ins-days">
      <div class="dc-top"><span class="label">Next two weeks</span><span class="small muted" aria-live="polite">{over ? (over.day ? `Move to ${dayLabel(over.day, t)}` : 'Drop it on a day') : ''}</span></div>
      <div class="dc-bars" ref={bars} role="group" aria-label="Work per day">
        {days.map((x, i) => (
          <button key={x.d} data-day={x.d} class={'dc-day' + (x.d === t ? ' today' : '') + (over ? (over.day === x.d ? ' drop' : okFor(over.row, x.d) ? '' : ' no') : '')} aria-pressed={x.d === on.d} title={`${dayLabel(x.d, t)}: ${x.l.minutes ? `${x.l.label}, ${mins(x.l.minutes)}` : 'free'}`} aria-label={`${dayLabel(x.d, t, { long: true })}: ${x.l.minutes ? `${x.l.label}, ${mins(x.l.minutes)}` : 'free'}`} onClick={() => look(x.d)}>
            <span class="dc-bar"><i data-l={x.l.minutes ? x.l.level : 0} style={{ height: `${Math.max(3, (x.l.minutes / maxM) * 100)}%`, animationDelay: `${i * 30}ms` }} /></span>
            <span class="dc-n">{weekdayShort(x.d)[0]}</span>
          </button>
        ))}
      </div>
      <div class="dc-head"><b>{dayLabel(on.d, t, { long: true })}</b><span class="small muted">{on.l.minutes ? `${on.l.label}, ${mins(on.l.minutes)}` : 'Free'}</span></div>
      {on.list.length ? (
        <ul class="hn-list dc-list">
          {list.map(r => (
            <li key={r.key} style={{ '--c': courseColor(r.a.course_id) }}>
              <span class="handle" onPointerDown={e => grab(e, r)} title="Drag onto another day" aria-hidden="true"><i /><i /><i /></span>
              <button class="hn-name" onClick={() => (openAssignment.value = r.a.id)}>{r.a.title}<small>{[r.a.course_id ? courseShort(courseById.value.get(r.a.course_id)) : 'Personal', r.part ? `part ${r.part.n} of ${r.part.of}` : '', mins(r.minutes), r.due ? (r.due < t ? 'overdue' : `due ${dayLabel(r.due, t)}`) : ''].filter(Boolean).join(', ')}</small></button>
              <button class="btn small" aria-label={`Move ${r.a.title}`} onClick={e => openMenu(e, dayMenu(r.a, on.d, r.part?.k))}>Move</button>
            </li>
          ))}
          {on.list.length > list.length && <li class="dc-more"><button class="link plain" onClick={() => setAll(true)}>Show {on.list.length - list.length} more</button></li>}
        </ul>
      ) : <button class="add-row" onClick={() => (addOpen.value = { planned_on: on.d })}><Icon name="plus" />Add a task for this day</button>}
    </div>
  );
}
