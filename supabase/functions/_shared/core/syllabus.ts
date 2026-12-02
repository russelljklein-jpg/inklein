/**
 * Reading a class's grading policy out of its syllabus. The server sends only the document's text
 * (or the PDF itself) to Gemini with a fixed schema; everything that comes back is checked here
 * before a student ever sees it, and nothing is applied until they choose "Use this".
 */
import { docTime } from './meetings.ts';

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

export const SYLLABUS_PROMPT = `You read high school course documents (syllabi, course expectations, grading policies, course calendars and schedules) and extract two things: how the course grade is calculated, and the dated work students must do.
Rules:
- Report only what the document states. Never guess or fill in typical values. If something isn't stated, leave it out or use "unknown".
- method: "weighted" if categories have percentage weights; "points" if the grade is total points earned over total possible; "standards" if summative and formative assessments count with multipliers (for example summatives count twice); "unknown" if the document doesn't say.
- categories: EVERY graded category exactly as named (short name, not its description), with its weight in percent (weighted) or its multiplier (standards, e.g. 2 for "counts double"). Percentages are often on their own line right after a long description (for example "Level 1: Engagement Are you present…" then "10%"), or in a table. Regular category weights normally add up to 100: if yours don't, read the document again for the category you missed. dropLowest is how many lowest scores are dropped if stated, else 0. extraCredit true only if the document says it's extra credit. terms: words that identify assignments in this category (e.g. "quiz", "lab", "memo").
- scale: the letter-grade cutoffs (minimum percent for each letter) only if the document lists them.
- missing: "zero" if missing work counts as zero, "exclude" if it doesn't count until submitted, else "unknown".
- notes: up to 4 short plain sentences about late work, retakes, or rounding, only if stated.
- evidence: up to 4 short exact quotes (under 15 words each) from the document showing the weights.
- isGradingDocument: false if this document doesn't describe how the grade is calculated.
- items: every piece of work with a specific date written in the document: papers, essays, projects, tests, quizzes, exams, presentations, memos, drafts, homework. title: a short name as written (e.g. "Source Paper #3", "Film memo"). month and day as numbers; year only if it is written next to that date; hour (0-23) and minute only if a due time is written for that work (e.g. "by 11:59 pm"; "at the start of class" is not a time). description: any instructions or details written with that work, or "" if none. kind: "assessment" for tests, quizzes, exams and presentations; "assignment" for anything handed in; "event" for field trips, visits, tours, speakers, holidays and class activities with nothing to hand in. If one line gives two dates for the same work (e.g. presentations on two days), list it once per date. Leave out anything without a specific date. Never invent dates.`;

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
    items: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
      title: { type: 'STRING' }, month: { type: 'INTEGER' }, day: { type: 'INTEGER' }, year: { type: 'INTEGER', nullable: true },
      hour: { type: 'INTEGER', nullable: true }, minute: { type: 'INTEGER', nullable: true }, description: { type: 'STRING', nullable: true },
      kind: { type: 'STRING', enum: ['assignment', 'assessment', 'event'] },
    }, required: ['title', 'month', 'day', 'kind'] } },
  },
  required: ['isGradingDocument', 'method', 'categories', 'items'],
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
  if (/schedule|calendar|agenda|pacing|timeline|unit plan|planner|due dates|assignment (list|sheet)|play.by.play|course map|scope and sequence/.test(t)) s += 6;
  if (/worksheet|homework|quiz|test|notes|lab\b|chapter|unit \d/.test(t)) s -= 4;
  if (className) {
    // "Dalton Driver Education, Spring 2026" in the class "Driver Education" is probably the class's own overview.
    const words = className.toLowerCase().split(/[^a-z]+/).filter(w => w.length >= 4 && !COMMON.has(w));
    if (words.some(w => t.includes(w))) s += 3;
    if (/\b(spring|fall|winter|semester|20\d\d)\b/.test(t)) s += 2;
  }
  return s;
}

const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const DATE_RE = new RegExp(`\\b(?:(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?|\\d{1,2}\\s*/\\s*\\d{1,2}(?!\\s*/\\s*\\d{3}))\\b`, 'gi');

/** Does a document list dated work? Two or more dates is enough to be worth reading for assignments. */
export function looksLikeSchedule(text: string): boolean {
  return (text.match(DATE_RE) ?? []).length >= 2;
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
  if (n.includes(':')) {
    // "Grades: Tests" → "Tests", but "Formative Assessments: memos and reflections" → "Formative Assessments".
    const head = n.slice(0, n.indexOf(':')).trim(), tail = n.slice(n.lastIndexOf(':') + 1).trim();
    n = head && /^[a-z]/.test(tail) ? head : tail;
  }
  for (let i = 0; i < 6 && TRAIL.test(n); i++) n = n.replace(TRAIL, '').trim();
  if (after) for (let i = 0; i < 6 && LEAD.test(n); i++) n = n.replace(LEAD, '').trim();   // "40% of the final grade is tests"
  n = n.replace(/^[\s\-–—:=|.,]+|[\s\-–—:=|.,]+$/g, '').trim();
  return n;
}

const PREFIX = /^(?:level|category|part|tier|section|component)\s*[A-Za-z0-9]{1,3}\s*[:.)\-–—]\s*/i;
const HEAD_STOP = new Set(['are', 'is', 'do', 'does', 'did', 'have', 'has', 'will', 'you', 'your', 'the', 'this', 'these', 'those', 'in', 'on', 'all', 'students', 'student', 'we', 'our', 'each', 'every', 'includes', 'including', 'that', 'a', 'an', 'what', 'how', 'when', 'for', 'to', 'with', 'at', 'there', 'it', 'they', 'see', 'note']);

/** The category name at the start of a longer description: "Level 1: Engagement Are you present…" → "Engagement". */
function headName(raw: string): string {
  const t = raw.replace(/\t/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[\s\-–—•*·▪●○◦►]+/, '').replace(PREFIX, '');
  const m = /^(.{2,50}?)\s*(?::|\s[-–—]\s)/.exec(t);   // "Formative Assessments: almost all memos…"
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

/** A category name from the text beside a percentage: a short label as is, or the head of a description. */
function nameFrom(text: string, after: boolean): string {
  if (PREFIX.test(text.trim().replace(/^[\s\-–—•*·▪●○◦►]+/, ''))) return headName(text);   // "Level 2: Formative Assessments: …"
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
      let name = '';
      if (/[a-z]{2}/i.test(before)) name = nameFrom(before, false);
      else if (/[a-z]{2}/i.test(after)) name = nameFrom(after.replace(/^\s*\)?/, ''), true);
      else {
        // The percentage sits on its own line under its label, which may be a long description:
        // "Level 1: Engagement Are you present in class…" then "10%". Look back up to three lines.
        for (let k = i - 1, seen = 0; k >= 0 && seen < 3; k--) {
          const prev = lines[k].trim();
          if (!prev) continue;
          if (prev.includes('%')) break;
          seen++;
          name = nameFrom(prev, false);
          if (validName(name)) break;
        }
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

// ---------------------------------------------------------------------------
// Dated work from syllabi and course calendars
// ---------------------------------------------------------------------------

/** time: "HH:MM" (24-hour) when the document writes one, else null. note: instructions written with it. */
export interface DocItem { title: string; due: string; kind: 'assignment' | 'assessment'; time?: string | null; note?: string | null }

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/**
 * A real date for "October 13th" in a school document. The school year runs August to July:
 * with no year written, August to December are the year it started and January to July the next.
 */
export function itemDate(month: number, day: number, year: number | null | undefined, today: string, yearStart?: number | null): string | null {
  if (!Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const [ty, tm] = today.split('-').map(Number);
  const start = yearStart ?? (tm >= 7 ? ty : ty - 1);
  const y = year && year >= Math.min(start, ty - 1) && year <= ty + 1 ? year : month >= 7 ? start : start + 1;
  const dt = new Date(Date.UTC(y, month - 1, day));
  if (dt.getUTCMonth() !== month - 1) return null;   // 2/30
  return iso(y, month, day);
}

/**
 * The school year a document is for, from a term or year written in its title or opening:
 * "2026-2027" or "Fall 2026" → 2026; "Spring 2026" → 2025 (the year that school year started). Null when it doesn't say.
 */
export function schoolYearOf(title: string, text: string | null): number | null {
  const head = `${title}\n${(text ?? '').slice(0, 3000)}`;
  let m = /\b(20\d\d)\s*[-–—/]\s*(?:20)?(\d\d)\b/.exec(head);
  if (m && (Number(m[2]) === (Number(m[1]) + 1) % 100)) return Number(m[1]);
  if ((m = /\b(fall|autumn)\s*(?:semester|term)?\s*,?\s*(20\d\d)\b/i.exec(head))) return Number(m[2]);
  if ((m = /\b(spring|summer)\s*(?:semester|term)?\s*,?\s*(20\d\d)\b/i.exec(head))) return Number(m[2]) - 1;
  return null;
}

/** Check and tidy the dated work Gemini listed. Events (trips, speakers) are left out; only work with a date is kept. */
export function normalizeItems(raw: unknown, today: string, yearStart?: number | null): DocItem[] {
  const r = (raw ?? {}) as Record<string, unknown>;
  const out: DocItem[] = [];
  const seen = new Set<string>();
  for (const x of Array.isArray(r.items) ? r.items.slice(0, 80) : []) {
    const o = (x ?? {}) as Record<string, unknown>;
    if (o.kind === 'event') continue;
    const title = str(o.title, 200).replace(/\s+(?:is\s+)?due\b.*$/i, '').replace(/^due:?\s+/i, '').trim();
    if (title.length < 2) continue;
    const due = itemDate(Number(o.month), Number(o.day), o.year == null ? null : Number(o.year), today, yearStart);
    if (!due) continue;
    const key = title.toLowerCase() + '|' + due;
    if (seen.has(key)) continue;
    seen.add(key);
    const note = str(o.description, 600).trim();
    out.push({ title, due, kind: o.kind === 'assessment' ? 'assessment' : 'assignment', time: docTime(o.hour, o.minute), note: note || null });
  }
  return out;
}

const ITEM_STOP = new Set(['the', 'a', 'an', 'and', 'of', 'to', 'for', 'in', 'on', 'due', 'is', 'by', 'your']);
const itemTokens = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(w => w && !ITEM_STOP.has(w)));

/** How alike two work titles are, 0-1. Unlike a plain word match, "Source Paper #1" and "Source Paper #2" never match. */
export function sameItem(a: string, b: string): number {
  const A = itemTokens(a), B = itemTokens(b);
  if (!A.size || !B.size) return 0;
  const na = [...A].filter(t => /\d/.test(t)).sort().join(','), nb = [...B].filter(t => /\d/.test(t)).sort().join(',');
  if (na !== nb) return 0;
  let both = 0;
  for (const t of A) if (B.has(t)) both++;
  const jaccard = both / (A.size + B.size - both);
  // "Essay 1" and "Essay 1 (personal narrative)": the short name is all there, so it's the same work.
  const small = Math.min(A.size, B.size);
  return small >= 2 && both === small ? Math.max(jaccard, 0.8) : jaccard;
}

/** A fingerprint of a grading setup's shape (method and weights), to tell whether a student has changed it. */
export function policySig(method: string, cats: { weight: number | null; multiplier?: number | null; isExtraCredit?: boolean }[]): string {
  return method + ':' + cats.map(c => `${c.weight == null ? '-' : Math.round(Number(c.weight) * 100) / 100}x${c.multiplier ?? 1}${c.isExtraCredit ? 'e' : ''}`).sort().join(',');
}
