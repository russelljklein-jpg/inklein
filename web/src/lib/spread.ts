/** Room for the grade chart's lines: busy days get more width than quiet weeks, and lines on the same grade sit side by side. */
const DAY = 864e5;

/** Where a moment sits between 0 and 1, and back. A quarter of the width follows the calendar; the rest goes to the days when grades changed, more of it when more lines are on the chart (`lines`, at a moment). */
export function spreadTime(events: number[], t0: number, t1: number, lines: (m: number) => number = () => 1) {
  const at = [t0, ...events.filter(e => e > t0 && e < t1), t1];
  const gaps = at.slice(1).map((e, i) => e - at[i]);
  // Up to a day counts, so scores minutes apart stay together. Today always gets a day, so the newest change shows.
  const busy = gaps.map((g, i) => (i === gaps.length - 1 ? DAY : Math.min(g, DAY)) * Math.max(1, lines(at[i]))), sum = busy.reduce((a, b) => a + b, 0);
  const pos = [0];
  gaps.forEach((g, i) => pos.push(pos[i] + (g / (t1 - t0)) * 0.25 + (busy[i] / sum) * 0.75));
  const map = (from: number[], to: number[], v: number) => {
    const i = Math.max(1, Math.min(from.length - 1, from.findIndex(k => k >= v) < 0 ? from.length - 1 : from.findIndex(k => k >= v)));
    return to[i - 1] + ((v - from[i - 1]) / (from[i] - from[i - 1] || 1)) * (to[i] - to[i - 1]);
  };
  return { to: (m: number) => map(at, pos, m), from: (u: number) => map(pos, at, u) };
}

/** A line as flat pieces: from x, to x, at height y. */
export type Flat = [number, number, number][];

/** How far to move each line up or down (px) so none hides another. Each line moves as one, so a nudge never looks like a grade change, and a line that's clear stays put. */
export function nudge(lines: Flat[], cuts: number[], near = 5, moves = [0, -5, 5, -10, 10]): number[] {
  const out: number[] = [];
  lines.forEach((line, n) => {
    const cost = (d: number) => {
      let c = Math.abs(d) * 2;
      for (const [a, b, y] of line) {
        // Crossing a letter's cutoff would show the wrong letter.
        if (cuts.some(k => (y <= k + 0.01) !== (y + d <= k + 0.01))) c += (b - a) * 0.5;
        for (let i = 0; i < n; i++) for (const [p, q, z] of lines[i]) if (Math.abs(z + out[i] - y - d) < near) c += Math.max(0, Math.min(b, q) - Math.max(a, p));
      }
      return c;
    };
    out.push(moves.reduce((best, d) => (cost(d) < cost(best) - 1e-6 ? d : best), 0));
  });
  return out;
}
