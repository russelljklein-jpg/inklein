/* Timings shared by the home page openings (views/intros.tsx) and their sound cues (lib/introSound.ts), so a flap,
   a count or a reel and its sound come from the same numbers. Times are seconds after the opening starts. */

/** When each opening's shared ending starts: the whole headline appears full size and shrinks onto the page's. */
export const FINAL = { slam: 1.85, board: 2.2, count: 2.25, week: 2, reels: 2.15, pull: 2.1 } as const;

/* Departure board: two rows of 14 split flaps, each row flipping through texts at the given times. */
export const COLS = 14;
export const BOARD: { text: string; at: number }[][] = [
  [{ text: 'MATH HW 11:59', at: .1 }, { text: 'BIO LAB  FRI', at: .7 }, { text: 'ALL OF SCHOOL.', at: 1.3 }],
  [{ text: 'QUIZ  B+', at: .25 }, { text: 'ESSAY DUE MON', at: .85 }, { text: 'ONE PLACE.', at: 1.45 }],
];
const GLYPHS = 'ABCDEFGHIJKLMNOPRSTUVWXYZ0123456789';
const center = (s: string) => { const pad = COLS - s.length, l = Math.floor(pad / 2); return ' '.repeat(l) + s + ' '.repeat(pad - l); };
/** For one cell: each glyph it shows and when it flips to it. Between texts it riffles through two random glyphs. */
export function flapsFor(row: number, col: number): { ch: string; at: number }[] {
  let seed = row * 97 + col * 31 + 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const out: { ch: string; at: number }[] = [{ ch: ' ', at: 0 }];
  for (const { text, at } of BOARD[row]) {
    const ch = center(text)[col], prev = out[out.length - 1].ch;
    if (ch === prev) continue;
    const t = at + col * .022;
    out.push({ ch: GLYPHS[Math.floor(rnd() * GLYPHS.length)], at: t }, { ch: GLYPHS[Math.floor(rnd() * GLYPHS.length)], at: t + .055 }, { ch, at: t + .11 });
  }
  return out;
}

/* Count down to one: each count runs up to n from `at`, landing at at + .3. */
export const COUNTS: { n: number; label: string; at: number }[] = [
  { n: 12, label: 'classes', at: .1 }, { n: 86, label: 'assignments', at: .58 }, { n: 4, label: 'apps', at: 1.06 }, { n: 1, label: 'place.', at: 1.5 },
];
/** The values a count shows while it runs up to n, and when each appears. */
export function countSteps(n: number, at: number): { v: number; at: number }[] {
  if (n === 1) return [{ v: 1, at }];
  const steps = Math.min(n, 9);
  return Array.from({ length: steps }, (_, i) => {
    const p = (i + 1) / steps, ease = 1 - (1 - p) ** 2;
    return { v: Math.max(1, Math.round(n * ease)), at: at + .3 * Math.sqrt(i / Math.max(1, steps - 1)) };
  });
}

/* The week: block k drops at WEEK_DROP + k * WEEK_STEP (and lands about .14 s later); everything folds at WEEK_FOLD. */
export const WEEK_BLOCKS = 20, WEEK_DROP = .18, WEEK_STEP = .062, WEEK_FOLD = 1.55;

/* Reels: when each word's reel locks. */
export const REEL_STOPS = [.62, .86, 1.1, 1.38, 1.62];
