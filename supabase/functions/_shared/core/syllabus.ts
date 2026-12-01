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

/** Strip email addresses and phone numbers before a document leaves for the model. */
export function redact(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g, '[phone]');
}

/** How likely a file is to be the syllabus, from its title. */
export function syllabusScore(title: string): number {
  const t = title.toLowerCase();
  let s = 0;
  if (/syllab/.test(t)) s += 10;
  if (/grading|grade (policy|breakdown|scale)|assessment policy/.test(t)) s += 7;
  if (/course (info|information|outline|overview|expectations|guide|description)|class (expectations|info)/.test(t)) s += 6;
  if (/welcome|policies|procedures|handbook|expectations/.test(t)) s += 3;
  if (/worksheet|homework|quiz|test|notes|lab\b|chapter|unit \d/.test(t)) s -= 4;
  return s;
}
