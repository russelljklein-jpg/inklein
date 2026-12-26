/* Sound for the home page opening, made from real recordings (knocks, drums and stings) from SFX Kit by Wyzowl,
   CC0: https://github.com/wyzowl/sfx-kit. Files live in /media/sounds as small mono MP3s, and only the ones a cue
   uses are loaded.

   A cue is (file, moment, gain): the moment is when, in seconds after the opening starts, the sound's own sync
   point (the instant it "hits", taken from SFX Kit's data) should land. */

import { FINAL, HALL_DOORS, LAND, LOCKER_LATCH, LOCKER_OPEN, NB_COVER, NB_PAGES } from './introTimes';

const SYNC: Record<string, number> = {
  'impact-heavy-firm': .011, 'cinematic-drum-big': .011, 'mechanical-latch-heavy': .078, 'foley-paper-slide': .006, 'props-page-turn': 0,
  'foley-paper-touch': .022, 'boom-hit-soft': .031, 'bass-rumble-short': .003, 'impact-medium-soft': .013, 'props-book-close': .052,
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
  // the latch catching, then the door's swing landing open with a soft knock
  locker: () => [['mechanical-latch-heavy', LOCKER_LATCH, .9], ['impact-medium-soft', LOCKER_OPEN + .95, .6]],
  // a low rumble under the glide, the doors' latch, and a soft boom as they open on the light
  hallway: () => [['bass-rumble-short', 0, .45], ['mechanical-latch-heavy', HALL_DOORS, .8], ['boom-hit-soft', HALL_DOORS + .2, .7]],
  // the cover opening, a page turn for each page, and the last page falling flat
  notebook: () => [['props-book-close', NB_COVER + .3, .55], ...NB_PAGES.map((t, k): Cue => ['props-page-turn', t, .75 - k * .05]), ['foley-paper-touch', NB_PAGES[NB_PAGES.length - 1] + .35, .5]],
  // paper rustling as the notes peel, thickest in the middle of the wave
  sticky: () => [
    ...range(14, k => ['foley-paper-touch', .45 + k * .085, .7 - k * .03] as Cue),
    ['foley-paper-slide', .5, .5], ['foley-paper-slide', .95, .45],
  ],
};

/** The cues for an opening ("slam", or "slam:warm" to pick another ending): its own sounds, then the chord as the
    headline lands on the page. */
export function cues(kindAndSound: string): Cue[] {
  const [kind, sound] = kindAndSound.split(':');
  const end = ENDINGS[(sound in ENDINGS ? sound : 'bold') as keyof typeof ENDINGS];
  const scene = SCENES[kind] ?? SCENES.slam;
  const t = kind in LAND ? LAND[kind as keyof typeof LAND] : FINAL.slam;
  return [...scene(), [end, t + .7, .8]];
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
  const list = cues(kindAndSound), s = createSound(list.map(c => c[0]), { loud: true });
  return { ...s, play: () => s.play(list) };
}
/** loud: play even when an iPhone's ring switch is on silent. */
export function createSound(names: string[], { loud }: { loud: boolean }) {
  const files = [...new Set(names)];
  let playing: AudioBufferSourceNode[] = [];
  const raw = Promise.all(files.map(f => fetch(`/media/sounds/${f}.mp3`).then(r => r.arrayBuffer()).then(b => [f, b] as const)));
  const AC: typeof AudioContext | undefined = typeof window !== 'undefined' ? (window.AudioContext || (window as any).webkitAudioContext) : undefined;
  let ctx: AudioContext | null = null, bufs: Map<string, AudioBuffer> | null = null, decoding: Promise<void> | null = null;
  const context = () => {
    if (!ctx && AC) {
      try { const as = (navigator as any).audioSession; if (as) as.type = loud ? 'playback' : 'ambient'; } catch { /* older browsers */ }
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
    /**
     * Resolves when the sounds are decoded and the audio is running (or after `maxMs`), with whether sound will
     * really play. Some browsers report that sound is allowed but still start the audio paused, so this tries to
     * resume it; if it stays paused the page should ask for a tap instead of playing the opening silently.
     */
    async ready(maxMs = 900): Promise<boolean> {
      const until = new Promise<void>(r => setTimeout(r, maxMs));
      await Promise.race([decode(), until]);
      const c = ctx;
      if (!c || !bufs) return false;
      if (c.state !== 'running') await Promise.race([c.resume().catch(() => {}), new Promise<void>(r => setTimeout(r, 300))]);
      return c.state === 'running';
    },
    /**
     * Plays every cue, and returns the moment (on the page's clock, like performance.now()) that the opening's
     * time 0 will actually be heard, or null when no sound plays. That includes the speakers' delay, which is large
     * on Bluetooth headphones (often 0.15 to 0.3 s), so the page can start its animation at that moment and stay in
     * step. Anything not loaded yet is left out rather than played late.
     */
    play(list: Cue[]): number | null {
      const c = ctx; if (!c || c.state !== 'running' || !bufs) return null;
      {
        const out = c.createGain(); out.gain.value = 1.6; out.connect(c.destination);
        const now = c.currentTime + .03;
        for (const [f, at, g] of list) {
          const buf = bufs.get(f); if (!buf) continue;
          const src = c.createBufferSource(); src.buffer = buf;
          const gain = c.createGain(); gain.gain.value = g;
          src.connect(gain).connect(out); src.start(now + Math.max(0, at - SYNC[f]));
          playing.push(src); src.onended = () => { playing = playing.filter(x => x !== src); };
        }
        return heardAt(c, now);
      }
    },
    /** Stops whatever is playing. */
    hush() { for (const x of playing) { try { x.stop(); } catch { /* already over */ } } playing = []; },
    close() { ctx?.close().catch(() => {}); ctx = null; },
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
