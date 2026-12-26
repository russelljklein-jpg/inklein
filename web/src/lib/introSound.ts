/* Sound for the home page opening, made from real recordings (knocks, drums and stings) from SFX Kit by Wyzowl,
   CC0: https://github.com/wyzowl/sfx-kit. Files live in /media/sounds as small mono MP3s, and only the ones a cue
   uses are loaded.

   A cue is (file, moment, gain): the moment is when, in seconds after the opening starts, the sound's own sync
   point (the instant it "hits", taken from SFX Kit's data) should land. */

import { BOARD, COLS, COUNTS, FINAL, REEL_STOPS, WEEK_BLOCKS, WEEK_DROP, WEEK_FOLD, WEEK_STEP, flapsFor } from './introTimes';

const SYNC: Record<string, number> = {
  'impact-heavy-firm': .011, 'cinematic-drum-big': .011, 'boom-hit-medium': .038, 'bass-sub-drop-short': .021,
  'click-latch-soft': .011, 'mechanical-switch-heavy': .021, 'mechanical-shutter-heavy': .01, 'mechanical-ratchet-light': 0,
  'mechanical-lock-light': .21, 'mechanical-lock-heavy': .331, 'data-countup-short': 0, 'data-number-land': .011, 'foley-card-touch': .01,
  'sting-airy-short': .148, 'sting-bold-short': .304, 'sting-bright-short': .139, 'sting-minimal-short': .1, 'sting-warm-short': .107,
};

/** Endings to compare with ?sound=<name>; bold is the default. */
export const ENDINGS = { bold: 'sting-bold-short', warm: 'sting-warm-short', bright: 'sting-bright-short', minimal: 'sting-minimal-short', airy: 'sting-airy-short' } as const;

export type Cue = [file: string, at: number, gain: number];

const range = (n: number, f: (k: number) => Cue): Cue[] => Array.from({ length: n }, (_, k) => f(k));

/** Each opening's own sounds, before its ending chord. */
const SCENES: Record<string, () => Cue[]> = {
  // a heavy knock on each word, a big drum on "school." and "place."
  slam: () => range(5, k => [k === 2 || k === 4 ? 'cinematic-drum-big' : 'impact-heavy-firm', .12 + k * .34, k === 2 || k === 4 ? .55 : .8] as Cue),
  // a soft click for every flap that lands (they overlap into the board's clatter), and a heavy clack as each row settles
  board: () => {
    const out: Cue[] = [];
    BOARD.forEach((row, r) => {
      for (let c = 0; c < COLS; c++) for (const f of flapsFor(r, c).slice(1)) out.push(['click-latch-soft', f.at + .1, .16 + ((r * 7 + c * 3 + Math.round(f.at * 100)) % 9) / 60]);
      out.push(['mechanical-switch-heavy', row[row.length - 1].at + (COLS - 1) * .022 + .21, .5]);
    });
    return out;
  },
  // ticks as each number runs up, a woody knock as it lands, and a drum and knock on the 1
  count: () => COUNTS.flatMap(({ n, at }): Cue[] => n === 1
    ? [['cinematic-drum-big', at + .03, .7], ['impact-heavy-firm', at + .03, .8]]
    : [['data-countup-short', at, .55], ['data-number-land', at + .3, .9]]),
  // a card set down for every block, then a shutter as the week folds shut and a deep boom as it opens
  week: () => [
    ...range(WEEK_BLOCKS, k => ['foley-card-touch', WEEK_DROP + k * WEEK_STEP + .13, .7] as Cue),
    ['mechanical-shutter-heavy', WEEK_FOLD + .4, .8], ['boom-hit-medium', FINAL.week + .02, .7],
  ],
  // ratchets while the reels spin, a lock as each one stops and a heavy bolt on the last
  reels: () => [
    ...range(4, k => ['mechanical-ratchet-light', k * .38, .5 - k * .07] as Cue),
    ...REEL_STOPS.map((t, k): Cue => k < REEL_STOPS.length - 1 ? ['mechanical-lock-light', t, .8] : ['mechanical-lock-heavy', t, .9]),
  ],
  // a falling sub as the camera pulls back, a boom as the words are clear, a knock as ALL OF SCHOOL lands
  pull: () => [['bass-sub-drop-short', .08, .55], ['boom-hit-medium', 1.42, .85], ['impact-heavy-firm', 1.62, .55]],
};

/** The cues for an opening ("slam", or "slam:warm" to pick another ending): its own sounds, then the chord as the
    headline lands on the page. */
export function cues(kindAndSound: string): Cue[] {
  const [kind, sound] = kindAndSound.split(':');
  const end = ENDINGS[(sound in ENDINGS ? sound : 'bold') as keyof typeof ENDINGS];
  const scene = SCENES[kind] ?? SCENES.slam, F = FINAL[(kind in FINAL ? kind : 'slam') as keyof typeof FINAL];
  return [...scene(), [end, F + .7, .8]];
}

/**
 * The opening's sound. Browsers only let a page play sound once the visitor has interacted with it (some sites they
 * know get a pass), so the home page asks `canAutoplay()`: if yes it plays straight away, and if not it shows a
 * "tap to enter" screen whose tap calls `unlock()` first. The files start downloading as soon as this is created,
 * and `ready()` waits (briefly) until they're decoded, so the opening starts in step with its sound.
 * On iPhone, Safari also mutes web audio when the ring switch is on silent; asking for a "playback" audio session
 * (Safari 17+) lets it play like a video would.
 */
export function createIntroSound(kindAndSound: string) {
  const list = cues(kindAndSound);
  const files = [...new Set(list.map(c => c[0]))];
  const raw = Promise.all(files.map(f => fetch(`/media/sounds/${f}.mp3`).then(r => r.arrayBuffer()).then(b => [f, b] as const)));
  const AC: typeof AudioContext | undefined = typeof window !== 'undefined' ? (window.AudioContext || (window as any).webkitAudioContext) : undefined;
  let ctx: AudioContext | null = null, bufs: Map<string, AudioBuffer> | null = null, decoding: Promise<void> | null = null;
  const context = () => {
    if (!ctx && AC) {
      try { const as = (navigator as any).audioSession; if (as) as.type = 'playback'; } catch { /* older browsers */ }
      ctx = new AC();
    }
    return ctx;
  };
  const decode = () => decoding ??= raw.then(async list2 => {
    const c = context(); if (!c) return;
    // decodeAudioData detaches its buffer, so decode copies (raw may be decoded again by a later context)
    bufs = new Map(await Promise.all(list2.map(async ([f, b]) => [f, await c.decodeAudioData(b.slice(0))] as const)));
  }).catch(() => { /* no sound is fine */ });
  return {
    /** True when the browser will play sound now, without a tap. */
    canAutoplay(): boolean {
      try {
        const policy = (navigator as any).getAutoplayPolicy?.('audiocontext');
        if (policy) return policy === 'allowed';
        return context()?.state === 'running';
      } catch { return false; }
    },
    /** Call inside a tap or key handler: unlocks audio for this page. */
    unlock() {
      const c = context(); if (!c) return;
      c.resume().catch(() => {});
      try { const s = c.createBufferSource(); s.buffer = c.createBuffer(1, 1, 22050); s.connect(c.destination); s.start(0); } catch { /* fine */ }
    },
    /** Resolves when the sounds are decoded, or after `maxMs`, whichever is first. */
    ready(maxMs = 900): Promise<void> {
      return Promise.race([decode(), new Promise<void>(r => setTimeout(r, maxMs))]);
    },
    /**
     * Plays every cue, and returns the moment (on the page's clock, like performance.now()) that the opening's
     * time 0 will actually be heard, or null when no sound plays. That includes the speakers' delay, which is large
     * on Bluetooth headphones (often 0.15 to 0.3 s), so the page can start its animation at that moment and stay in
     * step. Anything not loaded yet is left out rather than played late.
     */
    play(): number | null {
      const c = ctx; if (!c || c.state !== 'running' || !bufs) return null;
      {
        const out = c.createGain(); out.gain.value = 1.6; out.connect(c.destination);
        const now = c.currentTime + .03;
        for (const [f, at, g] of list) {
          const buf = bufs.get(f); if (!buf) continue;
          const src = c.createBufferSource(); src.buffer = buf;
          const gain = c.createGain(); gain.gain.value = g;
          src.connect(gain).connect(out); src.start(now + Math.max(0, at - SYNC[f]));
        }
        return heardAt(c, now);
      }
    },
  };
}
export type IntroSound = ReturnType<typeof createIntroSound>;

/** When audio scheduled for context time `t` comes out of the speakers, on the performance.now() clock. */
function heardAt(c: AudioContext, t: number): number {
  const delay = (c.outputLatency || 0) + (c.baseLatency || 0);
  let ts: AudioTimestamp | null = null;
  try { ts = c.getOutputTimestamp(); } catch { /* older browsers */ }
  // getOutputTimestamp says which context time is coming out of the speakers at which page time, so it already
  // includes their delay; it reads 0 until they start
  if (ts && ts.performanceTime && ts.contextTime) return ts.performanceTime + (t - ts.contextTime) * 1000;
  return performance.now() + (t - c.currentTime + delay) * 1000;
}

/** For rendering previews offline: each cue's file and start time in seconds. */
export function timeline(kindAndSound: string) {
  return cues(kindAndSound).map(([f, at, g]) => ({ file: f, start: Math.max(0, at - SYNC[f]), gain: g }));
}
