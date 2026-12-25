/** What each letter counts as in the GPA. Schools differ (an A- is 3.7 at some and 3.67 at others), so the student can change it. */

export type Points = Record<string, number>;

export const TENTHS: Points = { 'A+': 4, A: 4, 'A-': 3.7, 'B+': 3.3, B: 3, 'B-': 2.7, 'C+': 2.3, C: 2, 'C-': 1.7, 'D+': 1.3, D: 1, 'D-': 0.7, F: 0 };
export const THIRDS: Points = { 'A+': 4, A: 4, 'A-': 3.67, 'B+': 3.33, B: 3, 'B-': 2.67, 'C+': 2.33, C: 2, 'C-': 1.67, 'D+': 1.33, D: 1, 'D-': 0.67, F: 0 };
/** What the GPA uses until the student changes it. The free calculator (public/gpa-calculator.js) uses the same. */
export const DEFAULT_POINTS = THIRDS;
export const LETTERS = Object.keys(DEFAULT_POINTS);

export const samePoints = (a: Points, b: Points) => LETTERS.every(l => a[l] === b[l]);

/** The points in use: the usual ones, with the student's own on top. */
export const pointsInUse = (own: Points | null | undefined): Points => ({ ...DEFAULT_POINTS, ...(own ?? {}) });

/** A letter's points, or what the class's own scale says for a letter that isn't in the list. */
export const pointsFor = (letter: string | null, points: Points, scaleSays: number | null): number | null =>
  (letter != null ? points[letter.trim().toUpperCase().replace(/[−–]/g, '-')] : null) ?? scaleSays;
