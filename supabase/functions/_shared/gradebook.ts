/**
 * Grading set up from Google Classroom's own gradebook: the class's grade categories and weights, and the
 * category each assignment is in. This is exactly how the teacher's Classroom gradebook adds up the overall
 * grade, so when it's there it beats anything read from a syllabus, and no AI is involved.
 *
 *  - Weighted categories with weights: the class is set up as weighted, with Classroom's categories.
 *  - Total points shown to students: the class is set up as total points.
 *  - Anything else (no overall grade, or one hidden from students): the class isn't touched here; the syllabus
 *    (or, until one is read, total points as an estimate) decides.
 *
 * Never overwrites a setup the student made or changed. Missing work counts the way Classroom counts it: not at
 * all until the teacher enters a grade.
 */
import type { Sql } from './db.ts';
import { categoryExamples, guessCategory } from './core/grades.ts';
import { deptSystemOf, policySig, termsFor } from './core/coursedocs.ts';

export interface GGradeCategory { id: string; name: string; weight?: number; defaultGradeDenominator?: number }
export interface GGradebook { calculationType?: string; displaySetting?: string; gradeCategories?: GGradeCategory[] }

export interface ClassroomSetup { method: 'weighted' | 'points'; categories: { sourceId: string; name: string; weight: number | null }[] }

/** What Classroom's settings say, or null when they don't settle how the class is graded. */
export function setupFrom(gb: GGradebook | undefined | null): ClassroomSetup | null {
  if (!gb) return null;
  const cats = (gb.gradeCategories ?? []).filter(c => c.id && c.name?.trim());
  if (gb.calculationType === 'WEIGHTED_CATEGORIES') {
    const weighted = cats.map(c => ({ sourceId: c.id, name: c.name.trim().slice(0, 120), weight: Math.round((c.weight ?? 0) / 100) / 100 }));
    const total = weighted.reduce((s, c) => s + (c.weight ?? 0), 0);
    if (!weighted.length || total <= 0) return null;
    return { method: 'weighted', categories: weighted };
  }
  if (gb.calculationType === 'TOTAL_POINTS' && gb.displaySetting === 'SHOW_OVERALL_GRADE')
    return { method: 'points', categories: cats.map(c => ({ sourceId: c.id, name: c.name.trim().slice(0, 120), weight: null })) };
  return null;
}

export const sigOf = (s: ClassroomSetup) => policySig(s.method, s.categories.map(c => ({ weight: c.weight, multiplier: 1, isExtraCredit: false })));

/**
 * Apply Classroom's setup to one class when Inklein may: the class isn't set up yet, or its setup is one Inklein
 * made by itself (from Classroom or from a syllabus) that the student hasn't changed. Returns the map from
 * Classroom category id to Inklein category id, for sorting the class's work, whether or not anything changed.
 */
export async function applyClassroomSetup(sql: Sql, userId: string, courseId: string, gb: GGradebook | undefined | null): Promise<Map<string, string>> {
  const setup = setupFrom(gb);
  const byId = async () => new Map((await sql`select id, source_id from grading_categories where course_id = ${courseId} and source_id is not null`)
    .map(r => [r.source_id as string, r.id as string]));
  if (!setup) return byId();
  // Summative and formative categories in a department class (Biology, World Language): the department's standards.
  const [course] = await sql`select name from courses where id = ${courseId}`;
  const system = deptSystemOf({ method: setup.method, categories: setup.categories.map(c => ({ name: c.name, weight: c.weight, multiplier: null, dropLowest: 0, extraCredit: false, terms: [] })),
    scale: null, missing: 'unknown', periods: null, notes: [], confidence: 1, evidence: [] }, null, course?.name ?? '');
  const want = system ? `skills:${system}` : sigOf(setup);
  await sql.begin(async tx => {
    const [pol] = await tx`select method, source, auto_sig, skill_system from grading_policies where course_id = ${courseId} and user_id = ${userId} for update`;
    if (!pol) return;
    const cur = await tx`select id, name, weight, multiplier, is_extra_credit, source_id from grading_categories where course_id = ${courseId} order by sort`;
    const now = pol.method === 'skills' ? `skills:${pol.skill_system}` : policySig(pol.method, cur.map(x => ({ weight: x.weight == null ? null : Number(x.weight), multiplier: Number(x.multiplier ?? 1), isExtraCredit: x.is_extra_credit })));
    // Inklein's own setups: one it recorded, or (from before that was recorded) one a syllabus read set and nobody changed.
    // (From before setups were fingerprinted, one Inklein made has no fingerprint: still Inklein's.)
    const ours = pol.auto_sig ? pol.auto_sig === now : true;
    // A setup from a course document beats Classroom's (System A); Classroom's fills in only until a document has one.
    // A department class set to plain summative/formative is the wrong setup the department's system replaces.
    const sfTemplate = !!system && pol.source === 'template' && pol.method === 'standards';
    const free = (pol.method === 'unset' && !cur.length) || ((pol.source === 'classroom' || pol.source === 'extracted') && ours) || sfTemplate;
    if (!free) return;
    const sameNames = cur.length === setup.categories.length && setup.categories.every(c => cur.some(x => x.source_id === c.sourceId && x.name === c.name));
    if (pol.source === 'classroom' && now === want && sameNames) return;   // already exactly this

    // Categories: keep rows that match by Classroom id or by name (so work sorted into them stays put), add the rest, drop the others.
    const keep = new Set<string>();
    for (const [i, c] of setup.categories.entries()) {
      const ex = cur.find(x => x.source_id === c.sourceId) ?? cur.find(x => !keep.has(x.id) && x.name.toLowerCase() === c.name.toLowerCase());
      if (ex) {
        keep.add(ex.id);
        await tx`update grading_categories set name = ${c.name}, weight = ${c.weight}, multiplier = 1, is_extra_credit = false, source_id = ${c.sourceId}, sort = ${i} where id = ${ex.id}`;
      } else {
        const clash = cur.find(x => !keep.has(x.id) && x.name === c.name);
        if (clash) await tx`delete from grading_categories where id = ${clash.id}`;
        const [row] = await tx`insert into grading_categories (user_id, course_id, name, weight, multiplier, match_terms, sort, source_id)
          values (${userId}, ${courseId}, ${c.name}, ${c.weight}, 1, ${termsFor(c.name)}, ${i}, ${c.sourceId}) returning id`;
        keep.add(row.id);
      }
    }
    const gone = cur.filter(x => !keep.has(x.id)).map(x => x.id as string);
    if (gone.length) await tx`delete from grading_categories where id = any(${gone})`;
    await tx`update grading_policies set method = ${system ? 'skills' : setup.method}, skill_system = ${system ?? null}, source = 'classroom', confidence = 1, missing_policy = 'exclude', category_average = 'points',
        notes = ${'Set up from Google Classroom: the same categories and weights your teacher\'s gradebook uses.'}, auto_sig = ${want}, updated_at = now()
      where course_id = ${courseId}`;
    // Work that lost its category, or was only guessed into one, is guessed again against the new categories.
    // Work in Classroom gets its real category in the sync right after this.
    const cats = await tx`select id, name, match_terms, is_extra_credit from grading_categories where course_id = ${courseId}`;
    const work = await tx`select id, title, max_points, work_type from assignments where course_id = ${courseId} and user_id = ${userId} and counts_for_grade
      and source <> 'classroom' and (category_id is null or category_source = 'auto')`;
    const examples = categoryExamples(await tx`select title, category_id, category_source from assignments where course_id = ${courseId} and user_id = ${userId} and category_id is not null` as never);
    for (const a of work) {
      const cid = guessCategory(a.title, cats.map(c => ({ id: c.id, name: c.name, matchTerms: c.match_terms, extraCredit: c.is_extra_credit })), { maxPoints: a.max_points == null ? null : Number(a.max_points), workType: a.work_type, examples });
      if (cid) await tx`update assignments set category_id = ${cid}, category_source = 'auto' where id = ${a.id}`;
    }
  });
  return byId();
}
