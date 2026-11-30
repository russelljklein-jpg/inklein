/** Class colors: deep enough to read as text on white, with a brighter twin for dark mode. */
export const COURSE_COLORS = ['#2f7d4f', '#2b4f9e', '#a8780a', '#b3253b', '#c56a1d', '#6b3fa0', '#008f9e', '#7a1a30', '#4d6b2a', '#8a5a3c', '#b0436e', '#2d6a8a'];
const DARK = ['#3ea866', '#5f8ff0', '#c99a14', '#e2477e', '#e07f25', '#9d78e6', '#13a3a8', '#c4466a', '#8fb24e', '#c08a64', '#e07aa3', '#5aa2c8'];

/** The color to draw with in the current mode. Unknown colors are lightened a little in dark mode. */
export function shade(c: string, dark: boolean): string {
  if (!dark) return c;
  const i = COURSE_COLORS.indexOf(c.toLowerCase());
  return i >= 0 ? DARK[i] : `color-mix(in oklab, ${c} 70%, white)`;
}

/** Accent choices for the look picker. */
export const ACCENTS = ['#7a1a30', '#9e1631', '#b3253b', '#c56a1d', '#b08a12', '#2f7d4f', '#137a7f', '#2252c9', '#3a3fa8', '#6b3fa0', '#3b3b3b'];
