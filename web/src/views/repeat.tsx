/**
 * Repeating events: every week, or on the school's rotating schedule (Day 1 to Day 7). Each occurrence is its own
 * row sharing a recurrence_id, so the day grid, dragging and Google sync work on plain events.
 */
import { computed } from '@preact/signals';
import { useState } from 'preact/hooks';
import { addDays, zonedTime } from '@core/dates';
import { countSchoolDays, datesOnDays, datesOnWeekdays, movedDates, repeatable, schoolDaysFrom, schoolYearEnd, type SchoolDays, type TypedSchoolDays } from '@core/schooldays';
import { fail, sendInvites, updatePrefs } from '../data/actions';
import { backend, events, profile, sessions, tz } from '../data/store';
import { remember as rememberUndo } from '../data/undo';
import type { RecurrenceRule, Session } from '../data/types';
import { today } from '../lib/derive';
import { dayLabel, localDate } from '../lib/format';
import { Icon } from '../ui/icons';

const fromCalendar = computed(() => schoolDaysFrom(events.value));
/** The school's rotating schedule: the calendar's own labels, or the one the student typed in. */
export const schoolDays = computed<SchoolDays | null>(() => {
  const typed = profile.value?.prefs?.schoolDays?.typed;
  return fromCalendar.value ?? (typed ? countSchoolDays(typed, addDays(today.value, -60), schoolYearEnd(today.value)) : null);
});

// ---------------------------------------------------------------------------
// Making and changing a series
// ---------------------------------------------------------------------------

type Base = Partial<Session>;

/** The dates a rule lands on. With no end date, a weekly one runs two years. */
export function ruleDates(rule: RecurrenceRule): string[] {
  if (rule.cycle_days?.length) return schoolDays.value ? datesOnDays(repeatable(schoolDays.value), rule.cycle_days, rule.start_date, rule.end_date, { n: rule.interval_cycles ?? 1, from: rule.start_date }) : [];
  return datesOnWeekdays(rule.weekdays, rule.interval_weeks, rule.start_date, rule.end_date ?? addDays(today.value, 730));
}

const rowsOn = (dates: string[], base: Base, rule: RecurrenceRule, id: string, startMin: number, lenMin: number): Base[] => dates.map(d => {
  const st = +zonedTime(d, startMin, tz.value);
  return { ...base, starts_at: new Date(st).toISOString(), ends_at: new Date(st + lenMin * 6e4).toISOString(), recurrence_id: id, recurrence_rule: rule };
});

/** Remember which day is which, so a later change at school can be told apart from the student's own changes. */
const remember = (map: Record<string, number>) => updatePrefs({ schoolDays: { ...(profile.value?.prefs?.schoolDays ?? {}), placed: Object.fromEntries(Object.entries(map).filter(([d]) => d >= today.value)) } });

/** `replace` puts these in place of the whole series with that id, which guests see as a change and not a new invitation. */
export async function addSeries(base: Base, rule: RecurrenceRule, startMin: number, lenMin: number, replace?: string): Promise<boolean> {
  const full = { ...rule, tz: tz.value, ...(rule.cycle_days?.length ? { start_min: startMin, len_min: lenMin } : {}) };
  const old = replace ? sessions.value.filter(s => s.recurrence_id === replace) : [];
  try {
    const made = await backend.insertMany<Session>('study_sessions', rowsOn(ruleDates(full), base, full, replace ?? crypto.randomUUID(), startMin, lenMin));
    sessions.value = [...sessions.value, ...made];
    if (old.length) {
      const ids = old.map(s => s.id);
      await backend.removeMany('study_sessions', ids);
      sessions.value = sessions.value.filter(s => !ids.includes(s.id));
    }
    const ids = made.map(s => s.id), guests = !!base.guests?.length || old.some(s => s.guests?.length);
    rememberUndo(replace ? 'Repeating event changed' : 'Repeating event added', async () => { if (old.length) await putBack(old); await takeOut(ids); if (guests) sendInvites(); });
    if (base.guests?.length || old.some(s => s.guests?.length)) sendInvites();
    if (rule.cycle_days?.length && schoolDays.value && !profile.value?.prefs?.schoolDays?.placed) await remember(repeatable(schoolDays.value));
    return true;
  } catch (e) { fail(e); return false; }
}

/** Undo for a series: put occurrences back as they were (with new ids), or take out the ones just made. */
async function putBack(rows: Session[]) {
  const back = await backend.insertMany<Session>('study_sessions', rows.map(({ id: _i, created_at: _c, updated_at: _u, gcal_event_id: _g, gcal_synced_at: _gs, ...rest }) => rest));
  sessions.value = [...sessions.value, ...back];
}
async function takeOut(ids: string[]) {
  await backend.removeMany('study_sessions', ids);
  sessions.value = sessions.value.filter(s => !ids.includes(s.id));
}

/** Every occurrence, or those from `from` (a moment) on. `part` marks it as the second half of a change, undone with the first. */
export async function removeSeries(id: string, from?: string, part = false): Promise<boolean> {
  const all = sessions.value.filter(s => s.recurrence_id === id);
  const guests = sessions.value.some(s => s.recurrence_id === id && s.guests?.length);
  try {
    await backend.removeWhere('study_sessions', { recurrence_id: id }, from ? { gte: ['starts_at', from] } : undefined);
    sessions.value = sessions.value.filter(s => s.recurrence_id !== id || (!!from && +new Date(s.starts_at) < +new Date(from)));
    // What's left ends here, so it doesn't come back when the school's days move.
    const left = sessions.value.filter(s => s.recurrence_id === id), rule = left[0]?.recurrence_rule;
    if (from && rule?.cycle_days?.length) {
      const done = await backend.updateMany<Session>('study_sessions', left.map(s => s.id), { recurrence_rule: { ...rule, end_date: addDays(localDate(from, tz.value), -1) } });
      const by = new Map(done.map(s => [s.id, s]));
      sessions.value = sessions.value.map(s => by.get(s.id) ?? s);
    }
    const stay = new Set(left.map(s => s.id)), gone = all.filter(s => !stay.has(s.id));
    rememberUndo(part ? 'Repeating event changed' : 'Repeating event removed', async () => {
      await putBack(gone);
      if (from && rule?.cycle_days?.length) {
        const done = await backend.updateMany<Session>('study_sessions', [...stay], { recurrence_rule: rule });
        const by = new Map(done.map(s => [s.id, s]));
        sessions.value = sessions.value.map(s => by.get(s.id) ?? s);
      }
      if (guests) sendInvites();
    }, { join: part });
    if (guests) sendInvites();
    return true;
  } catch (e) { fail(e); return false; }
}

let moving = false;
/** When the school's days move (a snow day), move what repeats on them too. Past events stay where they were. */
export async function followSchoolDays() {
  const now = schoolDays.value, placed = profile.value?.prefs?.schoolDays?.placed;
  if (!now || !placed || moving) return;
  const map = repeatable(now), t = today.value, z = tz.value;
  const series = new Map<string, Session>();
  for (const s of sessions.value) if (s.recurrence_id && s.recurrence_rule?.cycle_days?.length) series.set(s.recurrence_id, s);
  const all = movedDates(placed, map, Array.from({ length: 10 }, (_, i) => i + 1), t, null);
  const renumbered = Object.keys(map).some(d => d >= t && placed[d] !== map[d]);
  if (!all.leave.length && !renumbered) return;
  // What was remembered starts partway through; the days already past are the same in both.
  const before = { ...Object.fromEntries(Object.entries(map).filter(([d]) => d < t)), ...placed };
  moving = true;
  try {
    for (const [id, s] of series) {
      const rule = s.recurrence_rule!, mine = sessions.value.filter(x => x.recurrence_id === id);
      // Every other cycle counts on from the last one that happened, which no longer moves. Before any has, from the start.
      const had = mine.map(x => localDate(x.starts_at, z)).filter(d => rule.cycle_days!.includes(before[d])).sort();
      const every = { n: rule.interval_cycles ?? 1, from: had.filter(d => d < t).pop() ?? (rule.start_date >= t ? rule.start_date : had[0] ?? rule.start_date) };
      const { leave, join } = movedDates(before, map, rule.cycle_days!, rule.start_date > t ? rule.start_date : t, rule.end_date, every);
      const have = new Set(mine.map(x => localDate(x.starts_at, z)));
      const add = join.filter(d => !have.has(d));
      if (add.length) {
        const made = await backend.insertMany<Session>('study_sessions', rowsOn(add, { assignment_id: s.assignment_id, title: s.title, source: s.source, guests: s.guests ?? null }, rule, id, rule.start_min ?? 0, rule.len_min ?? 45));
        sessions.value = [...sessions.value, ...made];
      }
      for (const x of mine) if (leave.includes(localDate(x.starts_at, z))) {
        await backend.remove('study_sessions', { id: x.id });
        sessions.value = sessions.value.filter(y => y.id !== x.id);
      }
    }
    await remember(map);
    if ([...series.values()].some(s => s.guests?.length)) sendInvites();
  } catch (e) { fail(e); } finally { moving = false; }
}

// ---------------------------------------------------------------------------
// Choosing how something repeats
// ---------------------------------------------------------------------------

export type Repeat = 'off' | 'week' | 'cycle';

const EVERY: Record<number, string> = { 2: 'other', 3: 'third', 4: 'fourth' };

/** Day 1 to Day 7 as buttons, and what that comes to. */
export function CycleDays({ days, every, onChange, start, end }: { days: number[]; every: number; onChange: (d: number[]) => void; start: string; end: string }) {
  const s = schoolDays.value, typed = !fromCalendar.value;
  const [edit, setEdit] = useState(false);
  if (!s || edit) return <CycleSetup on={start} onDone={s ? () => setEdit(false) : undefined} />;
  const dates = datesOnDays(repeatable(s), days, start, end, { n: every, from: start });
  return (
    <>
      <div class="row" role="group" aria-label="Days of the schedule" style={{ flexWrap: 'wrap' }}>
        {Array.from({ length: s.length }, (_, i) => i + 1).map(n => <button type="button" key={n} class={'daybtn' + (days.includes(n) ? ' on' : '')} aria-pressed={days.includes(n)} aria-label={`Day ${n}`}
          onClick={() => onChange(days.includes(n) ? days.filter(d => d !== n) : [...days, n].sort((a, b) => a - b))}>{n}</button>)}
      </div>
      <p class="xs faint">{!days.length ? 'Pick at least one day.' : !dates.length ? 'No school days match before it ends.'
        : `${days.map(n => `Day ${n}`).join(', ')}${every > 1 ? ` of every ${EVERY[every]} cycle` : ''}: ${dates.length} ${dates.length === 1 ? 'time' : 'times'}, starting ${dayLabel(dates[0], today.value).replace(/^To/, 'to')}.`}{' '}
        {typed ? <button type="button" class="link" onClick={() => setEdit(true)}>Change the schedule</button> : 'The days come from your Google Calendar.'}</p>
    </>
  );
}

/** For a school whose calendar doesn't label its days: one known day, and the days off. */
function CycleSetup({ on, onDone }: { on: string; onDone?: () => void }) {
  const had = profile.value?.prefs?.schoolDays?.typed;
  const [t, setT] = useState<TypedSchoolDays>(had ?? { length: 7, on, day: 1, off: [] });
  const set = (p: Partial<TypedSchoolDays>) => setT({ ...t, ...p });
  const val = (e: Event) => (e.target as HTMLInputElement).value;
  const setOff = (i: number, k: 0 | 1, v: string) => set({ off: t.off.map((r, j) => j !== i ? r : k === 0 ? [v, r[1] < v ? v : r[1]] : [r[0], v]) });
  const ok = !!t.on && t.off.every(([a, b]) => a && b && a <= b);
  const save = async () => { await updatePrefs({ schoolDays: { ...(profile.value?.prefs?.schoolDays ?? {}), typed: t } }); onDone?.(); };
  return (
    <div class="stack cycle-setup" style={{ gap: 10 }}>
      <div class="row" style={{ flexWrap: 'wrap' }}>
        <label class="field" style={{ width: 110 }}><span>Schedule</span><select class="input" value={String(t.length)} onChange={e => { const length = +val(e); set({ length, day: Math.min(t.day, length) }); }}>
          {[2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => <option key={n} value={n}>{n} days</option>)}</select></label>
        <label class="field grow" style={{ minWidth: 140 }}><span>On this date</span><input class="input" type="date" value={t.on} onInput={e => set({ on: val(e) })} /></label>
        <label class="field" style={{ width: 100 }}><span>The day is</span><select class="input" value={String(t.day)} onChange={e => set({ day: +val(e) })}>
          {Array.from({ length: t.length }, (_, i) => <option key={i} value={i + 1}>Day {i + 1}</option>)}</select></label>
      </div>
      {t.off.map(([a, b], i) => (
        <div key={i} class="row days-off" style={{ alignItems: 'center' }}>
          <input class="input grow" type="date" aria-label="First day off" value={a} onInput={e => setOff(i, 0, val(e))} /><span class="faint">to</span>
          <input class="input grow" type="date" aria-label="Last day off" value={b} onInput={e => setOff(i, 1, val(e))} />
          <button type="button" class="iconbtn" aria-label="Remove these days off" onClick={() => set({ off: t.off.filter((_, j) => j !== i) })}><Icon name="close" /></button>
        </div>))}
      <div class="row" style={{ flexWrap: 'wrap' }}>
        <button type="button" class="btn small" onClick={() => set({ off: [...t.off, [t.on, t.on]] })}><Icon name="plus" />Days off</button>
        <span class="grow" />
        {onDone && <button type="button" class="btn small ghost" onClick={onDone}>Cancel</button>}
        <button type="button" class="btn small primary" disabled={!ok} onClick={save}>Use this schedule</button>
      </div>
      <p class="xs faint">Weekends are skipped. Add holidays and breaks so the days stay right.</p>
    </div>
  );
}
