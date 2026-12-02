/**
 * Class times on the server: find them in the student's calendar, and use them to give work read from
 * a syllabus a real deadline (the start of that day's class). See core/meetings.ts for the rules.
 */
import type { Sql } from './db.ts';
import { syllabusDeadline, weeklyPattern, type CalEv, type ClassNames, type Meeting } from './core/meetings.ts';

interface CourseRow extends ClassNames { id: string }

export async function eventsAround(sql: Sql, userId: string, from: string, to: string): Promise<CalEv[]> {
  return await sql`select title, starts_at, ends_at, all_day from calendar_events
    where user_id = ${userId} and not all_day and starts_at >= ${from}::date - 1 and starts_at < ${to}::date + 2` as unknown as CalEv[];
}

export async function meetingsFor(sql: Sql, courseId: string): Promise<(Meeting & { source: string })[]> {
  return (await sql`select weekday, start_min, end_min, source from class_meetings where course_id = ${courseId} order by weekday, start_min`)
    .map(r => ({ weekday: r.weekday as number, start: r.start_min as number, end: r.end_min as number, source: r.source as string }));
}

/**
 * Look for each class's weekly times in the calendar Inklein already keeps. Times the student typed in
 * are never replaced; calendar-found times are refreshed. Returns the classes whose times changed.
 */
export async function detectMeetings(sql: Sql, userId: string): Promise<string[]> {
  const [{ tz }] = await sql`select timezone as tz from profiles where id = ${userId}`;
  const events = await sql`select title, starts_at, ends_at, all_day from calendar_events where user_id = ${userId} and not all_day and starts_at is not null` as unknown as CalEv[];
  if (!events.length) return [];
  const courses = await sql`select id, name, nickname, section from courses where user_id = ${userId} and not archived and not hidden` as unknown as CourseRow[];
  const changed: string[] = [];
  for (const c of courses) {
    const have = await meetingsFor(sql, c.id);
    if (have.some(m => m.source === 'student')) continue;
    const found = weeklyPattern(events, c, tz);
    const sig = (l: Meeting[]) => l.map(m => `${m.weekday}:${m.start}-${m.end}`).join(',');
    if (!found.length || sig(found) === sig(have)) continue;
    await sql.begin(async t => {
      await t`delete from class_meetings where course_id = ${c.id} and source = 'calendar'`;
      for (const m of found) await t`insert into class_meetings (user_id, course_id, weekday, start_min, end_min, source) values (${userId}, ${c.id}, ${m.weekday}, ${m.start}, ${m.end}, 'calendar')`;
    });
    changed.push(c.id);
  }
  return changed;
}

/** After the calendar refreshes: update class times found there, then re-time document work that depends on them. */
export async function refreshClassTimes(sql: Sql, userId: string): Promise<{ classes: number; retimed: number }> {
  const changed = await detectMeetings(sql, userId);
  const withWork = (await sql`select distinct course_id from assignments where user_id = ${userId} and source = 'syllabus'
    and coalesce(due_time_source, 'unknown') in ('class', 'unknown') and status <> 'done'`).map(r => r.course_id as string);
  let retimed = 0;
  for (const c of withWork) retimed += await retime(sql, userId, c);
  return { classes: changed.length, retimed };
}

/** Deadlines for a list of dated items in one class, using the class's times. */
export async function deadlinesFor(sql: Sql, userId: string, courseId: string, items: { due: string; time?: string | null }[]) {
  if (!items.length) return [];
  const [{ tz }] = await sql`select timezone as tz from profiles where id = ${userId}`;
  const [c] = await sql`select id, name, nickname, section from courses where id = ${courseId}` as unknown as CourseRow[];
  const days = items.map(i => i.due).sort();
  const events = await eventsAround(sql, userId, days[0], days[days.length - 1]);
  const meetings = await meetingsFor(sql, courseId);
  return items.map(i => syllabusDeadline(i.due, i.time ?? null, tz, c, events, meetings));
}

/**
 * Re-time a class's document work whose time came from class times (or wasn't known), after those times
 * change. A time the document gave, or one the student set, stays. Returns how many changed.
 */
export async function retime(sql: Sql, userId: string, courseId: string): Promise<number> {
  const [{ tz }] = await sql`select timezone as tz from profiles where id = ${userId}`;
  const rows = await sql`select id, coalesce(due_date, (due_at at time zone ${tz})::date)::text as due, due_at, due_date, due_time_source from assignments
    where user_id = ${userId} and course_id = ${courseId} and source = 'syllabus' and (due_date is not null or due_at is not null)
      and coalesce(due_time_source, 'unknown') in ('class', 'unknown') and status <> 'done'`;
  if (!rows.length) return 0;
  const next = await deadlinesFor(sql, userId, courseId, rows.map(r => ({ due: r.due as string })));
  let n = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i], d = next[i];
    const was = r.due_at ? new Date(r.due_at as string).toISOString() : null;
    if (was === d.due_at && r.due_time_source === d.source) continue;
    await sql`update assignments set due_at = ${d.due_at}, due_date = ${d.due_date}, due_time_source = ${d.source}, last_synced_at = now() where id = ${r.id}`;
    n++;
  }
  return n;
}
