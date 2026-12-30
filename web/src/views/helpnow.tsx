/** What would help most, as things to do: each one opens to a score to try, study times to add, or its missing work to deal with. */
import { useState } from 'preact/hooks';
import { addSession, planFor, removeSession, setDone, setManyDone } from '../data/actions';
import { now, sessions, tz } from '../data/store';
import type { Assignment } from '../data/types';
import { courseGrades, dueDayOf, itemsInPeriod, outOfFor, simulateGrade, today } from '../lib/derive';
import { addDays, clock, dayLabel, localDate, mins, pct } from '../lib/format';
import { dayLoad, workRows } from '../lib/work';
import { LONG, minutesLeft } from '../lib/parts';
import { splitOpen } from './split';
import { Icon } from '../ui/icons';
import { openMenu, type MenuItem } from '../ui/kit';
import { href } from '../ui/router';
import { openAssignment } from './assignment';
import { studyTimes } from './planning';

const num = (n: number) => String(Math.round(n * 100) / 100);

/** The days a task could be worked on, up to its deadline, each with how full it already is. Picking one plans it there. */
export function dayMenu(a: Assignment, from?: string, part?: number): MenuItem[] {
  const t = today.value, due = dueDayOf(a), last = due && due > t ? due : addDays(t, 6);
  const open = workRows.value.filter(r => !r.done);
  const out: MenuItem[] = [{ heading: true, label: 'Work on it' }];
  for (let d = t; d <= last && out.length < 11; d = addDays(d, 1)) {
    if (d === from) continue;
    const l = dayLoad(open.filter(r => r.day === d && (r.a.id !== a.id || (part != null && r.part?.k !== part))), d);
    out.push({ label: `${dayLabel(d, t)} (${l.minutes ? `${l.label.toLowerCase()}, ${mins(l.minutes)}` : 'free'})`, icon: 'calendar', on: !a.work_parts && a.planned_on === d, run: () => planFor(a, d, part) });
  }
  if (!a.work_parts && minutesLeft(a) >= LONG) out.push({ sep: true, label: '' }, { label: 'Split it up…', icon: 'split', run: () => (splitOpen.value = a.id) });
  return out;
}

/** Slide a score onto one upcoming assignment and watch the class's grade. Nothing is saved. */
function TryScore({ a }: { a: Assignment }) {
  const g = a.course_id ? courseGrades.value.get(a.course_id) : null;
  const [score, setScore] = useState<number | null>(null);
  const it = g?.items.find(i => i.id === a.id);
  if (!g || !it || it.state !== 'ungraded' || g.skills || g.engine.method === 'manual') return null;
  // Without a category, a class weighted by category has nowhere to put the score.
  if (g.engine.method === 'weighted' && !it.categoryId) return null;
  const known = (it.possible ?? 0) > 0, max = known ? it.possible! : outOfFor(a.course_id) ?? 100;
  const placed = g.tree ? g.tree.res.placements.get(it.id)?.key ?? g.tree.focus : null;
  const key = placed && itemsInPeriod(g, placed, true).some(i => i.id === it.id) ? placed : g.tree?.focus ?? null;
  const sim = score == null ? null : simulateGrade(g, g.items.map(i => (i.id === it.id ? { ...i, possible: max, state: 'graded' as const, earned: score, hypothetical: true } : i)), [it.id], key).main;
  const diff = sim?.percent != null && sim.before.percent != null ? sim.percent - sim.before.percent : null;
  return (
    <div class="hn-try">
      <div class="hn-line"><span class="label">Try a score</span>
        <span class="hn-out" aria-live="polite">{sim ? <>{num(score!)} / {num(max)} makes it <b>{sim.letter ?? ''} {pct(sim.percent)}</b>
          {diff != null && Math.abs(diff) >= 0.05 && <span class={'trend ' + (diff > 0 ? 'up' : 'down')}> {diff > 0 ? '▲' : '▼'} {Math.abs(diff).toFixed(1)}</span>}</> : 'Slide to see your grade'}</span></div>
      <input type="range" class={'range' + (score == null ? ' unset' : '')} min={0} max={max} step={max > 20 ? 1 : 0.5} value={score ?? max * 0.9} aria-label={`Try a score on ${a.title}`}
        onInput={e => setScore(Number((e.target as HTMLInputElement).value))} />
      {!known && <small class="faint">Its points aren't posted yet, so this counts it out of {num(max)}.</small>}
    </div>
  );
}

/** Free times before it's due. Tap one to put it on the calendar; tap it again to take it off. */
function StudyTimes({ a }: { a: Assignment }) {
  const z = tz.value, t = today.value;
  const mine = sessions.value.filter(s => s.assignment_id === a.id && +new Date(s.ends_at) > now.value).sort((x, y) => x.starts_at.localeCompare(y.starts_at));
  const free = studyTimes(a).slice(0, Math.max(0, 3 - mine.length));
  const at = (ms: number) => `${dayLabel(localDate(ms, z), t)} ${clock(ms, z)}`;
  const long = (from: number, to: number) => mins((to - from) / 6e4);
  return (
    <div class="hn-times">
      <span class="label">{mine.length ? 'On your calendar' : 'Add study time'}</span>
      <div class="hn-chips">
        {mine.map(s => <button key={s.id} class="chip" aria-pressed={true} title="Take it off your calendar" onClick={() => removeSession(s.id)}><Icon name="check" />{at(+new Date(s.starts_at))}<small>{long(+new Date(s.starts_at), +new Date(s.ends_at))}</small></button>)}
        {free.map(s => <button key={s.start} class="chip" title="Put it on your calendar" onClick={() => addSession({ assignment_id: a.id, starts_at: new Date(s.start).toISOString(), ends_at: new Date(s.end).toISOString(), source: 'suggested' })}><Icon name="plus" />{at(s.start)}<small>{long(s.start, s.end)}</small></button>)}
        {!mine.length && !free.length && <span class="small muted">No free study time left before it's due.</span>}
      </div>
    </div>
  );
}

export function UpcomingHelp({ a }: { a: Assignment }) {
  return (
    <div class="hn">
      <TryScore a={a} />
      <StudyTimes a={a} />
      <div class="hn-acts">
        <button class="btn small" onClick={e => openMenu(e, dayMenu(a))}><Icon name="calendar" />Pick a day</button>
        <button class="btn small" onClick={() => (openAssignment.value = a.id)}>Open it</button>
      </div>
    </div>
  );
}

/** A class's missing work, right here: check it off, or pick the day you'll do it. */
export function MissingHelp({ list, courseId }: { list: Assignment[]; courseId: string }) {
  const [all, setAll] = useState(false), t = today.value, shown = all ? list : list.slice(0, 4);
  return (
    <div class="hn">
      <ul class="hn-list">
        {shown.map(a => (
          <li key={a.id}>
            <button class="check" role="checkbox" aria-checked={false} aria-label={`Mark done: ${a.title}`} onClick={() => setDone(a, true)}><Icon name="check" /></button>
            <button class="hn-name" onClick={() => (openAssignment.value = a.id)}>{a.title}</button>
            <button class="btn small" onClick={e => openMenu(e, dayMenu(a))}>{a.planned_on && a.planned_on >= t ? dayLabel(a.planned_on, t) : 'Pick a day'}</button>
          </li>
        ))}
      </ul>
      <div class="hn-acts">
        {list.length > shown.length && <button class="btn small" onClick={() => setAll(true)}>Show {list.length - shown.length} more</button>}
        {list.length > 1 && <button class="btn small" onClick={() => setManyDone(list)}><Icon name="check" />Mark all as done</button>}
        <a class="btn small" href={href(`/grades/${courseId}`)}>See the class</a>
      </div>
    </div>
  );
}
