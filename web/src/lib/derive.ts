/** Views of the data shared across screens. Grades always go through the one engine in @core/grades. */
import { computed } from '@preact/signals';
import { calculate, letterFor, timeline, range, type Item, type Policy as EnginePolicy, type Result, type TimelinePoint, DEFAULT_SCALE } from '@core/grades';
import { buildTree, calculateTree, calculateTreeWith, cleanTree, findNode, foldTogether, leaves, nodesUpFrom, pathTo, refKey, schoolDefault, shownLevel, undated, withTogether, type NodeResult, type PeriodTree, type SchoolPeriod, type TreeResult } from '@core/periods';
import { levelFromPoints, SKILL_SYSTEMS, skillGrade, standardsFor, type SkillResult, type SkillScore, type SkillSystem } from '@core/skills';
import { dueDay, dueMs, gradeDay } from '@core/dates';
import { policySig } from '@core/coursedocs';
import { codesIn } from '@core/stdsheet';
import { assignments, categories, courses, docs, grades, history, integrations, now, periods, policies, profile, runs, skillScores, tz } from '../data/store';
import type { Assignment, ClassDoc, Course, Grade, Period, Policy } from '../data/types';
import { localDate } from './format';
import { gradeDates, type GradeDate, type GradeRow } from './gradedates';
import { pointsFor, pointsInUse } from './gpapoints';
import { gpaOverYears, gradeIn, guessGradYear, schoolYearEnd } from './gradyear';
import { dark } from './look';
import { fit, shortName } from './shortname';
import { shade } from '../views/colors';

export const today = computed(() => localDate(now.value, tz.value));

export const courseById = computed(() => new Map(courses.value.map(c => [c.id, c])));
export const visibleCourses = computed(() => courses.value.filter(c => !c.hidden && !c.archived).sort((a, b) => courseName(a).localeCompare(courseName(b))));
export const courseName = (c: Course | null | undefined) => (c ? c.nickname || c.name : 'No class');
/** Short names two shown classes would share, which have to say more to be told apart. */
const sharedShort = computed(() => {
  const n = new Map<string, number>();
  for (const c of visibleCourses.value) { const k = c.nickname || shortName(c.name); n.set(k, (n.get(k) ?? 0) + 1); }
  return new Set([...n].filter(([, k]) => k > 1).map(([s]) => s));
});
/** A short label for chips: the nickname, or the subject from the teacher's name for the class. */
export const courseShort = (c: Course | null | undefined) => {
  if (!c) return 'Personal';
  const n = c.nickname || shortName(c.name);
  return !c.nickname && sharedShort.value.has(n) ? c.name : fit(n);
};
/** A class's color as drawn right now (a brighter twin in dark mode). */
export const courseColor = (id: string | null) => shade((id ? courseById.value.get(id)?.color : null) ?? '#6b6560', dark.value);

export const dueDayOf = (a: Assignment) => dueDay(a, tz.value);
/** The day work counts for in a grade: its deadline's day at school, else the day it was graded. */
export const gradeDayOf = (a: Assignment, g?: Grade) => gradeDay(a, tz.value) ?? (g?.graded_at ? localDate(g.graded_at, tz.value) : null);
export const dueMsOf = (a: Assignment) => dueMs(a, tz.value);

/** Work the student sees: not hidden, not in a hidden class, not removed from the source. */
export const liveAssignments = computed(() => {
  const hiddenCourses = new Set(courses.value.filter(c => c.hidden).map(c => c.id));
  return assignments.value.filter(a => !a.hidden && !a.source_removed && !(a.course_id && hiddenCourses.has(a.course_id)));
});

export const isOverdue = (a: Assignment) => a.status !== 'done' && (dueMsOf(a) ?? Infinity) < now.value;

export const gradeByAssignment = computed(() => new Map(grades.value.map(g => [g.assignment_id, g])));

// ---------------------------------------------------------------------------
// Grades
// ---------------------------------------------------------------------------

export function enginePolicy(p: Policy | undefined, courseId: string): EnginePolicy {
  return {
    method: p?.method ?? 'unset', categoryAverage: p?.category_average ?? 'points', missingPolicy: p?.missing_policy ?? 'unknown',
    scale: p?.scale?.length ? p.scale : DEFAULT_SCALE, roundTo: p?.round_to ?? null,
    manualPercent: p?.manual_percent ?? null, manualLetter: p?.manual_letter ?? null,
    categories: categories.value.filter(c => c.course_id === courseId).sort((a, b) => a.sort - b.sort)
      .map(c => ({ id: c.id, name: c.name, weight: c.weight == null ? null : Number(c.weight), multiplier: c.multiplier == null ? 1 : Number(c.multiplier), dropLowest: c.drop_lowest, isExtraCredit: c.is_extra_credit })),
  };
}

export function itemFor(a: Assignment, g: Grade | undefined): Item {
  // The school day, not the UTC one: 11:59 PM in New York is already tomorrow in UTC.
  const due = gradeDayOf(a);
  if (!g) return { id: a.id, title: a.title, categoryId: a.category_id, date: due, state: 'ungraded', earned: null, possible: a.max_points ?? null };
  return {
    id: a.id, title: a.title, categoryId: a.category_id, date: gradeDayOf(a, g), gradedAt: g.graded_at ?? a.due_at ?? due, state: g.state,
    earned: g.points_earned == null ? null : Number(g.points_earned), possible: g.points_possible == null ? (a.max_points ?? null) : Number(g.points_possible),
    letter: g.letter, weight: Number(g.weight ?? 1), extraCredit: g.extra_credit,
  };
}

export function itemsFor(courseId: string): Item[] {
  const gm = gradeByAssignment.value;
  return assignments.value.filter(a => a.course_id === courseId && a.counts_for_grade && !a.hidden && (gm.has(a.id) || a.max_points))
    .sort((a, b) => (a.due_at ?? a.due_date ?? '').localeCompare(b.due_at ?? b.due_date ?? ''))
    .map(a => itemFor(a, gm.get(a.id)));
}

export const currentPeriod = computed<Period | null>(() => periods.value.find(p => p.starts_on <= today.value && p.ends_on >= today.value) ?? null);

export interface CourseGrade {
  course: Course; policy: Policy | undefined; engine: EnginePolicy; items: Item[];
  /** What the class page breaks down: the current grading period's calculation (or the whole class). */
  result: Result;
  /** The items `result` covers (the current grading period's work in a class with periods). */
  scope: Item[];
  /** The whole year as one calculation, ignoring grading periods. */
  flat: Result;
  hasGrades: boolean;
  /** A department's standards: the result over every score, and per grading period (leaf key) when the class has periods. */
  skills?: { system: SkillSystem; result: SkillResult; byLeaf?: Map<string, SkillResult>; unsorted: { a: Assignment; level: string }[];
    /** Work not graded yet, under each standard it will count for (its numbers or name say), and work nothing places. */
    upcoming: Map<string, Assignment[]>; unplaced: Assignment[] };
  /** The class's own grading periods (quarters in semesters…), when it has them. focus: the leaf `result` covers. */
  tree?: { def: PeriodTree; res: TreeResult; focus: string | null };
  /** The grade to show for the class: the tree's primary level when there is one, else `result`. label names it ("Semester 1"). */
  shown: { percent: number | null; letter: string | null; gpa: number | null; label: string | null };
}

/** The school's grading periods, as the period engine reads them. */
export const schoolPeriods = computed<SchoolPeriod[]>(() => periods.value.map(p => ({ name: p.name, starts_on: p.starts_on, ends_on: p.ends_on })));
/**
 * The school's grading periods, set once in Settings: every class uses them unless it has its own. With nothing set
 * but the quarters' dates known, semesters whose work counts together. An empty one means "whole year".
 */
export const schoolTree = computed<PeriodTree | null>(() => {
  const t = cleanTree(profile.value?.prefs?.periods ?? null);
  if (t) return t.nodes.length ? schoolDefault(t) : null;
  const ends = new Map(schoolPeriods.value.map(p => [refKey(p.name), p.ends_on]));
  const has = (...qs: string[]) => qs.every(q => ends.has(q));
  // The second semester's dates can come later: they're needed once the first is over.
  return has('q1', 'q2') && (has('q3', 'q4') || today.value <= ends.get('q2')!) ? withTogether(buildTree('semesters-quarters'), true) : null;
});
/** "Whole year" was picked for the class (or for the school, when the class has nothing of its own). */
const wholeYear = (p: Policy | undefined): boolean => cleanTree(p?.periods ?? profile.value?.prefs?.periods ?? null)?.nodes.length === 0;
/**
 * A class's grading-period tree: its own when it has one (from its course document or set for it; an empty one
 * means "whole year" even though the school has periods), otherwise the school's. A semester whose quarters count
 * together is one period here. Null for a whole-year class.
 */
export function treeOf(p: Policy | undefined): PeriodTree | null {
  const t = p?.periods != null ? cleanTree(p.periods) : schoolTree.value;
  return t && t.nodes.length ? foldTogether(t, schoolPeriods.value) : null;
}
/** Work placed in a grading period by hand: assignment id → leaf key. */
export const chosenPeriods = computed(() => new Map(assignments.value.filter(a => a.period_key).map(a => [a.id, a.period_key ?? null])));

/** A class's grading periods to pick from, or null when it's graded over the whole year. dated: some have dates. */
export function gradingPeriodsOf(courseId: string): { tree: PeriodTree; school: SchoolPeriod[]; options: { key: string; name: string }[]; dated: boolean } | null {
  const p = policies.value.find(x => x.course_id === courseId);
  const tree = p?.method === 'manual' ? null : treeOf(p);
  if (!tree) return null;
  return { tree, school: schoolPeriods.value, options: leaves(tree).map(l => ({ key: l.key, name: l.name })), dated: !undated(tree, schoolPeriods.value) };
}
/** The date that places an assignment in a grading period: the student's own scores for it carry theirs. */
export function periodDateOf(a: Assignment): string | null {
  const own = a.course_id ? skillScoresFor(a.course_id).find(x => x.assignmentId === a.id) : null;
  return own?.date ?? gradeDayOf(a, gradeByAssignment.value.get(a.id));
}

/** Every class's grade, from the one engine. */
/** Standard scores for one class, as the skills engine wants them. */
export function skillScoresFor(courseId: string): SkillScore[] {
  return skillScores.value.filter(x => x.course_id === courseId)
    // A gradebook score is dated by its work, never by the day Inklein read it.
    .map(x => ({ id: x.id, standard: x.standard, level: x.level, title: x.title, date: x.scored_on ?? (x.source === 'gradebook' ? null : x.created_at.slice(0, 10)), assignmentId: x.assignment_id,
      from: x.source === 'gradebook' ? 'gradebook' as const : 'student' as const, code: x.code ?? codeFor(x.standard, assignments.value.find(a => a.id === x.assignment_id)?.title), order: x.position ?? null }));
}

/**
 * The standard's code a piece of work carries for one standard ("1.1" for Collaboration in "Classification Project
 * (1.1, 4.2)"), in a numbered department system (Bio). Null when its title has none.
 */
export function codeFor(standard: string, title: string | null | undefined): string | null {
  const n = SKILL_SYSTEMS.bio.standards.indexOf(standard) + 1;
  return n && title ? [...codesIn(title)].find(c => c.startsWith(n + '.')) ?? null : null;
}

/** The teacher's standards gradebook's own summary for a class, when Inklein reads one: the grade follows it. */
export function officialSkills(courseId: string) {
  const c = courses.value.find(x => x.id === courseId);
  return c?.gradebook_summary && skillScores.value.some(x => x.course_id === courseId && x.source === 'gradebook') ? c.gradebook_summary : null;
}

/**
 * A standards class's scores: the student's own, plus every grade scored on the department's scale (Bio work
 * graded out of 4 in Classroom or the teacher's gradebook; World Language work out of 100), counted under every
 * standard its numbers, category or title point to ("Microscope lab [3.4, 4.3]" counts for Investigation and Data
 * Analysis). A score the student entered for that assignment wins. Grades whose standard nothing points to are
 * returned as `unsorted`, for the student to place once. Work not graded yet comes back under the standards it will
 * count for (`upcoming`), so each standard lists its work before there are scores.
 */
export function skillsOf(courseId: string, system: SkillSystem): { scores: SkillScore[]; unsorted: { a: Assignment; level: string }[]; upcoming: Map<string, Assignment[]>; unplaced: Assignment[] } {
  const own = skillScoresFor(courseId);
  const entered = new Set(own.map(x => x.assignmentId).filter(Boolean));
  // With the teacher's standards gradebook in, its scores are the class's: a Classroom grade (Bio's are preparedness
  // points) never adds a standard score of its own. Graded work the gradebook doesn't have yet is still to come.
  const fromBook = own.some(x => x.from === 'gradebook');
  const gm = gradeByAssignment.value, cats = new Map(categories.value.filter(c => c.course_id === courseId).map(c => [c.id, c.name]));
  const scores: SkillScore[] = [...own], unsorted: { a: Assignment; level: string }[] = [];
  const upcoming = new Map<string, Assignment[]>(system.standards.map(s => [s, []])), unplaced: Assignment[] = [];
  for (const a of assignments.value) {
    if (a.course_id !== courseId || a.hidden || !a.counts_for_grade || entered.has(a.id)) continue;
    const sts = standardsOf(system, a, a.category_id ? cats.get(a.category_id) ?? null : null);
    const g = gm.get(a.id);
    if (!g || g.state !== 'graded' || fromBook) {
      if (g?.state === 'exempt') continue;
      if (fromBook && a.source === 'gradebook') continue;
      // Posted in Classroom as ungraded (no points): nothing will be scored, so it waits under no standard.
      if (a.source === 'classroom' && a.max_points == null && g?.state !== 'missing') continue;
      if (sts.length) for (const st of sts) upcoming.get(st)!.push(a); else unplaced.push(a);
      continue;
    }
    const level = levelFromPoints(system, g.points_earned == null ? null : Number(g.points_earned), g.points_possible == null ? (a.max_points == null ? null : Number(a.max_points)) : Number(g.points_possible));
    if (!level) continue;
    if (!sts.length) { unsorted.push({ a, level }); continue; }
    const date = gradeDayOf(a, g);
    sts.forEach((standard, i) => scores.push({ id: 'g-' + a.id + (i ? ':' + standard : ''), standard, level, title: a.title, date, assignmentId: a.id, from: 'grade', code: codeFor(standard, a.title) }));
  }
  const byDue = (x: Assignment, y: Assignment) => (dueDayOf(x) ?? '9').localeCompare(dueDayOf(y) ?? '9');
  for (const list of upcoming.values()) list.sort(byDue);
  unplaced.sort(byDue);
  return { scores, unsorted, upcoming, unplaced };
}

/**
 * What a score in this class is usually out of: 4 in a Bio standards class, 100 in a World Language one, otherwise
 * the points most of its work is worth (when most of it agrees). Null when nothing says.
 */
export function outOfFor(courseId: string | null | undefined): number | null {
  if (!courseId) return null;
  const p = policies.value.find(x => x.course_id === courseId);
  if (p?.method === 'skills') return p.skill_system === 'bio' ? 4 : 100;
  const count = new Map<number, number>();
  let total = 0;
  for (const a of assignments.value) if (a.course_id === courseId && !a.hidden && a.max_points && a.max_points > 0) { count.set(Number(a.max_points), (count.get(Number(a.max_points)) ?? 0) + 1); total++; }
  const top = [...count].sort((x, y) => y[1] - x[1])[0];
  return top && total >= 3 && top[1] / total >= 0.6 ? top[0] : null;
}

/**
 * How a department-standards class counts one assignment: the system, the standards it scores (from its numbers,
 * category or name) and, once graded on the scale, its level. Null outside standards classes.
 */
export function skillInfo(a: Assignment): { system: SkillSystem; standards: string[]; level: string | null; outOf: number; from: 'scores' | 'picked' | 'name' } | null {
  if (!a.course_id) return null;
  const p = policies.value.find(x => x.course_id === a.course_id);
  if (p?.method !== 'skills' || !p.skill_system || !SKILL_SYSTEMS[p.skill_system]) return null;
  const system = SKILL_SYSTEMS[p.skill_system];
  const cat = a.category_id ? categories.value.find(c => c.id === a.category_id)?.name ?? null : null;
  const own = skillScores.value.filter(x => x.assignment_id === a.id);
  const standards = own.length ? system.standards.filter(s => own.some(x => x.standard === s)) : standardsOf(system, a, cat);
  const g = gradeByAssignment.value.get(a.id);
  const outOf = system.rule === 'bio' ? 4 : 100;
  const level = own[0]?.level ?? (g?.state === 'graded' ? levelFromPoints(system, g.points_earned == null ? null : Number(g.points_earned), g.points_possible == null ? (a.max_points == null ? null : Number(a.max_points)) : Number(g.points_possible)) : null);
  /** Where the standards came from: scores the student entered, their pick, or the assignment's numbers and name. */
  const from: 'scores' | 'picked' | 'name' = own.length ? 'scores' : a.standards != null ? 'picked' : 'name';
  return { system, standards, level, outOf, from };
}

/** The standards an assignment scores: the ones the student picked for it, else what its numbers, category or name say. */
export function standardsOf(system: SkillSystem, a: Assignment, category: string | null): string[] {
  if (a.standards != null) return system.standards.filter(s => a.standards!.includes(s));
  return standardsFor(system, { title: a.title, category });
}

/** A standards class with grading periods: each period graded on the standards scored in it, then weighted. */
function skillsTree(system: SkillSystem, scores: SkillScore[], engine: EnginePolicy, tree: PeriodTree, school: SchoolPeriod[], day: string, chosen: Map<string, string | null>, tried?: Map<string, string>) {
  const entries = scores.map(x => ({ ...x, title: x.title ?? '' }));
  // An assignment's pick covers all its scores; a score with no assignment has its own.
  const own = new Map(skillScores.value.filter(x => x.period_key).map(x => [x.id, x.period_key ?? null]));
  const pick = new Map(entries.map(e => [e.id, tried?.get(e.id) ?? (e.assignmentId ? chosen.get(e.assignmentId) : null) ?? own.get(e.id) ?? null]));
  const res = calculateTreeWith(entries, () => true, es => {
    const r = skillGrade(system, es, engine.scale);
    return { percent: r.percent, letter: r.letter, result: null, explanation: r.explanation, graded: es.length, hasHypothetical: es.some(e => e.id.startsWith('wi-')) };
  }, engine, tree, school, day, pick);
  const byLeaf = new Map(leaves(tree).map(l => [l.key, skillGrade(system, entries.filter(e => res.placements.get(e.id)?.key === l.key), engine.scale)]));
  const ls = leaves(tree).map(l => findNode(res.year, l.key)).filter((n): n is NodeResult => !!n);
  const focus = (ls.find(l => l.current) ?? [...ls].reverse().find(l => l.percent != null) ?? ls[0] ?? null)?.key ?? null;
  return { res, byLeaf, focus };
}

// What-if: which grading period a score counts in, and the grades it would give there.

/** School periods a class with no tree of its own is graded by, one at a time: the current one and those beside it. */
const datedPeriods = (g: CourseGrade): Period[] => {
  const cur = currentPeriod.value;
  if (g.tree || g.skills || !g.shown.label || !cur) return [];
  return periods.value.filter(p => p.id === cur.id || p.ends_on < cur.starts_on || p.starts_on > cur.ends_on).sort((a, b) => a.starts_on.localeCompare(b.starts_on));
};
const within = (p: Period, items: Item[]) => items.filter(i => !i.date || (i.date.slice(0, 10) >= p.starts_on && i.date.slice(0, 10) <= p.ends_on));

/** The grading periods a what-if score can count in, by how the class is graded. Null when it's graded over the whole year. */
export function whatIfPeriods(g: CourseGrade): { options: { key: string; name: string }[]; current: string } | null {
  if (g.tree) {
    const def = g.tree.def, ls = leaves(def);
    // Two parts can share a name ("Semester exam"): those say which semester they're in.
    const options = ls.map(l => ({ key: l.key, name: ls.some(x => x !== l && x.name === l.name) ? pathTo(def, l.key).join(' · ') : l.name }));
    return options.length > 1 ? { options, current: g.tree.focus ?? options[0].key } : null;
  }
  const ps = datedPeriods(g);
  return ps.length > 1 ? { options: ps.map(p => ({ key: p.id, name: p.name })), current: currentPeriod.value!.id } : null;
}

/** The class's work in one grading period, or all of it with no period. `loose`: also work no period could take. */
export function itemsInPeriod(g: CourseGrade, key: string | null, loose = false): Item[] {
  if (!key) return g.scope;
  if (g.tree) return g.items.filter(i => { const k = g.tree!.res.placements.get(i.id)?.key ?? null; return k === key || (loose && k === null); });
  const p = datedPeriods(g).find(x => x.id === key);
  return p ? within(p, g.items) : g.scope;
}

export interface WhatIfLevel { name: string | null; percent: number | null; letter: string | null; before: { percent: number | null; letter: string | null } }
/** main: the grade at the level the class shows (its semester, say). also: the levels under and over it, when they differ. */
export interface WhatIfGrade { main: WhatIfLevel; also: WhatIfLevel[] }

function levelsOf(was: TreeResult, is: TreeResult, key: string, primary: PeriodTree['primary']): WhatIfGrade {
  const up = nodesUpFrom(is.year, key), top = shownLevel(up, primary);
  const level = (n: NodeResult): WhatIfLevel => {
    const b = findNode(was.year, n.key);
    return { name: n.name, percent: n.percent, letter: n.letter, before: { percent: b?.percent ?? null, letter: b?.letter ?? null } };
  };
  return { main: level(top), also: up.filter(n => n !== top && n.percent != null && n.percent !== top.percent).map(level) };
}

/** The grades with `items` in place of the class's own, the ones in `tried` counting in the grading period `key`. */
export function simulateGrade(g: CourseGrade, items: Item[], tried: string[], key: string | null): WhatIfGrade {
  if (g.tree && key) {
    const placed = new Map<string, string | null>([...chosenPeriods.value, ...tried.map(id => [id, key] as const)]);
    return levelsOf(g.tree.res, calculateTree(g.engine, items, g.tree.def, schoolPeriods.value, today.value, placed), key, g.tree.def.primary);
  }
  const p = key ? datedPeriods(g).find(x => x.id === key) : g.shown.label ? currentPeriod.value : null;
  const opts = p ? { period: { start: p.starts_on, end: p.ends_on } } : {};
  const r = calculate(g.engine, p ? items.map(i => (tried.includes(i.id) ? { ...i, date: p.starts_on } : i)) : items, opts), b = calculate(g.engine, g.items, opts);
  return { main: { name: p?.name ?? null, percent: r.percent, letter: r.letter, before: { percent: b.percent, letter: b.letter } }, also: [] };
}

/**
 * A standards class's grades with made-up scores added, counting in the grading period `key` (when the class has
 * them), and the standards they would leave there.
 */
export function simulateSkills(courseId: string, extra: SkillScore[], key: string | null): (WhatIfGrade & { standards: SkillResult }) | null {
  const g = courseGrades.value.get(courseId);
  if (!g?.skills) return null;
  const all = [...skillsOf(courseId, g.skills.system).scores, ...extra];
  const sk = skillGrade(g.skills.system, all, g.engine.scale);
  if (!g.tree || !key) return { main: { name: null, percent: sk.percent, letter: sk.letter, before: g.shown }, also: [], standards: sk };
  const t = skillsTree(g.skills.system, all, g.engine, g.tree.def, schoolPeriods.value, today.value, chosenPeriods.value, new Map(extra.map(x => [x.id, key])));
  return { ...levelsOf(g.tree.res, t.res, key, g.tree.def.primary), standards: t.byLeaf.get(key) ?? sk };
}

export const courseGrades = computed<Map<string, CourseGrade>>(() => {
  const out = new Map<string, CourseGrade>();
  const school = schoolPeriods.value, day = today.value, chosen = chosenPeriods.value;
  for (const c of courses.value) {
    const p = policies.value.find(x => x.course_id === c.id);
    const engine = enginePolicy(p, c.id);
    const items = itemsFor(c.id);
    const plain = (r: Result) => ({ percent: r.percent, letter: r.letter, gpa: r.gpa, label: null });
    if (p?.method === 'skills' && p.skill_system && SKILL_SYSTEMS[p.skill_system]) {
      const system = SKILL_SYSTEMS[p.skill_system];
      const { scores, unsorted, upcoming, unplaced } = skillsOf(c.id, system);
      const sk = skillGrade(system, scores, engine.scale, officialSkills(c.id));
      const eng = { ...engine, manualPercent: sk.percent, manualLetter: sk.letter };
      const result = { ...calculate(eng, items), explanation: sk.explanation, warnings: [], ifMissingCountsAsZero: null };
      const hasGrades = sk.standards.some(s => s.scores.length > 0);
      const tree0 = treeOf(p), tree = tree0 && !undated(tree0, school) ? tree0 : null;
      if (tree) {
        const t = skillsTree(system, scores, engine, tree, school, day, chosen);
        const pr = t.res.primary, row = letterFor(pr.percent, engine.scale, engine.roundTo);
        out.set(c.id, { course: c, policy: p, engine: eng, items, scope: items, result, flat: result, hasGrades, skills: { system, result: sk, byLeaf: t.byLeaf, unsorted, upcoming, unplaced },
          tree: { def: tree, res: t.res, focus: t.focus },
          shown: { percent: pr.percent, letter: pr.letter, gpa: row?.gpa ?? null, label: pr.key === 'year' ? 'Year' : pr.name } });
        continue;
      }
      out.set(c.id, { course: c, policy: p, engine: eng, items, scope: items, result, flat: result, hasGrades, skills: { system, result: sk, unsorted, upcoming, unplaced },
        shown: plain(result) });
      continue;
    }
    const flat = calculate(engine, items);
    const tree0 = engine.method === 'manual' ? null : treeOf(p), tree = tree0 && !undated(tree0, school) ? tree0 : null;
    if (tree) {
      const res = calculateTree(engine, items, tree, school, day, chosen);
      const ls = leaves(tree).map(l => findNode(res.year, l.key)).filter((n): n is NodeResult => !!n);
      const focusNode = ls.find(l => l.current) ?? [...ls].reverse().find(l => l.percent != null) ?? ls[0] ?? null;
      const result = focusNode?.result ?? flat;
      const pr = res.primary, row = letterFor(pr.percent, engine.scale, engine.roundTo);
      const scope = focusNode ? items.filter(i => res.placements.get(i.id)?.key === focusNode.key) : items;
      out.set(c.id, { course: c, policy: p, engine, items, scope, result, flat, hasGrades: items.some(i => i.state === 'graded'),
        tree: { def: tree, res, focus: focusNode?.key ?? null },
        shown: { percent: pr.percent, letter: pr.letter, gpa: row?.gpa ?? null, label: pr.key === 'year' ? 'Year' : pr.name } });
      continue;
    }
    const per = wholeYear(p) ? null : currentPeriod.value;
    const result = per ? calculate(engine, items, { period: { start: per.starts_on, end: per.ends_on } }) : flat;
    out.set(c.id, { course: c, policy: p, engine, items, scope: items, result, flat, hasGrades: items.some(i => i.state === 'graded'),
      shown: { ...plain(result), label: per ? per.name : null } });
  }
  return out;
});

/** When Inklein first had each graded assignment's grade. */
const gradeLearned = computed(() => {
  const out = new Map<string, string>();
  for (const h of history.value) {
    if (!h.assignment_id || h.new?.state !== 'graded') continue;
    const seen = out.get(h.assignment_id);
    if (!seen || h.at < seen) out.set(h.assignment_id, h.at);
  }
  for (const g of grades.value) if (g.state === 'graded' && !out.has(g.assignment_id)) out.set(g.assignment_id, g.created_at);
  return out;
});

export type GradePoint = TimelinePoint & Pick<GradeDate, 'how' | 'until'>;

/** A class's grade after each grade it got, back to the first one with a date, even from before Inklein. */
export function courseTimeline(courseId: string): GradePoint[] {
  const g = courseGrades.value.get(courseId);
  if (!g) return [];
  const byId = new Map(assignments.value.filter(a => a.course_id === courseId).map(a => [a.id, a])), gm = gradeByAssignment.value;
  const row = (id: string): GradeRow => {
    const a = byId.get(id), x = gm.get(id);
    return { id, source: x?.source ?? 'student', graded: x?.graded_at ?? null, due: a ? gradeDay(a, tz.value) : null, learned: gradeLearned.value.get(id) ?? null };
  };
  if (g.skills) return skillsTimeline(g, row, id => (byId.has(id) ? gradeDay(byId.get(id)!, tz.value) : null));
  const dates = gradeDates(g.items.filter(i => i.state === 'graded' || i.state === 'missing').map(i => row(i.id)), g.course.created_at, tz.value);
  return timeline(g.engine, g.items.map(i => ({ ...i, gradedAt: dates.get(i.id)?.at ?? null })))
    .map(p => ({ ...p, how: dates.get(p.itemId)?.how ?? 'due', until: dates.get(p.itemId)?.until ?? null }));
}

/** The same for a standards class: the grade its scores gave after each piece of work, at the level the class shows. */
function skillsTimeline(g: CourseGrade, row: (assignmentId: string) => GradeRow, dueOf: (assignmentId: string) => string | null): GradePoint[] {
  const { system } = g.skills!, id = g.course.id;
  const mine = new Map(skillScores.value.filter(x => x.course_id === id).map(x => [x.id, x]));
  // One piece of work can score several standards at once: that's one moment on the chart.
  const works = new Map<string, { row: GradeRow; title: string; scores: SkillScore[] }>();
  for (const s of skillsOf(id, system).scores) {
    const own = mine.get(s.id), key = s.assignmentId ?? s.id;
    const w = works.get(key);
    if (w) { w.scores.push(s); continue; }
    let r: GradeRow;
    if (!own) r = { ...row(s.assignmentId!), id: key };
    else {
      // A score dated the day it was typed says nothing about when it was given; any other date was meant.
      const typedDay = localDate(own.created_at, tz.value), meant = own.scored_on && own.scored_on !== typedDay ? own.scored_on : null;
      r = { id: key, source: 'student', graded: null, due: meant ?? (s.assignmentId ? dueOf(s.assignmentId) : null), learned: own.created_at };
    }
    works.set(key, { row: r, title: s.title, scores: [s] });
  }
  const dates = gradeDates([...works.values()].map(w => w.row), g.course.created_at, tz.value);
  const order = [...works].filter(([k]) => dates.has(k)).sort(([a], [b]) => dates.get(a)!.at.localeCompare(dates.get(b)!.at));
  const pts: GradePoint[] = [], known: SkillScore[] = [];
  let prev: { percent: number | null; level: string } | null = null;
  for (const [key, w] of order) {
    known.push(...w.scores);
    const d = dates.get(key)!;
    let after: { percent: number | null; letter: string | null; level: string };
    if (g.tree) {
      const pr = skillsTree(system, known, g.engine, g.tree.def, schoolPeriods.value, localDate(d.at, tz.value), chosenPeriods.value).res.primary;
      after = { percent: pr.percent, letter: pr.letter, level: pr.key };
    } else { const r = skillGrade(system, known, g.engine.scale); after = { percent: r.percent, letter: r.letter, level: '' }; }
    // A new semester starts its own grade, so it isn't a rise or a drop from the last one.
    const change = prev?.percent != null && after.percent != null && prev.level === after.level ? after.percent - prev.percent : null;
    pts.push({ at: d.at, percent: after.percent, letter: after.letter, itemId: key, title: w.title, change, why: '', how: d.how, until: d.until });
    prev = after;
  }
  // The teacher's gradebook can settle on a different level than the scores alone give: today's grade is the gradebook's.
  const last = pts[pts.length - 1], shown = g.shown;
  if (last && !g.tree && officialSkills(id) && shown.percent != null && shown.percent !== last.percent)
    pts.push({ at: new Date(now.value).toISOString(), percent: shown.percent, letter: shown.letter, itemId: 'gradebook', title: "Your teacher's gradebook", change: last.percent == null ? null : shown.percent - last.percent, why: '', how: 'graded', until: null });
  return pts;
}
export function courseRange(courseId: string) {
  const g = courseGrades.value.get(courseId);
  return g ? range(g.engine, g.items) : null;
}

/**
 * Where a class's grading came from, in a few words, and whether Inklein is still working on it. Shown quietly
 * beside the grade; the student only acts on it if something looks wrong.
 */
export interface Setup { kind: 'document' | 'classroom' | 'yours' | 'reading' | 'copy' | 'estimate' | 'standards' | 'manual'; label: string; detail: string; doc?: ClassDoc | null }
export function setupOf(courseId: string): Setup {
  const g = courseGrades.value.get(courseId);
  const p = g?.policy;
  const mine = docs.value.filter(x => x.course_id === courseId && !x.ignored);
  if (g?.skills) {
    const dept = g.skills.system.key === 'bio' ? 'Biology' : 'World Language';
    const d = p?.source === 'document' ? mine.find(x => x.id === p.doc_id) ?? null : null;
    if (d) return { kind: 'document', label: `${dept} department standards`, detail: `Set up from "${d.title ?? 'a course document'}": scored on the ${dept} department's standards, not points.`, doc: d };
    return { kind: 'standards', label: 'Standards-based', detail: `Scored on the ${dept} department's standards.` };
  }
  if (p?.method === 'manual') return { kind: 'manual', label: 'Grade you entered', detail: 'You typed in this grade, so Inklein shows it as it is.' };
  if (p && p.method !== 'unset') {
    // A setup Inklein made that the student has since changed is theirs: Inklein no longer touches it.
    const cats = categories.value.filter(c => c.course_id === courseId);
    const sig = p.method === 'skills' ? `skills:${p.skill_system}` : policySig(p.method, cats.map(c => ({ weight: c.weight == null ? null : Number(c.weight), multiplier: Number(c.multiplier ?? 1), isExtraCredit: c.is_extra_credit })));
    const changed = !!p.auto_sig && (p.source === 'document' || p.source === 'classroom' || p.source === 'extracted') && sig !== p.auto_sig;
    if (changed) return { kind: 'yours', label: 'Set up by you', detail: 'You changed the grading Inklein set up, so it leaves it as you set it. Pick a course document to use it again.' };
    if (p.source === 'document' || p.source === 'extracted') {
      const d = mine.find(x => x.id === p.doc_id) ?? mine.find(x => x.used_for.includes('grading')) ?? null;
      return { kind: 'document', label: d?.title ? `From ${d.title}` : 'From the course documents', detail: d?.title ? `Set up from "${d.title}". Inklein keeps checking it for changes.` : 'Set up from the class\'s course documents.', doc: d };
    }
    if (p.source === 'classroom') return { kind: 'classroom', label: 'From Google Classroom', detail: "The same categories and weights your teacher's Classroom gradebook uses." };
    return { kind: 'yours', label: 'Set up by you', detail: 'You set how this class is graded. Inklein leaves it as you set it.' };
  }
  if (mine.some(x => x.status === 'new' || x.status === 'reading' || x.status === 'waiting')) return { kind: 'reading', label: 'Reading course documents', detail: 'Inklein found course documents and is reading them to set up the grading. This usually takes a minute or two.' };
  const copy = mine.filter(x => x.status === 'needs_copy').sort((a, b) => (b.grading ? 1 : 0) - (a.grading ? 1 : 0))[0];
  if (copy) return { kind: 'copy', label: 'Total points for now', detail: `"${copy.title ?? 'A course document'}" is a PDF or Word file, which Inklein can't open from Classroom. Add a copy to set up the grading.`, doc: copy };
  return { kind: 'estimate', label: 'Total points', detail: 'No grading breakdown turned up in Classroom or the course documents, so every point counts the same.' };
}

/** What a class is missing, so the student can fill it in where it matters. */
export function missingInfo(courseId: string): { key: string; text: string }[] {
  const g = courseGrades.value.get(courseId);
  if (!g) return [];
  const out: { key: string; text: string }[] = [];
  const work = assignments.value.filter(a => a.course_id === courseId);
  if (!g.policy || g.policy.method === 'unset') out.push({ key: 'policy', text: 'No grading policy yet. Set up how this class is graded so the grade is exact.' });
  else if (g.policy.method === 'weighted' && !g.engine.categories.length) out.push({ key: 'categories', text: 'Weighted grading with no categories. Add the categories and their weights.' });
  if (g.course.source === 'classroom' && !work.length) out.push({ key: 'work', text: 'Classroom has no assignments for this class. Your teacher may post work somewhere else. Add assignments yourself.' });
  else if (g.course.source === 'classroom' && work.length && !g.hasGrades && g.policy?.method !== 'manual') out.push({ key: 'grades', text: 'No grades in Classroom yet. If your teacher grades elsewhere, enter grades yourself.' });
  if (g.policy?.method !== 'manual' && g.policy?.missing_policy === 'unknown' && g.items.some(i => i.state === 'missing')) out.push({ key: 'missing', text: 'Does missing work count as zero in this class? Set it in the grading policy.' });
  return out;
}

// ---------------------------------------------------------------------------
// Sync status
// ---------------------------------------------------------------------------
export const classroom = computed(() => integrations.value.find(i => i.service === 'classroom'));
export const calendarConn = computed(() => integrations.value.find(i => i.service === 'calendar'));
export const lastSync = computed(() => classroom.value?.last_success_at ?? null);
export const syncProblem = computed(() => {
  const c = classroom.value;
  if (!c || c.status === 'disconnected') return null;
  if (['expired', 'restricted', 'failing'].includes(c.status)) return c;
  if (runs.value[0]?.status === 'error') return { ...c, last_error: runs.value[0].error };
  return null;
});
export const displayName = computed(() => profile.value?.display_name?.split(' ')[0] ?? '');

/** Unweighted GPA from each class's letter and the student's points for it (A = 4.0 …). Null if no class has a letter. */
export const gpa = computed<{ value: number; classes: number } | null>(() => {
  const points = pointsInUse(profile.value?.prefs.gpaPoints);
  const pts = visibleCourses.value.map(c => { const s = courseGrades.value.get(c.id)?.shown; return s && pointsFor(s.letter, points, s.gpa); }).filter((x): x is number => x != null);
  return pts.length ? { value: Math.round((pts.reduce((a, b) => a + b, 0) / pts.length) * 100) / 100, classes: pts.length } : null;
});

/** What the student's classes, their documents and their school email suggest, whether or not a year is saved. */
export const gradYearGuess = computed(() => guessGradYear({
  emails: [profile.value?.email, ...integrations.value.map(i => i.google_email)],
  classes: courses.value, docs: docs.value.map(d => d.title ?? ''),
}, schoolYearEnd(now.value)));
/** The student's own answer, or the guess until they give one. */
export const gradYear = computed(() => profile.value?.grad_year ?? gradYearGuess.value);

/** This year's GPA, the past years the student entered, and the average across them. */
export const gpaYears = computed(() => gpaOverYears(gpa.value, profile.value?.prefs.gpaHistory ?? [], gradYear.value == null ? null : gradeIn(gradYear.value, schoolYearEnd(now.value))));
