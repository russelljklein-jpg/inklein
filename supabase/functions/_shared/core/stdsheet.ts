/**
 * A standards gradebook: the sheet a Bio (or World Language) teacher keeps, a column per score, grouped under each
 * standard ("Skill 1: Collaboration" over "1.4 Reflection on LC #2", "1.1 Class Discussion #1", ...), a row per
 * student, then the teacher's own summary ("SEM 1 Skill 1 Multi Mode", "Review skill modes" 4443, the letter).
 * Each scored column becomes one standard score; the summary is what the teacher's gradebook says the grade is.
 */
import { parseCsv, plain, rowIsMine, SheetError, whoForms, type Who } from './paste.ts';
import { levelFromCode, levelOf, type SkillLevel, type SkillSystem } from './skills.ts';

export interface StdScore {
  /** The work, as the gradebook names it, without its standard code: "Microscope Lab". */
  title: string;
  standard: string;
  level: string;
  /** The standard code in the column's header ("3.4"), when it has one. */
  code: string | null;
  /** Stable across syncs: standard, title, and which of the same-named columns it is. */
  key: string;
}
export interface StdSheet {
  scores: StdScore[];
  /** The teacher's own summary: each standard's level, and the letter, when the sheet gives them. */
  official: { levels: Record<string, string>; letter: string | null; from: string } | null;
}

const CODE = /(?<![\d.])([1-9])\.(\d{1,2})(?![\d.]*\d)/;
const PLACEHOLDER = /placeholder/i;
const SUMMARY = /\bsem(?:ester)?\s*([12])\b|multi\s*mode|\bmodes?\b|\baverage\b|\boverall\b/i;
const REVIEW = /review|^[v-z]{2,5}$/i;   // "Review skill modes", "VXYZ"
const LETTER = /^[A-D][+-]?$|^F$/;

/** Which standard a group header names: "Skill 1: Collaboration", "Collaboration", "Reading", "Skill 3". */
function standardIn(sys: SkillSystem, cell: string): string | null {
  const t = plain(cell);
  if (!t) return null;
  const named = sys.standards.find(s => t.includes(plain(s)));
  if (named) return named;
  const m = t.match(/^(?:skill|standard)\s*([1-9])\b/);
  return m && sys.standards[Number(m[1]) - 1] ? sys.standards[Number(m[1]) - 1] : null;
}

/** A cell as a level: Bio's 1-4 or its codes (ME, EE), World Language's codes (EE+, AE+) or words. */
function levelIn(sys: SkillSystem, cell: string | undefined): SkillLevel | null {
  const c = (cell ?? '').trim();
  if (!c) return null;
  if (sys.key === 'bio') { const m = c.match(/^([1-4])(?:\.0+)?$/); if (m) return levelOf(sys, m[1]); }
  return levelFromCode(sys, c);
}

export function parseStandardsSheet(csv: string, sys: SkillSystem, who?: Who | null): StdSheet | null {
  const rows = parseCsv(csv);
  // The group row names at least two of the standards.
  const gi = rows.findIndex(r => new Set(r.map(c => standardIn(sys, c)).filter(Boolean)).size >= 2);
  if (gi < 0) return null;
  const groups = rows[gi].map((c, col) => ({ col, std: standardIn(sys, c) })).filter((g): g is { col: number; std: string } => !!g.std);
  const first = groups[0].col;
  const groupAt = (col: number) => [...groups].reverse().find(g => g.col <= col) ?? null;
  // The student's row: scored in at least two columns under the groups, found by name or email when there are several.
  const scoredIn = (r: string[]) => r.filter((c, i) => i >= first && levelIn(sys, c)).length;
  const candidates = rows.slice(gi + 1).filter(r => scoredIn(r) >= 2);
  if (!candidates.length) return { scores: [], official: null };
  const forms = who ? whoForms(who) : new Set<string>();
  const mine = forms.size ? candidates.filter(r => rowIsMine(r, forms)) : [];
  const row = mine.length === 1 ? mine[0] : candidates.length === 1 && !mine.length ? candidates[0] : null;
  if (!row) throw new SheetError(forms.size ? 'Inklein couldn\'t find your row in this gradebook. It looks for your name or school email.' : 'This gradebook has more than one student\'s scores. Inklein only reads a sheet with just yours.', 'multiple_students');
  const si = rows.indexOf(row);
  // The header row: between the groups and the scores, the one naming the most columns (else the group row itself).
  const texts = (r: string[]) => r.filter((c, i) => i >= first && c.trim() && !levelIn(sys, c)).length;
  const header = rows.slice(gi + 1, si).sort((a, b) => texts(b) - texts(a))[0] ?? rows[gi];

  const scores: StdScore[] = [];
  const seen = new Map<string, number>();
  const sems: Record<string, Record<string, string>> = {};
  let lastScored = first;
  for (let col = first; col < row.length; col++) {
    const g = groupAt(col);
    const h = (header[col] ?? '').replace(/\s+/g, ' ').trim();
    const lv = levelIn(sys, row[col]);
    if (!g || PLACEHOLDER.test(h)) continue;
    const sum = h.match(SUMMARY);
    if (sum) {
      // The teacher's semester summary for this standard ("SEM 1 ... Skill 1 Multi Mode").
      if (lv) { const k = sum[1] ? `Semester ${sum[1]}` : 'Summary'; (sems[k] ??= {})[g.std] = lv.label; }
      continue;
    }
    if (!h || !lv || REVIEW.test(h)) continue;
    const code = h.match(CODE);
    // A header's own code says which standard ("2.2" is Skill 2), over the group it sits under.
    const std = code && sys.key === 'bio' && sys.standards[Number(code[1]) - 1] ? sys.standards[Number(code[1]) - 1] : g.std;
    const title = (code ? h.replace(code[0], ' ') : h).replace(/\s+/g, ' ').replace(/^[\s\-–—:.,]+|[\s\-–—:.,]+$/g, '').trim() || h;
    const base = `${std}|${plain(title)}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    scores.push({ title, standard: std, level: lv.label, code: code ? `${code[1]}.${code[2]}` : null, key: n > 1 ? `${base}#${n}` : base });
    lastScored = col;
  }
  // The teacher's overall summary: a level for every standard in a row ("4443"), and the letter beside it.
  let official: StdSheet['official'] = null;
  const tail = row.slice(lastScored + 1).map(c => c.trim());
  const n = sys.standards.length;
  const run = sys.key === 'bio' ? tail.find(c => new RegExp(`^[1-4]{${n}}$`).test(c)) : undefined;
  const letter = tail.find(c => LETTER.test(c)) ?? null;
  if (run) official = { levels: Object.fromEntries(sys.standards.map((s, i) => [s, run[i]])), letter, from: 'the gradebook\'s skill modes' };
  else {
    // Else the latest semester the teacher has filled in for every standard.
    const k = Object.keys(sems).sort().reverse().find(x => sys.standards.every(s => sems[x][s]));
    if (k) official = { levels: sems[k], letter, from: `the gradebook's ${k.toLowerCase()} column` };
  }
  return { scores, official };
}

/** Standard codes in an assignment's title: "Microscope Lab- Classifying Cells [3.4, 4.3]" has 3.4 and 4.3. */
export function codesIn(title: string): Set<string> {
  return new Set([...title.matchAll(/(?<![\d.])([1-9])\.(\d{1,2})(?![\d.]*\d)/g)].map(m => `${m[1]}.${m[2]}`));
}
