/**
 * Read grades pasted from a teacher's Google Sheet or gradebook website. Copying a table gives lines
 * like "Quiz 3<TAB>18<TAB>20", "Lab report 45/50" or "Unit test 92%". Lines without a score are skipped.
 */
export interface Pasted { title: string; earned: number; possible: number; line: string }

const NUM = String.raw`(\d+(?:\.\d+)?)`;
const DATE = /\b(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.? \d{1,2}(?:, ?\d{4})?)\b/gi;

export function parseGrades(text: string): Pasted[] {
  const out: Pasted[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const clean = line.replace(DATE, ' ');
    let m: RegExpMatchArray | null, earned: number, possible: number, at: number;
    if ((m = clean.match(new RegExp(`${NUM}\\s*/\\s*${NUM}`)))) { earned = +m[1]; possible = +m[2]; at = m.index!; }
    else if ((m = clean.match(new RegExp(`${NUM}\\s*%`)))) { earned = +m[1]; possible = 100; at = m.index!; }
    else {
      // A copied table row: the last two numbers are score and out-of.
      const cells = clean.split(/\t| {2,}/).map(c => c.trim()).filter(Boolean);
      const nums = cells.map((c, i) => ({ i, n: /^\d+(\.\d+)?$/.test(c) ? +c : null })).filter(x => x.n != null);
      if (nums.length < 2) continue;
      const [a, b] = nums.slice(-2);
      earned = a.n!; possible = b.n!;
      at = clean.indexOf(cells[a.i]);
      if (earned > possible * 1.5) continue;   // probably not score / out-of
    }
    if (!(possible > 0) || earned < 0) continue;
    const title = clean.slice(0, at).replace(/[\t:|,;-]+\s*$/, '').replace(/\s+/g, ' ').trim();
    if (!title) continue;
    out.push({ title, earned, possible, line });
  }
  return out;
}
