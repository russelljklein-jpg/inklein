/**
 * Suggestions about assignments: what kind of work it is, how hard, how important, how long.
 * Every suggestion carries a plain reason and is marked as an estimate. A student's own value
 * always wins and is never overwritten.
 */

export type Kind = 'assignment' | 'test' | 'quiz' | 'project' | 'essay' | 'reading' | 'lab' | 'other';
export type Difficulty = 'easy' | 'moderate' | 'challenging';
export type Importance = 'normal' | 'high' | 'critical';

const words = (s: string) => ' ' + s.toLowerCase().replace(/[^a-z0-9]+/g, ' ') + ' ';

const KIND_RULES: [Kind, RegExp][] = [
  ['test', / (test|exam|midterm|final|assessment|unit test|summative) /],
  ['quiz', / (quiz|quizzes|learning check|check in|checkpoint) /],
  ['project', / (project|presentation|portfolio|poster) /],
  ['essay', / (essay|paper|draft|thesis|research paper|writing assignment) /],
  ['lab', / (lab|labs|experiment) /],
  ['reading', / (read|reading|chapter|chapters|ch|pages|pp|annotate) /],
];

export function guessKind(title: string, workType?: string | null): { kind: Kind; reason: string } {
  const t = words(title);
  for (const [k, re] of KIND_RULES) if (re.test(t)) return { kind: k, reason: `The title mentions "${re.exec(t)![1]}".` };
  if (workType === 'SHORT_ANSWER_QUESTION' || workType === 'MULTIPLE_CHOICE_QUESTION') return { kind: 'quiz', reason: 'It is a Classroom question.' };
  return { kind: 'assignment', reason: 'Nothing in the title points to a test, project or reading.' };
}

export function guessImportance(a: { title: string; kind: Kind; maxPoints?: number | null; categoryWeight?: number | null }): { value: Importance; reason: string } {
  const t = words(a.title);
  if (/ (final|midterm|exam) /.test(t)) return { value: 'critical', reason: 'Finals, midterms and exams weigh heavily.' };
  if (a.categoryWeight != null && a.categoryWeight >= 40 && (a.kind === 'test' || a.kind === 'project'))
    return { value: 'critical', reason: `Its category is ${a.categoryWeight}% of the grade.` };
  if (a.kind === 'test' || a.kind === 'project' || a.kind === 'essay') return { value: 'high', reason: `${cap(a.kind)}s usually count for more than daily work.` };
  if (a.maxPoints != null && a.maxPoints >= 50) return { value: 'high', reason: `It's worth ${a.maxPoints} points.` };
  return { value: 'normal', reason: 'Regular coursework.' };
}

export function guessDifficulty(a: { kind: Kind; maxPoints?: number | null; history?: { kind: Kind; difficulty: Difficulty }[] }): { value: Difficulty; reason: string } {
  const same = (a.history ?? []).filter(h => h.kind === a.kind);
  if (same.length >= 3) {
    const score = same.reduce((s, h) => s + (h.difficulty === 'easy' ? 0 : h.difficulty === 'moderate' ? 1 : 2), 0) / same.length;
    const v: Difficulty = score < 0.6 ? 'easy' : score < 1.4 ? 'moderate' : 'challenging';
    return { value: v, reason: `You rated your last ${same.length} ${a.kind}s about this hard.` };
  }
  if (a.kind === 'test' || a.kind === 'project' || a.kind === 'essay') return { value: 'challenging', reason: `${cap(a.kind)}s usually take more thought.` };
  if (a.kind === 'reading') return { value: 'easy', reason: 'Readings are usually lighter.' };
  return { value: 'moderate', reason: 'A typical assignment.' };
}

const BASE_MIN: Record<Kind, number> = { assignment: 40, test: 120, quiz: 45, project: 180, essay: 150, reading: 30, lab: 60, other: 40 };
const DIFF_X: Record<Difficulty, number> = { easy: 0.7, moderate: 1, challenging: 1.5 };

export interface PastWork { title: string; courseId: string | null; kind: Kind; estMinutes: number | null; actualMinutes: number | null }

/** How long work will take. Starts from typical times, then learns from how long the student's own work took. */
export function estimateMinutes(a: { title: string; courseId: string | null; kind: Kind; difficulty?: Difficulty | null }, past: PastWork[] = []): { minutes: number; reason: string; confidence: 'low' | 'medium' | 'high' } {
  const done = past.filter(p => p.actualMinutes && p.actualMinutes > 0);
  // 1. Very similar past work in the same class.
  const sim = done.filter(p => p.courseId === a.courseId && similarity(p.title, a.title) >= 0.5);
  if (sim.length >= 2) {
    const m = median(sim.map(p => p.actualMinutes!));
    return { minutes: round5(m), reason: `Similar work in this class took you about ${fmtMin(m)} (${sim.length} times).`, confidence: 'high' };
  }
  let m = BASE_MIN[a.kind] * DIFF_X[a.difficulty ?? 'moderate'];
  let reason = `A typical ${a.kind === 'assignment' ? 'assignment' : a.kind}${a.difficulty && a.difficulty !== 'moderate' ? ` marked ${a.difficulty}` : ''}.`;
  let confidence: 'low' | 'medium' = 'low';
  // 2. Same kind of work, anywhere: use the student's own pace.
  const kind = done.filter(p => p.kind === a.kind);
  if (kind.length >= 3) { m = median(kind.map(p => p.actualMinutes!)) * DIFF_X[a.difficulty ?? 'moderate']; reason = `Your recent ${a.kind}s took about ${fmtMin(median(kind.map(p => p.actualMinutes!)))}.`; confidence = 'medium'; }
  // 3. This class runs long or short compared with the estimates.
  const cls = done.filter(p => p.courseId === a.courseId && p.estMinutes);
  if (cls.length >= 3) {
    const ratio = clamp(median(cls.map(p => p.actualMinutes! / p.estMinutes!)), 0.5, 2);
    if (Math.abs(ratio - 1) >= 0.15) { m *= ratio; reason += ` Work in this class usually takes you ${ratio > 1 ? 'longer' : 'less time'} than estimated.`; confidence = 'medium'; }
  }
  return { minutes: round5(m), reason, confidence };
}

/** Word-overlap similarity of two titles (0-1), ignoring numbers and filler. */
export function similarity(a: string, b: string): number {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let both = 0; for (const t of A) if (B.has(t)) both++;
  return both / (A.size + B.size - both);
}
const STOP = new Set(['the', 'a', 'an', 'and', 'of', 'to', 'for', 'in', 'on', 'hw', 'homework', 'assignment', 'due', 'unit', 'part']);
const ABBR: Record<string, string> = { ch: 'chapter', chap: 'chapter', pp: 'pages', pg: 'pages', pgs: 'pages', qs: 'questions', q: 'questions', ws: 'worksheet', ps: 'problemset', vocab: 'vocabulary', rdg: 'reading' };
function tokens(s: string) {
  return new Set(s.toLowerCase().replace(/[^a-z ]+/g, ' ').split(/\s+/).map(w => ABBR[w] ?? w).filter(w => w.length > 1 && !STOP.has(w)));
}

/** Is a new item the same as an existing one? Same class, close title, deadline within two days. */
export function findDuplicate<T extends { id: string; title: string; courseId: string | null; dueDay: string | null }>(item: { title: string; courseId: string | null; dueDay: string | null }, existing: T[]): { match: T; score: number } | null {
  let best: { match: T; score: number } | null = null;
  for (const e of existing) {
    if (e.courseId !== item.courseId) continue;
    const exact = normTitle(e.title) === normTitle(item.title);
    const s = exact ? 1 : similarity(e.title, item.title);
    if (s < 0.6) continue;
    if (item.dueDay && e.dueDay) {
      const gap = Math.abs((Date.parse(item.dueDay) - Date.parse(e.dueDay)) / 864e5);
      if (gap > 2) continue;
    } else if (!exact) continue;
    if (!best || s > best.score) best = { match: e, score: s };
  }
  return best;
}
const normTitle = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const round5 = (x: number) => Math.max(5, Math.round(x / 5) * 5);
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
export function fmtMin(m: number): string { m = Math.round(m); return m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`; }
