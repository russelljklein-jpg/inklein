/** Balance my week: each day's load against your limit, and specific moves you can take one at a time. */
import { useState } from 'preact/hooks';
import { balanceWeek, DEFAULT_PREFS, type PlanPrefs } from '@core/plan';
import { load } from '@core/priority';
import { planFor } from '../data/actions';
import { profile, tz } from '../data/store';
import { dueDayOf, liveAssignments, today } from '../lib/derive';
import { addDays, mins, weekdayShort } from '../lib/format';
import { capture } from '../lib/motion';
import { Icon } from '../ui/icons';

export function planPrefs(): PlanPrefs {
  const p = profile.value?.prefs?.planning ?? {};
  return { ...DEFAULT_PREFS, tz: tz.value, windows: p.windows ?? DEFAULT_PREFS.windows, dailyBudget: p.dailyBudget ?? DEFAULT_PREFS.dailyBudget };
}

export function Balance({ days }: { days: string[] }) {
  const [open, setOpen] = useState(false);
  const t = today.value, prefs = planPrefs();
  const live = liveAssignments.value.filter(a => dueDayOf(a) && dueDayOf(a)! >= addDays(days[0], -14) && dueDayOf(a)! <= addDays(days[days.length - 1], 7));
  const items = live.map(a => ({ id: a.id, title: a.title, dueDay: dueDayOf(a)!, plannedOn: a.planned_on, minutes: a.est_minutes ?? 30, importance: a.importance ?? 'normal', done: a.status === 'done', studentPlanned: !!a.planned_on }));
  const r = balanceWeek(items, days, t, prefs);
  const heavy = r.load.filter(l => l.level === 'heavy' && l.day >= t);
  const max = Math.max(...r.load.map(l => Math.max(l.minutes, l.budget)), 60);
  const move = (id: string, to: string) => { const a = liveAssignments.value.find(x => x.id === id); if (a) { capture(document.querySelector('.page')); planFor(a, to); } };
  return (
    <div class="stack" style={{ gap: 14 }}>
      <div class="loadbars">
        {r.load.map((l, i) => {
          const L = load(l.minutes, l.budget);
          return (
            <div key={l.day} class="loadbar" title={`${mins(l.minutes)} of work, your limit is ${mins(l.budget)}`}>
              <span style={l.day === t ? { fontWeight: 800 } : { color: 'var(--ink-2)' }}>{weekdayShort(l.day)}</span>
              <span class="track"><i class={L.level === 4 ? 'heavy' : L.level === 3 ? 'busy' : ''} style={{ width: `${(l.minutes / max) * 100}%` }} />
                {open && r.after[i].minutes !== l.minutes && <i class="after" style={{ width: `${(r.after[i].minutes / max) * 100}%` }} />}
                <span class="limit" style={{ left: `${(l.budget / max) * 100}%` }} /></span>
              <span class="xs num muted" style={{ textAlign: 'right' }}>{l.minutes ? mins(l.minutes) : 'Free'}</span>
            </div>
          );
        })}
      </div>
      <p class="xs faint">Work counts on the day it sits on in your list. The tick is your daily limit (Settings, Planning).</p>
      {!heavy.length ? <p class="small">No day is over your limit. Nice and even.</p> : !open ? (
        <button class="btn primary" onClick={() => setOpen(true)}><Icon name="scale" />{heavy.length} heavy day{heavy.length > 1 ? 's' : ''}: show what to move</button>
      ) : !r.moves.length ? <p class="small">Every lighter day is after the deadlines, so there's nothing safe to move. Starting earlier next week will help.</p> : (
        <div class="stack" style={{ gap: 8 }}>
          {r.moves.map(m => (
            <div key={m.itemId} class="move">
              <b>{m.title}</b>
              <span>Work on it {weekdayShort(m.to)} instead of {weekdayShort(m.from)} ({mins(m.minutes)})</span>
              <span class="xs muted">{m.reason}</span>
              <div><button class="btn small" onClick={() => move(m.itemId, m.to)}>Move it</button></div>
            </div>
          ))}
          <div class="row"><button class="btn primary small" onClick={() => r.moves.forEach(m => move(m.itemId, m.to))}>Move all</button><button class="btn ghost small" onClick={() => setOpen(false)}>Not now</button></div>
          <p class="xs faint">Only your plan changes. Deadlines stay where they are.</p>
        </div>
      )}
    </div>
  );
}
