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
export interface SkillLevel {
  label: string; value: number; pct: number;
  /** What the level means, when the label is a number or a code (Bio's 3 is Meets; World Language's ME is Meets). */
  name?: string;
  /** Other ways it's written: older labels Inklein used, and teachers' spellings ("Meeting", "Meets"). */
  aliases?: string[];
}
export interface SkillSystem { key: SystemKey; name: string; standards: string[]; levels: SkillLevel[]; rule: 'bio' | 'average'; blurb: string }

export const SKILL_SYSTEMS: Record<SystemKey, SkillSystem> = {
  bio: {
    key: 'bio', name: 'Biology department system', rule: 'bio',
    standards: ['Collaboration', 'Problem Solving', 'Investigation', 'Data Analysis'],
    levels: [{ label: '4', value: 4, pct: 97, name: 'Exceeds' }, { label: '3', value: 3, pct: 90, name: 'Meets' }, { label: '2', value: 2, pct: 80, name: 'Approaching' }, { label: '1', value: 1, pct: 70, name: 'Developing' }],
    blurb: 'Four standards scored 1 to 4. Each standard counts as its most common score, and your letter comes from how many are 4s, 2s and 1s.',
  },
  language: {
    key: 'language', name: 'World Language department system', rule: 'average',
    standards: ['Listening', 'Writing', 'Speaking', 'Reading'],
    // Scored as codes, never out of 100: EE+ (Exceeds+) down to IE (Insufficient Evidence). The percentages are only
    // what each level converts to for the average.
    levels: [
      { label: 'EE+', name: 'Exceeds+', value: 9, pct: 100, aliases: ['Exceeding+', 'Exceeds plus'] },
      { label: 'EE', name: 'Exceeds', value: 8, pct: 96, aliases: ['Exceeding'] },
      { label: 'ME', name: 'Meets', value: 7, pct: 90, aliases: ['Meeting'] },
      { label: 'AE+', name: 'Approaches+', value: 6, pct: 86, aliases: ['Meeting/Approaches', 'Approaching+'] },
      { label: 'AE', name: 'Approaches', value: 5, pct: 80, aliases: ['Approaching'] },
      { label: 'DS+', name: 'Developing+', value: 4, pct: 76, aliases: ['Approaches/Developing', 'DE+', 'D+'] },
      { label: 'DS', name: 'Developing', value: 3, pct: 70, aliases: ['DE'] },
      { label: 'IE', name: 'Insufficient Evidence', value: 2, pct: 55, aliases: ['Insufficient'] },
      { label: 'NTI', name: 'Not turned in', value: 1, pct: 0, aliases: ['Missing', 'NHI'] },
    ],
    blurb: 'Four skills scored EE+ (Exceeds+) down to IE (Insufficient Evidence). Each skill is the average of its scores, and your grade is the average of the four.',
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
  /** The standard's code for this score ("1.4"), from the gradebook column or the work's title. */
  code?: string | null;
  /** Its place in the teacher's gradebook, left to right: the order the work came in when there are no dates. */
  order?: number | null;
  /** Where it came from: the student's own entry, a score in the teacher's standards gradebook, or read from a grade. */
  from?: 'student' | 'gradebook' | 'grade';
}

/** Words in a title or category that say which standard an assessment scores (English and the class's language). */
const STANDARD_WORDS: Record<SystemKey, [string, RegExp][]> = {
  bio: [
    ['Collaboration', /\b(collaborat\w*|group|team\w*|partners?|peer|participation|discussion|lab notebook check)\b/i],
    ['Data Analysis', /\b(data|graphs?|graphing|analy[sz]\w*|statistic\w*|charts?|tables?|conclusions?|results?|cer)\b/i],
    ['Investigation', /\b(investigat\w*|experiments?|labs?|procedures?|design\w*|inquiry|hypothes[ie]s|observations?|dissection)\b/i],
    ['Problem Solving', /\b(problem\w*|solv\w*|calculat\w*|quiz\w*|tests?|exams?|assessments?|practice|worksheets?|homework|hw|questions?|unit)\b/i],
  ],
  language: [
    ['Listening', /\b(listen\w*|audio|aural|dictation|escuch\w*|auditiv[ao]s?|podcast|écoute|ecoute)\b/i],
    ['Speaking', /\b(speak\w*|oral\w*|presentations?|conversations?|conversaci[oó]n\w*|convers[ae]r|interviews?|habl\w*|parler|dialogue|di[aá]logo|v[ií]deos?|present[ae]r|presentaci[oó]n\w*|debate)\b/i],
    ['Writing', /\b(writ\w*|essays?|compositions?|journals?|paragraphs?|escrib\w*|escritura|redacci[oó]n|ensayos?|narraci[oó]n|cartas?|écrire|ecrire|r[eé]daction)\b/i],
    ['Reading', /\b(read\w*|comprehension|comprensi[oó]n|lectura|le[eé]r|lire|text analysis|interpretar\w*|interpretaci[oó]n|pasajes?|cuentos?|anotar)\b/i],
  ],
};

/** Words that make a number like 2.1 a unit, chapter or section rather than a standard. */
const NOT_A_STANDARD = /\b(units?|chapters?|ch|sections?|sec|lessons?|parts?|cycles?|weeks?|days?|versions?|v|modules?|topics?|pages?|pp?|problems?|questions?|q|steps?|activity|activities|figures?|fig|tables?|labs?|grade|gr|period|quarter|semester|exercises?|ex|level|tier)\.?\s*$/i;

/**
 * The standards a Bio assessment's numbers name: Packer science numbers its standards by skill (1.x Collaboration,
 * 2.x Problem Solving, 3.x Investigation, 4.x Data Analysis), and teachers tag work with them: "Microscope lab
 * [3.4, 4.3]", "Classification Project (1.1, 4.2)", "Presentation Reflection 1.4", "Skill 2". A number after
 * "Unit", "Chapter", "Lab" and the like isn't a standard.
 */
export function numberedStandards(sys: SkillSystem, text: string): string[] {
  if (sys.key !== 'bio') return [];
  const out: string[] = [];
  const add = (n: number) => { const st = sys.standards[n - 1]; if (st && !out.includes(st)) out.push(st); };
  const re = /(?<![\w.\/-])([1-4])\.([1-4])(?![\d.]*\d)/g;
  for (let m; (m = re.exec(text));) {
    const before = text.slice(Math.max(0, m.index - 14), m.index);
    // A list ("1.1, 4.2" or "3.4 & 4.3") keeps reading after the first number, whatever came before it.
    const listed = /[\d]\s*(,|&|and|\/|;)\s*$/i.test(before);
    if (!listed && NOT_A_STANDARD.test(before)) continue;
    add(Number(m[1]));
  }
  for (const m of text.matchAll(/\bskills?\s*#?\s*([1-4])\b/gi)) add(Number(m[1]));
  return out;
}

/**
 * Every standard a graded assessment counts under, most certain first: the standards its numbers name (Bio), a
 * category named after a standard ("Data Analysis"), a standard named in the title, then words that point to one
 * (a lab is Investigation, a graph is Data Analysis). Empty when nothing says.
 */
export function standardsFor(sys: SkillSystem, w: { title: string; category?: string | null }): string[] {
  const nums = numberedStandards(sys, `${w.category ?? ''} ${w.title}`);
  if (nums.length) return sys.standards.filter(s => nums.includes(s));
  const named: string[] = [];
  for (const text of [w.category ?? '', w.title]) for (const st of sys.standards) if (new RegExp(`\\b${st.replace(/ /g, '[\\s-]*')}\\b`, 'i').test(text) && !named.includes(st)) named.push(st);
  if (named.length) return named;
  if (w.category) for (const [st, re] of STANDARD_WORDS[sys.key]) if (re.test(w.category)) return [st];
  for (const [st, re] of STANDARD_WORDS[sys.key]) if (re.test(w.title)) return [st];
  return [];
}

/** The one standard an assessment counts under first (see standardsFor). Null when nothing says. */
export function standardFor(sys: SkillSystem, w: { title: string; category?: string | null }): string | null {
  return standardsFor(sys, w)[0] ?? null;
}

/** Bio's codes for its four levels, as teachers write them in feedback and gradebooks. */
const BIO_CODES: Record<string, number> = { ee: 4, me: 3, ae: 2, ds: 1, exceeds: 4, meets: 3, approaching: 2, developing: 1 };
/** A Bio level written as a code ("ME", "EE (4)"), as a number 1 to 4. Null for anything else. */
export function bioCode(text: string): number | null {
  const t = text.toLowerCase().replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
  const m = /^(ee|me|ae|ds|exceeds|meets|approaching|developing)\b(?:\s*(?:standard)?\s*([1-4]))?$/.exec(t);
  return m ? BIO_CODES[m[1]] : null;
}

/**
 * A grade read as a level of the department's scale, when it's scored on that scale: out of 4 in Bio (3.5 counts
 * as 4, the way most rounding does); in World Language, out of the top level's value, or any other score as the
 * level its percentage converts from (ME is 90, AE 80). Null for anything else (a 100-point test isn't a Bio
 * standards score).
 */
export function levelFromPoints(sys: SkillSystem, earned: number | null, possible: number | null): string | null {
  const top = Math.max(...sys.levels.map(l => l.value));
  if (earned == null || possible == null || earned < 0) return null;
  if (sys.rule === 'average' && possible > 0 && possible !== top && earned <= possible * 1.05) {
    // World Language work is scored as levels, never as points: whatever it's out of (100 from a conversion table,
    // or 46/50), it's the level whose percentage is nearest. Between two levels (two standards averaged on one
    // test), the lower.
    const p = (earned / possible) * 100;
    return [...sys.levels].sort((a, b) => Math.abs(a.pct - p) - Math.abs(b.pct - p) || a.pct - b.pct)[0]?.label ?? null;
  }
  if (possible !== top || earned > top) return null;
  const v = Math.max(Math.min(...sys.levels.map(l => l.value)), Math.min(top, Math.round(earned)));
  return sys.levels.find(l => l.value === v)?.label ?? null;
}
/** A score as the student would say it: "ME, Meets" in World Language (never "90/100"), points otherwise. */
export function scoreText(sys: SkillSystem | null, earned: number | null, possible: number | null): string {
  const lv = sys && sys.rule !== 'bio' ? levelFromPoints(sys, earned, possible) : null;
  return lv ? levelName(sys!, lv) : `${earned ?? '–'}/${possible ?? '–'}`;
}
export interface StandardResult {
  name: string; level: string | null; pct: number | null; scores: SkillScore[];
  /** A multi-mode: two levels tied for most common (two 4s, two 3s). The teacher decides; `level` is the lower until they do. */
  tie?: string[] | null;
  /** Inklein's guess at how the tie goes, and why. A guess, always shown as one. */
  estimate?: { level: string; why: string } | null;
}
export interface SkillResult {
  percent: number | null; letter: string | null; partial: boolean; standards: StandardResult[]; explanation: string[]; next: string | null;
  /** Every letter the ties could give, best first (only when a standard is tied). `letter` is the lowest of them. */
  letters?: string[] | null;
  /** The letter if every estimate holds, and why. */
  estimated?: { letter: string; why: string } | null;
}

/** The order scores came in: the gradebook's left-to-right when it has one, else by date. */
const chrono = (a: SkillScore, b: SkillScore) =>
  a.order != null && b.order != null ? a.order - b.order : (a.date ?? '').localeCompare(b.date ?? '') || (a.order ?? 0) - (b.order ?? 0);

/**
 * A Bio standard's most common level, and whether it's a multi-mode. On a tie Inklein never picks for the teacher:
 * it keeps both, counts the lower, and estimates from the trend of the last three scores (up: the higher, down: the
 * lower, flat: no guess). The gradebook's own number, when the teacher has one in for a tied standard, is the estimate.
 */
export function bioMode(sys: SkillSystem, scores: SkillScore[], official?: string | null): { level: string; tie: string[] | null; estimate: { level: string; why: string } | null } {
  const vals = [...scores].sort(chrono).map(s => levelOf(sys, s.level)!.value);
  const count = new Map<number, number>();
  for (const v of vals) count.set(v, (count.get(v) ?? 0) + 1);
  const top = Math.max(...count.values());
  const tied = [...count].filter(([, n]) => n === top).map(([v]) => v).sort((a, b) => a - b);
  const label = (v: number) => sys.levels.find(l => l.value === v)!.label;
  if (tied.length === 1) return { level: label(tied[0]), tie: null, estimate: null };
  const last = vals.slice(-3);
  let estimate: { level: string; why: string } | null = null;
  const o = official ? levelOf(sys, official) : null;
  if (o && tied.includes(o.value)) estimate = { level: o.label, why: `the gradebook shows ${o.label} right now` };
  else if (last.length >= 2 && last[last.length - 1] > last[0]) estimate = { level: label(tied[tied.length - 1]), why: `your last ${last.length} scores went up (${last.join(', ')})` };
  else if (last.length >= 2 && last[last.length - 1] < last[0]) estimate = { level: label(tied[0]), why: `your last ${last.length} scores went down (${last.join(', ')})` };
  return { level: label(tied[0]), tie: tied.map(label), estimate };
}

/** A level's name for people: "3, Meets" in Bio, "ME, Meets" in World Language. */
export const levelName = (sys: SkillSystem, label: string): string => { const l = levelOf(sys, label); return l?.name ? `${l.label}, ${l.name}` : label; };

/** A level however it's written: its label ("ME", "3"), its name ("Meets"), or an older spelling ("Meeting"). */
export function levelOf(sys: SkillSystem, label: string): SkillLevel | null {
  const t = String(label ?? '').trim().toLowerCase();
  if (!t) return null;
  return sys.levels.find(l => l.label.toLowerCase() === t) ?? sys.levels.find(l => l.name?.toLowerCase() === t || l.aliases?.some(a => a.toLowerCase() === t)) ?? null;
}

/**
 * A level as teachers write it in a gradebook or feedback: Bio's codes ("ME", "EE (4)", "meets"), World Language's
 * ("EE+", "AE+", "Meets", "Approaches+"). Null for anything else, so a number is never mistaken for one.
 */
export function levelFromCode(sys: SkillSystem, text: string): SkillLevel | null {
  if (sys.key === 'bio') { const v = bioCode(text); return v == null ? null : sys.levels.find(l => l.value === v) ?? null; }
  const t = text.trim().replace(/\s*\+\s*$/, '+').replace(/\s+/g, ' ');
  if (!t || /^\d/.test(t)) return null;
  return levelOf(sys, t);
}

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

/** What the teacher's gradebook itself says: each standard's level, and the letter. The grade follows it. */
export interface OfficialSkills { levels: Record<string, string>; letter: string | null; from: string }

export function skillGrade(sys: SkillSystem, scores: SkillScore[], scale: ScaleRow[], official?: OfficialSkills | null): SkillResult {
  const known = scores.filter(s => sys.standards.includes(s.standard) && levelOf(sys, s.level));
  const byDate = (a: SkillScore, b: SkillScore) => (b.date ?? '').localeCompare(a.date ?? '');
  const said = (name: string) => (official?.levels[name] && levelOf(sys, official.levels[name])) || null;
  const standards: StandardResult[] = sys.standards.map(name => {
    const mine = known.filter(s => s.standard === name).sort(byDate);
    const o = sys.rule === 'bio' ? said(name) : null;
    if (sys.rule === 'bio' && mine.length) {
      const m = bioMode(sys, mine, o?.label);
      // A tie stays a tie, even with the gradebook's number in (that number is the estimate). Otherwise the
      // gradebook's own level for the standard is the one that counts.
      if (m.tie) { const lv = levelOf(sys, m.level)!; return { name, level: lv.label, pct: lv.pct, scores: mine, tie: m.tie, estimate: m.estimate }; }
      const lv = o ?? levelOf(sys, m.level)!;
      return { name, level: lv.label, pct: lv.pct, scores: mine };
    }
    if (o) return { name, level: o.label, pct: o.pct, scores: mine };
    if (!mine.length) return { name, level: null, pct: null, scores: [] };
    const pct = mine.reduce((t, s) => t + levelOf(sys, s.level)!.pct, 0) / mine.length;
    return { name, level: null, pct: Math.round(pct * 100) / 100, scores: mine };
  });
  const scored = standards.filter(s => s.pct != null);
  const partial = scored.length < sys.standards.length;
  const explanation: string[] = [];
  let percent: number | null = null, letter: string | null = null, next: string | null = null;
  let letters: string[] | null = null, estimated: SkillResult['estimated'] = null;
  if (!scored.length) {
    explanation.push('No standard has a score yet.');
  } else if (sys.rule === 'bio') {
    const levels = scored.map(s => Number(s.level));
    const tied = scored.filter(s => s.tie);
    if (tied.length) {
      // Every way the ties could go, and the letter each gives. Counted at the lowest until the teacher decides.
      let combos: number[][] = [levels];
      scored.forEach((s, i) => { if (s.tie) combos = combos.flatMap(c => s.tie!.map(t => c.map((x, j) => (j === i ? Number(t) : x)))); });
      letters = [...new Set(combos.map(c => bioLetter(c)!))].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
      letter = letters[letters.length - 1];
      if (tied.every(s => s.estimate)) {
        const est = bioLetter(scored.map(s => Number(s.estimate?.level ?? s.level)))!;
        estimated = { letter: est, why: tied.map(s => `${s.name} ${s.estimate!.level}, since ${s.estimate!.why}`).join('; ') };
      }
      if (letters.length === 1) letters = null;
    } else letter = (official?.letter && ORDER.includes(official.letter) ? official.letter : null) ?? bioLetter(levels);
    percent = letter ? letterMid(letter, scale) : null;
    const c = (x: number) => levels.filter(y => y === x).length;
    if (official) explanation.push(`From ${official.from}: ${scored.map(s => `${s.name} ${s.tie ? s.tie.join(' or ') : s.level}`).join(', ')}${official.letter && !tied.length ? `, ${official.letter}` : ''}.`);
    else explanation.push(`Each standard counts as its most common score: ${scored.map(s => `${s.name} ${s.tie ? s.tie.join(' or ') : s.level}`).join(', ')}.`);
    for (const s of tied) explanation.push(`${s.name} is a multi-mode (${s.tie!.join(' and ')} tie), so your teacher decides. ${s.estimate ? `Estimated ${s.estimate.level}: ${s.estimate.why}. That's a guess, not a grade.` : 'No clear trend, so no guess.'}`);
    if (letters) explanation.push(`Depending on how ${tied.length === 1 ? 'it goes' : 'they go'}, your grade is ${letters.slice().reverse().join(' or ')}. Inklein counts ${letter} until it's decided${estimated ? `; if the estimate holds, ${estimated.letter}` : ''}.`);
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
  return { percent, letter, partial, standards, explanation, next, letters, estimated };
}
