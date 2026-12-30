import { isDesktop, onAppLink, openExternal, rememberReturn, takeReturn } from '../lib/desktop';
import { openPicker, selectAllKeys, type PickerSetup } from '../lib/picker';
import { signal } from '@preact/signals';
import { dropPhoto, keepPhoto } from './offline';
/**
 * Every change the student makes. Changes show instantly (optimistic) and are rolled back with a
 * message if the server refuses. Reversible changes offer Undo, and ⌘Z takes back the last one (see undo.ts).
 */
import { assignments, backend, categories, courses, docs, drop, grades, integrations, meetings, notifications, nowMs, photos, policies, profile, put, reload, sessions, skillScores, toast, tz, calendars, periods } from './store';
import type { Assignment, Category, ClassMeeting, Course, Grade, Period, Policy, Prefs, Profile, Session, SkillScoreRow, UserPhoto, WorkPart } from './types';
import { zonedTime } from '@core/dates';
import { DEFAULT_SCALE, TEMPLATES, categoryExamples, guessCategory } from '@core/grades';
import { estimateMinutes, guessDifficulty, guessImportance, guessKind } from '@core/work';
import { dayLabel, localDate } from '../lib/format';
import { nextPart, partNumber, partsOf } from '../lib/parts';
import { capture } from '../lib/motion';
import { dueDayOf, today } from '../lib/derive';
import { forget, remember, toastUndo, type Change } from './undo';
import { askConfirm } from '../ui/kit';
import { pickerIntro } from '../ui/pickintro';

export const fail = (e: unknown) => toast((e as Error).message || 'That didn\'t save.', { tone: 'error' });

/** Work, study time or a grade that was deleted and put back has a new id. Older changes to it still find it. */
const reborn = new Map<string, string>();
function idNow(id: string): string { while (reborn.has(id)) id = reborn.get(id)!; return id; }
const differs = <T extends object>(row: T, patch: Partial<T>) => (Object.keys(patch) as (keyof T)[]).some(k => JSON.stringify(row[k] ?? null) !== JSON.stringify(patch[k] ?? null));
const only = <T extends object>(row: T, patch: Partial<T>) => Object.fromEntries(Object.keys(patch).map(k => [k, row[k as keyof T]])) as Partial<T>;

export async function updateAssignment(id: string, patch: Partial<Assignment>, opts: { undo?: string; choices?: NonNullable<Parameters<typeof toast>[1]>['choices']; quiet?: boolean } = {}) {
  id = idNow(id);
  const prev = assignments.value.find(a => a.id === id);
  if (!prev) return;
  const before = only(prev, patch);
  put(assignments, { ...prev, ...patch });
  const saved = backend.update<Assignment>('assignments', { id }, patch);
  const change = opts.quiet || !(opts.undo || differs(prev, patch)) ? null
    : remember(opts.undo === 'Done' ? `Done: ${prev.title}` : opts.undo ?? `Change to ${prev.title}`, () => { capture(document.querySelector('.page'), id); return updateAssignment(id, before); }, { saved });
  try {
    put(assignments, await saved);
    if (opts.undo) toastUndo(opts.undo, change, { choices: opts.choices, ms: opts.choices ? 9000 : undefined });
  } catch (e) { forget(change); put(assignments, prev); fail(e); }
}

export function setDone(a: Assignment, done: boolean) {
  backend.track(done ? 'assignment.done' : 'assignment.undone');
  const ask = done && shouldAskTime(a);
  return updateAssignment(a.id, { status: done ? 'done' : 'todo', completed_at: done ? new Date(nowMs()).toISOString() : null },
    { undo: done ? (ask ? 'Done' : `Done: ${a.title}`) : undefined, choices: ask ? { lead: 'Took', options: timeChoices(a).map(m => ({ label: fmtShort(m), run: () => recordTime(a, m) })) } : undefined });
}

/** Finish many tasks at once, with one Undo that puts every one back as it was. Only in Inklein: nothing is turned in. */
export async function setManyDone(list: Assignment[]) {
  const before = list.map(a => ({ id: a.id, status: a.status, completed_at: a.completed_at }));
  const show = (rows: Pick<Assignment, 'id' | 'status' | 'completed_at'>[]) => {
    const m = new Map(rows.map(r => [r.id, r]));
    capture(document.querySelector('.page'));
    assignments.value = assignments.value.map(a => m.has(a.id) ? { ...a, status: m.get(a.id)!.status, completed_at: m.get(a.id)!.completed_at } : a);
  };
  const patch = { status: 'done' as const, completed_at: new Date(nowMs()).toISOString() };
  const after = before.map(b => ({ id: b.id, ...patch }));
  const undo = async () => {
    show(before);
    try {
      for (const s of new Set(before.map(b => b.status)))
        await backend.updateMany<Assignment>('assignments', before.filter(b => b.status === s).map(b => b.id), { status: s, completed_at: null });
      backend.track('assignment.many_undone', { n: list.length });
    } catch (e) { fail(e); reload(); }   // part of it may have saved, so show what the server has
  };
  show(after);
  try {
    await backend.updateMany<Assignment>('assignments', before.map(b => b.id), patch);
    backend.track('assignment.many_done', { n: list.length });
    toastUndo(`Marked ${list.length} as done`, undo, { ms: 12000 });
  } catch (e) { show(before); fail(e); reload(); }
}

/* ---------- learning how long work takes ----------
   Estimates start from typical times and move toward how long the student's own work took (core/work). The only
   way to learn that is to ask, so finishing a task can offer one-tap answers inside the Done message. It asks
   while a class's kind of work is still being learned, then only now and then, and backs off if ignored. */
const ASK_KEY = 'ik.askTime';
function askState(): { ignored: number } { try { return JSON.parse(localStorage.getItem(ASK_KEY) || '{"ignored":0}'); } catch { return { ignored: 0 }; } }
function setAskState(s: { ignored: number }) { try { localStorage.setItem(ASK_KEY, JSON.stringify(s)); } catch { /* private mode */ } }

export function shouldAskTime(a: Assignment): boolean {
  if (profile.value?.prefs?.askTime === false || a.actual_minutes || !a.est_minutes) return false;
  const known = assignments.value.filter(x => x.actual_minutes && x.course_id === a.course_id && x.kind === a.kind).length;
  const st = askState();
  // Count this as ignored until it's answered; an answer resets the count.
  const hash = [...a.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const ask = known < 3 ? st.ignored < 4 || hash % 3 === 0 : hash % (st.ignored >= 4 ? 8 : 4) === 0;
  if (ask) setAskState({ ignored: st.ignored + 1 });
  return ask;
}

/** Four answers around the estimate: half, about right, half again, double. Rounded the way people say times. */
export function timeChoices(a: Assignment): number[] {
  const e = a.est_minutes ?? 30;
  const nice = (m: number) => m < 60 ? Math.max(5, Math.round(m / 5) * 5) : Math.round(m / 15) * 15;
  return [...new Set([e * .5, e, e * 1.5, e * 2].map(nice))];
}
const fmtShort = (m: number) => m < 60 ? `${m}m` : m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`;

export async function recordTime(a: Assignment, minutes: number) {
  setAskState({ ignored: 0 });
  backend.track('assignment.time', { minutes, est: a.est_minutes });
  await updateAssignment(a.id, { actual_minutes: minutes }, { quiet: true });   // part of finishing it, not a change of its own
  // Re-estimate this class's open work that Inklein estimated (never times the student set).
  const past = assignments.value.filter(x => x.actual_minutes).map(x => ({ title: x.title, courseId: x.course_id, kind: x.kind, estMinutes: x.est_minutes, actualMinutes: x.actual_minutes }));
  const open = assignments.value.filter(x => x.status !== 'done' && x.course_id === a.course_id && x.est_source !== 'student' && !x.hidden).slice(0, 40);
  let moved = 0;
  for (const x of open) {
    const e = estimateMinutes({ title: x.title, courseId: x.course_id, kind: x.kind, difficulty: x.difficulty }, past);
    if (x.est_minutes != null && Math.abs(e.minutes - x.est_minutes) < 5) continue;
    try { put(assignments, await backend.update<Assignment>('assignments', { id: x.id }, { est_minutes: e.minutes, est_source: 'estimated' })); moved++; } catch { /* next sync will try */ }
  }
  if (moved) toast(`Updated ${moved} time ${moved === 1 ? 'estimate' : 'estimates'} to fit your pace`, { ms: 2600 });
}

/** Planning work for after its deadline is allowed, but only on purpose. The deadline itself never moves. */
export async function okAfterDue(list: Assignment[], day: string | null): Promise<boolean> {
  if (!day) return true;
  const late = list.filter(a => { const d = dueDayOf(a); return a.status !== 'done' && !!d && day > d; });
  if (!late.length) return true;
  const one = late[0], due = dueDayOf(one)!;
  return askConfirm(late.length === 1 ? 'Plan it for after it\'s due?' : `Plan ${late.length} tasks for after they're due?`, {
    body: late.length === 1
      ? `${one.title} is due ${dayLabel(due, today.value, { long: true })}. That deadline stays the same; this only changes the day you plan to work on it.`
      : 'Their deadlines stay the same; this only changes the day you plan to work on them.',
    ok: 'Plan it anyway',
  });
}

/**
 * The student sets a deadline (date, and optionally a time). For work read from a document this marks the
 * deadline as theirs, so a later read of the document doesn't undo it.
 */
export function setDue(a: Assignment, day: string | null, time: string | null) {
  const mine = a.source === 'syllabus' ? { due_time_source: 'student' as const } : {};
  if (!day) return updateAssignment(a.id, { due_date: null, due_at: null, ...mine });
  if (!time) return updateAssignment(a.id, { due_date: day, due_at: null, ...mine });
  const [h, m] = time.split(':').map(Number);
  return updateAssignment(a.id, { due_date: null, due_at: zonedTime(day, h * 60 + m, tz.value).toISOString(), ...mine });
}

/** Replace a class's weekly times with the student's own, then re-time its document work to match. */
export async function saveClassTimes(courseId: string, rows: { weekday: number; start_min: number; end_min: number }[]) {
  const old = meetings.value.filter(m => m.course_id === courseId);
  try {
    for (const m of old) await backend.remove('class_meetings', { id: m.id });
    const made: ClassMeeting[] = [];
    for (const r of rows) made.push(await backend.insert<ClassMeeting>('class_meetings', { course_id: courseId, ...r, source: 'student' }));
    meetings.value = [...meetings.value.filter(m => m.course_id !== courseId), ...made];
    const r = await backend.fn<{ retimed: number }>('docs', '/retime', { courseId }).catch(() => ({ retimed: 0 }));
    if (r.retimed) await reload();
    toast(r.retimed ? `Saved. ${r.retimed} deadline${r.retimed === 1 ? '' : 's'} now at the start of class.` : 'Saved class times');
    return true;
  } catch (e) { fail(e); await reload(); return false; }
}

const inWords = (day: string) => dayLabel(day, today.value, { long: true }).toLowerCase().replace(/^(mon|tue|wed|thu|fri|sat|sun)/, m => m[0].toUpperCase() + m.slice(1));

/** Plans work for a day. Never changes the official deadline. Split work moves one part: the one given, or the next to do. */
export async function planFor(a: Assignment, day: string | null, part?: number) {
  if (!(await okAfterDue([a], day))) return;
  backend.track('assignment.planned');
  const parts = partsOf(assignments.value.find(x => x.id === a.id) ?? a);
  if (parts && day) {
    const k = part ?? nextPart(parts);
    return updateAssignment(a.id, { work_parts: parts.map((p, i) => (i === k ? { ...p, day } : p)) }, { undo: `Part ${partNumber(parts, k)} planned for ${inWords(day)}` });
  }
  return updateAssignment(a.id, { planned_on: day }, { undo: day ? `Planned for ${inWords(day)}` : 'Removed from your plan' });
}

/** Split work into smaller work times, or (null) put it back together. The parts replace the one day it was planned for. */
export function splitWork(a: Assignment, parts: WorkPart[] | null) {
  backend.track(parts ? 'assignment.split' : 'assignment.unsplit', { n: parts?.length ?? 0 });
  return updateAssignment(a.id, { work_parts: parts, planned_on: null }, { undo: parts ? `Split into ${parts.length} work times` : 'Back in one piece' });
}

/** Finish one part. Finishing the last one finishes the assignment. */
export function setPartDone(old: Assignment, k: number, done: boolean) {
  // As it is now: two parts ticked quickly each finish their animation later, and the second mustn't undo the first.
  const a = assignments.value.find(x => x.id === old.id) ?? old;
  const parts = partsOf(a);
  if (!parts) return setDone(a, done);
  if (done && parts.every((p, i) => i === k || p.done_on)) return setDone(a, true);
  if (done) backend.track('assignment.part_done');
  const next = parts.map((p, i) => (i === k ? { ...p, done_on: done ? localDate(nowMs(), tz.value) : null } : p));
  return updateAssignment(a.id, { work_parts: next }, { undo: done ? `Part ${partNumber(next, k)} of ${parts.length} done` : undefined });
}

export async function addAssignment(row: Partial<Assignment> & { title: string }, points?: number | null) {
  const k = row.kind ?? guessKind(row.title).kind;
  const catId = row.category_id ?? (row.course_id ? suggestCategory(row.course_id, row.title, points) : null);
  const imp = guessImportance({ title: row.title, kind: k, maxPoints: points });
  const diff = guessDifficulty({ kind: k });
  const est = estimateMinutes({ title: row.title, courseId: row.course_id ?? null, kind: k, difficulty: row.difficulty ?? diff.value },
    assignments.value.filter(a => a.actual_minutes).map(a => ({ title: a.title, courseId: a.course_id, kind: a.kind, estMinutes: a.est_minutes, actualMinutes: a.actual_minutes })));
  const full: Partial<Assignment> = {
    source: 'manual', kind: k, category_id: catId, category_source: catId ? (row.category_id ? 'student' : 'auto') : null,
    importance: row.importance ?? imp.value, importance_source: row.importance ? 'student' : 'estimated',
    difficulty: row.difficulty ?? diff.value, difficulty_source: row.difficulty ? 'student' : 'estimated',
    est_minutes: row.est_minutes ?? est.minutes, est_source: row.est_minutes ? 'student' : 'estimated',
    max_points: points ?? null, counts_for_grade: row.counts_for_grade ?? !!points, ...row,
  };
  try {
    const a = await backend.insert<Assignment>('assignments', full);
    put(assignments, a);
    if (points && a.course_id) put(grades, await backend.insert<Grade>('grades', { course_id: a.course_id, assignment_id: a.id, state: 'ungraded', points_possible: points }));
    backend.track('assignment.created');
    remember(`Added: ${a.title}`, () => takeOut(a.id));
    toast(`Added: ${a.title}`);
    return a;
  } catch (e) { fail(e); return null; }
}

/** Undo adding work: out it goes, with its grade. */
async function takeOut(id: string) {
  const a = assignments.value.find(x => x.id === idNow(id));
  if (!a) return;
  const g = grades.value.find(x => x.assignment_id === a.id);
  drop(assignments, a.id); if (g) drop(grades, g.id);
  try { await backend.remove('assignments', { id: a.id }); } catch (e) { put(assignments, a); if (g) put(grades, g); fail(e); }
}

/** Imported work is hidden (sync would bring it back if deleted); your own work is deleted. Both can be undone. */
export async function removeAssignment(a: Assignment) {
  if (a.source === 'classroom') { await updateAssignment(a.id, { hidden: true }, { undo: `Hidden: ${a.title}` }); return; }
  const g = grades.value.find(x => x.assignment_id === a.id);
  drop(assignments, a.id); if (g) drop(grades, g.id);
  try {
    await backend.remove('assignments', { id: a.id });
    toastUndo(`Deleted: ${a.title}`, async () => {
      try {
      const { id: _i, created_at: _c, updated_at: _u, ...rest } = a;
      const back = await backend.insert<Assignment>('assignments', rest); put(assignments, back); reborn.set(a.id, back.id);
      if (g) { const { id: _g, created_at: _gc, updated_at: _gu, source: _s, classroom_earned: _ce, classroom_possible: _cp, ...gr } = g; put(grades, await backend.insert<Grade>('grades', { ...gr, assignment_id: back.id })); }
      } catch (e) { fail(e); }
    });
  } catch (e) { put(assignments, a); if (g) put(grades, g); fail(e); }
}

// ---------------------------------------------------------------------------
// Grades
// ---------------------------------------------------------------------------

/** Where a grade came from, unless the student entered it: undoing hands it back, so later grades keep arriving. */
const from = (g: Grade): Partial<Grade> => (g.source === 'student' ? {} : { source: g.source });

/** Undo a grade change: back to what it said, or no grade at all (null). */
async function regrade(assignmentId: string, was: Partial<Grade> | null) {
  const g = grades.value.find(x => x.assignment_id === idNow(assignmentId));
  if (!g) return;
  if (was) put(grades, { ...g, ...was }); else drop(grades, g.id);
  try {
    if (was) put(grades, await backend.update<Grade>('grades', { id: g.id }, was));
    else await backend.remove('grades', { id: g.id });
  } catch (e) { put(grades, g); fail(e); }
}

export async function saveGrade(a: Assignment, patch: Partial<Grade>) {
  if (!a.course_id) return;
  const g = grades.value.find(x => x.assignment_id === a.id);
  let change: Change | null = null;
  try {
    if (g) {
      put(grades, { ...g, ...patch, source: 'student' });
      const saved = backend.update<Grade>('grades', { id: g.id }, patch);
      if (differs(g, patch)) change = remember(`Grade for ${a.title}`, () => regrade(a.id, { ...only(g, patch), ...from(g) }), { saved });
      put(grades, await saved);
    } else {
      const saved = backend.insert<Grade>('grades', { course_id: a.course_id, assignment_id: a.id, points_possible: a.max_points, ...patch });
      change = remember(`Grade for ${a.title}`, () => regrade(a.id, null), { saved });
      put(grades, await saved);
    }
    backend.track('grade.saved');
  } catch (e) { forget(change); if (g) put(grades, g); fail(e); }
}

export async function deleteGrade(a: Assignment) {
  const g = grades.value.find(x => x.assignment_id === a.id);
  if (!g) return;
  drop(grades, g.id);
  try { await backend.remove('grades', { id: g.id });
    toastUndo('Grade removed', async () => {
      const { id: _g, created_at: _gc, updated_at: _gu, source: _s, classroom_earned: _ce, classroom_possible: _cp, ...gr } = g;
      try {
        const back = await backend.insert<Grade>('grades', { ...gr, assignment_id: idNow(a.id) });
        put(grades, g.source === 'student' ? back : await backend.update<Grade>('grades', { id: back.id }, from(g)));
      } catch (e) { fail(e); }
    });
  }
  catch (e) { put(grades, g); fail(e); }
}

/** The category Inklein would sort a piece of work into, from its title and how this class's work is already sorted. */
export function suggestCategory(courseId: string, title: string, points?: number | null): string | null {
  const cats = categories.value.filter(c => c.course_id === courseId);
  return guessCategory(title, cats.map(c => ({ id: c.id, name: c.name, matchTerms: c.match_terms, extraCredit: c.is_extra_credit })), { maxPoints: points, examples: categoryExamples(assignments.value, courseId) });
}

/**
 * A gradebook entry that isn't in Classroom (a quiz your teacher graded on paper). categoryId is the category the
 * student picked (null: none); left undefined, Inklein sorts it by its title and may sort it better later.
 */
export async function addGradeEntry(courseId: string, title: string, g: Partial<Grade> & { points_possible?: number | null }, categoryId: string | null | undefined, date: string | null, period: string | null = null) {
  const cat = categoryId === undefined ? suggestCategory(courseId, title, g.points_possible) : categoryId;
  try {
    const a = await backend.insert<Assignment>('assignments', { course_id: courseId, source: 'manual', title, category_id: cat, category_source: categoryId !== undefined ? 'student' : cat ? 'auto' : null,
      due_date: date, ...(period ? { period_key: period } : {}), status: 'done', counts_for_grade: true, max_points: g.points_possible ?? null, kind: guessKind(title).kind, completed_at: new Date().toISOString() });
    put(assignments, a);
    put(grades, await backend.insert<Grade>('grades', { course_id: courseId, assignment_id: a.id, ...g }));
    backend.track('grade.added');
    remember(`Added grade: ${title}`, () => takeOut(a.id));
    toast(`Added grade: ${title}`);
  } catch (e) { fail(e); }
}

export async function savePolicy(courseId: string, patch: Partial<Policy>) {
  const p = policies.value.find(x => x.course_id === courseId);
  try {
    const row = p ? await backend.update<Policy>('grading_policies', { course_id: courseId }, patch) : await backend.insert<Policy>('grading_policies', { course_id: courseId, ...patch });
    policies.value = [...policies.value.filter(x => x.course_id !== courseId), row];
    backend.track('policy.saved');
  } catch (e) { fail(e); }
}

export async function saveCategory(c: Partial<Category> & { course_id: string }) {
  try {
    const row = c.id ? await backend.update<Category>('grading_categories', { id: c.id }, c) : await backend.insert<Category>('grading_categories', { sort: categories.value.length, ...c });
    put(categories, row);
    return row;
  } catch (e) { fail(e); return null; }
}

export async function deleteCategory(id: string) {
  const c = categories.value.find(x => x.id === id);
  drop(categories, id);
  try { await backend.remove('grading_categories', { id }); assignments.value = assignments.value.map(a => (a.category_id === id ? { ...a, category_id: null } : a)); }
  catch (e) { if (c) put(categories, c); fail(e); }
}

/** Replace a class's categories with a template, then sort existing work into them. */
export async function applyTemplate(courseId: string, templateId: string) {
  const t = TEMPLATES.find(x => x.id === templateId);
  if (!t) return;
  for (const c of categories.value.filter(x => x.course_id === courseId)) await deleteCategory(c.id);
  const made: Category[] = [];
  for (const [i, c] of t.categories.entries()) { const row = await saveCategory({ course_id: courseId, name: c.name, weight: c.weight, multiplier: c.multiplier ?? 1, drop_lowest: c.dropLowest ?? 0, match_terms: c.terms, sort: i }); if (row) made.push(row); }
  await savePolicy(courseId, { method: t.method, source: 'template', ...(t.method === 'standards' ? { category_average: 'mean' as const } : {}) });
  if (made.length) {
    for (const a of assignments.value.filter(x => x.course_id === courseId && x.counts_for_grade)) {
      const cid = guessCategory(a.title, made.map(m => ({ id: m.id, name: m.name, matchTerms: m.match_terms, extraCredit: m.is_extra_credit })), { maxPoints: a.max_points, workType: a.work_type });
      if (cid && a.category_id !== cid) await updateAssignment(a.id, { category_id: cid, category_source: 'auto' }, { quiet: true });
    }
  }
  toast(t.method === 'standards' ? 'Summatives count 2×, formatives 1×' : `Applied “${t.name}”`);
}

// ---------------------------------------------------------------------------
// Classes, profile, settings
// ---------------------------------------------------------------------------

export async function updateCourse(id: string, patch: Partial<Course>) {
  const prev = courses.value.find(c => c.id === id);
  if (!prev) return;
  put(courses, { ...prev, ...patch });
  const saved = backend.update<Course>('courses', { id }, patch);
  const change = differs(prev, patch) ? remember(`Change to ${prev.nickname ?? prev.name}`, () => updateCourse(id, only(prev, patch)), { saved }) : null;
  try { put(courses, await saved); } catch (e) { forget(change); put(courses, prev); fail(e); }
}

/** Read the gradebook just linked to a class, now, and say what came of it. */
export async function readLinkedGradebook(courseId: string) {
  toast('Reading the gradebook…');
  try {
    const r = await backend.fn<{ status: 'read' | 'problem' | 'hidden'; grades: number; message: string | null }>('docs', '/linked', { courseId });
    await reload();
    if (r.message) toast(r.message, { tone: 'error', ms: 9000 });
    else toast(`Gradebook read. ${r.grades} grade${r.grades === 1 ? '' : 's'} from it.`);
  } catch (e) { fail(e); }
}

/** Delete a class the student added (Classroom classes are hidden instead). Its work and grades go with it. */
export async function removeCourse(c: Course) {
  if (c.source === 'classroom') return updateCourse(c.id, { hidden: true });
  try {
    await backend.remove('courses', { id: c.id });
    await reload();
    toast(`Deleted ${c.nickname ?? c.name}`);
  } catch (e) { fail(e); }
}

export async function addCourse(name: string, color: string) {
  try {
    const c = await backend.insert<Course>('courses', { source: 'manual', name, color });
    put(courses, c);
    const p = await backend.insert<Policy>('grading_policies', { course_id: c.id });
    policies.value = [...policies.value, p];
    return c;
  } catch (e) { fail(e); return null; }
}

export async function updateProfile(patch: Partial<Profile>) {
  const prev = profile.value;
  if (!prev) return;
  profile.value = { ...prev, ...patch };
  try { profile.value = await backend.update<Profile>('profiles', { id: prev.id }, patch); } catch (e) { profile.value = prev; fail(e); }
}
export const updatePrefs = (patch: Partial<Prefs>) => updateProfile({ prefs: { ...(profile.value?.prefs ?? {}), ...patch } });

// ---------- the student's own photos ----------
/** Scale a picture down to `width` and encode it, so a phone photo doesn't weigh megabytes. */
async function shrink(src: Blob, width: number, quality: number): Promise<string> {
  const img = await createImageBitmap(src);
  const w = Math.min(width, img.width), h = Math.round(img.height * w / img.width);
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  c.getContext('2d')!.drawImage(img, 0, 0, w, h);
  const webp = c.toDataURL('image/webp', quality);
  return webp.startsWith('data:image/webp') ? webp : c.toDataURL('image/jpeg', quality);
}

/** Adds a photo to the account (a small preview plus a full copy) and returns it. */
export async function addPhoto(file: Blob, label = ''): Promise<UserPhoto | null> {
  try {
    let data = await shrink(file, 1600, 0.8);
    if (data.length > 1_150_000) data = await shrink(file, 1280, 0.7);
    const thumb = await shrink(file, 360, 0.7);
    const row = await backend.insert<UserPhoto>('user_photos', { label: label.slice(0, 80), thumb, data });
    put(photos, { ...row, data: undefined });
    void keepPhoto(row.id, data);
    return row;
  } catch (e) { fail(e); return null; }
}

export async function removePhoto(p: UserPhoto) {
  drop(photos, p.id);
  dropPhoto(p.id);
  try { await backend.remove('user_photos', { id: p.id }); } catch (e) { put(photos, p); fail(e); }
}

/** Photos used to live on one device only. Move one into the account the first time it's seen. */
export async function moveDevicePhoto() {
  const look = profile.value?.prefs?.look;
  let mine: string | null = null;
  try { mine = localStorage.getItem('inklein.photo'); mine = mine ? JSON.parse(mine) : null; } catch { return; }
  if (!mine || look?.photo !== 'mine') return;
  const row = await addPhoto(await (await fetch(mine)).blob(), 'My photo');
  if (!row) return;
  try { localStorage.removeItem('inklein.photo'); } catch { /* fine */ }
  await updatePrefs({ look: { ...(profile.value?.prefs?.look ?? {}), photo: 'user:' + row.id } });
}

export async function savePeriod(p: Partial<Period>) {
  try { const row = p.id ? await backend.update<Period>('grading_periods', { id: p.id }, p) : await backend.insert<Period>('grading_periods', p); put(periods, row); }
  catch (e) { fail(e); }
}
export async function deletePeriod(id: string) { drop(periods, id); try { await backend.remove('grading_periods', { id }); } catch (e) { fail(e); } }

export async function setCalendarIncluded(calendarId: string, included: boolean) {
  calendars.value = calendars.value.map(c => (c.calendar_id === calendarId ? { ...c, included } : c));
  try { await backend.update('calendars', { calendar_id: calendarId }, { included }); await backend.fn('calendar', '/refresh'); await reload(); } catch (e) { fail(e); }
}

// ---------------------------------------------------------------------------
// Study sessions
// ---------------------------------------------------------------------------

let inviting = 0;
/** Have Google Calendar email guests about what changed. A removal waits until its Undo is gone. */
export function sendInvites(wait = 300) {
  clearTimeout(inviting);
  inviting = window.setTimeout(async () => {
    try {
      const r = await backend.fn<{ sent: number; updated: number; cancelled: number; failed: number }>('calendar', '/invites');
      if (r.failed) toast('Google Calendar couldn\'t send an invitation. Check the email addresses.', { tone: 'error' });
      else if (r.sent) toast('Invitation sent');
      else if (r.updated || r.cancelled) toast('Guests notified');
    } catch (e) { fail(e); }
  }, wait);
}
const hasGuests = (...s: (Partial<Session> | undefined)[]) => s.some(x => x?.guests?.length);

/** Undo adding study time or an event. */
async function unschedule(was: string) {
  const s = sessions.value.find(x => x.id === idNow(was));
  if (!s) return;
  drop(sessions, s.id);
  try { await backend.remove('study_sessions', { id: s.id }); if (hasGuests(s)) sendInvites(); }
  catch (e) { put(sessions, s); fail(e); }
}

export async function addSession(s: Partial<Session>) {
  try { const row = await backend.insert<Session>('study_sessions', s); put(sessions, row); remember(row.source === 'event' ? 'Event added' : 'Study time added', () => unschedule(row.id)); backend.track('session.created'); if (hasGuests(row)) sendInvites(); return row; }
  catch (e) { fail(e); return null; }
}
export async function moveSession(id: string, starts_at: string, ends_at: string) {
  id = idNow(id);
  const prev = sessions.value.find(s => s.id === id);
  if (!prev) return;
  put(sessions, { ...prev, starts_at, ends_at });
  const saved = backend.update<Session>('study_sessions', { id }, { starts_at, ends_at });
  const change = differs(prev, { starts_at, ends_at }) ? remember(prev.source === 'event' ? 'Event moved' : 'Study time moved', () => moveSession(id, prev.starts_at, prev.ends_at), { saved }) : null;
  try { put(sessions, await saved); if (hasGuests(prev)) sendInvites(2500); }
  catch (e) { forget(change); put(sessions, prev); fail(e); }
}
export async function updateSession(id: string, patch: Partial<Session>) {
  id = idNow(id);
  const prev = sessions.value.find(s => s.id === id);
  if (!prev) return;
  put(sessions, { ...prev, ...patch });
  const saved = backend.update<Session>('study_sessions', { id }, patch);
  const change = differs(prev, patch) ? remember(prev.source === 'event' ? 'Event changed' : 'Study time changed', () => updateSession(id, only(prev, patch)), { saved }) : null;
  try { put(sessions, await saved); if (hasGuests(prev, patch)) sendInvites(); }
  catch (e) { forget(change); put(sessions, prev); fail(e); }
}
export async function removeSession(id: string) {
  const prev = sessions.value.find(s => s.id === id);
  drop(sessions, id);
  try {
    await backend.remove('study_sessions', { id });
    if (hasGuests(prev)) sendInvites(7500);
    if (prev) toastUndo(prev.source === 'event' ? 'Event removed' : 'Study time removed', async () => {
      const { id: _i, created_at: _c, updated_at: _u, gcal_event_id: _g, gcal_synced_at: _gs, ...rest } = prev;
      const back = await addSession(rest); if (back) reborn.set(id, back.id);
    });
  } catch (e) { if (prev) put(sessions, prev); fail(e); }
}

// ---------------------------------------------------------------------------
// Google
// ---------------------------------------------------------------------------

export async function connectGoogle(service: 'classroom' | 'calendar' | 'drive' | 'all', returnTo = '/settings/connections') {
  try {
    // The desktop app connects in the browser, which comes back through /desktop and an inklein:// link.
    const { url } = await backend.fn<{ url: string }>('google', '/connect', { service, returnTo: isDesktop && backend.kind !== 'mock' ? '/desktop' : returnTo });
    backend.track('integration.connect_started', { service });
    if (url.startsWith('#')) { location.hash = url.slice(1); await reload(); }
    else if (isDesktop) { rememberReturn(returnTo); await openExternal(url); toast('Finish in your browser. Inklein picks up when you come back.', { ms: 8000 }); }
    else location.href = url;
  } catch (e) { fail(e); }
}

// Back from connecting Google in the browser (desktop app): go where the student was, with Google's answer.
if (isDesktop) onAppLink(async u => {
  if (u.host !== 'connected') return;
  const to = takeReturn() ?? '/settings/connections';
  location.hash = to + (to.includes('?') ? '&' : '?') + u.searchParams.toString();
  await reload();
});

export async function disconnectGoogle(service: 'classroom' | 'calendar' | 'drive') {
  try { await backend.fn('google', '/disconnect', { service }); await reload(); toast('Disconnected'); } catch (e) { fail(e); }
}

/** True while a sync Inklein started by itself is running (the "Updated…" line shows it). */
export const syncing = signal(false);
let lastAuto = 0, autoRetried = false;
/** How fresh each kind of automatic sync wants things: opening or refreshing the app always syncs (unless one just ran). */
const FRESH: Record<'open' | 'return' | 'page' | 'tick', number> = { open: 15_000, return: 45_000, page: 3 * 60_000, tick: 100_000 };
/**
 * Keep Classroom, Calendar, course documents and gradebooks up to date without the student asking: when the app
 * opens or is refreshed, when it comes back online or into view, when they move to another main page, and every
 * couple of minutes while it's open. Changes the server finds in the background arrive by themselves (see
 * listenLive). Errors retry once.
 */
export async function autoSync(reason: 'open' | 'return' | 'page' | 'tick') {
  const c = integrationFor('classroom');
  if (!c || (c.status !== 'connected' && c.status !== 'failing')) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const age = Date.now() - (c.last_success_at ? +new Date(c.last_success_at) : 0);
  if (age < FRESH[reason] || Date.now() - lastAuto < FRESH[reason] || syncing.value) return;
  lastAuto = Date.now(); syncing.value = true;
  try {
    const r = await backend.fn<{ docs?: { reading: number; waiting: number } }>('sync', '', { auto: true });
    await reload();
    autoRetried = false;
    // Without live updates (or if they drop), pick up what the background reading finds.
    if (!liveOn && r.docs?.reading) for (const s of [30, 90]) setTimeout(() => { reload().catch(() => {}); }, s * 1000);
  } catch {
    if (!autoRetried) { autoRetried = true; setTimeout(() => { lastAuto = 0; autoSync(reason); }, 60_000); }
  } finally { syncing.value = false; }
}

let liveOn = false, liveStop: (() => void) | null = null, liveTimer: ReturnType<typeof setTimeout> | null = null;
/**
 * Hear about what the server changes in the background (a scheduled sync, a course document read, a gradebook
 * filled in, a notification) and reload once things settle, so the page updates without a sync button.
 */
export function listenLive() {
  liveStop?.();
  liveOn = false;
  if (!backend.live) return;
  liveStop = backend.live(() => {
    liveOn = true;
    if (liveTimer) clearTimeout(liveTimer);
    // Wait for a burst of changes to finish (a sync writes many rows), then load once.
    liveTimer = setTimeout(() => { liveTimer = null; if (!syncing.value) reload().catch(() => {}); }, 1500);
  });
  liveOn = true;
}

export async function syncNow(services?: string[]) {
  try {
    const r = await backend.fn<{ classroom?: { status: string; error?: string }; docs?: { reading: number; waiting: number } }>('sync', '', { services });
    await reload();
    const c = r.classroom, d = r.docs;
    if (c?.status === 'error') toast(`Sync problem: ${c.error}`, { tone: 'error' });
    else if (c?.status === 'already_running') toast('A sync is already running.');
    else if (d?.reading) {
      toast(`Up to date. Reading ${d.reading === 1 ? '1 course document' : `${d.reading} course documents`} for grading and new work.`, { ms: 6000 });
      // The server reads them in the background; what it finds arrives by itself (or, without live updates, here).
      if (!liveOn) for (const s of [20, 45, 90, 150]) setTimeout(() => { reload().catch(() => {}); }, s * 1000);
    }
    else toast('Up to date');
  } catch (e) { fail(e); }
}

export async function pushPlanToCalendar() {
  try { const r = await backend.fn<{ created: number; updated: number; deleted: number }>('calendar', '/push'); toast(`Google Calendar updated: ${r.created} added, ${r.updated} changed, ${r.deleted} removed.`); await reload(); }
  catch (e) { fail(e); }
}

export async function markRead(ids: string[]) {
  const at = new Date().toISOString();
  notifications.value = notifications.value.map(n => (ids.includes(n.id) ? { ...n, read_at: at } : n));
  for (const id of ids) backend.update('notifications', { id }, { read_at: at }).catch(() => {});
}

export const integrationFor = (s: string) => integrations.value.find(i => i.service === s);

// ---------------------------------------------------------------------------
// Course documents: last-resort controls. Inklein finds and reads documents by itself on every sync.
// ---------------------------------------------------------------------------

export interface DocOutcome { docId: string; status: string; role: string; grading: boolean; usedForGrading: boolean; work: number; added: number; waiting: boolean; message: string | null }

/** What a read found, in one sentence. */
export function outcomeText(r: DocOutcome): string {
  if (r.message) return r.message;
  if (r.waiting) return 'The reading service is busy. Inklein will finish reading it in the background.';
  const parts = [r.usedForGrading ? 'set up the grading' : r.grading ? 'found a grading breakdown (another document is used)' : '', r.added ? `added ${r.added} assignment${r.added === 1 ? '' : 's'}` : r.work ? `found ${r.work} dated item${r.work === 1 ? '' : 's'} already in your list` : ''].filter(Boolean);
  return parts.length ? `Read it and ${parts.join(' and ')}.` : 'Read it. It has no grading breakdown or dated work.';
}

export async function addDocLink(courseId: string, url: string): Promise<DocOutcome | null> {
  try {
    let r = await backend.fn<DocOutcome & { docId: string }>('docs', '/add', { courseId, url });
    // Inklein opens only files the student picked for it (drive.file): a new link goes through the picker once.
    if (r.status === 'no_access') {
      const id = docs.value.find(d => d.id === r.docId)?.file_id ?? googleIdOf(url);
      if (id && await chooseDocs(courseId, [id])) r = { ...r, status: 'read', message: 'Read it.' };
    }
    await reload(); backend.track('docs.add', { via: 'link' }); return r;
  }
  catch (e) { fail(e); return null; }
}
const googleIdOf = (url: string) => /\/d\/([\w-]{10,})/.exec(url)?.[1] ?? null;

/**
 * Google's file picker: the student shares class files with Inklein (drive.file), the ones Inklein found already
 * selected. With onlyIds, the picker shows just those. Returns true when files were picked and read.
 */
export async function chooseDocs(courseId?: string, onlyIds?: string[]): Promise<boolean> {
  try {
    const setup = await backend.fn<PickerSetup & { token: string | null }>('docs', '/picker', { courseId });
    const files = onlyIds ? onlyIds.map(id => ({ id, title: setup.files.find(f => f.id === id)?.title ?? null })) : setup.files;
    if (setup.token && files.length) {
      const n = files.length, keys = selectAllKeys();
      const go = await askConfirm(n === 1 ? 'Give Inklein access to this file' : `Give Inklein access to ${n} class files`, {
        body: pickerIntro(n, keys),
        ok: 'Open Google',
      });
      if (!go) return false;
    }
    // The demo has no Google: it acts as if every file was picked.
    const chosen = setup.token ? await openPicker({ ...setup, token: setup.token, files }) : files.map(f => ({ id: f.id, name: f.title ?? undefined }));
    if (!chosen.length) return false;
    const r = await backend.fn<{ matched: number; added: number; read: number; work: number }>('docs', '/picked', { courseId, files: chosen });
    await reload();
    backend.track('docs.picked', { n: chosen.length });
    toast(`Inklein can read ${chosen.length} file${chosen.length === 1 ? '' : 's'} now${r.work ? `. ${r.work} assignment${r.work === 1 ? '' : 's'} added` : ''}.`);
    return true;
  } catch (e) { fail(e); return false; }
}

async function fileData(f: File): Promise<string> {
  return await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error('Couldn\'t read that file.')); r.readAsDataURL(f); });
}

/** Upload a file to a class (or a copy of a Classroom PDF, replacing it). */
export async function uploadDoc(courseId: string, f: File, replaces?: string): Promise<DocOutcome | null> {
  if (f.size > 6_000_000) { toast('That file is over 6 MB. Try a smaller copy, or add it as a Google Doc link.', { tone: 'error' }); return null; }
  try {
    const r = await backend.fn<DocOutcome>('docs', '/upload', { courseId, name: f.name, mime: f.type, data: await fileData(f), replaces });
    await reload(); backend.track('docs.add', { via: 'upload' }); return r;
  } catch (e) { fail(e); return null; }
}

export async function ignoreDoc(courseId: string, docId: string, ignored: boolean) {
  docs.value = docs.value.map(d => (d.id === docId ? { ...d, ignored } : d));
  try { await backend.fn('docs', '/ignore', { courseId, docId, ignored }); await reload(); toast(ignored ? 'Inklein won\'t use that document.' : 'Using that document again.'); }
  catch (e) { fail(e); await reload().catch(() => {}); }
}

export async function useDocForGrading(courseId: string, docId: string) {
  try { const r = await backend.fn<{ applied: boolean }>('docs', '/grading', { courseId, docId }); await reload(); toast(r.applied ? 'Grading set up from that document' : 'That document is already used'); }
  catch (e) { fail(e); }
}

export async function recheckDocs(courseId: string): Promise<boolean> {
  try { const r = await backend.fn<{ read: number; added: number }>('docs', '/recheck', { courseId }); await reload(); toast(r.added ? `Checked. ${r.added} new assignment${r.added === 1 ? '' : 's'} added.` : 'Checked. Everything is up to date.'); return true; }
  catch (e) { fail(e); return false; }
}

/** Grade a class with a department's standards (Bio or World Language). */
export async function useDeptSystem(courseId: string, system: 'bio' | 'language') {
  await savePolicy(courseId, { method: 'skills', skill_system: system });
  backend.track('policy.dept', { system });
  toast(system === 'bio' ? 'Set up with the Biology department system' : 'Set up with the World Language department system');
}

/** Record one assessment's scores on each standard. */
export async function addSkillScores(courseId: string, s: { title: string; assignmentId: string | null; date: string | null; levels: Record<string, string>; period?: string | null }) {
  try {
    const made: SkillScoreRow[] = [];
    for (const [standard, level] of Object.entries(s.levels)) {
      if (!level) continue;
      made.push(await backend.insert<SkillScoreRow>('skill_scores', { course_id: courseId, assignment_id: s.assignmentId, title: s.title, standard, level, scored_on: s.date, ...(s.period && !s.assignmentId ? { period_key: s.period } : {}) }));
    }
    skillScores.value = [...skillScores.value, ...made];
    backend.track('skills.added', { n: made.length });
    toast(`Saved ${made.length} score${made.length === 1 ? '' : 's'}`);
  } catch (e) { fail(e); }
}

/** Take work out of the grade (or put it back), as the student's own call: a course document never overrides it. */
export function setCounts(a: Assignment, counts: boolean) {
  backend.track(counts ? 'assignment.counted' : 'assignment.uncounted');
  return updateAssignment(a.id, { counts_for_grade: counts, counts_source: 'student' }, counts ? {} : { undo: `"${a.title.length > 40 ? a.title.slice(0, 40) + '…' : a.title}" doesn't count now` });
}

/**
 * The standards one assignment counts under, picked in its panel (null: back to what its name says). Scores the
 * student entered for it follow: a standard dropped loses its score, one added gets the same level.
 */
export async function setStandards(a: Assignment, list: string[] | null) {
  const own = skillScores.value.filter(x => x.assignment_id === a.id);
  if (own.length && a.course_id) {
    const want = new Set(list ?? []);
    for (const x of own) if (!want.has(x.standard)) await deleteSkillScore(x.id);
    const add = [...want].filter(st => !own.some(x => x.standard === st));
    if (add.length) await addSkillScores(a.course_id, { title: a.title, assignmentId: a.id, date: own[0].scored_on, levels: Object.fromEntries(add.map(st => [st, own[0].level])) });
  }
  backend.track('skills.picked', { n: list?.length ?? -1 });
  await updateAssignment(a.id, { standards: list });
}

/** Put a score with no assignment in a grading period (null: back to its date). */
export async function setScorePeriod(id: string, key: string | null) {
  const before = skillScores.value;
  skillScores.value = before.map(x => (x.id === id ? { ...x, period_key: key } : x));
  try { await backend.update<SkillScoreRow>('skill_scores', { id }, { period_key: key }); }
  catch (e) { skillScores.value = before; fail(e); }
}

export async function deleteSkillScore(id: string) {
  const before = skillScores.value;
  skillScores.value = before.filter(x => x.id !== id);
  try { await backend.remove('skill_scores', { id }); }
  catch (e) { skillScores.value = before; fail(e); }
}
