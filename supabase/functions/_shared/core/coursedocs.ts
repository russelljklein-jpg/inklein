/**
 * Course documents: the pure half of the two background systems.
 *
 *  System A, "how is this class graded": find the document that explains grading (course expectations first),
 *  read its categories, weights, scale, missing-work rule and grading periods, and pick the best answer across
 *  every document in the class.
 *
 *  System B, "work that isn't a Classroom assignment": read dated work out of unit syllabi, homework calendars
 *  and schedules (nightly reading, papers, tests), and work out what to add, update or retire so the to-do list
 *  matches the document without duplicating Classroom.
 *
 * No I/O here: the orchestrator (../coursedocs.ts) fetches files and talks to the database.
 */
import { docTime } from './meetings.ts';
import type { PeriodNode } from './periods.ts';
import { SKILL_SYSTEMS, suggestSystem, type SystemKey } from './skills.ts';

// ---------------------------------------------------------------------------
// Which documents matter
// ---------------------------------------------------------------------------

export type DocRole = 'grading' | 'work' | 'both' | 'none' | 'unknown' | 'gradebook';

const COMMON = new Set(['the', 'and', 'for', 'class', 'course', 'period', 'section', 'honors', 'advanced', 'intro', 'introduction', 'grade', 'block', 'with']);

/**
 * How likely a file's title says it explains the class's grading (grading) or lists work and dates (work).
 * Course expectations come first: that's where most teachers explain grading.
 */
export function rankTitle(title: string, className?: string): { grading: number; work: number } {
  const t = title.toLowerCase();
  let g = 0, w = 0;
  if (/course expectations?|class expectations?|classroom expectations?|expectations (for|in)\b/.test(t)) g += 100;
  else if (/\bexpectations?\b/.test(t)) g += 70;
  if (/grading( policy| policies| system| breakdown| guidelines?)?\b|grade (policy|breakdown|scale|calculation)|assessment polic/.test(t)) g += 95;
  if (/syllab/.test(t)) {
    if (/\b(unit|module|chapter|topic|week|quarter|semester|term)\b/.test(t)) { w += 90; g += 30; }   // "Unit 1 Syllabus": the unit's work
    else { g += 85; w += 60; }
  }
  if (/course (info|information|outline|overview|guide|description|policies|handbook)|class (info|information|policies|overview)|about (this|the) (class|course)/.test(t)) { g += 75; w += 30; }
  if (/\bwelcome\b|\bpolicies\b|\bprocedures\b|\bhandbook\b/.test(t)) g += 40;
  if (/\b(unit|module|topic)\b.*\b(overview|outline|plan|guide|calendar|schedule|packet)\b|\b(overview|outline|plan|calendar|schedule)\b.*\b(unit|module)\b/.test(t)) w += 85;
  if (/home ?work|\bhw\b|nightly|assignments? (list|sheet|calendar|schedule)|due dates?|reading (schedule|calendar|list)/.test(t)) w += 85;
  if (/schedule|calendar|agenda|pacing|timeline|planner|play.by.play|course map|scope and sequence|week(ly)? plan/.test(t)) w += 60;
  if (/worksheet|notes\b|quiz\b|\btest\b|answer key|lab\b|rubric|slides?\b|reading:|chapter \d|practice/.test(t)) { g -= 40; w -= 25; }
  if (className) {
    const words = className.toLowerCase().split(/[^a-z]+/).filter(x => x.length >= 4 && !COMMON.has(x));
    if (words.some(x => t.includes(x))) g += 10;
  }
  return { grading: g, work: w };
}

const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const WEEKDAY = '(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|nesday|sday|urday)?';
/** "October 13th", "Oct. 13", "10/13", "Mon 10/13", optionally with ", 2026". */
const DATE = new RegExp(`(?:\\b${WEEKDAY}\\.?,?\\s+)?(?:\\b(${MONTHS})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?|\\b(\\d{1,2})\\s*/\\s*(\\d{1,2})(?:\\s*/\\s*(\\d{2,4}))?(?!\\s*/?\\s*\\d))(?:,?\\s*(20\\d\\d))?\\b`, 'gi');
const MONTH_NUM: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/** A guide to writing and citing ("Chicago Manual of Style Reference Guide"): its dates are examples, never work. */
export const isStyleGuide = (title: string) => /\b(?:manual of style|style (?:guide|manual|sheet)|citation (?:guide|style|format|examples?)s?|how to cite|(?:mla|apa|chicago)[- ](?:style|format|citation|guide|reference)s?)\b/i.test(title);

/** What a document's words say it's good for. Cheap: decides whether to spend an AI read on it at all. */
export function signals(text: string): { grading: number; work: number } {
  const pct = (text.match(/\d{1,3}(?:\.\d+)?\s*%/g) ?? []).length;
  const gradeWords = (text.match(/\b(grad(e|ing|ed)|weight(ed)?|categor(y|ies)|percent|points?|assessments?|summative|formative|rubric|late work|missing work)\b/gi) ?? []).length;
  const dates = (text.match(DATE) ?? []).length;
  const workWords = (text.match(WORK_WORDS) ?? []).length;
  return { grading: Math.min(100, pct * 8 + gradeWords * 2), work: dates >= 2 ? Math.min(100, dates * 4 + workWords * 3) : 0 };
}

const WORK_WORDS = /\b(due|homework|hw|read(ing)?|pages?|pp\.?|chapters?|essay|paper|draft|project|test|quiz|exam|presentation|memo|lab report|problems?|exercises?|worksheet|annotate|write|complete|finish|study|review|submit|turn in|bring|prepare|journal|response|outline|reflection|poster)\b/gi;

// ---------------------------------------------------------------------------
// What the AI is asked (one read per document answers both systems)
// ---------------------------------------------------------------------------

export const READ_PROMPT = `You read one high school course document (course expectations, a syllabus, a unit syllabus, a homework calendar, a grading policy or a class schedule) and extract two things: how the course grade is calculated, and every piece of dated work students must do.
Rules:
- Report only what the document states. Never guess or fill in typical values. If something isn't stated, leave it out or use "unknown".
GRADING
- method: "weighted" if categories have percentage weights; "points" if the grade is total points earned over total possible; "standards" if summative and formative assessments count with multipliers (for example summatives count twice); "unknown" if the document doesn't say.
- categories: EVERY graded category exactly as named (short name, not its description), with its weight in percent (weighted) or its multiplier (standards, e.g. 2 for "counts double"). Percentages are often on their own line right after a long description (for example "Level 1: Engagement Are you present…" then "10%"), or in a table. Regular category weights normally add up to 100: if yours don't, read the document again for the category you missed. dropLowest is how many lowest scores are dropped if stated, else 0. extraCredit true only if the document says it's extra credit. terms: words that identify assignments in this category (e.g. "quiz", "lab", "memo").
- scale: the letter-grade cutoffs (minimum percent for each letter) only if the document lists them.
- missing: "zero" if missing work counts as zero, "exclude" if it doesn't count until submitted, else "unknown".
- gradingPeriods: only if the document says how quarter, semester, exam or year grades combine (for example "Semester grade: Quarter 1 40%, Quarter 2 40%, Final exam 20%"). name as written; weight in percent of the larger period it belongs to; partOf: the name of that larger period (e.g. "Semester 1", or "Semester" when it applies to every semester), or null for parts of the whole year. Leave empty if not stated.
- quarters: "together" if the document says a semester grade is cumulative (all the work of both quarters counts in one running grade, or quarter grades are only progress reports); "separate" if it says each quarter is graded on its own and the quarter grades are averaged or combined into the semester grade; "unknown" if it doesn't say. A "cumulative exam" says nothing about this.
- notes: up to 4 short plain sentences about late work, retakes, or rounding, only if stated.
- evidence: up to 4 short exact quotes (under 15 words each) from the document showing the weights.
- isGradingDocument: false if this document doesn't describe how the grade is calculated.
WORK
- items: every piece of work with a specific date written in the document: nightly homework and reading, problem sets, papers, essays, drafts, projects, tests, quizzes, exams, presentations, memos, journals. Include every night's homework from a unit calendar or table, one item per date. title: a short name as written (e.g. "Read pp. 45-60", "Source Paper #3", "Unit 2 Test"); for homework rows with no name, a short summary of the task. month and day as numbers; year only if it is written next to that date; hour (0-23) and minute only if a due time is written for that work ("at the start of class" is not a time). Homework listed on a class day is due on that day unless the document says it is due the next class (e.g. a column "Homework (due next class)" or "HW assigned"): then use the next class date listed. description: the full instructions written with that work, or "" if none. unit: the unit or topic heading it is under (e.g. "Unit 2: The Progressive Era"), or "" if none. kind: "assessment" for tests, quizzes, exams and presentations; "assignment" for homework and anything handed in; "event" for field trips, visits, tours, speakers, holidays and class activities with nothing to do or hand in. If one line gives two dates for the same work, list it once per date. Leave out anything without a specific date. Never invent dates.`;

/** Gemini responseSchema (OpenAPI subset). */
export const READ_SCHEMA = {
  type: 'OBJECT',
  properties: {
    isGradingDocument: { type: 'BOOLEAN' },
    method: { type: 'STRING', enum: ['weighted', 'points', 'standards', 'unknown'] },
    categories: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
      name: { type: 'STRING' }, weight: { type: 'NUMBER', nullable: true }, multiplier: { type: 'NUMBER', nullable: true },
      dropLowest: { type: 'INTEGER' }, extraCredit: { type: 'BOOLEAN' }, terms: { type: 'ARRAY', items: { type: 'STRING' } },
    }, required: ['name'] } },
    scale: { type: 'ARRAY', items: { type: 'OBJECT', properties: { letter: { type: 'STRING' }, min: { type: 'NUMBER' } }, required: ['letter', 'min'] } },
    missing: { type: 'STRING', enum: ['zero', 'exclude', 'unknown'] },
    gradingPeriods: { type: 'ARRAY', items: { type: 'OBJECT', properties: { name: { type: 'STRING' }, weight: { type: 'NUMBER', nullable: true }, partOf: { type: 'STRING', nullable: true } }, required: ['name'] } },
    quarters: { type: 'STRING', enum: ['together', 'separate', 'unknown'] },
    notes: { type: 'ARRAY', items: { type: 'STRING' } },
    evidence: { type: 'ARRAY', items: { type: 'STRING' } },
    items: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
      title: { type: 'STRING' }, month: { type: 'INTEGER' }, day: { type: 'INTEGER' }, year: { type: 'INTEGER', nullable: true },
      hour: { type: 'INTEGER', nullable: true }, minute: { type: 'INTEGER', nullable: true }, description: { type: 'STRING', nullable: true },
      unit: { type: 'STRING', nullable: true }, kind: { type: 'STRING', enum: ['assignment', 'assessment', 'event'] },
    }, required: ['title', 'month', 'day', 'kind'] } },
  },
  required: ['isGradingDocument', 'method', 'categories', 'items'],
} as const;

// ---------------------------------------------------------------------------
// System A: grading
// ---------------------------------------------------------------------------

export interface GradingCategory { name: string; weight: number | null; multiplier: number | null; dropLowest: number; extraCredit: boolean; terms: string[] }
export interface Grading {
  method: 'weighted' | 'points' | 'standards' | 'unknown';
  categories: GradingCategory[];
  scale: { letter: string; min: number }[] | null;
  missing: 'zero' | 'exclude' | 'unknown';
  /** Grading periods the document describes, as a tree for core/periods.ts. Null when it doesn't say. */
  periods: PeriodNode[] | null;
  notes: string[];
  /** 0-1. At APPLY_AT or above it's a complete, consistent setup that can be used without asking. */
  confidence: number;
  evidence: string[];
  /** A department's standards system (Bio, World Language) when the class is graded that way. */
  system?: SystemKey | null;
  /** Kinds of work the document says don't count toward the grade ("homework assignments do not count toward your average"). */
  uncounted?: UncountedKind[];
}

export type UncountedKind = 'homework' | 'participation' | 'classwork';
const UNCOUNTED_WORDS: Record<UncountedKind, string> = {
  homework: String.raw`home ?work|hw|tareas?|deberes|devoirs`,
  participation: String.raw`participation|participaci[oó]n|engagement`,
  classwork: String.raw`class ?work|in-class work|practice`,
};
/** Titles of work of each kind, in the class's language too. */
export const UNCOUNTED_TITLE: Record<UncountedKind, RegExp> = {
  homework: /\b(home ?work|hw|tareas?|deberes|devoirs)\b/i,
  participation: /\b(participation|participaci[oó]n)\b/i,
  classwork: /\b(class ?work|practice|pr[aá]ctica)\b/i,
};

/**
 * Kinds of work a course document says don't count: "Though homework assignments do not count toward your
 * average", "There is no participation component to your grade", "Homework is not graded".
 */
export function uncountedKinds(text: string): UncountedKind[] {
  const out: UncountedKind[] = [];
  for (const k of Object.keys(UNCOUNTED_WORDS) as UncountedKind[]) {
    const w = UNCOUNTED_WORDS[k];
    const res = [
      new RegExp(String.raw`\b(?:${w})(?:\s+assignments?)?\b[^.]{0,80}?\b(?:do|does|will|shall)\s*(?:not|n't)\s+(?:count|factor|be (?:counted|graded|included))\b`, 'i'),
      new RegExp(String.raw`\b(?:${w})(?:\s+assignments?)?\s+(?:is|are)\s+(?:not graded|ungraded|not counted|not part of (?:your|the) grade)\b`, 'i'),
      new RegExp(String.raw`\b(?:there is|there's)?\s*no\s+(?:${w})\s+(?:component|grade|portion)\b`, 'i'),
    ];
    if (res.some(r => r.test(text))) out.push(k);
  }
  return out;
}

/** Confidence needed to set up a class on its own: a complete, consistent policy. */
export const APPLY_AT = 0.8;

const LETTERS = /^(A\+|A|A-|B\+|B|B-|C\+|C|C-|D\+|D|D-|F|E)$/;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^\d+(\.\d+)?%?$/.test(v.trim()) ? parseFloat(v) : null);
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Check and tidy the grading half of an AI answer. Null when it isn't a usable grading setup. */
export function normalizeGrading(raw: unknown): Grading | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.isGradingDocument === false) return null;
  let method = (['weighted', 'points', 'standards', 'unknown'] as const).find(m => m === r.method) ?? 'unknown';
  const seen = new Set<string>();
  const categories: GradingCategory[] = (Array.isArray(r.categories) ? r.categories : []).slice(0, 12).flatMap(c => {
    const o = (c ?? {}) as Record<string, unknown>;
    const name = str(o.name, 60);
    if (!name || seen.has(name.toLowerCase())) return [];
    seen.add(name.toLowerCase());
    const w = num(o.weight), m = num(o.multiplier), d = num(o.dropLowest);
    return [{
      name, weight: w != null && w > 0 && w <= 100 ? Math.round(w * 100) / 100 : null,
      multiplier: m != null && m > 0 && m <= 20 ? m : null, dropLowest: d != null && d >= 0 && d <= 10 ? Math.floor(d) : 0,
      extraCredit: o.extraCredit === true, terms: (Array.isArray(o.terms) ? o.terms : []).map(t => str(t, 30).toLowerCase()).filter(Boolean).slice(0, 8),
    }];
  });
  const notes: string[] = [];
  let confidence = 0.9;
  if (method === 'weighted') {
    const regular = categories.filter(c => !c.extraCredit);
    const sum = regular.reduce((a, c) => a + (c.weight ?? 0), 0);
    if (!regular.length || regular.some(c => c.weight == null)) { confidence -= 0.35; notes.push('Some categories had no weight in the document.'); }
    else if (Math.abs(sum - 100) > 0.5) { confidence -= 0.25; notes.push(`The weights add up to ${Math.round(sum * 10) / 10}%, not 100%.`); }
  }
  if (method === 'standards' && !categories.some(c => c.multiplier != null)) { confidence -= 0.3; notes.push('The document didn\'t say how much each kind of assessment counts.'); }
  if (method === 'unknown') {
    if (categories.length && categories.every(c => c.weight != null)) method = 'weighted';
    else confidence -= 0.5;
  }
  let scale: Grading['scale'] = null;
  if (Array.isArray(r.scale)) {
    const s = r.scale.map(x => ({ letter: str((x as Record<string, unknown>)?.letter, 3).toUpperCase(), min: num((x as Record<string, unknown>)?.min) }))
      .filter((x): x is { letter: string; min: number } => LETTERS.test(x.letter) && x.min != null && x.min >= 0 && x.min <= 100)
      .sort((a, b) => b.min - a.min);
    const uniq = s.filter((x, i) => s.findIndex(y => y.letter === x.letter) === i);
    if (uniq.length >= 3) scale = uniq;
  }
  const missing = (['zero', 'exclude', 'unknown'] as const).find(m => m === r.missing) ?? 'unknown';
  for (const n of Array.isArray(r.notes) ? r.notes.slice(0, 4) : []) { const t = str(n, 240); if (t) notes.push(t); }
  const evidence = (Array.isArray(r.evidence) ? r.evidence : []).map(e => str(e, 140)).filter(Boolean).slice(0, 4);
  const periods = periodsWith(normalizePeriods(r.gradingPeriods), r.quarters === 'together' || r.quarters === 'separate' ? r.quarters : null);
  if (!categories.length && method !== 'points' && !scale) return null;
  return { method, categories, scale, missing, periods, notes: notes.slice(0, 6), confidence: Math.max(0.05, Math.min(1, Math.round(confidence * 100) / 100)), evidence };
}

/** "Semester I", "Quarter IV": the same periods with plain numbers. */
const plainNumbers = (t: string) => t.replace(/\b(semester|quarter|trimester|sem|marking period)\s+(IV|I{1,3})\b/gi, (m, p: string, n: string) => (n === n.toUpperCase() ? `${p} ${n === 'IV' ? 4 : n.length}` : m));
/** A grading period on its own, not a kind of work: "Semester I", "and Fall Semester", "Second Quarter". */
const PERIOD_ONLY = /^(?:and\s+)?(?:the\s+)?(?:(?:first|second|third|fourth|fall|spring|winter)\s+)?(?:semester|quarter|trimester|marking period)s?(?:\s+(?:i{1,3}|iv|one|two|three|four))?$/i;

/**
 * Grading periods as the document describes them, turned into a period tree: "Semester grade = Q1 40% + Q2 40%
 * + final exam 20%" becomes two semesters with two quarters and an exam each. Quarters borrow the school's dates
 * by name (Q1…Q4). Null unless the parts of each level add up to 100%: a half-read rule is worse than none.
 */
export function normalizePeriods(raw: unknown): PeriodNode[] | null {
  if (!Array.isArray(raw) || !raw.length) return null;
  const rows = raw.slice(0, 16).map(x => {
    const o = (x ?? {}) as Record<string, unknown>;
    return { name: plainNumbers(str(o.name, 40)), weight: num(o.weight), partOf: plainNumbers(str(o.partOf, 40)) || null };
  }).filter(x => x.name);
  const part = (n: string) => {
    const t = n.toLowerCase();
    const q = /\b(?:q|quarter|marking period|mp)\s*([1-4])\b|\b([1-4])(?:st|nd|rd|th)\s+(?:quarter|marking period)\b/.exec(t);
    if (q) return { kind: 'q' as const, n: Number(q[1] ?? q[2]) };
    const s = /\b(?:s|sem|semester)\s*([12])\b|\b([12])(?:st|nd)\s+semester\b|\b(fall|spring)\s+semester\b/.exec(t);
    if (s) return { kind: 's' as const, n: s[3] ? (s[3] === 'fall' ? 1 : 2) : Number(s[1] ?? s[2]) };
    const tr = /\b(?:t|trimester)\s*([1-3])\b|\b([1-3])(?:st|nd|rd)\s+trimester\b/.exec(t);
    if (tr) return { kind: 't' as const, n: Number(tr[1] ?? tr[2]) };
    if (/\bexam|final|midterm|assessment\b/.test(t)) return { kind: 'x' as const, n: 0 };
    if (/\b(course ?work|class ?work|semester work|term work|work|marking periods?|quarters? (average|grades?))\b/.test(t)) return { kind: 'w' as const, n: 0 };
    if (/^\s*(quarter|quarters|semester|semesters|trimester)s?\s*$/.test(t)) return { kind: 'generic' as const, n: 0 };
    return null;
  };
  const ok = (ws: (number | null)[]) => ws.length > 0 && ws.every(w => w != null && w > 0) && Math.abs(ws.reduce<number>((a, w) => a + (w ?? 0), 0) - 100) <= 0.5;

  // A rule for every semester: parts whose partOf is "Semester" (no number).
  const generic = rows.filter(r => r.partOf && /^\s*semesters?\s*$/i.test(r.partOf));
  const year = rows.filter(r => !r.partOf);
  const bySem = (n: number) => rows.filter(r => r.partOf && part(r.partOf)?.kind === 's' && part(r.partOf)?.n === n);
  const semesterKids = (n: number): PeriodNode[] | null => {
    const own = bySem(n).length ? bySem(n) : generic;
    if (!own.length || !ok(own.map(r => r.weight))) return null;
    const kids: PeriodNode[] = [];
    let qi = 0;
    for (const r of own) {
      const p = part(r.name);
      if (p?.kind === 'q') { const qn = n === 1 ? (p.n <= 2 ? p.n : ++qi) : (p.n >= 3 ? p.n : p.n + 2); kids.push({ key: 'q' + qn, name: 'Quarter ' + qn, weight: r.weight, ref: 'Q' + qn }); }
      else if (p?.kind === 'x') kids.push({ key: `s${n}x`, name: r.name.slice(0, 40), weight: r.weight, exam: true });
      else if (p?.kind === 'w' && !kids.some(k => k.key === `s${n}w`)) kids.push({ key: `s${n}w`, name: `Semester ${n} work`, weight: r.weight, ref: 'S' + n });
      else return null;
    }
    return kids;
  };
  const s1 = semesterKids(1), s2 = semesterKids(2);
  const semWeights = year.filter(r => part(r.name)?.kind === 's');
  if (s1 && s2) {
    const w1 = semWeights.find(r => part(r.name)?.n === 1)?.weight ?? null, w2 = semWeights.find(r => part(r.name)?.n === 2)?.weight ?? null;
    const weights = w1 != null && w2 != null && ok([w1, w2]) ? [w1, w2] : [50, 50];
    return [{ key: 's1', name: 'Semester 1', weight: weights[0], children: s1 }, { key: 's2', name: 'Semester 2', weight: weights[1], children: s2 }];
  }
  // The year straight from quarters, semesters or trimesters: "Q1 20%, Q2 20%, Q3 20%, Q4 20%, Final 20%".
  if (year.length && ok(year.map(r => r.weight))) {
    const out: PeriodNode[] = [];
    for (const r of year) {
      const p = part(r.name);
      if (!p || p.kind === 'generic' || p.kind === 'w') return null;
      if (p.kind === 'x') out.push({ key: 'yx', name: r.name.slice(0, 40), weight: r.weight, exam: true });
      else out.push({ key: p.kind + p.n, name: { q: 'Quarter ', s: 'Semester ', t: 'Trimester ' }[p.kind] + p.n, weight: r.weight, ref: p.kind.toUpperCase() + p.n });
    }
    if (out.filter(o => !o.exam).length >= 2) return out;
  }
  return null;
}

/** How a semester treats its quarters: one running grade, or each graded on its own and then averaged. */
export type QuarterStyle = 'together' | 'separate';

/**
 * What a document says in words about its quarters, no AI: "Semester grades are cumulative", "Quarter grades are
 * progress reports", or "The semester grade is the average of the two quarter grades". Null when it says neither, or both.
 */
export function quarterStyle(text: string): QuarterStyle | null {
  const Q = String.raw`(?:quarters?|quarterly|marking periods?|q[1-4]|semesters?|s[12])`;
  let together = false, separate = false;
  // A sentence at a time; "cumulative" about an exam, a project or a GPA isn't about how the grade adds up.
  for (const raw of text.replace(/\r/g, '').split(/\n+|(?<=[.!?;])\s+/)) {
    const s = raw.replace(/\bcumulative(?:\s+(?:final|semester|midterm|year-end|written|end-of-\w+))*\s+(?:exams?|examinations?|tests?|assessments?|projects?|papers?|portfolios?|finals?|review|gpa)\b/gi, ' ');
    if (!new RegExp(String.raw`\b${Q}\b`, 'i').test(s) || !/\b(grades?|graded|grading|averages?|averaged|marks?|points?|scores?|gradebook)\b/i.test(s)) continue;
    const no = /\b(not|never|isn't|aren't|won't|don't|doesn't|no longer)\b/i.test(s);
    if (/\b(are|is|be)\s+(?:both\s+)?(?:not|never)\s+(?:be\s+)?averaged\b|\b(?:not|never)\s+(?:an?|the)\s+average\b|\bnot\s+cumulative\b/i.test(s)) { if (/\bnot\s+cumulative\b/i.test(s)) separate = true; else together = true; continue; }
    if (/\bresets?\b|\bstarts?\s+over\b|\b(?:fresh|clean)\s+(?:start|slate)\b/i.test(s)) { if (no) together = true; else separate = true; continue; }
    if (no) continue;
    if (/\bcumulative(?:ly)?\b|\baccumulat\w+|\brunning\s+(?:grade|average|total)\b|\bcarr(?:y|ies|ied)\s+over\b|\bquarter\w*\s+grades?\b[^.]{0,40}\b(?:progress\s+(?:reports?|grades?)|snapshots?|check-?ins?)\b/i.test(s)) together = true;
    else if (/\baverag(?:e|ed|ing|es)\b[^.]{0,50}\b(?:quarters?|q[1-4]|marking periods?)\b|\b(?:quarters?|quarter\s+grades?|q[1-4]|marking periods?)\b[^.]{0,50}\b(?:averaged|equally weighted|count equally|counts? equally|weighted equally)\b/i.test(s) && /\bsemester|\byear|\bfinal grade\b|\bs[12]\b/i.test(s)) separate = true;
  }
  return together === separate ? null : together ? 'together' : 'separate';
}

/**
 * The document's periods with what it says about its quarters. Written weights ("Quarter 1 45%") already say the
 * quarters count one by one, so they win. With no weights at all, two even semesters are made that count that way.
 */
export function periodsWith(periods: PeriodNode[] | null, style: QuarterStyle | null): PeriodNode[] | null {
  if (!style) return periods;
  const quarters = (n: 1 | 2): PeriodNode[] => [2 * n - 1, 2 * n].map(q => ({ key: 'q' + q, name: 'Quarter ' + q, weight: 50, ref: 'Q' + q }));
  const base = periods ?? ([1, 2] as const).map((n): PeriodNode => ({ key: 's' + n, name: 'Semester ' + n, weight: 50 }));
  return base.map(n => {
    if ((n.key !== 's1' && n.key !== 's2') || n.children?.length || (periods && style === 'together')) return n;
    const { ref: _r, ...rest } = n;
    return { ...rest, together: style === 'together', children: quarters(n.key === 's1' ? 1 : 2) };
  });
}

/** The name of one part of a period rule: "Quarter 1", "Q2", "1st Quarter", "Semester exam", "Fall semester", "Semester work". */
const PART_NAME = String.raw`quarter\s*[1-4]|q[1-4]|(?:1st|2nd|3rd|4th|first|second|third|fourth)\s+(?:quarter|marking period)|marking\s+period\s*[1-4]|mp\s*[1-4]|semester\s*[12]|sem\s*[12]|s[12]|(?:1st|2nd|first|second|fall|spring)\s+semester|(?:semester|final|midterm|mid-term|cumulative)\s+(?:exam|examination|assessment)|final exam|midterm|semester work|course ?work|class ?work`;
/** Name first: "Quarter 1 40%", "Q2: 40%", "Semester exam – 20%", "Fall semester 50%". */
const PERIOD_PART = new RegExp(String.raw`\b(${PART_NAME})\b[^%\d\n]{0,25}?(\d{1,3}(?:\.\d+)?)\s*%`, 'gi');
/** Percentage first: "45% 1st Quarter Avg / 55% 2nd Quarter Avg", "50% of Semester 1". */
const PERIOD_PART_REV = new RegExp(String.raw`(\d{1,3}(?:\.\d+)?)\s*%\s*(?:of\s+(?:the\s+)?|from\s+(?:the\s+)?|[-–:=]\s*)?\b(${PART_NAME})\b`, 'gi');
const SEM_RULE = /semester\s+(?:grades?|averages?|marks?)|each semester|per semester|of (?:the|each|a) semester|semesters? (?:is|are) (?:made|calculated|computed|weighted)/i;
const YEAR_RULE = /\b(?:year|yearly|final|course|overall|annual)\s+(?:grades?|averages?|marks?)\b|\bthe year\b/i;
/** Which semester a rule is for, when it says: "First Semester Grade =", "Semester 2:", "Spring semester". */
const semesterNamed = (t: string): 1 | 2 | null => {
  if (/\b(?:first|1st|fall)\s+semester\b|\bsemester\s*(?:1|one|i)\b|\bs1\b/i.test(t)) return 1;
  if (/\b(?:second|2nd|spring)\s+semester\b|\bsemester\s*(?:2|two|ii)\b|\bs2\b/i.test(t)) return 2;
  return null;
};
const isSemesterPart = (name: string) => /semester\s*[12]|sem\s*[12]|^s[12]$|(?:1st|2nd|first|second|fall|spring)\s+semester/i.test(name) && !/exam|work|assessment/i.test(name);

/**
 * Inklein's own reader for how grading periods combine, no AI: "Semester grade: Quarter 1 40%, Quarter 2 40%,
 * Semester exam 20%", a heading with the parts listed under it, "Year: Semester 1 50%, Semester 2 50%", and the
 * percentage-first way ("First Semester Grade = 45% 1st Quarter Avg / 55% 2nd Quarter Avg", "Final Grade = 45% 1st
 * Semester / 55% 2nd Semester"), each semester with its own rule. Null unless the parts add up (normalizePeriods checks).
 */
export function localPeriods(text: string): PeriodNode[] | null {
  const lines = plainNumbers(text.replace(/\r/g, '')).split('\n');
  const rows: { name: string; weight: number; partOf: string | null }[] = [];
  type Ctx = { kind: 'sem' | 'year'; n: 1 | 2 | null } | null;
  let ctx: Ctx = null, run: { name: string; weight: number }[] = [], runCtx: Ctx = null;
  const kind = (ps: { name: string }[]): 'sem' | 'year' => {
    if (ps.every(p => isSemesterPart(p.name))) return 'year';
    const t = ps.map(p => p.name.toLowerCase()).join(' ');
    if (/semester\s*[12]|sem\s*[12]|\bs[12]\b|(1st|2nd|first|second|fall|spring) semester/.test(t) && !/quarter|\bq[1-4]\b/.test(t)) return 'year';
    const qs = new Set((t.match(/[1-4]/g) ?? []));
    return qs.size >= 3 ? 'year' : 'sem';
  };
  const partOf = (c: Ctx, ps: { name: string }[]) => {
    const k = ps.every(p => isSemesterPart(p.name)) ? 'year' : c?.kind ?? kind(ps);
    return k === 'year' ? null : c?.n ? `Semester ${c.n}` : 'Semester';
  };
  const flush = () => {
    if (run.length >= 2) { const po = partOf(runCtx, run); for (const r of run) rows.push({ ...r, partOf: po }); }
    run = []; runCtx = null;
  };
  // A line's parts: name first or percentage first, whichever way the line is written.
  const partsOf = (line: string) => {
    const fwd = [...line.matchAll(PERIOD_PART)].map(m => ({ name: m[1].replace(/\s+/g, ' '), weight: Number(m[2]), at: m.index ?? 0 }));
    const rev = [...line.matchAll(PERIOD_PART_REV)].map(m => ({ name: m[2].replace(/\s+/g, ' '), weight: Number(m[1]), at: m.index ?? 0 }));
    if (!rev.length) return fwd;
    if (!fwd.length) return rev;
    // "First Semester Grade = 45% 1st Quarter Avg / 55% 2nd Quarter Avg" also reads, wrongly, as "First Semester … 45%,
    // 1st Quarter … 55%". When the percentage-first reading finds as many parts, it's the right one.
    return rev.length >= 2 && rev.length >= fwd.length ? rev : fwd;
  };
  const here = (line: string): Ctx => {
    const k = SEM_RULE.test(line) ? 'sem' : YEAR_RULE.test(line) ? 'year' : null;
    const n = semesterNamed(line.split(/[=:]/)[0]);
    return k ? { kind: k, n: k === 'sem' ? n : null } : n ? { kind: 'sem', n } : null;
  };
  for (const line of lines) {
    const pairs = partsOf(line);
    // What the line is a rule for, from the words before its first part ("First Semester Grade =").
    const lead = pairs.length ? line.slice(0, Math.min(...pairs.map(p => p.at))) : line;
    const h = here(lead);
    if (!pairs.length) {
      if (line.trim()) { flush(); ctx = h; }
      continue;
    }
    if (pairs.length >= 2) {
      flush();
      const po = partOf(h ?? ctx, pairs);
      for (const r of pairs) rows.push({ name: r.name, weight: r.weight, partOf: po });
      ctx = null;
      continue;
    }
    if (!run.length) runCtx = h ?? ctx;
    run.push({ name: pairs[0].name, weight: pairs[0].weight });
  }
  flush();
  if (!rows.length) return null;
  return normalizePeriods(rows) ?? normalizePeriods(rows.filter(r => r.partOf)) ?? normalizePeriods(rows.filter(r => !r.partOf));
}

/** The document talks about how quarters or semesters count (so it's worth asking the reading service when the reader can't follow it). */
export const mentionsPeriodWeights = (text: string) => /\b(?:quarter|semester|marking period)s?\b[^.\n]{0,80}\b(?:averag\w+|cumulative|combined?)\b|\b(?:averag\w+|cumulative|combined?)\b[^.\n]{0,80}\b(?:quarter|marking period)s?\b/i.test(text)
  || /\b(quarter|semester|marking period)s?\b[^\n]{0,80}?\d{1,3}\s*%/i.test(text);

const LETTER = /^(?:[A-F][+-]?|E)$/i;
const NOT_A_CATEGORY = /^(total|overall|grade|grades|final grade|course grade|your grade|the grade|late|penalty|deduction|attendance policy)\b/i;
const TRAIL = /\s+(?:is|are|will|be|count|counts|worth|weighted|weight|weighing|account|accounts|for|make|makes|up|at|equal|equals|of|the|grade|your|approximately|approx)$/i;
const LEAD = /^(?:of|the|your|final|total|overall|course|class|grade|is|are|for|from|toward|towards)\s+/i;

function cleanName(raw: string, after = false): string {
  let n = raw.replace(/\t/g, ' ').replace(/\([^)]*\)/g, ' ').replace(/[(\[]/g, ' ').replace(/\s+/g, ' ').trim();
  n = n.replace(/^[\s\-–—•*·▪●○◦►:=|.,]+|[\s\-–—:=|.,]+$/g, '').trim();
  if (n.includes(':')) {
    const head = n.slice(0, n.indexOf(':')).trim(), tail = n.slice(n.lastIndexOf(':') + 1).trim();
    n = head && /^[a-z]/.test(tail) ? head : tail;
  }
  for (let i = 0; i < 6 && TRAIL.test(n); i++) n = n.replace(TRAIL, '').trim();
  if (after) for (let i = 0; i < 6 && LEAD.test(n); i++) n = n.replace(LEAD, '').trim();
  return n.replace(/^[\s\-–—:=|.,]+|[\s\-–—:=|.,]+$/g, '').trim();
}

const PREFIX = /^(?:level|category|part|tier|section|component)\s*[A-Za-z0-9]{1,3}\s*[:.)\-–—]\s*/i;
const HEAD_STOP = new Set(['are', 'is', 'do', 'does', 'did', 'have', 'has', 'will', 'you', 'your', 'the', 'this', 'these', 'those', 'in', 'on', 'all', 'students', 'student', 'we', 'our', 'each', 'every', 'any', 'a', 'an', 'includes', 'include', 'including']);

function headName(raw: string): string {
  const t = raw.replace(/\t/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[\s\-–—•*·▪●○◦►]+/, '').replace(PREFIX, '');
  const m = /^(.{2,50}?)\s*(?::|\s[-–—]\s)/.exec(t);
  if (m) return cleanName(m[1]);
  const out: string[] = [];
  for (const w of t.split(' ')) {
    const bare = w.replace(/[^A-Za-z&/'’-]/g, '');
    if (!bare || (HEAD_STOP.has(bare.toLowerCase()) && !/^[&/]$/.test(bare))) break;
    if (out.length && /^[a-z]/.test(bare) && !/^(and|or|of|&)$/.test(bare)) break;
    out.push(w.replace(/[.,;!?]+$/, ''));
    if (/[.,;!?]$/.test(w) || out.length >= 5) break;
  }
  return cleanName(out.join(' '));
}

function nameFrom(text: string, after: boolean): string {
  if (PREFIX.test(text.trim().replace(/^[\s\-–—•*·▪●○◦►]+/, ''))) return headName(text);
  const n = cleanName(text, after);
  return validName(n) ? n : headName(text);
}

function validName(n: string): boolean {
  if (n.length < 2 || n.length > 40 || /\d/.test(n) || LETTER.test(n) || NOT_A_CATEGORY.test(n)) return false;
  if ((n.match(/[a-z]/gi) ?? []).length < 3) return false;
  if (/\b(score|scores|students?|you|will|must|receive|earn|earns|gets?|need|needs|below|above|higher|lower|least|more|less|than|off|per|days?|if|when|deducted|reduced|lose|loses)\b/i.test(n)) return false;
  return n.split(/\s+/).length <= 5;
}

/**
 * Inklein's own reader for a weighted breakdown, no AI. Answers only when it finds a run of "Name … NN%"
 * lines that add up to exactly 100%, so it's right when it answers. Handles "Tests 40%", "Tests: 40%",
 * "Tests (40%)", "40% Tests", "Tests are worth 40% of the grade", one-line lists, table rows, and a
 * percentage on its own line under a long description.
 */
export function localGrading(text: string): Grading | null {
  const lines = text.replace(/\r/g, '').split('\n');
  type Hit = { line: number; name: string; weight: number; src: string };
  const hits: Hit[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || !line.includes('%')) continue;
    const segs = (line.match(/%/g) ?? []).length > 1 ? line.split(/\t|\s{3,}|[,;|]|\s+[–—]\s+(?=[A-Za-z])/) : [line];
    for (const seg of segs) {
      const s = seg.replace(/^\s*(?:[-–—•*·▪●○◦►✓]+|\(?\d{1,2}[.)]|\(?[a-z][.)])\s+/i, '');
      const pct = [...s.matchAll(/(\d{1,3}(?:\.\d+)?)\s*%/g)];
      if (pct.length !== 1) continue;
      const w = parseFloat(pct[0][1]);
      if (!(w > 0 && w <= 100)) continue;
      const at = pct[0].index!;
      const before = s.slice(0, at), after = s.slice(at + pct[0][0].length);
      if (/\d\s*[-–]\s*$/.test(before)) continue;   // "90-100%": a grade scale, not a category
      let name = '';
      if (/[a-z]{2}/i.test(before)) name = nameFrom(before, false);
      else if (/[a-z]{2}/i.test(after)) name = nameFrom(after.replace(/^\s*\)?/, ''), true);
      else {
        for (let k = i - 1, seen = 0; k >= 0 && seen < 3; k--) {
          const prev = lines[k].trim();
          if (!prev) continue;
          if (prev.includes('%')) break;
          seen++;
          name = nameFrom(prev, false);
          if (validName(name)) break;
        }
      }
      if (validName(name) && !PERIOD_ONLY.test(name)) hits.push({ line: i, name, weight: w, src: line.slice(0, 140) });
    }
  }
  for (let a = 0; a < hits.length; a++) {
    let sum = 0;
    const names = new Set<string>();
    for (let b = a; b < hits.length; b++) {
      if (b > a && hits[b].line - hits[b - 1].line > 3) break;
      const key = hits[b].name.toLowerCase();
      if (names.has(key)) break;
      names.add(key);
      sum += hits[b].weight;
      if (sum > 100.5) break;
      if (Math.abs(sum - 100) <= 0.5 && b > a) {
        const run = hits.slice(a, b + 1);
        if (run.length > 12) break;
        return {
          method: 'weighted',
          categories: run.map(h => ({ name: h.name.charAt(0).toUpperCase() + h.name.slice(1), weight: h.weight, multiplier: null, dropLowest: 0, extraCredit: false, terms: termsFor(h.name) })),
          scale: null, missing: /missing (work|assignments?)[^.\n]{0,40}\b(zero|0\b)/i.test(text) ? 'zero' : 'unknown', periods: null, notes: [], confidence: 0.8,
          evidence: [...new Set(run.map(h => h.src))].slice(0, 4),
        };
      }
    }
  }
  return null;
}

/** Inklein's reader answer and the AI's, combined: the AI wins when complete; otherwise the exact local breakdown. */
export function combineGrading(ai: Grading | null, local: Grading | null): Grading | null {
  if (ai && ai.confidence >= APPLY_AT) return ai.periods || !local?.periods ? ai : { ...ai, periods: local.periods };
  if (local) return { ...local, scale: ai?.scale ?? local.scale, missing: ai && ai.missing !== 'unknown' ? ai.missing : local.missing, periods: ai?.periods ?? local.periods ?? null };
  return ai;
}

export interface GradingCandidate { docId: string; title: string; rank: number; postedAt: string | null; grading: Grading | null }

/**
 * The document that decides how a class is graded: of those with a complete answer, the best-titled one
 * (course expectations first), then the newest. Null when no document has a complete answer.
 */
export function pickGrading(cands: GradingCandidate[]): GradingCandidate | null {
  const usable = cands.filter(c => c.grading && c.grading.confidence >= APPLY_AT);
  usable.sort((a, b) => b.rank - a.rank || (b.postedAt ?? '').localeCompare(a.postedAt ?? '') || b.grading!.categories.length - a.grading!.categories.length);
  return usable[0] ?? null;
}

/**
 * A department's standards system, when a class's documents say it's graded that way. In those departments
 * course expectations describe summative and formative work, but the grade comes from the department's
 * standards (formatives only matter when they're missing), so "Summative ×2, Formative ×1" would be wrong.
 * Biology: the class is a biology class, or the document names the department's standards. World Language:
 * any language class. Null for every other class.
 */
export function deptSystemOf(g: Grading | null, text: string | null, className: string): SystemKey | null {
  const dept = suggestSystem(className);
  if (!dept) return null;
  const sys = SKILL_SYSTEMS[dept];
  const named = text ? sys.standards.filter(n => new RegExp(`\\b${n.replace(/ /g, '\\s+')}\\b`, 'i').test(text)).length : 0;
  if (named >= 3) return dept;
  // The department's own scale written out: "Exceeds+ / Exceeds / Meets / Approaches+ / … / Insufficient Evidence".
  if (dept === 'language' && text && ['exceeds', 'meets', 'approaches', 'developing', 'insufficient evidence'].filter(w => new RegExp(`\\b${w}\\b`, 'i').test(text)).length >= 4) return dept;
  if (dept === 'bio' && !/\bbio|\banatomy/i.test(className)) return null;
  if (!g) return text && /\bsummative\b/i.test(text) && /\bformative\b/i.test(text) ? dept : null;
  const regular = g.categories.filter(c => !c.extraCredit);
  const sf = regular.filter(c => /summative|formative/i.test(c.name)).length;
  if (g.method === 'standards' || (sf >= 1 && sf >= regular.length - 1)) return dept;
  return null;
}

/** Words that sort assignments into a category, when the document didn't give any. */
const TERMS: [RegExp, string[]][] = [
  [/test|exam|assessment|summative/i, ['test', 'exam', 'assessment']],
  [/quiz/i, ['quiz']],
  [/home ?work|\bhw\b/i, ['homework', 'hw']],
  [/\blabs?\b/i, ['lab']],
  [/project/i, ['project']],
  [/essay|writing|paper/i, ['essay', 'paper', 'writing']],
  [/participation|engagement|discussion/i, ['participation', 'discussion']],
  [/class ?work|in.class|activit/i, ['classwork', 'activity']],
  [/presentation/i, ['presentation']],
  [/formative/i, ['formative', 'check']],
];
export function termsFor(name: string): string[] {
  const base = name.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/s$/, '');
  const out = new Set<string>(base ? [base] : []);
  for (const [re, ts] of TERMS) if (re.test(name)) for (const x of ts) out.add(x);
  return [...out].slice(0, 8);
}

/** Kinds of work a document may list under a category, and the word that finds them in a title. */
const LISTED: [RegExp, string][] = [
  [/\bmemos?\b/i, 'memo'], [/\breflections?\b/i, 'reflection'], [/\bjournals?\b/i, 'journal'], [/\bquiz(zes)?\b/i, 'quiz'], [/\bparagraphs?\b/i, 'paragraph'],
  [/\blab reports?\b/i, 'lab report'], [/\bessays?\b/i, 'essay'], [/\bprojects?\b/i, 'project'], [/\bpresentations?\b/i, 'presentation'], [/\bdiscussions?\b/i, 'discussion'],
];
/**
 * The work a document lists under each category ("Level 2: Formative Assessments: almost all memos after field
 * trips"), added to that category's words. A kind listed under two categories, or that is another category's name,
 * decides nothing. Only when every category is found in the document in order; otherwise nothing changes.
 */
export function withListedWork(text: string, categories: GradingCategory[]): GradingCategory[] {
  if (categories.length < 2) return categories;
  // A name counts where it heads a line ("Level 2: Formative Assessments", "• 30% Papers"), not where a sentence mentions it.
  const heads = categories.map(c => [...text.matchAll(new RegExp(`^(?:[^a-z\\n]*(?:level|category|part|tier|section|component)\\s*\\w{1,3}\\s*[:.)–—-])?[^a-z\\n]*?(${c.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![a-z])`, 'gim'))]
    .map(m => m.index! + m[0].length - m[1].length));
  // Where the breakdown is: the tightest run of all the names, one after another.
  let at: number[] | null = null;
  for (const i of heads[0]) {
    const run = [i];
    for (const h of heads.slice(1)) { const j = h.find(x => x > run[run.length - 1]); if (j == null) break; run.push(j); }
    if (run.length === categories.length && (!at || run[run.length - 1] - run[0] < at[at.length - 1] - at[0])) at = run;
  }
  if (!at) return categories;
  const found = categories.map((c, i) => {
    const from = at[i] + c.name.length;
    const part = text.slice(from, Math.min(at[i + 1] ?? text.length, from + 600)).split(/\n\s*\n/)[0];
    // "Quizzes are not graded" lists nothing.
    const said = part.split(/(?<=[.!?])\s+/).filter(x => !/\b(not|never|except|instead)\b|n['’]t\b/i.test(x)).join(' ');
    return LISTED.filter(([re]) => re.test(said)).map(([, w]) => w);
  });
  return categories.map((c, i) => {
    const mine = found[i].filter(w => !c.terms.includes(w) && !c.name.toLowerCase().includes(w) && !categories.some((o, k) => k !== i && (found[k].includes(w) || o.name.toLowerCase().includes(w))));
    return mine.length ? { ...c, terms: [...new Set([...(c.terms.length ? c.terms : termsFor(c.name)), ...mine])].slice(0, 14) } : c;
  });
}

/** A fingerprint of a grading setup's shape (method and weights), to tell whether the student has changed it. */
export function policySig(method: string, cats: { weight: number | null; multiplier?: number | null; isExtraCredit?: boolean }[]): string {
  return method + ':' + cats.map(c => `${c.weight == null ? '-' : Math.round(Number(c.weight) * 100) / 100}x${c.multiplier ?? 1}${c.isExtraCredit ? 'e' : ''}`).sort().join(',');
}
export const gradingSig = (g: Grading) => g.system ? `skills:${g.system}` : policySig(g.method === 'unknown' ? 'weighted' : g.method, g.categories.map(c => ({ weight: g.method === 'weighted' ? c.weight : null, multiplier: c.multiplier ?? 1, isExtraCredit: c.extraCredit })));

// ---------------------------------------------------------------------------
// System B: dated work
// ---------------------------------------------------------------------------

/** due: YYYY-MM-DD. time: "HH:MM" when the document writes one. unit: the heading it's under. */
export interface DocWork { title: string; due: string; kind: 'assignment' | 'assessment'; time: string | null; note: string | null; unit: string | null }

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/**
 * A real date for "October 13th" in a school document. The school year runs August to July: with no year
 * written, July to December are the year it started and January to June the next.
 */
export function itemDate(month: number, day: number, year: number | null | undefined, today: string, yearStart?: number | null): string | null {
  if (!Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const [ty, tm] = today.split('-').map(Number);
  const start = yearStart ?? (tm >= 7 ? ty : ty - 1);
  const y = year && year >= Math.min(start, ty - 1) && year <= ty + 1 ? year : month >= 7 ? start : start + 1;
  const dt = new Date(Date.UTC(y, month - 1, day));
  if (dt.getUTCMonth() !== month - 1) return null;
  return iso(y, month, day);
}

/** The school year a document is for: "2026-2027" or "Fall 2026" → 2026; "Spring 2026" → 2025. Null when it doesn't say. */
export function schoolYearOf(title: string, text: string | null): number | null {
  const head = `${title}\n${(text ?? '').slice(0, 3000)}`;
  let m = /\b(20\d\d)\s*[-–—/]\s*(?:20)?(\d\d)\b/.exec(head);
  if (m && (Number(m[2]) === (Number(m[1]) + 1) % 100)) return Number(m[1]);
  if ((m = /\b(fall|autumn)\s*(?:semester|term)?\s*,?\s*(20\d\d)\b/i.exec(head))) return Number(m[2]);
  if ((m = /\b(spring|summer)\s*(?:semester|term)?\s*,?\s*(20\d\d)\b/i.exec(head))) return Number(m[2]) - 1;
  return null;
}

export const cleanTitle = (t: string) => t.replace(/\s+(?:(?:is|are|will be)\s+(?:all\s+)?)?due\b.*$/i, '').replace(/\s+(?:by|on|before)\s*(?=\()/i, ' ').replace(/^\s*(?:due|hw|homework)\s*[:\-–—]\s*/i, '').replace(/\s+/g, ' ').replace(/^[\s\-–—:;,.|•*]+|[\s\-–—:;,|•*]+$/g, '').trim();

/** Check and tidy the work half of an AI answer. Events (trips, speakers) are left out. */
export function normalizeWork(raw: unknown, today: string, yearStart?: number | null): DocWork[] {
  const r = (raw ?? {}) as Record<string, unknown>;
  const out: DocWork[] = [];
  const seen = new Set<string>();
  for (const x of Array.isArray(r.items) ? r.items.slice(0, 200) : []) {
    const o = (x ?? {}) as Record<string, unknown>;
    if (o.kind === 'event') continue;
    const title = cleanTitle(str(o.title, 200));
    if (title.length < 2) continue;
    const due = itemDate(Number(o.month), Number(o.day), o.year == null ? null : Number(o.year), today, yearStart);
    if (!due) continue;
    const key = title.toLowerCase() + '|' + due;
    if (seen.has(key)) continue;
    seen.add(key);
    const note = str(o.description, 800);
    out.push({ title, due, kind: o.kind === 'assessment' ? 'assessment' : 'assignment', time: docTime(o.hour, o.minute), note: note || null, unit: str(o.unit, 80) || null });
  }
  return out;
}

export const ASSESS = /\b(test|quiz|exam|midterm|final|presentation|assessment)\b/i;
/** Getting ready for a test or going over it, not the test itself. */
export const NOT_GIVEN = /\b(review|prep|study|practice|return|go over|corrections?|retake info)\b/i;
export const HW_HEAD = /home ?work|\bhw\b|assignment|due|to do|to-do|task|tonight|for next class|prepare for/;
export const NEXT_CLASS_HEAD = /next class|due next|for next|assigned/;
export const NOTHING = /^(?:-+|—|none|n\/a|no (?:homework|hw|class|school)|tbd|tba|x)$/i;
const UNIT_LINE = /^\s*((?:unit|module|chapter|topic|part)\s+(?:\d{1,2}|[ivx]{1,4}|[a-z])\b[^\n]{0,70})$/i;

/** "Pollan, Michael. The Omnivore's Dilemma…": a line that starts as a citation. */
const CITATION = /^\s*[A-Z][\p{L}'’-]+,\s+(?:[A-Z][\p{L}.'’-]*\s?){1,3}(?:,? (?:and|&) [^.]{3,40})?\.\s*[“"‘'A-Z]/u;
/** A date written with a year from well before now ("June 15, 1917", "Feb. 19, 2002"). */
function isLongAgo(line: string, x: { at: number; len: number; y: number | null }, today: string): boolean {
  const year = x.y ?? Number((/\/(1\d{3})$/.exec(line.slice(x.at, x.at + x.len)) ?? /^,\s*(1\d{3})\b/.exec(line.slice(x.at + x.len)))?.[1] ?? NaN);
  return year < Number(today.slice(0, 4)) - 3;
}

/** Every date in a piece of text, as month/day/year numbers. */
export function datesIn(s: string): { m: number; d: number; y: number | null; at: number; len: number }[] {
  const out: { m: number; d: number; y: number | null; at: number; len: number }[] = [];
  for (const x of s.matchAll(DATE)) {
    const mon = x[1] ? MONTH_NUM[x[1].slice(0, 3).toLowerCase()] : Number(x[3]);
    const day = Number(x[1] ? x[2] : x[4]);
    let y: number | null = x[6] ? Number(x[6]) : x[5] ? Number(x[5].length === 2 ? '20' + x[5] : x[5]) : null;
    if (y != null && (y < 2000 || y > 2100)) y = null;
    if (!(mon >= 1 && mon <= 12 && day >= 1 && day <= 31)) continue;
    out.push({ m: mon, d: day, y, at: x.index!, len: x[0].length });
  }
  return out;
}

/** "Read pp. 45-60 and annotate (bring book)" → a short title and the full note. */
export function titleAndNote(raw: string): { title: string; note: string | null } {
  const full = raw.replace(/\s+/g, ' ').trim();
  let t = cleanTitle(full);
  if (t.length > 90) {
    const cut = t.slice(0, 90).search(/[.;:](\s|$)(?=[^.;:]*$)/);
    t = (cut > 20 ? t.slice(0, cut) : t.slice(0, 87).replace(/\s+\S*$/, '') + '…').trim();
  }
  return { title: t, note: full.length > t.length + 3 ? full.slice(0, 800) : null };
}

/** One dated row of a homework table: its homework cell, and everything else written in the row. */
export interface TableRow { m: number; d: number; y: number | null; text: string; other: string }
export type PushWork = (title: string, note: string | null, m: number, d: number, y: number | null, timeText: string) => void;

/** Collects work without repeats, dropping empty titles and dates that don't exist. */
export function collector(today: string, yearStart: number | null | undefined, unit: () => string | null): { out: DocWork[]; push: PushWork } {
  const out: DocWork[] = [], seen = new Set<string>();
  return { out, push: (title, note, m, d, y, timeText) => {
    if (!title || title.length < 2 || NOTHING.test(title) || !/[a-z]/i.test(title)) return;
    const due = itemDate(m, d, y, today, yearStart);
    if (!due) return;
    const key = title.toLowerCase() + '|' + due;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ title, due, kind: ASSESS.test(title) ? 'assessment' : 'assignment', time: timeOf(timeText), note, unit: unit() });
  } };
}

/** The work in a homework table's rows, on its own day or, for "due next class", the next row's. */
export function tableWork(rows: TableRow[], nextClass: boolean, push: PushWork): void {
  for (let r = 0; r < rows.length; r++) {
    // A quiz or test given in class that day ("Unit 1 Quiz; Labor and reform").
    for (const piece of rows[r].other.split(/\s*(?:;|\n|•|\u2022)\s*/))
      if (piece.length <= 40 && ASSESS.test(piece) && !NOT_GIVEN.test(piece)) push(cleanTitle(piece), null, rows[r].m, rows[r].d, rows[r].y, '');
    const at = nextClass ? rows[r + 1] : rows[r];
    if (!at) continue;   // homework from the last row "due next class" with no next date: no guess
    for (const piece of rows[r].text.split(/\s*(?:;|\n|•|\u2022)\s*/).filter(Boolean)) {
      const { title, note } = titleAndNote(piece);
      push(title, note, at.m, at.d, at.y, rows[r].text);
    }
  }
}

/**
 * Inklein's own reader for dated work, no AI. Reads homework calendars as tables (a date column and a
 * homework column, honouring "due next class"), and plain lines with a date and something to do
 * ("Source Paper #1 Due October 13th", "Mon 1/12: Read pp. 45-60"). Field trips and events without any
 * work are left out. Unit headings carry down to the work under them.
 */
export function localWork(text: string, today: string, yearStart?: number | null, docUnit?: string | null): DocWork[] {
  const lines = text.replace(/\r/g, '').split('\n');
  let unit: string | null = docUnit ?? null;
  const { out, push } = collector(today, yearStart, () => unit);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const u = UNIT_LINE.exec(line.trim());
    if (u && !line.includes('\t') && !datesIn(line).length) { unit = u[1].replace(/\s+/g, ' ').trim().slice(0, 80); continue; }

    // A table: a header row naming a date column and a homework/assignment column.
    const cells = line.split('\t').map(c => c.trim());
    if (cells.length >= 2) {
      const lc = cells.map(c => c.toLowerCase());
      const dateCol = lc.findIndex(c => /^(date|day|dates|when|class date|week of)\b/.test(c) || c === 'date');
      const hwCol = lc.findIndex(c => HW_HEAD.test(c));
      if (dateCol >= 0 && hwCol >= 0 && dateCol !== hwCol) {
        const nextClass = NEXT_CLASS_HEAD.test(lc[hwCol]);
        const rows: TableRow[] = [];
        let k = i + 1;
        for (; k < lines.length; k++) {
          const rc = lines[k].split('\t').map(c => c.trim());
          if (rc.length < 2) { if (lines[k].trim() === '') continue; break; }
          const ds = datesIn(rc[dateCol] ?? '');
          if (!ds.length) continue;
          rows.push({ m: ds[0].m, d: ds[0].d, y: ds[0].y, text: rc[hwCol] ?? '', other: rc.filter((_, j) => j !== dateCol && j !== hwCol).join('; ') });
        }
        tableWork(rows, nextClass, push);
        i = k - 1;
        continue;
      }
    }

    // A plain line: a date and something to do or hand in.
    const ds = datesIn(line);
    if (!ds.length) continue;
    const words = line.match(WORK_WORDS) ?? [];
    if (!words.length) continue;   // "Tuesday, 9/22 Tenement Museum": an event, nothing to do
    if (ds.length > 2) continue;   // a date range or a list of class days, not one piece of work
    if (CITATION.test(line)) continue;   // a source in a reading list, dated when it was published
    if (ds.some(x => isLongAgo(line, x, today))) continue;   // "On June 15, 1917, …": history, not a deadline
    // With two dates, the one after "due" is the due date ("Assigned 10/1, due 10/8").
    const dueAt = /\bdue\b/i.exec(line)?.index ?? -1;
    const pick = ds.length === 2 && dueAt >= 0 ? (ds.find(x => x.at > dueAt) ?? ds[1]) : ds[0];
    if (ds.length === 2 && dueAt < 0) continue;
    let rest = line;
    for (const x of [...ds].sort((a, b) => b.at - a.at)) rest = rest.slice(0, x.at) + ' ' + rest.slice(x.at + x.len);
    rest = rest.replace(/\b(?:(?:(?:is|are|will be)\s+(?:all\s+)?)?due|assigned|by|on|before)\b\s*$/i, '').replace(/^\s*(?:assigned|due)\b/i, '')
      .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/gi, '').replace(/\(\s*\)/g, '').replace(/\t/g, ' ');
    const { title, note } = titleAndNote(rest);
    push(title, note, pick.m, pick.d, pick.y, line);
  }
  return out;
}

export function timeOf(s: string): string | null {
  const m = /\b(?:by|at|before)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(s) ?? /\b(\d{1,2}):(\d{2})\s*(am|pm)\b/i.exec(s);
  if (!m) return /\bmidnight\b/i.test(s) ? '23:59' : null;
  let h = Number(m[1]) % 12;
  if (m[3].toLowerCase() === 'pm') h += 12;
  return docTime(h, m[2] ? Number(m[2]) : 0);
}

/** The unit a whole document is about, from its title: "Unit 3 Syllabus: Reconstruction" → "Unit 3: Reconstruction". */
export function unitOfTitle(title: string): string | null {
  const m = /\b((?:unit|module|chapter|topic)\s+(?:\d{1,2}|[ivx]{1,4}))\b(?:\s*(?:syllabus|overview|outline|plan|calendar|schedule|packet))?\s*[:\-–—]?\s*([^|()]{0,50})/i.exec(title);
  if (!m) return null;
  const name = m[2].replace(/\b(syllabus|overview|outline|plan|calendar|schedule|packet|homework|hw)\b/gi, '').replace(/^[\s:\-–—]+|[\s:\-–—]+$/g, '').trim();
  const head = m[1].replace(/^\w/, c => c.toUpperCase());
  return name ? `${head}: ${name}` : head;
}

/** The AI's list and Inklein's own, together: the AI's list, plus anything only the local reader found. */
export function combineWork(ai: DocWork[] | null, local: DocWork[]): DocWork[] {
  if (!ai) return local;
  const out = [...ai];
  for (const l of local) if (!ai.some(a => a.due === l.due && (sameItem(a.title, l.title) >= 0.5 || looseSame(a.title, l.title) >= 0.5))) out.push(l);
  return out.sort((a, b) => a.due.localeCompare(b.due));
}

const ITEM_STOP = new Set(['the', 'a', 'an', 'and', 'of', 'to', 'for', 'in', 'on', 'due', 'is', 'by', 'your']);
const itemTokens = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(w => w && !ITEM_STOP.has(w)));

/** How alike two work titles are, 0-1. "Source Paper #1" and "Source Paper #2" never match. */
export function sameItem(a: string, b: string): number {
  const A = itemTokens(a), B = itemTokens(b);
  if (!A.size || !B.size) return 0;
  const na = [...A].filter(t => /\d/.test(t)).sort().join(','), nb = [...B].filter(t => /\d/.test(t)).sort().join(',');
  if (na !== nb) return 0;
  let both = 0;
  for (const t of A) if (B.has(t)) both++;
  const jaccard = both / (A.size + B.size - both);
  const small = Math.min(A.size, B.size);
  return small >= 2 && both === small ? Math.max(jaccard, 0.8) : jaccard;
}

/** How alike two titles' words are, ignoring numbers: for the same day's work read two ways. */
export function looseSame(a: string, b: string): number {
  const words = (s: string) => new Set([...itemTokens(s)].filter(t => !/\d/.test(t)));
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const t of A) if (B.has(t)) both++;
  return both / Math.min(A.size, B.size);
}

/** A stable id for a piece of work within its document, so a later read finds the same assignment. */
export const workKey = (fileId: string, w: Pick<DocWork, 'title'>) => `${fileId}:${w.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80)}`;

/** A title that is really a whole spreadsheet row ('2,Tues, ,Chapel presentation,,"Work Period'), from before sheets were read by column. */
export const isRawRow = (title: string) => /,\s*,|,"\S|^\d{1,3},(?:\d,)?[A-Za-z]/.test(title);
/** Titles earlier readers made that never were work: raw rows, citations, and history with its date cut out ("On , 1917, lawmakers…"). */
const neverWork = (title: string) => isRawRow(title) || CITATION.test(title) || /\s,\s*1[4-9]\d\d\b/.test(title);

export interface ExistingWork {
  id: string; sourceId: string; title: string; due: string | null; time: string | null; note: string | null; unit: string | null;
  /** The student changed the title or date: a later read never undoes that. */
  edited: boolean; removed: boolean; fromThisDoc: boolean;
}
export interface WorkPlan {
  create: (DocWork & { key: string })[];
  update: { id: string; title?: string; due?: string; time?: string | null; note?: string | null; unit?: string | null; restore?: boolean; moved?: { from: string | null; to: string } }[];
  retire: { id: string; title: string }[];
  skipped: { title: string; due: string; why: 'classroom' | 'other-doc' | 'past' }[];
}

/**
 * What to change so the to-do list matches a document, without duplicates: work Classroom already has is left
 * to Classroom, work another document already added is left alone, past work isn't added, and a student's own
 * edits are kept. Upcoming work that vanished from the document is retired (kept, marked), unless this read
 * found far fewer items than the last one, which is likelier a misread than a teacher deleting half the list
 * (`sure`: the document was read by its columns, so a short list is a real one). Titles that never were work always go.
 */
export function planWork(fileId: string, found: DocWork[], existing: ExistingWork[], classroom: { title: string; due: string | null }[], today: string, lastCount: number, sure = false): WorkPlan {
  const plan: WorkPlan = { create: [], update: [], retire: [], skipped: [] };
  const mine = existing.filter(e => e.fromThisDoc), others = existing.filter(e => !e.fromThisDoc && !e.removed);
  const used = new Set<string>(), keys = new Set<string>();
  const apart = (a: string, b: string) => Math.abs(+new Date(a) - +new Date(b)) / 864e5;
  for (const w of found) {
    let key = workKey(fileId, w);
    for (let n = 2; keys.has(key); n++) key = workKey(fileId, w) + '-' + n;
    keys.add(key);
    const ex = mine.find(m => !used.has(m.id) && m.sourceId === key)
      ?? mine.find(m => !used.has(m.id) && sameItem(m.title, w.title) >= 0.75 && (m.due === w.due || !found.some(o => o !== w && o.due === m.due && sameItem(o.title, m.title) >= 0.75)))
      // The same night's work, worded a little differently by another reader ("Read ch. 18, pp. 650-662" / "Read ch. 18 pp. 650-662; answer 1-4").
      ?? mine.find(m => !used.has(m.id) && m.due === w.due && looseSame(m.title, w.title) >= 0.6 && !found.some(o => o !== w && o.due === w.due && looseSame(o.title, m.title) >= 0.6));
    if (ex) {
      used.add(ex.id);
      const u: WorkPlan['update'][number] = { id: ex.id };
      if (!ex.edited) {
        if (ex.title !== w.title) u.title = w.title;
        if (ex.due !== w.due) { u.due = w.due; u.moved = { from: ex.due, to: w.due }; }
        if (ex.time !== w.time && w.time) u.time = w.time;
      }
      if ((w.note ?? null) !== ex.note && w.note) u.note = w.note;
      if ((w.unit ?? null) !== ex.unit && w.unit) u.unit = w.unit;
      if (ex.removed) u.restore = true;
      if (Object.keys(u).length > 1) plan.update.push(u);
      continue;
    }
    if (w.due < today) { plan.skipped.push({ title: w.title, due: w.due, why: 'past' }); continue; }
    if (classroom.some(c => sameItem(c.title, w.title) >= 0.75 && (!c.due || apart(c.due, w.due) <= 7))) { plan.skipped.push({ title: w.title, due: w.due, why: 'classroom' }); continue; }
    if (others.some(o => sameItem(o.title, w.title) >= 0.75 && (!o.due || apart(o.due, w.due) <= 2))) { plan.skipped.push({ title: w.title, due: w.due, why: 'other-doc' }); continue; }
    plan.create.push({ ...w, key });
  }
  const whole = sure || found.length >= Math.ceil(lastCount / 2);
  for (const m of mine) {
    if (used.has(m.id) || m.removed) continue;
    if ((!m.edited && neverWork(m.title)) || (whole && m.due && m.due >= today)) plan.retire.push({ id: m.id, title: m.title });
  }
  return plan;
}

/** Strip email addresses and phone numbers before a document leaves for the reading service. */
export function redact(text: string): string {
  return text.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]').replace(/(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g, '[phone]');
}
