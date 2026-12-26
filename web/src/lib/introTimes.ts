/* Timings shared by the home page openings (views/intros.tsx) and their sound cues (lib/introSound.ts), so a door,
   a page or a note and its sound come from the same numbers. Times are seconds after the opening starts. */

/** Headline slam: when the whole headline appears full size and starts shrinking onto the page's own. */
export const FINAL = { slam: 1.85 } as const;

/** The scenes: when the wordmark leaves the scene and flies up into the page's top-left corner. */
export const LAND = { locker: 2.05, hallway: 2.15, notebook: 2.15, sticky: 1.95 } as const;

/* Locker: the latch clicks, then the door swings open. */
export const LOCKER_LATCH = .42, LOCKER_OPEN = .55;

/* Hallway: the glide down the hall, and when the doors at the end swing open. */
export const HALL_GLIDE = 1.75, HALL_DOORS = 1.15;

/* Notebook: the cover opens, then each page flips. */
export const NB_COVER = .3, NB_PAGES = [.78, .98, 1.16, 1.32, 1.46];

/* Sticky wall: 8 by 6 notes; each peels off at its own moment, from the middle outwards. */
export const STICKY_COLS = 8, STICKY_ROWS = 6;
export function peelAt(k: number): number {
  const x = k % STICKY_COLS, y = Math.floor(k / STICKY_COLS);
  const d = Math.hypot((x - (STICKY_COLS - 1) / 2) / STICKY_COLS, (y - (STICKY_ROWS - 1) / 2) / STICKY_ROWS * .8);
  return .45 + d * 1.6 + ((k * 37) % 7) * .012;
}
