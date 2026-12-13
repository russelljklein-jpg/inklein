/**
 * Reading grades from a teacher's gradebook: text pasted from a Google Sheet or gradebook website,
 * or a Google Sheet itself (as CSV). Shared by the web app (paste) and the server (sheet sync).
 */
import { levelFromCode, SKILL_SYSTEMS } from './skills.ts';

export interface Pasted {
  title: string; earned: number; possible: number; line: string;
  /** From a teacher's sheet, when it says: the category ("Tests", "Formative") and the day (YYYY-MM-DD). */
  category?: string | null; date?: string | null;
}

/** A day in a sheet cell: "2026-10-01", "10/1/2026", "10/1/26", "Oct 1, 2026", or "10/1" in the school year around `today`. */
export function dayOfCell(cell: string | undefined, today: string): string | null {
  const t = (cell ?? '').trim();
  if (!t) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const ty = Number(today.slice(0, 4)), tm = Number(today.slice(5, 7));
  const start = tm >= 7 ? ty : ty - 1;   // the school year began in this year's or last year's fall
  const ymd = (y: number | null, mo: number, d: number) => {
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const yr = y == null ? (mo >= 7 ? start : start + 1) : y < 100 ? 2000 + y : y;
    return `${yr}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };
  if ((m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/.exec(t))) return ymd(m[3] ? Number(m[3]) : null, Number(m[1]), Number(m[2]));
  const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  if ((m = /^(?:[a-z]+,?\s+)?([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/i.exec(t))) { const mo = MON.indexOf(m[1].toLowerCase()) + 1; return mo ? ymd(m[3] ? Number(m[3]) : null, mo, Number(m[2])) : null; }
  return null;
}

const NUM = String.raw`(\d+(?:\.\d+)?)`;
const DATE = /\b(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.? \d{1,2}(?:, ?\d{4})?)\b/gi;

/** A row that summarizes rather than grades: totals, averages, the term grade. */
const SUMMARY = /^(total|totals|average|avg|overall|term( grade)?|semester( grade)?|quarter( grade)?|q[1-4]|s[12]|final grade|current grade|category|weight|grade to date|running total|class average|mean|median)\b/i;
/** Lines that are only a date, a status word or a label, never an assignment title. */
const NOT_TITLE = /^(due|assigned|submitted|turned in|graded|late|missing|excused|exempt|incomplete|on time|not submitted|no submission|points?|score|grade|weight|status|comments?|feedback|teacher comment|[A-F][+-]?|\d+(\.\d+)?%?)$/i;

/**
 * Pasted lines like "Quiz 3<TAB>18<TAB>20", "Lab report 45/50", "Unit test 92%" or "Essay  18 out of 20". Lines without
 * a score are skipped. Gradebook websites often put the title on one line and the score a line or two below
 * ("Quiz 3", "Due 11/12", "18 / 20"): a score with no words of its own takes the nearest title line above it.
 */
export function parseGrades(text: string): Pasted[] {
  const out: Pasted[] = [];
  let lastTitle: string | null = null, sinceTitle = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const clean = line.replace(DATE, ' ').replace(/\b(\d+(?:\.\d+)?)\s+(?:out of|of)\s+(\d+(?:\.\d+)?)\b/gi, '$1/$2').replace(/\bpts?\.?\b|\bpoints?\b/gi, ' ');
    let m: RegExpMatchArray | null, earned: number, possible: number, at: number;
    if ((m = clean.match(new RegExp(`${NUM}\\s*/\\s*${NUM}`)))) { earned = +m[1]; possible = +m[2]; at = m.index!; }
    else if ((m = clean.match(new RegExp(`${NUM}\\s*%`)))) { earned = +m[1]; possible = 100; at = m.index!; }
    else {
      // A copied table row: the last two numbers are score and out-of.
      const cells = clean.split(/\t| {2,}/).map(c => c.trim()).filter(Boolean);
      const nums = cells.map((c, i) => ({ i, n: /^\d+(\.\d+)?$/.test(c) ? +c : null })).filter(x => x.n != null);
      if (nums.length < 2) {
        // No score here: remember it as a possible title for a score on the next lines.
        const t = clean.replace(/[\t:|,;-]+\s*$/, '').replace(/\s+/g, ' ').trim();
        if (t && /[a-z]{2}/i.test(t) && !NOT_TITLE.test(t) && !SUMMARY.test(t) && t.length <= 160) { lastTitle = t; sinceTitle = 0; } else sinceTitle++;
        continue;
      }
      const [a, b] = nums.slice(-2);
      earned = a.n!; possible = b.n!;
      at = clean.indexOf(cells[a.i]);
      if (earned > possible * 1.5) continue;   // probably not score / out-of
    }
    if (!(possible > 0) || earned < 0) continue;
    let title = clean.slice(0, at).replace(/[\t:|,;-]+\s*$/, '').replace(/\s+/g, ' ').trim();
    if (!/[a-z]{2}/i.test(title) || NOT_TITLE.test(title)) title = lastTitle && sinceTitle <= 3 ? lastTitle : '';
    if (!title || SUMMARY.test(title)) continue;
    if (title === lastTitle) lastTitle = null;
    out.push({ title, earned, possible, line });
  }
  // The same assignment listed twice (a summary view and a detail view): keep the first.
  const seen = new Set<string>();
  return out.filter(p => { const k = p.title.toLowerCase() + '|' + p.earned + '/' + p.possible; if (seen.has(k)) return false; seen.add(k); return true; });
}

/** Gradebook websites schools use. A link to one in a class is almost certainly where grades live. */
const GRADEBOOK_HOSTS = /(^|\.)(veracross\.com|powerschool\.com|jupitered\.com|infinitecampus\.(org|com)|aeries\.(net|com)|skyward(fbs)?\.com|schoology\.com|instructure\.com|myschoolapp\.com|blackbaud\.com|focusschoolsoftware\.com|gradelink\.com|thinkwave\.com|engrade\.com|sapphire-?k12\.com|schooltool\.com|alma\.com|getalma\.com|classlink\.com|rediker\.com|managebac\.com|toddleapp\.com|seesaw\.me)$/i;

/**
 * How likely a link in a class is the teacher's gradebook (higher is likelier; 6 or more counts). A Google Sheet
 * titled like grades, or any page on a school gradebook site. Rubrics, policies and templates are not gradebooks.
 */
export function gradebookScore(title: string, url: string): number {
  const t = title.toLowerCase();
  if (/rubric|grading (policy|scale|criteria|guide)|grade(s)? (policy|scale)|syllab|expectations|template|example|sample|grade level|\bcalculator\b/.test(t)) return -10;
  let host = '';
  try { host = new URL(url).hostname; } catch { return -10; }
  const g = googleFileOf(url);
  const gradey = /\bgrade ?book\b|\bgrades\b|\bmy grades\b|\bscores?\b|\bmarks\b|\bgrade (sheet|tracker|report)\b|\bpoints? (tracker|sheet)\b|\bprogress report\b/.test(t);
  let s = 0;
  if (GRADEBOOK_HOSTS.test(host)) s += gradey ? 9 : 6;
  else if (g?.kind === 'sheet' || publishedCsvOf(url)) s += gradey ? 8 : 0;
  else if (g) s += gradey ? 4 : 0;
  else s += gradey && /grade|gradebook|score|portal/.test(url.toLowerCase()) ? 6 : 0;
  return s;
}

/** RFC 4180 CSV: quoted fields, doubled quotes, newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map(r => r.map(c => c.trim())).filter(r => r.some(Boolean));
}

export class SheetError extends Error { constructor(message: string, public kind: 'multiple_students' | 'empty') { super(message); } }

const GENERIC = /^(scores?|points?|pts|earned|out of|possible|max(imum)?|total|percent(age)?|%|grades?|marks?|assignments?|names?|students?|dates?|due|category|comments?|notes?)$/i;
const CATEGORY_HEAD = /^(categor(y|ies)|type|kind|assignment type|grading category)$/i;
const DATE_HEAD = /^(dates?|due|due date|assigned|date assigned|date due|day)$/i;
/** Columns that say who a row is, never an assignment. */
const NAME_COL = /^(first|last|full|student|preferred)?\s*(names?|students?)$|^(e-?mail|email address|student id|id|id #|section|period|class|grade level|advisor)$/i;

/**
 * A teacher's gradebook, by what's in it: a row or column of scores per student, or assignments with scores. Only
 * layouts with headers count, so a homework calendar or a list of dates isn't mistaken for one.
 */
export function looksLikeGradebook(csv: string): boolean {
  const rows = parseCsv(csv).filter(r => r.some(c => c.trim()));
  const hi = rows.findIndex(r => r.filter(c => c && !scoreCell(c)).length >= 2);
  if (hi < 0) return false;
  const header = rows[hi], below = rows.slice(hi + 1);
  // A Bio or World Language gradebook writes levels as codes (ME, EE, AE+): those are scores too.
  const isScore = (c: string) => !!(scoreCell(c) ?? scoreCell(c, { codes: 'bio' }) ?? scoreCell(c, { codes: 'language' }));
  const scored = (r: string[], cols: number[]) => cols.filter(i => r[i] && isScore(r[i].trim())).length;
  // Assignments across the top, a row of scores per student (with a name column) or just one row.
  const cols = header.map((h, i) => ({ h, i })).filter(({ h, i }) => h && !GENERIC.test(h) && !NAME_COL.test(h) && !scoreCell(h) && below.some(r => r[i] && isScore(r[i]))).map(c => c.i);
  if (cols.length >= 3) {
    const data = below.filter(r => scored(r, cols) >= Math.max(2, Math.ceil(cols.length / 2)));
    if (data.length === 1 || (data.length >= 2 && header.some(h => NAME_COL.test(h.trim())))) return true;
  }
  // Assignments down the side with a score column.
  const scoreCol = header.findIndex(h => /^(scores?|points?( earned)?|earned|grades?|marks?|%|percent(age)?)$/i.test(h.trim()));
  const titleCol = header.findIndex(h => /^(assignments?|assessments?|tasks?|items?|titles?|work)$/i.test(h.trim()));
  return scoreCol >= 0 && titleCol >= 0 && below.filter(r => r[titleCol]?.trim() && r[scoreCol] && isScore(r[scoreCol].trim())).length >= 2;
}

/** A Google Sheet published to the web ("…/spreadsheets/d/e/2PACX…/pubhtml"): its CSV address, readable without signing in. */
export function publishedCsvOf(url: string | null | undefined): string | null {
  const m = /docs\.google\.com\/spreadsheets\/d\/e\/([\w-]{20,})\/pub(?:html)?/.exec(url ?? '');
  if (!m) return null;
  const gid = /[#&?]gid=(\d+)/.exec(url!)?.[1];
  return `https://docs.google.com/spreadsheets/d/e/${m[1]}/pub?output=csv${gid ? `&gid=${gid}` : ''}`;
}
const OUT_OF_ROW = /^(out of|possible|points possible|max(imum)?( points)?|worth|total points)$/i;

/** How to read a class's sheet: what a bare score is out of (4 in a Bio standards class), and Bio's level codes. */
export interface SheetScale { outOf?: number; codes?: 'bio' | 'language' }
const BIO_LEVEL: Record<string, number> = { ee: 4, me: 3, ae: 2, ds: 1 };

/** A score cell as {earned, possible?}: "18", "18/20", "90%", and in a Bio class "ME" or "EE (4)" (out of 4). */
function scoreCell(c: string, scale?: SheetScale): { earned: number; possible?: number } | null {
  let m: RegExpMatchArray | null;
  if (scale?.codes === 'bio' && (m = c.trim().toLowerCase().match(/^(ee|me|ae|ds)\b\s*(\(?[1-4]\)?)?$/))) return { earned: BIO_LEVEL[m[1]], possible: 4 };
  // World Language levels are codes, not points: EE+ is Exceeds+, AE+ Approaches+. Kept as what each converts to, out of 100.
  if (scale?.codes === 'language') { const l = levelFromCode(SKILL_SYSTEMS.language, c); if (l) return { earned: l.pct, possible: 100 }; }
  if ((m = c.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/))) return { earned: +m[1], possible: +m[2] };
  if ((m = c.match(/^(\d+(?:\.\d+)?)\s*%$/))) return { earned: +m[1], possible: 100 };
  if ((m = c.match(/^\d+(?:\.\d+)?$/))) return { earned: +c };
  return null;
}

/** Who the student is, to find their own row in a teacher's sheet: names as written in Google and Inklein, and emails. */
export interface Who { names: string[]; emails: string[] }

export const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9@.]+/g, ' ').trim();

/** Every way a sheet might write the student: "Russell Klein", "Klein, Russell", "Klein Russell", the email, the email's name part. */
export function whoForms(who: Who): Set<string> {
  const out = new Set<string>();
  for (const n of who.names) {
    const parts = plain(n).split(' ').filter(x => x && !x.includes('@'));
    if (parts.length < 2) continue;
    const f = parts[0], l = parts[parts.length - 1];
    out.add(`${f} ${l}`); out.add(`${l} ${f}`); out.add(parts.join(' '));
  }
  for (const e of who.emails) {
    if (!e.includes('@')) continue;
    out.add(plain(e));
    const local = plain(e.split('@')[0]).replace(/\s+/g, '');
    if (local.length >= 5) out.add(local);
  }
  return out;
}

/** A row is the student's when a cell (or a last-name cell next to a first-name cell) is one of their forms. */
export function rowIsMine(row: string[], forms: Set<string>): boolean {
  const cells = row.map(plain);
  if (cells.some(c => c && forms.has(c))) return true;
  for (let i = 0; i + 1 < cells.length; i++) if (cells[i] && cells[i + 1] && (forms.has(`${cells[i]} ${cells[i + 1]}`) || forms.has(`${cells[i + 1]} ${cells[i]}`))) return true;
  return false;
}

/**
 * Grades from a Google Sheet exported as CSV. Three layouts:
 *  - one row per assignment ("Quiz 3, 18, 20" or "Quiz 3, 18/20"), read like pasted text;
 *  - one column per assignment, a row of scores per student (and optionally an "Out of" row): the student's own
 *    row, found by name or email (`who`), or the only row when there's one;
 *  - one row per assignment, a column per student: the student's own column.
 * Only the student's own scores ever leave this function. A class sheet where their row can't be found is refused.
 */
export function parseSheet(csv: string, who?: Who | null, today = new Date().toISOString().slice(0, 10), scale: SheetScale = {}): Pasted[] {
  const rows = parseCsv(csv);
  const def = scale.outOf ?? 100, cell = (c: string) => scoreCell(c, scale);
  if (!rows.length) return [];
  const forms = who ? whoForms(who) : new Set<string>();
  const hi = rows.findIndex(r => r.filter(c => c && !scoreCell(c)).length >= 2);
  if (hi >= 0) {
    const header = rows[hi];
    const below = rows.slice(hi + 1);
    const col = (re: RegExp) => header.findIndex(h => re.test((h ?? '').trim()));
    const catCol = col(CATEGORY_HEAD), dateCol = col(DATE_HEAD);
    // One row per assignment, with headers: the title, score and out-of columns, and the category and date if given.
    const titleCol = col(/^(assignments?|assessments?|tasks?|items?|titles?|work|name of assignment|assignment name)$/i);
    const scoreCol = col(/^(scores?|points?( earned)?|earned|grades?|marks?|%|percent(age)?|your score)$/i);
    if (titleCol >= 0 && scoreCol >= 0 && scoreCol !== titleCol) {
      const possCol = col(/^(out of|possible|points possible|max( points)?|total( points)?|worth)$/i);
      const out: Pasted[] = [];
      for (const r of below) {
        const title = (r[titleCol] ?? '').trim(), s = cell((r[scoreCol] ?? '').trim());
        if (!title || !s || GENERIC.test(title) || OUT_OF_ROW.test(title) || SUMMARY.test(title)) continue;
        const poss = s.possible ?? (possCol >= 0 ? scoreCell(r[possCol] ?? '')?.earned : undefined) ?? def;
        if (!(poss > 0) || s.earned < 0 || s.earned > poss * 1.5) continue;
        out.push({ title: title.replace(/\s+/g, ' '), earned: s.earned, possible: poss, line: `${title}: ${r[scoreCol]}`,
          category: catCol >= 0 ? (r[catCol] ?? '').trim() || null : null, date: dateCol >= 0 ? dayOfCell(r[dateCol], today) : null });
      }
      if (out.length) return out;
    }
    // A column per student: the header names them, the first column names the work.
    const mineCol = forms.size ? header.findIndex(h => h && forms.has(plain(h))) : -1;
    if (mineCol > 0) {
      const outCol = header.findIndex(h => OUT_OF_ROW.test(h.trim()) || /^(points|pts|max)$/i.test(h.trim()));
      const out: Pasted[] = [];
      for (const r of below) {
        const title = (r[0] ?? '').trim(), s = cell((r[mineCol] ?? '').trim());
        if (!title || !s || GENERIC.test(title) || OUT_OF_ROW.test(title) || SUMMARY.test(title)) continue;
        const poss = s.possible ?? (outCol >= 0 ? scoreCell(r[outCol] ?? '')?.earned : undefined) ?? def;
        if (!(poss > 0) || s.earned < 0 || s.earned > poss * 1.5) continue;
        out.push({ title: title.replace(/\s+/g, ' '), earned: s.earned, possible: poss, line: `${title}: ${r[mineCol]}`,
          category: catCol >= 0 && catCol !== mineCol ? (r[catCol] ?? '').trim() || null : null, date: dateCol >= 0 && dateCol !== mineCol ? dayOfCell(r[dateCol], today) : null });
      }
      return out;
    }
    const cols = header.map((h, i) => ({ h, i })).filter(({ h, i }) => h && !GENERIC.test(h) && !NAME_COL.test(h) && !scoreCell(h) && below.some(r => r[i] && cell(r[i])));
    if (cols.length >= 3) {
      const outOf = below.find(r => OUT_OF_ROW.test(r[0] ?? ''));
      let data = below.filter(r => r !== outOf && cols.filter(c => r[c.i] && cell(r[c.i])).length >= Math.max(2, Math.ceil(cols.length / 2)));
      if (data.length > 1) {
        const mine = forms.size ? data.filter(r => rowIsMine(r, forms)) : [];
        if (mine.length !== 1) throw new SheetError(forms.size ? 'Inklein couldn\'t find your row in this sheet. It looks for your name or school email.' : 'This sheet has more than one student\'s grades. Inklein only reads a sheet with just yours.', 'multiple_students');
        data = mine;
      }
      if (!data.length) return [];
      // Rows that describe each assignment column: its category ("Category", "Type") and its date ("Date", "Due").
      const catRow = rows.find(r => CATEGORY_HEAD.test((r[0] ?? '').trim()) || CATEGORY_HEAD.test((r[1] ?? '').trim()));
      const dateRow = rows.find(r => DATE_HEAD.test((r[0] ?? '').trim()) || DATE_HEAD.test((r[1] ?? '').trim()));
      const out: Pasted[] = [];
      for (const c of cols) {
        const s = cell(data[0][c.i] ?? '');
        if (!s) continue;
        const poss = s.possible ?? (outOf ? scoreCell(outOf[c.i] ?? '')?.earned : undefined) ?? def;
        if (!(poss > 0) || s.earned < 0 || s.earned > poss * 1.5) continue;
        out.push({ title: c.h.replace(/\s+/g, ' '), earned: s.earned, possible: poss, line: `${c.h}: ${data[0][c.i]}`,
          category: catRow ? (catRow[c.i] ?? '').trim() || null : null, date: dateRow ? dayOfCell(dateRow[c.i], today) : null });
      }
      return out;
    }
  }
  return parseGrades(rows.map(r => r.filter(Boolean).join('\t')).join('\n'));
}

/** The file id (and tab) in a Google Sheets/Docs/Drive link, or null for any other website. */
export function googleFileOf(url: string | null | undefined): { id: string; gid: string | null; kind: 'sheet' | 'doc' | 'slides' | 'file' } | null {
  if (!url) return null;
  let m = url.match(/docs\.google\.com\/spreadsheets\/d\/([\w-]{20,})/);
  if (m) { const g = url.match(/[#&?]gid=(\d+)/); return { id: m[1], gid: g ? g[1] : null, kind: 'sheet' }; }
  if ((m = url.match(/docs\.google\.com\/document\/d\/([\w-]{20,})/))) return { id: m[1], gid: null, kind: 'doc' };
  if ((m = url.match(/docs\.google\.com\/presentation\/d\/([\w-]{20,})/))) return { id: m[1], gid: null, kind: 'slides' };
  if ((m = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]{20,})/))) return { id: m[1], gid: null, kind: 'file' };
  return null;
}
