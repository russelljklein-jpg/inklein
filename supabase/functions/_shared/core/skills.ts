/**
 * Department standards-based grading: each assessment is scored on named standards, and the class grade
 * comes from those scores instead of points.
 *  - Bio department: four standards scored 1–4. Each standard's level is its most common score (ties go to
 *    the most recent). The letter comes from how many standards sit at 4, 2 and 1.
 *  - World Language department: four skills scored on a named scale; each skill is the average of its
 *    scores, and the grade is the average of the skills.
 */
import { fmt, letterFor, type ScaleRow } from './grades.ts';

export type SystemKey = 'bio' | 'language';
export interface SkillLevel { label: string; value: number; pct: number }
export interface SkillSystem { key: SystemKey; name: string; standards: string[]; levels: SkillLevel[]; rule: 'bio' | 'average'; blurb: string }

export const SKILL_SYSTEMS: Record<SystemKey, SkillSystem> = {
  bio: {
    key: 'bio', name: 'Biology department system', rule: 'bio',
    standards: ['Collaboration', 'Problem Solving', 'Investigation', 'Data Analysis'],
    levels: [{ label: '4', value: 4, pct: 97 }, { label: '3', value: 3, pct: 90 }, { label: '2', value: 2, pct: 80 }, { label: '1', value: 1, pct: 70 }],
    blurb: 'Four standards scored 1 to 4. Each standard counts as its most common score, and your letter comes from how many are 4s, 2s and 1s.',
  },
  language: {
    key: 'language', name: 'World Language department system', rule: 'average',
    standards: ['Listening', 'Writing', 'Speaking', 'Reading'],
    levels: [
      { label: 'Exceeding+', value: 9, pct: 100 }, { label: 'Exceeding', value: 8, pct: 96 }, { label: 'Meeting', value: 7, pct: 90 },
      { label: 'Meeting/Approaches', value: 6, pct: 86 }, { label: 'Approaches', value: 5, pct: 80 }, { label: 'Approaches/Developing', value: 4, pct: 76 },
      { label: 'Developing', value: 3, pct: 70 }, { label: 'Insufficient Evidence', value: 2, pct: 55 }, { label: 'Not turned in', value: 1, pct: 0 },
    ],
    blurb: 'Four skills scored from Exceeding to Developing. Each skill is the average of its scores, and your grade is the average of the four.',
  },
};

const SCIENCE = /\b(bio|biology|chem|chemistry|physics|science|anatomy|physiology|environmental|ecology|geology|earth|astronomy|neuro)/i;
const LANGUAGE = /\b(spanish|french|latin|mandarin|chinese|german|italian|japanese|arabic|hebrew|portuguese|russian|korean|language)/i;
/** The department system a class probably uses, from its name. */
export function suggestSystem(courseName: string): SystemKey | null {
  if (SCIENCE.test(courseName)) return 'bio';
  if (LANGUAGE.test(courseName)) return 'language';
  return null;
}

export interface SkillScore {
  id: string; standard: string; level: string; title: string; date: string | null; assignmentId: string | null;
  /** Where it came from: the student's own entry, or read from a grade (Classroom's or the teacher's gradebook). */
  from?: 'student' | 'grade';
}

/** Words in a title or category that say which standard an assessment scores. */
const STANDARD_WORDS: Record<SystemKey, [string, RegExp][]> = {
  bio: [
    ['Collaboration', /\b(collaborat\w*|group|team\w*|partners?|peer|participation|discussion|lab notebook check)\b/i],
    ['Data Analysis', /\b(data|graphs?|graphing|analy[sz]\w*|statistic\w*|charts?|tables?|conclusions?|results?|cer)\b/i],
    ['Investigation', /\b(investigat\w*|experiments?|labs?|procedures?|design\w*|inquiry|hypothes[ie]s|observations?|dissection)\b/i],
    ['Problem Solving', /\b(problem\w*|solv\w*|calculat\w*|quiz\w*|tests?|exams?|assessments?|practice|worksheets?|homework|hw|questions?|unit)\b/i],
  ],
  language: [
    ['Listening', /\b(listen\w*|audio|aural|dictation|escuchar|écoute|ecoute)\b/i],
    ['Speaking', /\b(speak\w*|oral|presentations?|conversations?|interviews?|hablar|parler|dialogue)\b/i],
    ['Reading', /\b(read\w*|comprehension|lectura|leer|lire|text analysis)\b/i],
    ['Writing', /\b(writ\w*|essays?|compositions?|journals?|paragraphs?|escribir|écrire|ecrire|redacción)\b/i],
  ],
};

/**
 * Which standard a graded assessment counts under: a category named after a standard ("Data Analysis"), a
 * standard named in the title, then words that point to one (a lab is Investigation, a graph is Data Analysis).
 * Null when nothing says.
 */
export function standardFor(sys: SkillSystem, w: { title: string; category?: string | null }): string | null {
  for (const text of [w.category ?? '', w.title]) for (const st of sys.standards) if (new RegExp(`\\b${st.replace(/ /g, '\\s*')}\\b`, 'i').test(text)) return st;
  if (w.category) for (const [st, re] of STANDARD_WORDS[sys.key]) if (re.test(w.category)) return st;
  for (const [st, re] of STANDARD_WORDS[sys.key]) if (re.test(w.title)) return st;
  return null;
}

/**
 * A grade read as a level of the department's scale, when it's scored on that scale: out of 4 in Bio (3.5 counts
 * as 4, the way most rounding does), out of the top level's value in World Language. Null for anything else
 * (a 100-point test isn't a standards score).
 */
export function levelFromPoints(sys: SkillSystem, earned: number | null, possible: number | null): string | null {
  const top = Math.max(...sys.levels.map(l => l.value));
  if (earned == null || possible == null || possible !== top || earned < 0 || earned > top) return null;
  const v = Math.max(Math.min(...sys.levels.map(l => l.value)), Math.min(top, Math.round(earned)));
  return sys.levels.find(l => l.value === v)?.label ?? null;
}
export interface StandardResult { name: string; level: string | null; pct: number | null; scores: SkillScore[] }
export interface SkillResult { percent: number | null; letter: string | null; partial: boolean; standards: StandardResult[]; explanation: string[]; next: string | null }

const levelOf = (sys: SkillSystem, label: string) => sys.levels.find(l => l.label.toLowerCase() === String(label).trim().toLowerCase()) ?? null;

/** Most common score; ties go to the one given most recently. */
export function modeRecent(scores: { v: number; date: string | null }[]): number | null {
  const count = new Map<number, number>(), last = new Map<number, string>();
  for (const s of scores) {
    count.set(s.v, (count.get(s.v) ?? 0) + 1);
    const d = s.date ?? '';
    if (!last.has(s.v) || d >= last.get(s.v)!) last.set(s.v, d);
  }
  let best: number | null = null;
  for (const [v, n] of count) {
    if (best == null || n > count.get(best)! || (n === count.get(best)! && last.get(v)! > last.get(best)!)) best = v;
  }
  return best;
}

/** The Bio department's letter from each standard's level. */
export function bioLetter(levels: number[]): string | null {
  if (!levels.length) return null;
  const c = (x: number) => levels.filter(y => y === x).length;
  const ones = c(1), twos = c(2), fours = c(4);
  if (ones === 0) return twos === 0 ? (fours >= 3 ? 'A' : 'A-') : twos === 1 ? 'B+' : twos < 4 ? 'B' : 'B-';
  return ones === 1 ? 'C+' : ones < 4 ? 'C' : 'C-';
}

/** The middle of a letter's range on the scale, used as the class percentage for a rule-based letter. */
export function letterMid(letter: string, scale: ScaleRow[]): number | null {
  const s = [...scale].sort((a, b) => b.min - a.min);
  const i = s.findIndex(x => x.letter === letter);
  if (i < 0) return null;
  const top = i === 0 ? 100 : s[i - 1].min;
  return Math.round(((s[i].min + top) / 2) * 100) / 100;
}

const ORDER = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'D-', 'F'];
const better = (a: string | null, b: string | null) => (a ? ORDER.indexOf(a) : 99) < (b ? ORDER.indexOf(b) : 99);

export function skillGrade(sys: SkillSystem, scores: SkillScore[], scale: ScaleRow[]): SkillResult {
  const known = scores.filter(s => sys.standards.includes(s.standard) && levelOf(sys, s.level));
  const byDate = (a: SkillScore, b: SkillScore) => (b.date ?? '').localeCompare(a.date ?? '');
  const standards: StandardResult[] = sys.standards.map(name => {
    const mine = known.filter(s => s.standard === name).sort(byDate);
    if (!mine.length) return { name, level: null, pct: null, scores: [] };
    if (sys.rule === 'bio') {
      const v = modeRecent(mine.map(s => ({ v: levelOf(sys, s.level)!.value, date: s.date })));
      const lv = sys.levels.find(l => l.value === v)!;
      return { name, level: lv.label, pct: lv.pct, scores: mine };
    }
    const pct = mine.reduce((t, s) => t + levelOf(sys, s.level)!.pct, 0) / mine.length;
    return { name, level: null, pct: Math.round(pct * 100) / 100, scores: mine };
  });
  const scored = standards.filter(s => s.pct != null);
  const partial = scored.length < sys.standards.length;
  const explanation: string[] = [];
  let percent: number | null = null, letter: string | null = null, next: string | null = null;
  if (!scored.length) {
    explanation.push('No standard has a score yet.');
  } else if (sys.rule === 'bio') {
    const levels = scored.map(s => Number(s.level));
    letter = bioLetter(levels);
    percent = letter ? letterMid(letter, scale) : null;
    const c = (x: number) => levels.filter(y => y === x).length;
    explanation.push(`Each standard counts as its most common score: ${scored.map(s => `${s.name} ${s.level}`).join(', ')}.`);
    explanation.push(`${c(4)} at 4, ${c(3)} at 3, ${c(2)} at 2, ${c(1)} at 1 gives ${letter}. With no 1s or 2s it's an A- (A with three or more 4s); each 2 or 1 brings it down.`);
    if (percent != null) explanation.push(`For your GPA and averages it counts as ${fmt(percent)}%, the middle of the ${letter} range.`);
    // The smallest single change that raises the letter, and how far that standard could take it.
    let best: { s: StandardResult; up: string; top: string | null } | null = null;
    for (const st of scored) {
      const cur = Number(st.level);
      if (cur >= 4) continue;
      const at = (to: number) => bioLetter(scored.map(x => (x === st ? to : Number(x.level))));
      const up = at(cur + 1), top = cur + 1 < 4 ? at(4) : null;
      if (up && better(up, letter) && (!best || better(up, best.up))) best = { s: st, up, top: top && better(top, up) ? top : null };
    }
    if (best) next = `Get most of your ${best.s.name} scores to ${Number(best.s.level) + 1} for ${best.up}${best.top ? ` (4s for ${best.top})` : ''}.`;
  } else {
    percent = Math.round((scored.reduce((t, s) => t + s.pct!, 0) / scored.length) * 100) / 100;
    letter = letterFor(percent, scale, null)?.letter ?? null;
    explanation.push(`Each skill is the average of its scores: ${scored.map(s => `${s.name} ${fmt(s.pct!)}%`).join(', ')}.`);
    explanation.push(`Your grade is the average of the ${scored.length === 1 ? 'skill' : scored.length + ' skills'}: ${fmt(percent)}%.`);
    const low = [...scored].sort((a, b) => a.pct! - b.pct!)[0];
    if (low && scored.length > 1 && low.pct! < 96) next = `${low.name} is your lowest skill. Raising it helps the most.`;
  }
  if (partial && scored.length) explanation.push(`${sys.standards.length - scored.length} standard${sys.standards.length - scored.length > 1 ? 's have' : ' has'} no scores yet, so this will change.`);
  return { percent, letter, partial, standards, explanation, next };
}
