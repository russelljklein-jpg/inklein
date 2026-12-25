/**
 * Dated work in a Google Sheet, read by its columns. Three layouts:
 *  - a homework calendar: a date column and a homework (or assignment) column;
 *  - a class schedule: a date column and what happens in class each day. Most of that is nothing to do, so only
 *    what is due, given as a test, or presented by this student counts;
 *  - a schedule for several sections side by side ("All Bands | A | B | E | G"): as above, from the columns for
 *    everyone and this student's own section. When their section can't be told, only the columns for everyone.
 */
import { cleanTitle, collector, datesIn, HW_HEAD, NEXT_CLASS_HEAD, NOT_GIVEN, tableWork, titleAndNote, localWork, type DocWork, type PushWork } from './coursedocs.ts';
import { parseCsv, plain } from './paste.ts';

export interface SheetReader { names: string[]; className: string }

const SECTION_HEAD = /^(?:(?:band|block|period|section|group|pd?)\.?\s*)?([a-z]|\d{1,2})(?:\s*(?:band|block|period|section))?$/i;
const PRESENTS = /\b(present\w*|journal club|speech|talk)\b/i;
const TEST = /\b(test|quiz|exam|midterm|assessment|final (?:exam|paper|project))\b/i;
const TASK = /^(?:hw|homework)\b|^(?:read|complete|finish|write|annotate|submit|turn in|study for)\s+\S/i;

/** The cell is a date and little else ("9/11/26", "Mon 9/14"). */
function dateCell(c: string | undefined) {
  const ds = datesIn(c ?? '');
  return ds.length === 1 && ds[0].len >= (c ?? '').trim().length * 0.6 ? ds[0] : null;
}

/** A cell's lines, with "(names)" or "due" that was wrapped onto its own line put back. */
const linesOf = (cell: string) => cell.replace(/\n\s*(?=\(|due\b(?!\s*[:\-–—]))/gi, ' ').split('\n').map(l => l.trim()).filter(Boolean);
const outsideParens = (s: string) => s.replace(/\([^)]*\)?/g, ' ');

/** Which of the section columns is this student's: the one the class is named for, or the only one with their name in it. */
function mySection(cols: { i: number; key: string }[], rows: string[][], me: SheetReader, first: string[]): number | null {
  const named = cols.filter(c => new RegExp(`\\b(?:band|block|period|section|pd?)\\.?\\s*${c.key}\\b|\\b${c.key}[\\s-]*(?:band|block|period|section)\\b`, 'i').test(me.className));
  if (named.length === 1) return named[0].i;
  const mine = cols.filter(c => rows.some(r => hasName(r[c.i] ?? '', first)));
  return mine.length === 1 ? mine[0].i : null;
}
const hasName = (s: string, first: string[]) => { const w = plain(s).split(' '); return first.some(f => w.includes(f)); };

/** What a day of a class schedule asks of this student. */
function dayWork(cell: string, d: { m: number; d: number; y: number | null }, first: string[], push: PushWork) {
  for (const block of cell.split(/\n\s*\n/)) {
    const lines = linesOf(block);
    for (const line of lines) {
      const said = outsideParens(line);
      if (/\bdue\b/i.test(said) || (TEST.test(said) && !NOT_GIVEN.test(said)) || TASK.test(line)) {
        const { title, note } = titleAndNote(line);
        push(title, note, d.m, d.d, d.y, line);
      } else if (PRESENTS.test(said) && hasName(block, first)) {
        // "Background Presentation: Russell", or the names on the next line. Someone else's named on this line is theirs.
        const names = /\(([^)]*)\)\s*$|:\s*([^:]*)$/.exec(line);
        if (names && !hasName(line, first)) continue;
        push(cleanTitle(names ? line.slice(0, names.index) : line) || line, null, d.m, d.d, d.y, line);
      }
    }
  }
}

/** A sheet's dated work. `sections`: some tab lists several sections side by side. */
export function sheetWork(tabs: { title: string; text: string }[], today: string, yearStart: number | null | undefined, unit: string | null, me: SheetReader): { work: DocWork[]; sections: boolean } {
  const { out, push } = collector(today, yearStart, () => unit);
  const first = [...new Set(me.names.map(n => plain(n).split(' ')[0]).filter(n => n.length > 2))];
  let sections = false;
  const loose: string[] = [];
  for (const t of tabs) {
    const rows = parseCsv(t.text);
    const width = Math.max(0, ...rows.map(r => r.length));
    const counts = Array.from({ length: width }, (_, i) => rows.filter(r => dateCell(r[i])).length);
    const most = Math.max(0, ...counts);
    if (most < 2) {
      // Not a table by date: each row as a line, its cells side by side.
      for (const r of rows) loose.push(r.filter(Boolean).map(c => c.replace(/\s+/g, ' ')).join(' '));
      continue;
    }
    const start = rows.findIndex(r => r.some((c, i) => counts[i] >= 2 && dateCell(c)));
    const header = [...rows.slice(0, start)].reverse().find(r => r.filter(Boolean).length >= 2) ?? [];
    const head = Array.from({ length: width }, (_, i) => (header[i] ?? '').replace(/\s+/g, ' ').trim());
    // With "Date assigned" and "Due date", work is due on the due date.
    const dueCol = head.findIndex((h, i) => counts[i] >= 2 && /\bdue\b/i.test(h));
    const dateCol = dueCol >= 0 ? dueCol : counts.indexOf(most);
    const hwCol = head.findIndex((h, i) => i !== dateCol && counts[i] < 2 && (HW_HEAD.test(h.toLowerCase()) || /^readings?$/i.test(h)));
    const dated = rows.slice(start).flatMap(r => { const d = dateCell(r[dateCol]); return d ? [{ r, d }] : []; });
    if (hwCol >= 0) {
      tableWork(dated.map(({ r, d }) => ({ m: d.m, d: d.d, y: d.y, text: linesOf(r[hwCol] ?? '').join('\n'), other: r.filter((_, i) => i !== dateCol && i !== hwCol && counts[i] < 2).join('\n') })),
        NEXT_CLASS_HEAD.test(head[hwCol].toLowerCase()), push);
      continue;
    }
    const cols = head.flatMap((h, i) => { const m = i !== dateCol && SECTION_HEAD.exec(h); return m ? [{ i, key: m[1] }] : []; });
    const split = cols.length >= 2;
    if (split) sections = true;
    const mine = split ? mySection(cols, rows.slice(start), me, first) : null;
    for (const { r, d } of dated) r.forEach((c, i) => {
      if (!c || i === dateCol || (split && i !== mine && cols.some(x => x.i === i))) return;
      dayWork(c, d, first, push);
    });
  }
  for (const w of localWork(loose.join('\n'), today, yearStart, unit)) if (!out.some(o => o.due === w.due && o.title.toLowerCase() === w.title.toLowerCase())) out.push(w);
  return { work: out, sections };
}
