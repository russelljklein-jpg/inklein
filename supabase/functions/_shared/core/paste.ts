/**
 * Reading grades from a teacher's gradebook: text pasted from a Google Sheet or gradebook website,
 * or a Google Sheet itself (as CSV). Shared by the web app (paste) and the server (sheet sync).
 */
export interface Pasted { title: string; earned: number; possible: number; line: string }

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
  else if (g?.kind === 'sheet') s += gradey ? 8 : 0;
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
const OUT_OF_ROW = /^(out of|possible|points possible|max(imum)?( points)?|worth|total points)$/i;

/** A score cell as {earned, possible?}: "18", "18/20", "90%". */
function scoreCell(c: string): { earned: number; possible?: number } | null {
  let m: RegExpMatchArray | null;
  if ((m = c.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/))) return { earned: +m[1], possible: +m[2] };
  if ((m = c.match(/^(\d+(?:\.\d+)?)\s*%$/))) return { earned: +m[1], possible: 100 };
  if ((m = c.match(/^\d+(?:\.\d+)?$/))) return { earned: +c };
  return null;
}

/**
 * Grades from a Google Sheet exported as CSV. Two layouts:
 *  - one row per assignment ("Quiz 3, 18, 20" or "Quiz 3, 18/20"), read like pasted text;
 *  - one column per assignment with a single row of your scores (and optionally an "Out of" row).
 * A sheet with more than one student's row of scores is refused: Inklein only reads your own grades.
 */
export function parseSheet(csv: string): Pasted[] {
  const rows = parseCsv(csv);
  if (!rows.length) return [];
  const hi = rows.findIndex(r => r.filter(c => c && !scoreCell(c)).length >= 2);
  if (hi >= 0) {
    const header = rows[hi];
    const below = rows.slice(hi + 1);
    const cols = header.map((h, i) => ({ h, i })).filter(({ h, i }) => h && !GENERIC.test(h) && !scoreCell(h) && below.some(r => r[i] && scoreCell(r[i])));
    if (cols.length >= 3) {
      const outOf = below.find(r => OUT_OF_ROW.test(r[0] ?? ''));
      const data = below.filter(r => r !== outOf && cols.filter(c => r[c.i] && scoreCell(r[c.i])).length >= Math.max(2, Math.ceil(cols.length / 2)));
      if (data.length > 1) throw new SheetError('This sheet has more than one student\'s grades. Inklein only reads a sheet with just yours.', 'multiple_students');
      if (!data.length) return [];
      const out: Pasted[] = [];
      for (const c of cols) {
        const s = scoreCell(data[0][c.i] ?? '');
        if (!s) continue;
        const poss = s.possible ?? (outOf ? scoreCell(outOf[c.i] ?? '')?.earned : undefined) ?? 100;
        if (!(poss > 0) || s.earned < 0 || s.earned > poss * 1.5) continue;
        out.push({ title: c.h.replace(/\s+/g, ' '), earned: s.earned, possible: poss, line: `${c.h}: ${data[0][c.i]}` });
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
