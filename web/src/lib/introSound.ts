/**
 * Sounds for the home page openings (views/intros.tsx), made on the spot with Web Audio, so there's nothing to download.
 * Browsers only let a page make sound after the visitor has tapped or clicked something on the site (or, in Chrome,
 * once they visit it often), so on a first visit this usually stays silent; it never waits and plays late.
 * `schedule` also works on an OfflineAudioContext, which is how the preview videos get their sound.
 */
type Ctx = BaseAudioContext;

function out(ctx: Ctx, dest: AudioNode) {
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
  const master = ctx.createGain(); master.gain.value = .55;
  master.connect(comp).connect(dest);
  return master;
}
let noiseBuf: AudioBuffer | null = null;
function noise(ctx: Ctx) {
  if (noiseBuf && noiseBuf.sampleRate === ctx.sampleRate) return noiseBuf;
  const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return (noiseBuf = b);
}
/** Air rushing past: filtered noise that swells and sweeps up. */
function whoosh(ctx: Ctx, o: AudioNode, t: number, dur: number, from = 300, to = 2600, vol = .35) {
  const s = ctx.createBufferSource(); s.buffer = noise(ctx); s.loop = true;
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.1;
  f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + dur * .8); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(o); s.start(t); s.stop(t + dur + .05);
}
/** Paper rustle: short bursts of bright noise. */
function rustle(ctx: Ctx, o: AudioNode, t: number, vol = .12) {
  const s = ctx.createBufferSource(); s.buffer = noise(ctx);
  const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 2500;
  const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + .07);
  s.connect(f).connect(g).connect(o); s.start(t, Math.random()); s.stop(t + .08);
}
/** A soft, deep thump with a click on top: things snapping into place. */
function snap(ctx: Ctx, o: AudioNode, t: number, vol = .9) {
  const osc = ctx.createOscillator(); osc.type = 'sine';
  osc.frequency.setValueAtTime(170, t); osc.frequency.exponentialRampToValueAtTime(48, t + .18);
  const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + .32);
  osc.connect(g).connect(o); osc.start(t); osc.stop(t + .35);
  rustle(ctx, o, t, .25);
}
/** A clean, bright chime: a few sine partials that ring out. */
function chime(ctx: Ctx, o: AudioNode, t: number, base = 880, vol = .22, len = 1.6) {
  [[1, 1], [2.01, .45], [3.02, .22], [4.2, .1]].forEach(([m, v]) => {
    const osc = ctx.createOscillator(); osc.type = 'sine'; osc.frequency.value = base * m;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol * v, t + .008); g.gain.exponentialRampToValueAtTime(0.0001, t + len / m ** .5);
    osc.connect(g).connect(o); osc.start(t); osc.stop(t + len + .05);
  });
}
/** A warm, full chord that swells a touch and is held, then fades (E flat major, spread over two octaves).
    Each note is two slightly detuned saw/triangle voices through a soft low-pass, so it sounds round, not buzzy. */
function chord(ctx: Ctx, o: AudioNode, t: number, len = 2.6) {
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = .4;
  lp.frequency.setValueAtTime(900, t); lp.frequency.linearRampToValueAtTime(2200, t + .25); lp.frequency.exponentialRampToValueAtTime(700, t + len);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(.2, t + .03); g.gain.linearRampToValueAtTime(.16, t + .5);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  lp.connect(g).connect(o);
  [155.56, 233.08, 311.13, 392, 466.16, 622.25].forEach((f, i) => [-4, 4].forEach(cents => {
    const osc = ctx.createOscillator(); osc.type = i < 2 ? 'sawtooth' : 'triangle';
    osc.frequency.value = f; osc.detune.value = cents;
    const v = ctx.createGain(); v.gain.value = i < 2 ? .22 : .5;
    osc.connect(v).connect(lp); osc.start(t); osc.stop(t + len + .05);
  }));
}
/** A school bell: a struck metal tone with uneven overtones and a long ring. */
function bell(ctx: Ctx, o: AudioNode, t: number) {
  [[1, .5], [2.76, .3], [5.4, .16], [8.93, .08], [.5, .25]].forEach(([m, v]) => {
    const osc = ctx.createOscillator(); osc.type = 'sine'; osc.frequency.value = 440 * m;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + .004); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4 / Math.sqrt(m));
    osc.connect(g).connect(o); osc.start(t); osc.stop(t + 2.6);
  });
  snap(ctx, o, t, .6);
}
/** A drop landing: a quick rising "plip" with a little splash. */
function drip(ctx: Ctx, o: AudioNode, t: number) {
  const osc = ctx.createOscillator(); osc.type = 'sine';
  osc.frequency.setValueAtTime(380, t); osc.frequency.exponentialRampToValueAtTime(1500, t + .06);
  const g = ctx.createGain(); g.gain.setValueAtTime(.55, t); g.gain.exponentialRampToValueAtTime(0.0001, t + .14);
  osc.connect(g).connect(o); osc.start(t); osc.stop(t + .16);
  snap(ctx, o, t, .45);
}
/** A pen scratching across paper. */
function scratch(ctx: Ctx, o: AudioNode, t: number) {
  const s = ctx.createBufferSource(); s.buffer = noise(ctx);
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 3200 + Math.random() * 1500; f.Q.value = 3;
  const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(.09, t + .015); g.gain.exponentialRampToValueAtTime(0.0001, t + .05);
  s.connect(f).connect(g).connect(o); s.start(t, Math.random()); s.stop(t + .06);
}
/** A clock tick. */
function tick(ctx: Ctx, o: AudioNode, t: number) {
  const osc = ctx.createOscillator(); osc.type = 'square'; osc.frequency.value = 2200;
  const g = ctx.createGain(); g.gain.setValueAtTime(.12, t); g.gain.exponentialRampToValueAtTime(0.0001, t + .03);
  osc.connect(g).connect(o); osc.start(t); osc.stop(t + .04);
}

export function schedule(kind: string, ctx: Ctx, dest: AudioNode, t0: number) {
  const o = out(ctx, dest);
  if (kind === 'paper') {
    for (let k = 0; k < 22; k++) rustle(ctx, o, t0 + .15 + k * .07 + Math.random() * .04, .05 + k * .004);
    snap(ctx, o, t0 + 1.68, .5);
    chord(ctx, o, t0 + 1.7);
  } else if (kind === 'bell') {
    for (let k = 0; k < 8; k++) tick(ctx, o, t0 + .1 + k * .175);
    bell(ctx, o, t0 + 1.43);
    whoosh(ctx, o, t0 + 1.95, .8, 500, 3000, .25);
  } else if (kind === 'locker') {
    tick(ctx, o, t0 + .35); tick(ctx, o, t0 + .42);
    snap(ctx, o, t0 + .62, .45);
    for (let k = 0; k < 6; k++) rustle(ctx, o, t0 + 1.0 + k * .08, .04);
    chord(ctx, o, t0 + 1.35);
  } else if (kind === 'fly') {
    whoosh(ctx, o, t0, 2, 150, 2400, .32);
    for (let k = 0; k < 12; k++) whoosh(ctx, o, t0 + .5 + 1.25 * Math.sqrt(k / 12), .22, 900, 3800, .11);
    snap(ctx, o, t0 + 1.45, .6);
    chime(ctx, o, t0 + 1.47, 740, .26, 1.8);
  } else if (kind === 'ink') {
    whoosh(ctx, o, t0, .6, 1800, 500, .12);
    drip(ctx, o, t0 + .58);
    for (let k = 0; k < 14; k++) scratch(ctx, o, t0 + .75 + k * .055);
    whoosh(ctx, o, t0 + 1.5, .9, 200, 1400, .3);
    chime(ctx, o, t0 + 1.95, 698, .26, 1.8);
  } else {
    chime(ctx, o, t0 + .15, 659, .32, 1.4);
    whoosh(ctx, o, t0 + 1.15, .9, 400, 2800, .25);
  }
}

/** Plays the opening's sound now if the browser allows it, and otherwise stays silent. */
export function playIntroSound(kind: string) {
  try {
    const AC = window.AudioContext || (window as any).webkitAudioContext; if (!AC) return;
    const ctx: AudioContext = new AC();
    const go = () => { if (ctx.state === 'running') { schedule(kind, ctx, ctx.destination, ctx.currentTime + .02); setTimeout(() => ctx.close(), 5000); } else ctx.close(); };
    if (ctx.state === 'running') go(); else Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 120))]).then(go, () => ctx.close());
  } catch { /* no sound is fine */ }
}
