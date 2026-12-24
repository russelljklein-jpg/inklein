/** The vertical scale of the grade chart: where a percent sits, and which cutoffs have room for a label. */
export interface Cut { letter: string; min: number }
export interface Tick { v: number; y: number; letter: string | null; major: boolean }

/** Smallest distance between two labels before their text touches. */
export const LABEL_GAP = 12;
/** Share of the height kept for grades under the lowest letter when the chart has to show both. */
const LOW_SHARE = 0.24;

const isMajor = (letter: string) => !/[+-]/.test(letter);

/**
 * `top` and `bottom` are pixel positions of the highest and lowest value.
 * One failing class would squeeze every letter cutoff into a sliver, so when that happens the range under the
 * lowest cutoff is drawn shorter than the letters above it (`bend` is where the scale changes).
 */
export function gradeScale(vals: number[], scale: Cut[], top: number, bottom: number) {
  const cuts = [...scale].sort((a, b) => b.min - a.min).filter(c => c.min > 0);
  const vmin = Math.min(...vals), vmax = Math.max(...vals);
  const lo = Math.max(0, Math.min(Math.floor(vmin) - 2, ...cuts.filter(c => c.min <= vmin).slice(0, 1).map(c => c.min - 1)));
  // Extra credit can put a grade over 100.
  const hi = Math.min(Math.max(100, Math.ceil(vmax) + 1), Math.max(Math.ceil(vmax) + 2, ...cuts.filter(c => c.min > vmax).slice(-1).map(c => c.min + 1)));
  const h = bottom - top, floor = cuts.length ? cuts[cuts.length - 1].min : lo;
  const shown = cuts.filter(c => c.min > lo && c.min < hi);

  const tight = shown.some((c, i) => i > 0 && ((shown[i - 1].min - c.min) / (hi - lo || 1)) * h < LABEL_GAP);
  const bend = tight && vmax > floor && (floor - lo) / (hi - lo) > LOW_SHARE ? floor : null;
  const y = (v: number) => {
    if (bend == null) return top + (1 - (v - lo) / (hi - lo || 1)) * h;
    const mid = bottom - h * LOW_SHARE;
    return v >= bend ? top + (1 - (v - bend) / (hi - bend)) * (mid - top) : mid + (1 - (v - lo) / (bend - lo)) * (bottom - mid);
  };

  // Whole letters get their label first, then plus and minus, then plain numbers under the lowest letter.
  const low = floor - lo > 10 ? [0, 20, 40, 60, 80].filter(v => v >= lo && v < floor) : [];
  const want: Tick[] = [
    ...shown.filter(c => isMajor(c.letter)).map(c => ({ v: c.min, y: y(c.min), letter: c.letter, major: true })),
    ...shown.filter(c => !isMajor(c.letter)).map(c => ({ v: c.min, y: y(c.min), letter: c.letter, major: false })),
    ...low.map(v => ({ v, y: y(v), letter: null, major: false })),
  ];
  const ticks: Tick[] = [];
  for (const t of want) if (ticks.every(k => Math.abs(k.y - t.y) >= LABEL_GAP)) ticks.push(t);
  return { lo, hi, bend, y, ticks: ticks.sort((a, b) => a.y - b.y) };
}
