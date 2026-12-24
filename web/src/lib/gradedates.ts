/**
 * When each grade belongs on the "grades over time" chart, including grades from before the student had Inklein.
 * Classroom says when it returned a grade. A score the student typed, or one read from a teacher's gradebook, only
 * has the day it reached Inklein, so it goes on its due date instead. Nothing here changes how a grade counts.
 */
import { localDate } from '@core/dates';

const DAY = 864e5;
/** This many grades of one class landing on one day, for work due this far apart, were copied in, not given that day. */
const BATCH = 3, BATCH_SPREAD = 14 * DAY;
/** A gradebook score read this long after its due date says when Inklein read it, not when it was given. */
const GRADEBOOK_LAG = 14 * DAY;
/** A grade that reached Inklein within this of its date counts as recorded when it happened. */
const LATE = 7 * DAY;

export interface GradeRow {
  id: string;
  source: 'classroom' | 'student' | 'gradebook';
  /** When it was graded, as far as anything says. */
  graded: string | null;
  /** The school day it was due. */
  due: string | null;
  /** When Inklein first had the grade. */
  learned: string | null;
}
export interface GradeDate {
  at: string;
  /** 'graded': the day it was given. 'due': its due date. 'added': no date is known, so the day Inklein got it. */
  how: 'graded' | 'due' | 'added';
  /** Worked out afterwards: the grade only reached Inklein at this moment. Null when it was recorded as it happened. */
  until: string | null;
}

/** The middle of a school day, so it reads as that day in any time zone near the school's. */
const noon = (day: string) => +new Date(`${day}T17:00:00Z`);

/** Dates for one class's grades. since: when the class came into Inklein. A grade with no date at all is left out. */
export function gradeDates(rows: GradeRow[], since: string | null, tz: string): Map<string, GradeDate> {
  const batches = new Map<string, GradeRow[]>();
  const batchOf = (r: GradeRow) => `${r.source}:${localDate(r.graded!, tz)}`;
  for (const r of rows) if (r.graded) batches.set(batchOf(r), [...(batches.get(batchOf(r)) ?? []), r]);
  const copied = (r: GradeRow) => {
    const list = batches.get(batchOf(r))!, dues = list.filter(x => x.due).map(x => noon(x.due!));
    return list.length >= BATCH && dues.length > 1 && Math.max(...dues) - Math.min(...dues) >= BATCH_SPREAD;
  };
  const start = since ? +new Date(since) : null;
  const out = new Map<string, GradeDate>();
  for (const r of rows) {
    const graded = r.graded ? +new Date(r.graded) : null, due = r.due ? noon(r.due) : null, learned = r.learned ? +new Date(r.learned) : null;
    const real = graded != null && !copied(r) && !(r.source === 'gradebook' && due != null && graded - due > GRADEBOOK_LAG);
    const got = graded ?? learned;
    let at: number, how: GradeDate['how'];
    if (real && !(r.source === 'gradebook' && due == null)) { at = graded!; how = 'graded'; }
    else if (due != null) { at = got == null ? due : Math.min(due, got); how = 'due'; }
    else if (got != null) { at = got; how = 'added'; }
    else continue;
    const late = (start != null && at < start) || (learned != null && learned - at > LATE);
    out.set(r.id, { at: new Date(at).toISOString(), how, until: late ? new Date(Math.max(start ?? at, learned ?? at)).toISOString() : null });
  }
  return out;
}
