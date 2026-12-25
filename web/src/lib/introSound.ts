/* Sound for the home page opening, made from real recordings (knocks, drums and stings) from SFX Kit by Wyzowl,
   CC0: https://github.com/wyzowl/sfx-kit. Files live in /media/sounds as small mono MP3s, and only the ones a cue
   uses are loaded.

   A cue is (file, moment, gain): the moment is when, in seconds after the opening starts, the sound's own sync
   point (the instant it "hits", taken from SFX Kit's data) should land. */

const SYNC: Record<string, number> = {
  'impact-heavy-firm': .011, 'cinematic-drum-big': .011,
  'sting-airy-short': .148, 'sting-bold-short': .304, 'sting-bright-short': .139, 'sting-minimal-short': .1, 'sting-warm-short': .107,
};

/** Endings to compare with ?sound=<name>; bold is the default. */
export const ENDINGS = { bold: 'sting-bold-short', warm: 'sting-warm-short', bright: 'sting-bright-short', minimal: 'sting-minimal-short', airy: 'sting-airy-short' } as const;

export type Cue = [file: string, at: number, gain: number];

const range = (n: number, f: (k: number) => Cue): Cue[] => Array.from({ length: n }, (_, k) => f(k));

/** The cues for the opening ("slam", or "slam:warm" to pick another ending). */
export function cues(kindAndSound: string): Cue[] {
  const [, sound] = kindAndSound.split(':');
  const end = ENDINGS[(sound in ENDINGS ? sound : 'bold') as keyof typeof ENDINGS];
  // a heavy knock on each word, a big drum on "school." and "place.", then a drum and chord as it lands
  return [
    ...range(5, k => [k === 2 || k === 4 ? 'cinematic-drum-big' : 'impact-heavy-firm', .12 + k * .34, k === 2 || k === 4 ? .55 : .8] as Cue),
    [end, 2.55, .8],
  ];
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
