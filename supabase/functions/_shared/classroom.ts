/**
 * Google Classroom sync. Safe to run any number of times: every write is an upsert keyed by the
 * Classroom id, so an interrupted run is recovered by simply running again.
 *
 *  - Lists are only trusted when every page arrived. A failed page fails that class, it never
 *    makes assignments look deleted.
 *  - An empty list of classes never archives the classes already here.
 *  - Things the student set (plans, difficulty, their own grades, hidden items) are never overwritten.
 *  - Every change to a deadline, title or grade is recorded in `changes`.
 */
import { logError, type Sql } from './db.ts';
import { accessToken, allPages, GoogleError, type Deps } from './google.ts';
import { categoryExamples, guessCategory, type CategoryExample } from './core/grades.ts';
import { sameItem } from './core/coursedocs.ts';
import { SAME_WORK, estimateMinutes, guessDifficulty, guessImportance, guessKind, sameWork } from './core/work.ts';
import { mergeTwin } from './twins.ts';
import { scoreText, SKILL_SYSTEMS, type SystemKey } from './core/skills.ts';
import { applyClassroomSetup, type GGradebook, type GGradeCategory } from './gradebook.ts';

/** A grade as the student would say it: World Language's levels (ME, AE+) rather than points out of 100. */
export async function scoreFor(sql: Sql, courseId: string, earned: number | null, possible: number | null): Promise<string> {
  const [p] = await sql`select method, skill_system from grading_policies where course_id = ${courseId}`;
  const sys = p?.method === 'skills' && p.skill_system ? SKILL_SYSTEMS[p.skill_system as SystemKey] ?? null : null;
  return scoreText(sys, earned, possible);
}

const API = 'https://classroom.googleapis.com/v1';
export const COURSE_COLORS = ['#2f7d4f', '#2b4f9e', '#a8780a', '#b3253b', '#c56a1d', '#6b3fa0', '#008f9e', '#7a1a30', '#4d6b2a', '#8a5a3c', '#b0436e', '#2d6a8a'];

export interface GCourse { id: string; name: string; section?: string; alternateLink?: string; courseState?: string; gradebookSettings?: GGradebook }
export interface GWork {
  id: string; courseId: string; title: string; description?: string; alternateLink?: string; workType?: string; maxPoints?: number;
  dueDate?: { year: number; month: number; day: number }; dueTime?: { hours?: number; minutes?: number };
  materials?: GMaterial[]; updateTime?: string; creationTime?: string; topicId?: string; gradeCategory?: GGradeCategory;
}
export interface GMaterial {
  driveFile?: { driveFile?: { id: string; title?: string; alternateLink?: string } };
  link?: { url: string; title?: string }; youtubeVideo?: { title?: string; alternateLink?: string }; form?: { title?: string; formUrl?: string };
}
export interface GSub { courseWorkId: string; state?: string; assignedGrade?: number; late?: boolean; updateTime?: string; assignmentSubmission?: { attachments?: GMaterial[] } }

/** Classroom deadlines are in UTC. No dueTime means a date-only deadline. An empty dueTime is midnight UTC. */
export function dueOf(w: GWork): { due_at: string | null; due_date: string | null } {
  if (!w.dueDate?.year) return { due_at: null, due_date: null };
  const { year, month, day } = w.dueDate;
  if (!w.dueTime) return { due_at: null, due_date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` };
  return { due_at: new Date(Date.UTC(year, month - 1, day, w.dueTime.hours ?? 0, w.dueTime.minutes ?? 0)).toISOString(), due_date: null };
}

export function materialsOf(w: { materials?: GMaterial[] }) {
  return (w.materials ?? []).map(m => {
    if (m.driveFile?.driveFile) return { type: 'drive', title: m.driveFile.driveFile.title ?? 'Drive file', url: m.driveFile.driveFile.alternateLink ?? null, driveId: m.driveFile.driveFile.id };
    if (m.link) return { type: 'link', title: m.link.title ?? m.link.url, url: m.link.url };
    if (m.youtubeVideo) return { type: 'video', title: m.youtubeVideo.title ?? 'Video', url: m.youtubeVideo.alternateLink ?? null };
    if (m.form) return { type: 'form', title: m.form.title ?? 'Form', url: m.form.formUrl ?? null };
    return null;
  }).filter(Boolean);
}

export function termOf(name: string): string | null {
  const m = /\b(?:S|Sem(?:ester)?\s*)([12])\b/i.exec(name) ?? /\bQ([1-4])\b/.exec(name);
  if (!m) return null;
  return /Q/.test(m[0]) ? `Quarter ${m[1]}` : `Semester ${m[1]}`;
}

export interface SyncStats { courses: number; created: number; updated: number; removed: number; graded: number; regraded: number; errors: { course: string; message: string }[] }

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  const q = [...items];
  await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { while (q.length) await fn(q.shift()!); }));
}

/** Run one Classroom sync for a user. Returns the finished sync_runs row's status. */
export async function syncClassroom(sql: Sql, userId: string, trigger: 'manual' | 'scheduled' | 'connect', d: Deps): Promise<{ status: string; stats?: SyncStats; error?: string; runId?: string }> {
  // Mark runs that died mid-way (function killed) so they don't block, then refuse to double-run.
  await sql`update sync_runs set status = 'error', error = 'Interrupted before it finished', finished_at = now()
    where user_id = ${userId} and service = 'classroom' and status = 'running' and started_at < now() - interval '10 minutes'`;
  const [run] = await sql`insert into sync_runs (user_id, service, trigger)
    select ${userId}, 'classroom', ${trigger} where not exists (
      select 1 from sync_runs where user_id = ${userId} and service = 'classroom' and status = 'running')
    returning id`;
  if (!run) return { status: 'already_running' };

  const stats: SyncStats = { courses: 0, created: 0, updated: 0, removed: 0, graded: 0, regraded: 0, errors: [] };
  const finish = async (status: string, error?: string) => {
    await sql`update sync_runs set status = ${status}, finished_at = now(), stats = ${sql.json(stats as never)}, error = ${error ?? null} where id = ${run.id}`;
    if (status === 'ok' || status === 'partial')
      await sql`update integrations set last_success_at = now(), updated_at = now(),
        status = case when status in ('failing') then 'connected' else status end,
        last_error = ${status === 'partial' ? stats.errors.map(e => `${e.course}: ${e.message}`).join('; ').slice(0, 500) : null}
        where user_id = ${userId} and service = 'classroom'`;
    return { status, stats, error, runId: run.id as string };
  };

  let token: string;
  try { token = await accessToken(sql, userId, d); }
  catch (e) { return finish('error', (e as Error).message); }

  // 1. Classes.
  let gcourses: GCourse[];
  try {
    gcourses = await allPages<GCourse>(`${API}/courses?studentId=me&courseStates=ACTIVE&pageSize=100`, 'courses', token, d);
  } catch (e) {
    const ge = e as GoogleError;
    await sql`update integrations set status = ${ge.kind === 'admin_blocked' ? 'restricted' : ge.kind === 'auth' ? 'expired' : 'failing'},
      last_error = ${ge.message}, last_error_at = now(), error_kind = ${ge.kind ?? 'api'}, updated_at = now()
      where user_id = ${userId} and service = 'classroom'`;
    await logError(sql, { category: 'sync', service: 'classroom', userId, message: `Listing classes failed: ${ge.message}`, context: { kind: ge.kind, status: ge.status } });
    return finish('error', ge.message);
  }

  const [{ n: existingCount }] = await sql`select count(*)::int as n from courses where user_id = ${userId}`;
  const [{ tz }] = await sql`select timezone as tz from profiles where id = ${userId}`;
  const courseRows: { id: string; sourceId: string; isNew: boolean; hidden: boolean; name: string; gradebook?: GGradebook }[] = [];
  let colorIdx = existingCount as number;
  for (const c of gcourses) {
    const [row] = await sql`insert into courses (user_id, source, source_id, name, section, link, color, term, last_seen_at, archived)
      values (${userId}, 'classroom', ${c.id}, ${c.name}, ${c.section ?? null}, ${c.alternateLink ?? null}, ${COURSE_COLORS[colorIdx % COURSE_COLORS.length]}, ${termOf(c.name)}, now(), false)
      on conflict (user_id, source, source_id) do update set name = excluded.name, section = excluded.section, link = excluded.link,
        last_seen_at = now(), archived = false, term = coalesce(courses.term, excluded.term)
      returning id, hidden, (xmax = 0) as inserted`;
    if (row.inserted) colorIdx++;
    await sql`insert into grading_policies (course_id, user_id) values (${row.id}, ${userId}) on conflict do nothing`;
    courseRows.push({ id: row.id, sourceId: c.id, isNew: row.inserted, hidden: row.hidden, name: c.name, gradebook: c.gradebookSettings });
  }
  if (gcourses.length) {
    // Classes no longer active in Classroom are archived (kept, with their grades).
    await sql`update courses set archived = true where user_id = ${userId} and source = 'classroom'
      and not (source_id = any(${gcourses.map(c => c.id)})) and archived = false`;
  } else if (existingCount > 0) {
    stats.errors.push({ course: 'All classes', message: 'Classroom returned no active classes, so your existing classes were kept as they are.' });
  }
  stats.courses = courseRows.length;

  // 2. Each class's work, submissions and grades.
  await pool(courseRows, 4, async course => {
    try {
      // A hidden class stays up to date, so showing it again is instant, but says nothing about it.
      await syncCourse(sql, userId, token, course, trigger === 'connect' || course.isNew || course.hidden, stats, d, tz);
      await sql`update sync_runs set checkpoint = jsonb_set(checkpoint, '{done}', coalesce(checkpoint->'done', '[]'::jsonb) || ${sql.json([course.sourceId] as never)}) where id = ${run.id}`;
    } catch (e) {
      const ge = e as GoogleError;
      stats.errors.push({ course: course.name, message: ge.message });
      await logError(sql, { severity: 'warning', category: 'sync', service: 'classroom', userId, message: `Class sync failed: ${ge.message}`, context: { course: course.sourceId, kind: ge.kind, status: ge.status } });
      if (ge.kind === 'auth') throw e;
    }
  }).catch(() => {});

  if (stats.errors.length && stats.errors.length >= courseRows.length && courseRows.length) return finish('error', stats.errors[0].message);

  return finish(stats.errors.length ? 'partial' : 'ok');
}

const OPEN_STATES = new Set(['NEW', 'CREATED', 'RECLAIMED_BY_STUDENT']);
const DONE_STATES = new Set(['TURNED_IN', 'RETURNED']);

async function syncCourse(sql: Sql, userId: string, token: string, course: { id: string; sourceId: string; name: string; gradebook?: GGradebook }, quiet: boolean, stats: SyncStats, d: Deps, tz: string) {
  const [works, subs] = await Promise.all([
    allPages<GWork>(`${API}/courses/${course.sourceId}/courseWork?courseWorkStates=PUBLISHED&pageSize=100`, 'courseWork', token, d),
    allPages<GSub>(`${API}/courses/${course.sourceId}/courseWork/-/studentSubmissions?userId=me&pageSize=100`, 'studentSubmissions', token, d),
  ]);
  const subBy = new Map(subs.map(s => [s.courseWorkId, s]));
  // The class's grading, straight from its Classroom gradebook when the teacher set one up.
  const fromClassroom = await applyClassroomSetup(sql, userId, course.id, course.gradebook);
  const existing = new Map((await sql`select id, source_id, title, due_at, due_date::text as due_date, status, submission_state, late, source_removed, category_id, category_source,
      source_updated_at, my_files
    from assignments where user_id = ${userId} and course_id = ${course.id} and source = 'classroom'`).map(r => [r.source_id as string, r]));
  // Every grade in the class at once, rather than one look-up per assignment.
  const gradeRows = new Map((await sql`select assignment_id, id, state, points_earned, points_possible, source, classroom_earned, classroom_possible from grades
    where user_id = ${userId} and course_id = ${course.id}`).map(r => [r.assignment_id as string, r]));
  // Work Classroom hasn't changed since the last sync: only its "last synced" time moves, all at once at the end.
  const untouched: string[] = [], merged = new Set<string>();
  const cats = await sql`select id, name, weight, match_terms, is_extra_credit from grading_categories where course_id = ${course.id}`;
  const past = await sql`select title, course_id, kind, est_minutes, actual_minutes from assignments where user_id = ${userId} and actual_minutes is not null order by completed_at desc nulls last limit 200`;
  // Work Inklein added from a course document or the teacher's gradebook: when the teacher posts the same thing in
  // Classroom, Classroom's copy wins.
  const fromSyllabus = await sql`select id, title, source, status, completed_at, planned_on, work_parts, coalesce(due_date, due_at::date)::text as due from assignments
    where user_id = ${userId} and course_id = ${course.id} and source in ('syllabus', 'gradebook') and not hidden`;
  const now = d.now();
  // How the teacher sorted this class's work: Classroom's own categories, so new work like it lands in the same one.
  const examples: CategoryExample[] = [
    ...works.filter(w => w.gradeCategory?.id && fromClassroom.get(w.gradeCategory.id)).map(w => ({ title: w.title, categoryId: fromClassroom.get(w.gradeCategory!.id)! })),
    ...categoryExamples([...existing.values()].map(r => ({ title: r.title, category_id: r.category_id, category_source: r.category_source }))),
  ];

  for (const w of works) {
    const due = dueOf(w), sub = subBy.get(w.id), mats = materialsOf(w);
    const mine = materialsOf({ materials: sub?.assignmentSubmission?.attachments });   // the student's own copies
    const ex = existing.get(w.id);
    const turnedIn = sub?.state ? DONE_STATES.has(sub.state) : false;
    let assignmentId: string;
    if (!ex) {
      const k = guessKind(w.title, w.workType);
      const given = w.gradeCategory?.id ? fromClassroom.get(w.gradeCategory.id) ?? null : null;
      const catId = given ?? guessCategory(w.title, cats.map(c => ({ id: c.id, name: c.name, matchTerms: c.match_terms, extraCredit: c.is_extra_credit })), { maxPoints: w.maxPoints, workType: w.workType, examples });
      const cw = catId ? Number(cats.find(c => c.id === catId)?.weight ?? 0) : null;
      const imp = guessImportance({ title: w.title, kind: k.kind, maxPoints: w.maxPoints, categoryWeight: cw });
      const diff = guessDifficulty({ kind: k.kind, maxPoints: w.maxPoints });
      const est = estimateMinutes({ title: w.title, courseId: course.id, kind: k.kind, difficulty: diff.value },
        past.map(p => ({ title: p.title, courseId: p.course_id, kind: p.kind, estMinutes: p.est_minutes, actualMinutes: p.actual_minutes })));
      const [row] = await sql`insert into assignments (user_id, course_id, source, source_id, title, description, link, materials, my_files, work_type, kind,
          due_at, due_date, max_points, category_id, category_source, difficulty, difficulty_source, importance, importance_source,
          est_minutes, est_source, status, completed_at, submission_state, late, last_synced_at, source_updated_at)
        values (${userId}, ${course.id}, 'classroom', ${w.id}, ${w.title.slice(0, 500)}, ${w.description ?? null}, ${w.alternateLink ?? null}, ${sql.json(mats as never)}, ${sql.json(mine as never)},
          ${w.workType ?? null}, ${k.kind}, ${due.due_at}, ${due.due_date}, ${w.maxPoints ?? null}, ${catId}, ${given ? 'classroom' : catId ? 'auto' : null},
          ${diff.value}, 'estimated', ${imp.value}, 'estimated', ${est.minutes}, 'estimated',
          ${turnedIn ? 'done' : 'todo'}, ${turnedIn ? (sub?.updateTime ?? new Date(now).toISOString()) : null}, ${sub?.state ?? null}, ${sub?.late ?? null}, now(), ${w.updateTime ?? null})
        on conflict (user_id, source, source_id) do nothing returning id`;
      if (!row) continue;   // a parallel run added it a moment ago
      assignmentId = row.id;
      stats.created++;
      // Same name and (when both have one) a date within a few days: "Homework" on Monday isn't Thursday's.
      const wDue = due.due_date ?? (due.due_at ? due.due_at.slice(0, 10) : null);
      const near = (a: string | null) => !a || !wDue || Math.abs(Date.parse(a) - Date.parse(wDue)) <= 3 * 864e5;
      // From the gradebook: titles often differ ("Microscope Lab" there, "Microscope Lab- Classifying Cells [3.4, 4.3]"
      // here) and its date may be the day it was graded, so the best close title takes it.
      const gb = fromSyllabus.filter(x => x.source === 'gradebook').map(x => ({ x, s: sameWork({ title: x.title, date: x.due }, { title: w.title, date: wDue }) }))
        .filter(y => y.s >= SAME_WORK).sort((p, q) => q.s - p.s)[0]?.x;
      const twin = gb ?? fromSyllabus.find(x => x.source !== 'gradebook' && sameItem(x.title, w.title) >= 0.75 && near(x.due));
      if (twin) {
        fromSyllabus.splice(fromSyllabus.indexOf(twin), 1);
        if (twin.source === 'gradebook') { await mergeTwin(sql, twin.id, assignmentId); merged.add(assignmentId); }
        else {
          await sql`update assignments set hidden = true, last_synced_at = now() where id = ${twin.id}`;
          if (!turnedIn && (twin.status !== 'todo' || twin.planned_on || twin.work_parts))
            await sql`update assignments set status = ${twin.status}, completed_at = ${twin.completed_at}, planned_on = ${twin.planned_on},
              work_parts = (select t.work_parts from assignments t where t.id = ${twin.id}) where id = ${assignmentId}`;
        }
      }
      await sql`insert into changes (user_id, assignment_id, course_id, kind, new, source) values (${userId}, ${assignmentId}, ${course.id}, 'created', ${sql.json({ title: w.title, ...due } as never)}, 'sync')`;
      if (!quiet) await notify(sql, userId, 'new_assignment', `New in ${course.name}: ${w.title}`, dueText(due, tz), `/assignments/${assignmentId}`, `new:${assignmentId}`);
    } else {
      assignmentId = ex.id;
      const oldDue = { due_at: ex.due_at ? new Date(ex.due_at).toISOString() : null, due_date: (ex.due_date as string | null) ?? null };
      const dueChanged = oldDue.due_at !== due.due_at || oldDue.due_date !== due.due_date;
      const titleChanged = ex.title !== w.title.slice(0, 500);
      const wasOpen = !ex.submission_state || OPEN_STATES.has(ex.submission_state);
      const autoDone = turnedIn && wasOpen && ex.status !== 'done';
      const reclaimed = sub?.state === 'RECLAIMED_BY_STUDENT' && ex.submission_state && DONE_STATES.has(ex.submission_state);
      // The teacher's category for this work, unless the student sorted it themselves.
      const given = w.gradeCategory?.id ? fromClassroom.get(w.gradeCategory.id) ?? null : null;
      const recat = given && ex.category_source !== 'student' && (ex.category_id !== given || ex.category_source !== 'classroom');
      const iso = (x: unknown) => (x ? new Date(x as string).toISOString() : null);
      const same = !dueChanged && !titleChanged && !ex.source_removed && !autoDone && !reclaimed && !recat && !!w.updateTime && iso(ex.source_updated_at) === iso(w.updateTime)
        && (ex.submission_state ?? null) === (sub?.state ?? null) && (ex.late ?? null) === (sub?.late ?? null) && JSON.stringify(ex.my_files ?? []) === JSON.stringify(mine);
      if (same) untouched.push(assignmentId);
      else await sql`update assignments set title = ${w.title.slice(0, 500)}, description = ${w.description ?? null}, link = ${w.alternateLink ?? null},
          materials = ${sql.json(mats as never)}, my_files = ${sql.json(mine as never)}, work_type = ${w.workType ?? null}, max_points = ${w.maxPoints ?? null},
          due_at = ${due.due_at}, due_date = ${due.due_date}, submission_state = ${sub?.state ?? null}, late = ${sub?.late ?? null},
          source_removed = false, last_synced_at = now(), source_updated_at = ${w.updateTime ?? null}
          ${autoDone ? sql`, status = 'done', completed_at = ${sub?.updateTime ?? new Date(now).toISOString()}` : sql``}
          ${reclaimed ? sql`, status = 'todo', completed_at = null` : sql``}
          ${recat ? sql`, category_id = ${given}, category_source = 'classroom'` : sql``}
        where id = ${assignmentId}`;
      if (dueChanged || titleChanged || ex.source_removed) stats.updated++;
      if (dueChanged) {
        await sql`insert into changes (user_id, assignment_id, course_id, kind, old, new, source) values (${userId}, ${assignmentId}, ${course.id}, 'due_changed', ${sql.json(oldDue as never)}, ${sql.json(due as never)}, 'sync')`;
        if (!quiet) await notify(sql, userId, 'due_changed', `Deadline changed: ${w.title}`, `${course.name}. Was ${dueText(oldDue, tz)}, now ${dueText(due, tz)}.`, `/assignments/${assignmentId}`, `due:${assignmentId}:${due.due_at ?? due.due_date ?? 'none'}`);
      }
      if (titleChanged) await sql`insert into changes (user_id, assignment_id, course_id, kind, old, new, source) values (${userId}, ${assignmentId}, ${course.id}, 'title_changed', ${sql.json({ title: ex.title } as never)}, ${sql.json({ title: w.title } as never)}, 'sync')`;
      if (ex.source_removed) await sql`insert into changes (user_id, assignment_id, course_id, kind, source) values (${userId}, ${assignmentId}, ${course.id}, 'restored', 'sync')`;
      if (autoDone) await sql`insert into changes (user_id, assignment_id, course_id, kind, new, source) values (${userId}, ${assignmentId}, ${course.id}, 'turned_in', ${sql.json({ state: sub?.state } as never)}, 'sync')`;
    }
    // New work has no grade row yet, unless its gradebook twin just handed its grade over (then read it fresh).
    await syncGrade(sql, userId, course, assignmentId, w, sub, due, quiet, stats, now, ex ? gradeRows.get(assignmentId) ?? null : merged.has(assignmentId) ? undefined : null);
  }
  if (untouched.length) await sql`update assignments set last_synced_at = now() where id = any(${untouched})`;

  // Work that disappeared from a complete list: marked removed, never deleted.
  const seen = new Set(works.map(w => w.id));
  for (const [sid, ex] of existing) {
    if (seen.has(sid) || ex.source_removed) continue;
    await sql`update assignments set source_removed = true, last_synced_at = now() where id = ${ex.id}`;
    await sql`insert into changes (user_id, assignment_id, course_id, kind, old, source) values (${userId}, ${ex.id}, ${course.id}, 'removed', ${sql.json({ title: ex.title } as never)}, 'sync')`;
    stats.removed++;
  }
}

async function syncGrade(sql: Sql, userId: string, course: { id: string; name: string }, assignmentId: string, w: GWork, sub: GSub | undefined,
  due: { due_at: string | null; due_date: string | null }, quiet: boolean, stats: SyncStats, now: number, pre?: unknown) {
  // New work has no grade yet; existing work's grade was read with the rest of the class.
  // deno-lint-ignore no-explicit-any
  const g: any = pre !== undefined ? pre : (await sql`select id, state, points_earned, points_possible, source, classroom_earned, classroom_possible from grades where assignment_id = ${assignmentId}`)[0];
  const max = w.maxPoints ?? null;
  const num = (x: unknown) => (x == null ? null : Number(x));
  if (sub?.assignedGrade != null && max != null) {
    const earned = sub.assignedGrade;
    if (!g) {
      await sql`insert into grades (user_id, course_id, assignment_id, state, points_earned, points_possible, source, classroom_earned, classroom_possible, graded_at)
        values (${userId}, ${course.id}, ${assignmentId}, 'graded', ${earned}, ${max}, 'classroom', ${earned}, ${max}, ${sub.updateTime ?? new Date(now).toISOString()})`;
      stats.graded++;
      await sql`insert into changes (user_id, assignment_id, course_id, kind, new, source) values (${userId}, ${assignmentId}, ${course.id}, 'graded', ${sql.json({ earned, possible: max } as never)}, 'sync')`;
      if (!quiet) await notify(sql, userId, 'graded', `Graded: ${w.title}`, `${course.name}: ${await scoreFor(sql, course.id, earned, max)}`, `/grades/${course.id}`, `graded:${assignmentId}:${earned}/${max}`);
    } else if (g.source === 'student' || g.source === 'gradebook') {
      // The student's own entry wins, and so does the teacher's gradebook. Keep what Classroom says beside it.
      if (num(g.classroom_earned) !== earned || num(g.classroom_possible) !== max)
        await sql`update grades set classroom_earned = ${earned}, classroom_possible = ${max} where id = ${g.id}`;
    } else if (g.state !== 'graded' || num(g.points_earned) !== earned || num(g.points_possible) !== max) {
      const first = g.state !== 'graded';
      await sql`update grades set state = 'graded', points_earned = ${earned}, points_possible = ${max}, classroom_earned = ${earned}, classroom_possible = ${max},
        graded_at = ${first ? (sub.updateTime ?? new Date(now).toISOString()) : sql`graded_at`} where id = ${g.id}`;
      if (first) stats.graded++; else stats.regraded++;
      await sql`insert into changes (user_id, assignment_id, course_id, kind, old, new, source) values (${userId}, ${assignmentId}, ${course.id}, ${first ? 'graded' : 'regraded'},
        ${sql.json({ earned: num(g.points_earned), possible: num(g.points_possible), state: g.state } as never)}, ${sql.json({ earned, possible: max } as never)}, 'sync')`;
      if (!quiet) await notify(sql, userId, 'graded', `${first ? 'Graded' : 'Grade changed'}: ${w.title}`, `${course.name}: ${await scoreFor(sql, course.id, earned, max)}`, `/grades/${course.id}`, `graded:${assignmentId}:${earned}/${max}`);
    }
    return;
  }
  if (!max) return;   // not a graded assignment
  // No grade from Classroom. Past due and not turned in is "missing", the same as Classroom shows it. Missing is not zero.
  const dueMs = due.due_at ? +new Date(due.due_at) : due.due_date ? +new Date(due.due_date + 'T23:59:59Z') : null;
  const missing = dueMs != null && dueMs < now && (!sub?.state || OPEN_STATES.has(sub.state));
  const state = missing ? 'missing' : 'ungraded';
  if (!g) {
    await sql`insert into grades (user_id, course_id, assignment_id, state, points_possible, source, classroom_possible)
      values (${userId}, ${course.id}, ${assignmentId}, ${state}, ${max}, 'classroom', ${max})`;
  } else if (g.source === 'classroom' && (g.state !== state || num(g.points_possible) !== max)) {
    // Classroom's grade is gone (the teacher deleted it): so is Inklein's.
    await sql`update grades set state = ${state}, points_earned = null, points_possible = ${max}, classroom_earned = null, classroom_possible = ${max} where id = ${g.id}`;
    if (g.state === 'graded') await sql`insert into changes (user_id, assignment_id, course_id, kind, old, source) values (${userId}, ${assignmentId}, ${course.id}, 'grade_removed', ${sql.json({ earned: num(g.points_earned), possible: num(g.points_possible) } as never)}, 'sync')`;
  } else if (g.classroom_earned != null) {
    // The student's own entry (or the gradebook's) stays, but Classroom no longer says anything beside it.
    await sql`update grades set classroom_earned = null where id = ${g.id}`;
  }
}

export async function notify(sql: Sql, userId: string, kind: string, title: string, body: string | null, url: string | null, dedupeKey: string) {
  const [p] = await sql`select prefs from profiles where id = ${userId}`;
  const off = (p?.prefs?.notifications ?? {}) as Record<string, boolean>;
  if (off[kind] === false) return;
  await sql`insert into notifications (user_id, kind, title, body, url, dedupe_key) values (${userId}, ${kind}, ${title.slice(0, 200)}, ${body}, ${url}, ${dedupeKey})
    on conflict (user_id, dedupe_key) do nothing`;
}

function dueText(d: { due_at: string | null; due_date: string | null }, tz: string): string {
  if (d.due_at) return 'due ' + new Date(d.due_at).toLocaleString('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  if (d.due_date) return 'due ' + new Date(d.due_date + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
  return 'no due date';
}
