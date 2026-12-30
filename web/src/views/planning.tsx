/**
 * Two different planning tools:
 *  - Spread out my work: changes which DAY you'll work on things, so no day is piled up. Shows in your list.
 *  - Find study times: puts TIME BLOCKS on your calendar in free time before deadlines. Approve each or all.
 */
import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { DEFAULT_PREFS, spreadWork, suggestSessions, type Move, type PlanPrefs, type Suggestion } from '@core/plan';
import { addSession, planFor, updatePrefs } from '../data/actions';
import { asOne } from '../data/undo';
import { assignments, events, now, profile, sessions, tz } from '../data/store';
import type { Assignment } from '../data/types';
import { courseColor, dueDayOf, dueMsOf, liveAssignments, today } from '../lib/derive';
import { addDays, clock, dayLabel, mins, weekdayShort } from '../lib/format';
import { LONG, minutesLeft, partsOf } from '../lib/parts';
import { naturalDay, workRows } from '../lib/work';
import { capture } from '../lib/motion';
import { daysFor, splitOpen } from './split';
import { Icon } from '../ui/icons';

export function planPrefs(): PlanPrefs {
  const p = profile.value?.prefs?.planning ?? {};
  return { ...DEFAULT_PREFS, tz: tz.value, windows: p.windows ?? DEFAULT_PREFS.windows, dailyBudget: DEFAULT_PREFS.dailyBudget, breakMin: p.breakMin ?? DEFAULT_PREFS.breakMin };
}

// ---------------------------------------------------------------------------
// Spread out my work
// ---------------------------------------------------------------------------
/** Moves being previewed, so the calendar can show them as ghosts. */
export const spreadPreview = signal<Move[]>([]);

function weekItems(days: string[]) {
  return liveAssignments.value.filter(a => dueDayOf(a) && dueDayOf(a)! >= addDays(days[0], -14) && dueDayOf(a)! <= addDays(days[days.length - 1], 7))
    .flatMap(a => { const parts = partsOf(a), it = { id: a.id, title: a.title, dueDay: dueDayOf(a)!, plannedOn: a.planned_on, sitsOn: naturalDay(a, today.value), minutes: minutesLeft(a), importance: a.importance ?? 'normal', done: a.status === 'done', studentPlanned: !!a.planned_on };
      // Split work counts part by part, and its parts stay on the days they were given.
      return parts ? parts.map((p, k) => ({ ...it, id: `${a.id}#${k}`, plannedOn: p.day, minutes: p.minutes, done: !!p.done_on, studentPlanned: true })) : [it]; });
}

/** "40m", "2.5h": short enough for seven days side by side. */
const short = (m: number) => !m ? '0' : m < 60 ? `${Math.round(m)}m` : `${Math.round(m / 6) / 10}h`;

export function Spread({ days }: { days: string[] }) {
  const t = today.value;
  const r = spreadWork(weekItems(days), days, t);
  useEffect(() => { spreadPreview.value = r.moves; return () => { spreadPreview.value = []; }; }, [JSON.stringify(r.moves.map(m => m.itemId + m.to))]);
  // Long work still in one piece, with more than one day left to do it: smaller pieces even out a week better than any move.
  const long = workRows.value.filter(x => !x.done && !x.part && !x.overdue && !x.missing && x.minutes >= LONG && x.day && days.includes(x.day) && daysFor(x.a).length > 1).sort((x, y) => y.minutes - x.minutes).slice(0, 3);
  const max = Math.max(60, ...r.before.map(d => d.minutes), ...r.after.map(d => d.minutes));
  const move = (m: Move) => { const a = liveAssignments.value.find(x => x.id === m.itemId); if (a) { capture(document.querySelector('.page')); return planFor(a, m.to); } };
  return (
    <div class="stack" style={{ gap: 14 }}>
      <div class="spread" style={{ '--n': r.before.length }} role="img" aria-label={`Work per day${r.moves.length ? ', now and after moving' : ''}: ${r.before.map((d, i) => `${weekdayShort(d.day)} ${mins(d.minutes) || 'none'}${r.after[i].minutes !== d.minutes ? ` to ${mins(r.after[i].minutes) || 'none'}` : ''}`).join(', ')}`}>
        {r.before.map((d, i) => {
          const after = r.after[i].minutes, changed = after !== d.minutes;
          return (
            <div key={d.day} class={'sp-day' + (d.day < t ? ' past' : '') + (d.day === t ? ' today' : '')} title={`${weekdayShort(d.day)}: ${mins(d.minutes) || 'nothing'} now${changed ? `, ${mins(after) || 'nothing'} after moving` : ''}`}>
              <div class="sp-bars">
                <i class="now" style={{ height: `${(d.minutes / max) * 100}%` }} />
                {r.moves.length > 0 && <i class="after" style={{ height: `${(after / max) * 100}%` }} />}
              </div>
              <b>{weekdayShort(d.day)}</b>
              <small>{short(d.minutes)}</small>
              {changed && <small class="sp-new">{short(after)}</small>}
            </div>
          );
        })}
      </div>
      {r.moves.length > 0 && <div class="sp-legend" aria-hidden="true"><span><i class="now" />Now</span><span><i class="after" />After moving</span></div>}
      {!r.moves.length ? <p class="small">Your work is already spread out about as evenly as the due dates allow.</p> : (
        <div class="stack" style={{ gap: 8 }}>
          {r.moves.map(m => {
            const a = assignments.value.find(x => x.id === m.itemId);
            return (
              <div key={m.itemId} class="move" style={{ '--c': courseColor(a?.course_id ?? null) }}>
                <b>{m.title}</b>
                <span>{weekdayShort(m.from)} → {weekdayShort(m.to)}, {mins(m.minutes)}{a && dueDayOf(a) ? `. Still due ${dayLabel(dueDayOf(a)!, t)}` : ''}</span>
                <div><button class="btn small" onClick={() => move(m)}>Move it</button></div>
              </div>
            );
          })}
          <button class="btn primary" onClick={() => asOne(() => Promise.all(r.moves.map(move)))}>Move all {r.moves.length}</button>
        </div>
      )}
      {long.length > 0 && <div class="stack" style={{ gap: 8 }}>
        <h3 class="sp-long">Or split up something long</h3>
        {long.map(x => (
          <div key={x.key} class="move split-it" style={{ '--c': courseColor(x.a.course_id) }}>
            <b>{x.a.title}</b>
            <span>{mins(x.minutes)} on {weekdayShort(x.day!)}{x.due ? `. Due ${dayLabel(x.due, t)}` : ''}</span>
            <div><button class="btn small" onClick={() => (splitOpen.value = x.a.id)}><Icon name="split" />Split it up</button></div>
          </div>
        ))}
      </div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Find study times
// ---------------------------------------------------------------------------
export const suggestions = signal<Suggestion[] | null>(null);
export const unplaced = signal<{ taskId: string; minutes: number; reason: string }[]>([]);

/** Everything with a time on the calendar, which study time has to fit around. */
const busyTimes = () => [...events.value.filter(e => e.starts_at && e.ends_at).map(e => ({ start: +new Date(e.starts_at!), end: +new Date(e.ends_at!) })),
  ...sessions.value.map(s => ({ start: +new Date(s.starts_at), end: +new Date(s.ends_at) }))];

/** Free times for one assignment before it's due, less the study time it already has. */
export function studyTimes(a: Assignment): Suggestion[] {
  const due = dueMsOf(a);
  if (due == null || due <= now.value) return [];
  const has = sessions.value.filter(s => s.assignment_id === a.id && +new Date(s.ends_at) > now.value).reduce((m, s) => m + (+new Date(s.ends_at) - +new Date(s.starts_at)) / 6e4, 0);
  const minutes = Math.max(0, minutesLeft(a) - has);
  return suggestSessions([{ id: a.id, title: a.title, dueMs: due, minutes, importance: a.importance ?? 'normal', kind: a.kind }], busyTimes(), planPrefs(), now.value).sessions.sort((x, y) => x.start - y.start);
}

export function runSuggest() {
  const live = liveAssignments.value;
  const open = live.filter(a => a.status !== 'done' && dueMsOf(a) != null && dueMsOf(a)! > now.value && dueMsOf(a)! < now.value + 14 * 864e5);
  const scheduled = new Map<string, number>();
  for (const s of sessions.value) if (s.assignment_id && +new Date(s.ends_at) > now.value) scheduled.set(s.assignment_id, (scheduled.get(s.assignment_id) ?? 0) + (+new Date(s.ends_at) - +new Date(s.starts_at)) / 6e4);
  const tasks = open.map(a => ({ id: a.id, title: a.title, dueMs: dueMsOf(a)!, minutes: Math.max(0, minutesLeft(a) - (scheduled.get(a.id) ?? 0)), importance: a.importance ?? 'normal', kind: a.kind }));
  const r = suggestSessions(tasks, busyTimes(), planPrefs(), now.value);
  suggestions.value = r.sessions; unplaced.value = r.unplaced;
}

export async function acceptSuggestion(s: Suggestion) {
  suggestions.value = suggestions.value?.filter(y => y !== s) ?? null;
  await addSession({ assignment_id: s.taskId, starts_at: new Date(s.start).toISOString(), ends_at: new Date(s.end).toISOString(), source: 'suggested' });
}
export const skipSuggestion = (s: Suggestion) => { suggestions.value = suggestions.value?.filter(y => y !== s) ?? null; };

const BREAKS = [0, 10, 15, 30];

export function FindTimes() {
  const sugs = suggestions.value, t = today.value, z = tz.value;
  const brk = profile.value?.prefs?.planning?.breakMin ?? DEFAULT_PREFS.breakMin;
  const setBreak = (b: number) => { updatePrefs({ planning: { ...(profile.value?.prefs?.planning ?? {}), breakMin: b } }); if (sugs) setTimeout(runSuggest, 0); };
  return (
    <div class="stack" style={{ gap: 12 }}>
      <div class="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <span class="small muted">Break between things</span>
        <div class="seg">{BREAKS.map(b => <button key={b} aria-pressed={brk === b} onClick={() => setBreak(b)}>{b ? `${b} min` : 'None'}</button>)}</div>
      </div>
      {sugs == null ? <button class="btn primary" onClick={runSuggest}><Icon name="clock" />Find times</button> : <>
        {!sugs.length ? <p class="small">No free time left to suggest before these deadlines.</p> : (
          <div class="sugs">
            {sugs.map(s => {
              const a = assignments.value.find(x => x.id === s.taskId);
              const d = new Date(s.start).toLocaleDateString('en-CA', { timeZone: z });
              return (
                <div key={s.start + s.taskId} class="sug" style={{ '--c': courseColor(a?.course_id ?? null) }}>
                  <span class="grow"><b>{a?.title}</b><small>{dayLabel(d, t)} {clock(s.start, z)}–{clock(s.end, z)}</small></span>
                  <button class="btn small" onClick={() => skipSuggestion(s)} aria-label={`Skip ${a?.title}`}>Skip</button>
                  <button class="btn small primary" onClick={() => acceptSuggestion(s)}>Add</button>
                </div>
              );
            })}
          </div>
        )}
        {unplaced.value.map(u => <p key={u.taskId} class="xs" style={{ color: 'var(--warn)' }}>{assignments.value.find(a => a.id === u.taskId)?.title}: {u.reason}</p>)}
        <div class="row">{sugs.length > 1 && <button class="btn primary small" onClick={() => asOne(async () => { for (const s of [...sugs]) await acceptSuggestion(s); })}>Add all {sugs.length}</button>}
          <button class="btn small ghost" onClick={() => { suggestions.value = null; unplaced.value = []; }}>Clear</button></div>
      </>}
    </div>
  );
}
