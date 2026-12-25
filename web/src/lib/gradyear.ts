/** Which year a student graduates, guessed from what Classroom already says, and what that means for their GPA. */

export const YEAR_NAMES = ['Freshman', 'Sophomore', 'Junior', 'Senior'];

/** The year the current school year ends in. A new one starts in July. */
export const schoolYearEnd = (ms: number) => { const d = new Date(ms); return d.getMonth() >= 6 ? d.getFullYear() + 1 : d.getFullYear(); };
/** 9 to 12 in high school; lower or higher outside it. */
export const gradeIn = (gradYear: number, end: number) => 12 - (gradYear - end);
export const yearName = (grade: number): string | null => YEAR_NAMES[grade - 9] ?? null;

/** The years worth offering: this year's seniors down to sixth grade, plus whatever is already saved. */
export function gradYears(end: number, saved?: number | null): { year: number; label: string }[] {
  const years = Array.from({ length: 7 }, (_, i) => end + i);
  if (saved && !years.includes(saved)) years.push(saved);
  return years.sort((a, b) => a - b).map(year => {
    const g = gradeIn(year, end), name = yearName(g);
    return { year, label: name ? `${year} (${name})` : g >= 6 && g < 9 ? `${year} (${g}th grade)` : String(year) };
  });
}

export interface GradSignals { emails: (string | null | undefined)[]; classes: { name: string; section?: string | null; archived?: boolean }[]; docs?: string[] }

/** When each class is usually taken; the first match wins, so precalculus comes before calculus. Only used when nothing names a grade or a graduating class. */
const USUAL: [RegExp, number][] = [
  [/\balgebra\s*(1|i)\b/i, 9], [/\bgeometry\b/i, 9], [/\bbiology\b/i, 9],
  [/\balgebra\s*(2|ii)\b/i, 10], [/\bchemistry\b/i, 10], [/\bworld history\b/i, 10],
  [/\bpre-?\s?calc(ulus)?\b/i, 11], [/\bphysics\b/i, 11], [/\b(us|u\.s\.|american) history\b/i, 11],
  [/\bcalc(ulus)?\b/i, 12], [/\beconomics\b/i, 12],
];
const SUBJECT = '(?:english|ela|math|science|history|humanities|social studies|health|pe|phys\\.? ed\\.?|advisory|homeroom)';
const PERSONAL = /@(gmail|googlemail|icloud|me|outlook|hotmail|yahoo|aol|live|proton(mail)?)\./i;

/** The grade a class or document says it is for, like "English 10" or "10th Grade". A range like "9/10" doesn't say. */
function gradeNamed(text: string): number | null {
  const m = /\b(9|10|11|12)th[\s-]+grad(?:e|er|ers)\b/i.exec(text) ?? /\bgrade\s+(9|10|11|12)\b(?!\s*[-–/&]\s*\d)/i.exec(text)
    ?? new RegExp(`\\b${SUBJECT}\\s+(9|10|11|12)\\b(?!\\s*[-–/&]\\s*\\d)`, 'i').exec(text);
  if (m) return Number(m[1]);
  const name = /\b(freshman|sophomore|junior|senior)\s+(?:year|class|seminar|english|advisory|homeroom|grade)\b/i.exec(text);
  return name ? 9 + YEAR_NAMES.findIndex(y => y.toLowerCase() === name[1].toLowerCase()) : null;
}

/** The school year in a name like "Algebra 2 2025-26", as the year it ends in. */
function stampedEnd(text: string): number | null {
  const m = /\b(20\d\d)\s*[-–/]\s*(?:20)?(\d\d)\b/.exec(text);
  return m && Number(m[2]) === (Number(m[1]) + 1) % 100 ? Number(m[1]) + 1 : null;
}

/** The most common value; the earlier graduation on a tie, since students take classes ahead more often than behind. */
function most(years: number[]): number | null {
  const n = new Map<number, number>();
  for (const y of years) n.set(y, (n.get(y) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null;
}

/** The likely graduation year, best evidence first: a named class of, a school email's year, a named grade, then the usual classes. */
export function guessGradYear(s: GradSignals, end: number): number | null {
  const ok = (y: number) => y >= end && y <= end + 3;
  const classes = s.classes.map(c => ({ text: `${c.name} ${c.section ?? ''}`, archived: !!c.archived }));
  const texts = [...classes.filter(c => !c.archived).map(c => c.text), ...(s.docs ?? [])];
  const named = texts.flatMap(t => [...t.matchAll(/\bclass of\s*(?:'|’)?(20\d\d|\d\d)\b/gi)].map(m => Number(m[1]) % 100 + 2000)).filter(ok);
  if (named.length) return most(named);

  for (const e of s.emails) {
    if (!e || PERSONAL.test(e)) continue;
    const digits = /^[^@\d]*(20\d\d|\d\d)[^@\d]*@/.exec(e)?.[1];
    const y = digits ? Number(digits) % 100 + 2000 : 0;
    if (ok(y)) return y;
  }

  // A class from an earlier year still counts: tenth grade last year is eleventh now.
  const from = (grade: (t: string) => number | null, list: { text: string; archived: boolean }[]) => list.flatMap(c => {
    const g = grade(c.text), stamp = stampedEnd(c.text);
    if (g == null || (c.archived && !stamp)) return [];
    const y = (stamp ?? end) + 12 - g;
    return ok(y) ? [y] : [];
  });
  return most(from(gradeNamed, classes)) ?? most(from(gradeNamed, (s.docs ?? []).map(text => ({ text, archived: false }))))
    ?? most(from(t => USUAL.find(([re]) => re.test(t))?.[1] ?? null, classes));
}

export interface GpaYears {
  current: { label: string; value: number; classes: number } | null;
  /** Null until a past year is entered: one year's GPA isn't a high school GPA. */
  cumulative: { value: number; note: string } | null;
  years: { label: string; gpa: number; current?: boolean }[];
  /** Past years still to be entered. */
  missing: string[];
}

/** The high school years before this one. All of the first three when the year isn't known. */
export const pastYears = (grade: number | null) => grade == null ? YEAR_NAMES.slice(0, 3) : YEAR_NAMES.slice(0, Math.max(0, Math.min(grade, 13) - 9));

export function gpaOverYears(cur: { value: number; classes: number } | null, history: { label: string; gpa: number }[], grade: number | null): GpaYears | null {
  const label = (grade != null && yearName(grade)) || 'This year';
  const before = pastYears(grade);
  const past = before.flatMap(y => history.filter(h => h.label === y).slice(0, 1));
  const missing = before.filter(y => !past.some(h => h.label === y));
  const years = [...past, ...(cur ? [{ label, gpa: cur.value, current: true }] : [])];
  if (!years.length) return null;
  const note = grade != null && !missing.length ? 'all of high school' : `${years.length} ${years.length === 1 ? 'year' : 'years'} so far`;
  return {
    current: cur ? { label, ...cur } : null, years, missing: grade == null && past.length ? [] : missing,
    cumulative: past.length ? { value: Math.round((years.reduce((a, y) => a + y.gpa, 0) / years.length) * 100) / 100, note } : null,
  };
}
