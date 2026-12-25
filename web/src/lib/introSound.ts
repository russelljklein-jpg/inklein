/* Sounds for the home page openings, made from real recordings (paper, cards, wood, latches, marimba and bell
   stings) from SFX Kit by Wyzowl, CC0: https://github.com/wyzowl/sfx-kit. Files live in /media/sounds as small mono
   MP3s, and each opening loads only the ones it uses.

   A cue is (file, moment, gain): the moment is when, in seconds after the opening starts, the sound's own sync
   point (the instant it "hits", taken from SFX Kit's data) should land. */

const SYNC: Record<string, number> = {
  'swish-soft': .085, 'impact-light-soft': .012, 'impact-medium-firm': .012, 'pop-medium-in': .011, 'pop-small-in': .01,
  'appear-flip-quick': .155, 'writing-pen-draw': 0, 'mechanical-latch-heavy': .078, 'mechanical-lock-light': .21,
  'foley-card-slide': 0, 'foley-card-touch': .01, 'foley-paper-slide': .006, 'foley-paper-touch': .022,
  'foley-wood-touch': .012, 'props-book-close': .052, 'props-drip': 0, 'time-alarm': 0,
  'sting-airy-short': .148, 'sting-bold-short': .304, 'sting-bright-short': .139, 'sting-minimal-short': .1, 'sting-warm-short': .107,
  'pop-large-bubble': .011, 'boom-drop-soft': .019, 'boom-hit-soft': .031, 'sting-minimal-long': .797, 'shimmer-long-soft': .01, 'bass-sub-drop-short': .021, 'impact-heavy-firm': .011, 'cinematic-drum-big': .011,
};

/** The endings to compare (?sound=<name>); warm is the default. */
export const ENDINGS = { warm: 'sting-warm-short', bright: 'sting-bright-short', minimal: 'sting-minimal-short', airy: 'sting-airy-short', bold: 'sting-bold-short' } as const;

export type Cue = [file: string, at: number, gain: number];

const range = (n: number, f: (k: number) => Cue): Cue[] => Array.from({ length: n }, (_, k) => f(k));

/** The cues for one opening ("paper", or "paper:bright" to pick an ending). */
export function cues(kindAndSound: string): Cue[] {
  const [kind, sound] = kindAndSound.split(':');
  const end = ENDINGS[(sound in ENDINGS ? sound : 'warm') as keyof typeof ENDINGS];
  const sting = (at: number, g = .9): Cue => [end, at, g];
  switch (kind) {
    case 'paper': return [
      ['foley-paper-slide', .25, .3], ['foley-paper-slide', .95, .35],
      ...range(11, k => [k % 3 === 2 ? 'foley-card-touch' : 'foley-paper-touch', .2 + k * .125, .22 + k * .04] as Cue),
      ['impact-light-soft', 1.68, .7], sting(1.7),
    ];
    case 'bell': return [
      ...range(8, k => ['foley-wood-touch', .1 + k * .175, .45] as Cue),
      ['time-alarm', 1.43, .5],
    ];
    case 'ink': return [['props-drip', .56, .7], ['writing-pen-draw', .75, .6], sting(1.95)];
    case 'fly': return [
      ...range(8, k => ['swish-soft', .5 + 1.2 * Math.sqrt(k / 8), .3] as Cue),
      ['impact-light-soft', 1.45, .6], sting(1.47),
    ];
    case 'locker': return [
      ['mechanical-lock-light', .3, .7], ['mechanical-latch-heavy', .62, .8],
      ['foley-paper-touch', 1.1, .3], sting(1.35),
    ];
    case 'sort': return [
      ...range(8, k => ['foley-card-touch', .32 + k * .055, .45] as Cue),
      ...range(8, k => ['foley-card-slide', 1.0 + k * .07, .2] as Cue),
      ...range(8, k => ['foley-card-touch', 1.55 + k * .07, .4] as Cue),
      sting(2.4),
    ];
    case 'merge': return [
      ...range(4, k => ['pop-medium-in', .1 + k * .08, .55] as Cue),
      ...range(16, n => ['pop-small-in', .5 + (n >> 2) * .2 + (n % 4) * .05 + .78, .3] as Cue),
      sting(2.2),
    ];
    case 'puzzle': return [
      ...[9, 7, 5, 6, 10, 8, 3, 1, 5, 6, 10, 8, 3, 7, 11].map(o => ['appear-flip-quick', .15 + o * .06 + .42, .4] as Cue),
      sting(2.3),
    ];
    case 'desk': return [
      ...range(7, k => ['foley-card-touch', .15 + k * .04, .4] as Cue),
      ...range(7, k => ['foley-paper-slide', 1.0 + k * .09, .28] as Cue),
      ['props-book-close', 2.42, .8], ['impact-medium-firm', 2.73, .8], sting(2.75),
    ];
    case 'bloom': return [
      ['pop-large-bubble', .05, .7], ['boom-drop-soft', .1, .75],
      sound ? sting(1.8) : ['sting-minimal-long', 1.8, .9], ['shimmer-long-soft', 1.85, .35],
    ];
    case 'slam': return [
      ...range(5, k => [k === 2 || k === 4 ? 'cinematic-drum-big' : 'impact-heavy-firm', .12 + k * .34, k === 2 || k === 4 ? .55 : .8] as Cue),
      sound ? sting(2.55) : ['sting-bold-short', 2.55, .8],
    ];
    default: return [sting(.25)];
  }
}

/** Plays the opening's sound if the browser allows it, and otherwise stays silent. The files load while the
    opening starts, so a cue whose moment has already passed by then is skipped rather than played late. */
export function playIntroSound(kindAndSound: string) {
  try {
    const AC = window.AudioContext || (window as any).webkitAudioContext; if (!AC) return;
    const started = performance.now();
    const ctx: AudioContext = new AC();
    const list = cues(kindAndSound);
    const files = [...new Set(list.map(c => c[0]))];
    const load = Promise.all(files.map(f => fetch(`/media/sounds/${f}.mp3`).then(r => r.arrayBuffer()).then(b => ctx.decodeAudioData(b)).then(buf => [f, buf] as const)));
    const ready = ctx.state === 'running' ? Promise.resolve() : Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 150))]);
    Promise.all([load, ready]).then(([bufs]) => {
      if (ctx.state !== 'running') { ctx.close(); return; }
      const map = new Map(bufs);
      const out = ctx.createGain(); out.gain.value = 1.6; out.connect(ctx.destination);
      const now = ctx.currentTime, elapsed = (performance.now() - started) / 1000;
      for (const [f, at, g] of list) {
        const start = at - SYNC[f] - elapsed;
        if (start < -.03) continue;
        const src = ctx.createBufferSource(); src.buffer = map.get(f)!;
        const gain = ctx.createGain(); gain.gain.value = g;
        src.connect(gain).connect(out); src.start(now + Math.max(0, start));
      }
      setTimeout(() => ctx.close(), 7000);
    }, () => ctx.close());
  } catch { /* no sound is fine */ }
}

/** For rendering previews offline: each cue's file and start time in seconds. */
export function timeline(kindAndSound: string) {
  return cues(kindAndSound).map(([f, at, g]) => ({ file: f, start: Math.max(0, at - SYNC[f]), gain: g }));
}
