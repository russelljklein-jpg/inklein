/**
 * Reading a class's grading policy out of its syllabus. The server sends only the document's text
 * (or the PDF itself) to Gemini with a fixed schema; everything that comes back is checked here
 * before a student ever sees it, and nothing is applied until they choose "Use this".
 */

export interface ProposalCategory { name: string; weight: number | null; multiplier: number | null; dropLowest: number; extraCredit: boolean; terms: string[] }
export interface Proposal {
  method: 'weighted' | 'points' | 'standards' | 'unknown';
  categories: ProposalCategory[];
  scale: { letter: string; min: number }[] | null;
  missing: 'zero' | 'exclude' | 'unknown';
  notes: string[];
  /** 0–1: how sure we are this is the class's grading policy and was read correctly. */
  confidence: number;
  /** Short phrases from the document that back up the categories, so the student can check. */
  evidence: string[];
}

export const SYLLABUS_PROMPT = `You read high school course documents (syllabi, course expectations, grading policies) and extract ONLY how the course grade is calculated.
Rules:
- Report only what the document states. Never guess or fill in typical values. If something isn't stated, leave it out or use "unknown".
- method: "weighted" if categories have percentage weights; "points" if the grade is total points earned over total possible; "standards" if summative and formative assessments count with multipliers (for example summatives count twice); "unknown" if the document doesn't say.
- categories: each graded category exactly as named, with its weight in percent (weighted) or its multiplier (standards, e.g. 2 for "counts double"). dropLowest is how many lowest scores are dropped if stated, else 0. extraCredit true only if the document says it's extra credit. terms: words that identify assignments in this category (e.g. "quiz", "lab").
- scale: the letter-grade cutoffs (minimum percent for each letter) only if the document lists them.
- missing: "zero" if missing work counts as zero, "exclude" if it doesn't count until submitted, else "unknown".
- notes: up to 4 short plain sentences about late work, retakes, or rounding, only if stated.
- evidence: up to 4 short exact quotes (under 15 words each) from the document showing the weights.
- isGradingDocument: false if this document doesn't describe how the grade is calculated.`;

/** Gemini responseSchema (OpenAPI subset). */
export const SYLLABUS_SCHEMA = {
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
    notes: { type: 'ARRAY', items: { type: 'STRING' } },
    evidence: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['isGradingDocument', 'method', 'categories'],
} as const;

const LETTERS = /^(A\+|A|A-|B\+|B|B-|C\+|C|C-|D\+|D|D-|F|E)$/;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^\d+(\.\d+)?%?$/.test(v.trim()) ? parseFloat(v) : null);
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Check and tidy what the model returned. Null when it isn't a usable grading policy. */
export function normalizeSyllabus(raw: unknown): Proposal | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.isGradingDocument === false) return null;
  let method = (['weighted', 'points', 'standards', 'unknown'] as const).find(m => m === r.method) ?? 'unknown';
  const seen = new Set<string>();
  const categories: ProposalCategory[] = (Array.isArray(r.categories) ? r.categories : []).slice(0, 12).flatMap(c => {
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
    else if (Math.abs(sum - 100) > 0.5) { confidence -= 0.25; notes.push(`The weights add up to ${Math.round(sum * 10) / 10}%, not 100%. Check them against the syllabus.`); }
  }
  if (method === 'standards' && !categories.some(c => c.multiplier != null)) { confidence -= 0.3; notes.push('The document didn\'t say how much each kind of assessment counts.'); }
  if (method === 'unknown') {
    if (categories.length && categories.every(c => c.weight != null)) method = 'weighted';
    else confidence -= 0.5;
  }
  let scale: Proposal['scale'] = null;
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
  if (!categories.length && method !== 'points' && !scale) return null;
  return { method, categories, scale, missing, notes: notes.slice(0, 6), confidence: Math.max(0.05, Math.min(1, Math.round(confidence * 100) / 100)), evidence };
}

/** Confidence needed to set up a class without the student checking first: a complete, consistent policy. */
export const APPLY_AT = 0.8;

/**
 * Pick between what Gemini read and what the text parser read. Gemini wins when its answer is complete.
 * Otherwise the parser's breakdown (which only exists when it adds up to exactly 100%) wins, keeping
 * Gemini's grade scale and missing-work rule when it gave them.
 */
export function chooseProposal(ai: Proposal | null, local: Proposal | null): Proposal | null {
  if (ai && ai.confidence >= APPLY_AT) return ai;
  if (local) return { ...local, scale: ai?.scale ?? local.scale, missing: ai && ai.missing !== 'unknown' ? ai.missing : local.missing };
  return ai;
}

/** Strip email addresses and phone numbers before a document leaves for the model. */
export function redact(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g, '[phone]');
}

const COMMON = new Set(['the', 'and', 'for', 'class', 'course', 'period', 'section', 'honors', 'advanced', 'intro', 'introduction', 'grade', 'block', 'with']);

/** How likely a file is to be the syllabus, from its title (and the class's name, when known). */
export function syllabusScore(title: string, className?: string): number {
  const t = title.toLowerCase();
  let s = 0;
  if (/syllab/.test(t)) s += 10;
  if (/grading|grade (policy|breakdown|scale)|assessment policy/.test(t)) s += 7;
  if (/course (info|information|outline|overview|expectations|guide|description)|class (expectations|info)/.test(t)) s += 6;
  if (/welcome|policies|procedures|handbook|expectations/.test(t)) s += 3;
  if (/worksheet|homework|quiz|test|notes|lab\b|chapter|unit \d/.test(t)) s -= 4;
  if (className) {
    // "Dalton Driver Education, Spring 2026" in the class "Driver Education" is probably the class's own overview.
    const words = className.toLowerCase().split(/[^a-z]+/).filter(w => w.length >= 4 && !COMMON.has(w));
    if (words.some(w => t.includes(w))) s += 3;
    if (/\b(spring|fall|winter|semester|20\d\d)\b/.test(t)) s += 2;
  }
  return s;
}

/** Cheap check before sending a document anywhere: does it talk about grades at all? */
export function looksLikeGrading(text: string): boolean {
  return /\d\s*%|percent|weight|grad(e|ing)|points|assessment/i.test(text);
}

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

/** Words that sort assignments into a category, when the document didn't give any. */
export function termsFor(name: string): string[] {
  const base = name.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/s$/, '');
  const out = new Set<string>(base ? [base] : []);
  for (const [re, ts] of TERMS) if (re.test(name)) for (const x of ts) out.add(x);
  return [...out].slice(0, 8);
}

const LETTER = /^(?:[A-F][+-]?|E)$/i;
const NOT_A_CATEGORY = /^(total|overall|grade|grades|final grade|course grade|your grade|the grade|late|penalty|deduction|attendance policy)\b/i;
const TRAIL = /\s+(?:is|are|will|be|count|counts|worth|weighted|weight|weighing|account|accounts|for|make|makes|up|at|equal|equals|of|the|grade|your|approximately|approx)$/i;
const LEAD = /^(?:of|the|your|final|total|overall|course|class|grade|is|are|for|from|toward|towards)\s+/i;

function cleanName(raw: string, after = false): string {
  let n = raw.replace(/\t/g, ' ').replace(/\([^)]*\)/g, ' ').replace(/[(\[]/g, ' ').replace(/\s+/g, ' ').trim();
  n = n.replace(/^[\s\-–—•*·▪●○◦►:=|.,]+|[\s\-–—:=|.,]+$/g, '').trim();
  if (n.includes(':')) n = n.slice(n.lastIndexOf(':') + 1).trim();   // "Grades: Tests" → "Tests"
  for (let i = 0; i < 6 && TRAIL.test(n); i++) n = n.replace(TRAIL, '').trim();
  if (after) for (let i = 0; i < 6 && LEAD.test(n); i++) n = n.replace(LEAD, '').trim();   // "40% of the final grade is tests"
  n = n.replace(/^[\s\-–—:=|.,]+|[\s\-–—:=|.,]+$/g, '').trim();
  return n;
}

function validName(n: string): boolean {
  if (n.length < 2 || n.length > 40 || /\d/.test(n) || LETTER.test(n) || NOT_A_CATEGORY.test(n)) return false;
  if ((n.match(/[a-z]/gi) ?? []).length < 3) return false;
  if (/\b(score|scores|students?|you|will|must|receive|earn|earns|gets?|need|needs|below|above|higher|lower|least|more|less|than|off|per|days?|if|when|deducted|reduced|lose|loses)\b/i.test(n)) return false;
  return n.split(/\s+/).length <= 5;
}

/**
 * Read a weighted grade breakdown straight from a document's text, without AI.
 * Only answers when it finds a run of "Name … NN%" lines that add up to exactly 100%,
 * so it is right when it answers. Handles "Tests 40%", "Tests: 40%", "Tests (40%)",
 * "40% Tests", "Tests are worth 40% of the grade", one-line lists and two-cell table rows.
 */
export function localGrading(text: string): Proposal | null {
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
      if (/\d\s*[-–]\s*$/.test(before)) continue;   // a range like "90-100%": a grade scale, not a category
      let name = /[a-z]{2}/i.test(before) ? cleanName(before) : cleanName(after.replace(/^\s*\)?/, ''), true);
      if (!name && !/[a-z]/i.test(before + after)) {
        // A table row split across lines: "Homework" on one line, "20%" on the next.
        const prev = lines.slice(Math.max(0, i - 2), i).map(x => x.trim()).filter(Boolean).pop() ?? '';
        if (prev && !prev.includes('%')) name = cleanName(prev);
      }
      if (validName(name)) hits.push({ line: i, name, weight: w, src: line.slice(0, 140) });
    }
  }
  // The first run of nearby hits that adds up to exactly 100%.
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
          scale: null, missing: 'unknown', notes: [], confidence: 0.8,
          evidence: [...new Set(run.map(h => h.src))].slice(0, 4),
        };
      }
    }
  }
  return null;
}
