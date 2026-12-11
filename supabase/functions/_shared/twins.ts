/**
 * The same work listed twice: once from Classroom and once from the teacher's gradebook (added before Classroom
 * posted it, or under a different title). Classroom's copy stays; the gradebook's is hidden, and what it carried
 * (its grade when Classroom has none, the category or standards the student picked, scores they entered) moves over.
 */
import type { Sql } from './db.ts';
import { SAME_WORK, sameWork } from './core/work.ts';

/** Fold gradebook assignment `from` into Classroom assignment `into`. */
export async function mergeTwin(sql: Sql, from: string, into: string): Promise<void> {
  const [a] = await sql`select category_id, category_source, standards, period_key, folder_id from assignments where id = ${from}`;
  const [b] = await sql`select category_source, standards, period_key, folder_id from assignments where id = ${into}`;
  if (!a || !b) return;
  await sql`update assignments set hidden = true, last_synced_at = now() where id = ${from}`;
  // What the student chose for the gradebook copy.
  if (a.category_source === 'student' && b.category_source !== 'student') await sql`update assignments set category_id = ${a.category_id}, category_source = 'student' where id = ${into}`;
  if (a.standards != null && b.standards == null) await sql`update assignments set standards = ${a.standards} where id = ${into}`;
  if (a.period_key && !b.period_key) await sql`update assignments set period_key = ${a.period_key} where id = ${into}`;
  if (a.folder_id && !b.folder_id) await sql`update assignments set folder_id = ${a.folder_id} where id = ${into}`;
  await sql`update skill_scores set assignment_id = ${into} where assignment_id = ${from}`;
  // The gradebook's grade, until Classroom has one of its own (Classroom's always wins when it posts one).
  const [g] = await sql`select state, points_earned, points_possible, source, graded_at from grades where assignment_id = ${from}`;
  if (!g || g.state !== 'graded') return;
  const [h] = await sql`select id, state, source, classroom_earned from grades where assignment_id = ${into}`;
  if (!h) {
    await sql`insert into grades (user_id, course_id, assignment_id, state, points_earned, points_possible, source, graded_at)
      select user_id, course_id, id, 'graded', ${g.points_earned}, ${g.points_possible}, ${g.source}, ${g.graded_at ?? new Date().toISOString()} from assignments where id = ${into}
      on conflict (assignment_id) do nothing`;
  } else if (h.state !== 'graded' && h.source !== 'student' && h.classroom_earned == null) {
    await sql`update grades set state = 'graded', points_earned = ${g.points_earned}, points_possible = ${g.points_possible}, source = ${g.source},
      graded_at = coalesce(graded_at, ${g.graded_at ?? new Date().toISOString()}), updated_at = now() where id = ${h.id}`;
  }
}

/** Every class's gradebook copies of work Classroom also has, folded in. Returns how many. */
export async function mergeTwins(sql: Sql, userId: string): Promise<number> {
  const rows = await sql`select id, course_id, title, source, coalesce(due_date, due_at::date)::text as due from assignments
    where user_id = ${userId} and not hidden and source in ('classroom', 'gradebook')
      and course_id in (select course_id from assignments where user_id = ${userId} and source = 'gradebook' and not hidden)`;
  type R = { id: string; course_id: string; title: string; source: string; due: string | null };
  const byCourse = new Map<string, R[]>();
  for (const r of rows as unknown as R[]) { const l = byCourse.get(r.course_id) ?? []; l.push(r); byCourse.set(r.course_id, l); }
  let n = 0;
  for (const list of byCourse.values()) {
    const gb = list.filter(r => r.source === 'gradebook'), cr = list.filter(r => r.source === 'classroom');
    // One gradebook row per Classroom assignment, best pairs first.
    const pairs = gb.flatMap(x => cr.map(y => ({ x, y, s: sameWork({ title: x.title, date: x.due }, { title: y.title, date: y.due }) })))
      .filter(p => p.s >= SAME_WORK).sort((p, q) => q.s - p.s);
    const usedX = new Set<string>(), usedY = new Set<string>();
    for (const p of pairs) {
      if (usedX.has(p.x.id) || usedY.has(p.y.id)) continue;
      usedX.add(p.x.id); usedY.add(p.y.id);
      await mergeTwin(sql, p.x.id, p.y.id);
      n++;
    }
  }
  return n;
}
