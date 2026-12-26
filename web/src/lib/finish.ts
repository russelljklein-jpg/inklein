/**
 * Finishing a task, in the style the student picked (You > Look > Fine-tune). motion.css draws what happens inside the
 * card; this file does the parts that leave it: a drop, a paper plane, a coin or a pelican that carries the task to the
 * "done today" line, or to the Today tab when that line is off screen.
 */
import { profile } from '../data/store';
import { glideShift, reduced } from './motion';

export type DoneStyle = 'pen' | 'wash' | 'quiet' | 'file' | 'fold' | 'spark' | 'drop' | 'plane' | 'dust' | 'pelican' | 'ribbon' | 'genie' | 'coin' | 'firework';
export const DONE_STYLES: { id: DoneStyle; name: string; kind: 'Simple' | 'Fun'; blurb: string }[] = [
  { id: 'pen', name: 'Pen stroke', kind: 'Simple', blurb: 'The check is drawn and the words are crossed out.' },
  { id: 'wash', name: 'Color wash', kind: 'Simple', blurb: 'Green spreads across the card, then it lifts away.' },
  { id: 'quiet', name: 'Quiet', kind: 'Simple', blurb: 'A soft check and a quick fade.' },
  { id: 'file', name: 'File it away', kind: 'Simple', blurb: 'The card shrinks and drops into your done count.' },
  { id: 'fold', name: 'Fold flat', kind: 'Simple', blurb: 'The card presses into a thin line that slips away.' },
  { id: 'spark', name: 'Spark', kind: 'Fun', blurb: 'A small burst of dots pops off the box.' },
  { id: 'drop', name: 'Liquid drop', kind: 'Fun', blurb: 'The card pours into its check and splashes into your done count.' },
  { id: 'plane', name: 'Paper plane', kind: 'Fun', blurb: 'The card folds into a plane, does a loop and flies off.' },
  { id: 'dust', name: 'Stardust', kind: 'Fun', blurb: 'The card breaks into tiny tiles that stream away.' },
  { id: 'pelican', name: 'Pelican', kind: 'Fun', blurb: 'A pelican swoops in and scoops it up.' },
  { id: 'ribbon', name: 'Ribbon', kind: 'Fun', blurb: 'The card turns into a ribbon that curls into your done count.' },
  { id: 'genie', name: 'Genie', kind: 'Fun', blurb: 'The card bends like liquid and gets pulled through a funnel.' },
  { id: 'coin', name: 'Coin toss', kind: 'Fun', blurb: 'The card flips into a gold coin and lands in your done count.' },
  { id: 'firework', name: 'Firework', kind: 'Fun', blurb: 'The card shoots up and bursts, and the embers rain down.' },
];
export const doneStyle = (): DoneStyle => {
  const s = profile.value?.prefs?.doneStyle;
  return DONE_STYLES.some(x => x.id === s) ? s as DoneStyle : 'pen';
};

/** When the task leaves the list, in ms after the tap. The card's own part in motion.css is timed to match. */
const LEAVES: Record<DoneStyle, number> = { pen: 700, wash: 860, quiet: 500, file: 480, fold: 1010, spark: 770, drop: 880, plane: 860, dust: 940, pelican: 1010, ribbon: 800, genie: 600, coin: 900, firework: 880 };
const FLOOD = 560;   // the color has covered the card

const TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const EASE = 'cubic-bezier(.2, .8, .2, 1)';
type Pt = { x: number; y: number };
type Box = Pt & { w: number; h: number };

const an = (el: Element, frames: Keyframe[], duration: number, o: KeyframeAnimationOptions = {}) => el.animate(frames, { duration, easing: EASE, fill: 'both', ...o });
const at = (p: Pt, rest = '') => `translate(${p.x}px, ${p.y}px) ${rest}`;

/** Points along an SVG path with the direction of travel, for keyframes. */
function along(d: string, n: number, f: (p: Pt, angle: number, u: number) => Keyframe): Keyframe[] {
  const c = document.createElementNS('http://www.w3.org/2000/svg', 'path'); c.setAttribute('d', d);
  const len = c.getTotalLength(), out: Keyframe[] = [];
  let last: number | null = null;
  for (let i = 0; i <= n; i++) {
    const l = len * i / n, a = c.getPointAtLength(Math.max(0, l - 1)), b = c.getPointAtLength(Math.min(len, l + 1));
    let g = Math.atan2(b.y - a.y, b.x - a.x);
    if (last !== null) { while (g - last > Math.PI) g -= 2 * Math.PI; while (g - last < -Math.PI) g += 2 * Math.PI; }
    last = g;
    out.push(f(c.getPointAtLength(l), g, i / n));
  }
  return out;
}

/** Where a finished task goes: the "done today" check if it's on screen, or the Today tab. */
function findGoal(own?: Element | null): { el: Element; p: Pt } | null {
  const bar = document.querySelector('.tabbar')?.getBoundingClientRect();
  const floor = bar && bar.top > innerHeight / 2 ? bar.top : innerHeight;
  const place = (el: Element) => { const r = el.getBoundingClientRect(), s = glideShift(el); return { x: r.left + r.width / 2 - s.x, y: r.top + r.height / 2 - s.y, seen: r.width > 0 }; };
  const pip = own ?? document.querySelector('.page .done-pip');
  if (pip) { const p = place(pip); if (own || (p.seen && p.y > 70 && p.y < floor - 10)) return { el: pip, p }; }
  const tab = document.querySelector('.tabbar .tab small');
  if (tab) { const p = place(tab); if (p.seen) return { el: tab, p }; }
  return null;
}

/**
 * Plays the chosen ending on a card and calls `commit` when the task should leave the list. Returns a function that
 * calls it off (it does nothing once committed). `own` is a landing spot to use instead of the page's.
 */
export function finish(row: HTMLElement, style: DoneStyle, commit: () => void, own?: () => Element | null): () => void {
  const timers: number[] = [], onRow: Animation[] = [];
  let state: 'on' | 'committed' | 'off' = 'on';
  const later = (ms: number, f: () => void) => { timers.push(window.setTimeout(f, ms)); };
  const still = reduced();
  const fly = still ? undefined : FLIES[style];
  const layer = fly ? document.createElement('div') : null;
  if (layer) { layer.className = 'fly-layer'; layer.setAttribute('aria-hidden', 'true'); document.body.append(layer); }
  const goal = () => findGoal(own?.()) ?? { el: null, p: { x: innerWidth / 2, y: innerHeight + 30 } };

  // Run right around the commit, not on timers of their own: on a slow phone those can fire in the wrong order.
  let before = () => {}, after = () => {};
  const go = () => {
    if (state !== 'on') return;
    state = 'committed';
    document.removeEventListener('visibilitychange', hidden);
    before(); commit(); after();
    // The card may stay on the page as a finished row, so give it back clean once that has drawn.
    requestAnimationFrame(() => requestAnimationFrame(() => onRow.forEach(a => a.cancel())));
  };
  // Leaving the app mid-animation still counts: save it right away.
  const hidden = () => { if (document.visibilityState === 'hidden') { timers.forEach(clearTimeout); before = after = () => {}; layer?.remove(); go(); } };
  document.addEventListener('visibilitychange', hidden);
  later(still ? 300 : LEAVES[style], go);

  if (layer) {
    const box = (): Box => { const r = row.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
    const mid = (): Pt => { const r = row.querySelector('.check')!.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
    const keep = (a: Animation) => { onRow.push(a); return a; };
    const ctx: Ctx = { row, layer, later, keep, box, mid, goal, before: f => { before = f; }, after: f => { after = () => later(20, () => requestAnimationFrame(() => f(goal()))); }, color: getComputedStyle(row).getPropertyValue('--c').trim() || 'var(--good)' };
    fly!(ctx);
    later(4000, () => layer.remove());
  }
  return () => {
    if (state !== 'on') return;
    state = 'off';
    document.removeEventListener('visibilitychange', hidden);
    timers.forEach(clearTimeout); onRow.forEach(a => a.cancel()); layer?.remove();
  };
}

interface Ctx {
  row: HTMLElement; layer: HTMLElement; color: string;
  later: (ms: number, f: () => void) => void; keep: (a: Animation) => Animation;
  /** Just before the task leaves the list, while the card can still be measured. */
  before: (f: () => void) => void;
  /** Once it has left, with the landing spot where it will end up. */
  after: (f: (g: { el: Element | null; p: Pt }) => void) => void;
  box: () => Box; mid: () => Pt; goal: () => { el: Element | null; p: Pt };
}

const add = (layer: Element, html: string) => { layer.insertAdjacentHTML('beforeend', html); return layer.lastElementChild as HTMLElement; };

/** The landing: the target squashes and settles, and two rings leave it. */
function land(c: Ctx, g: { el: Element | null; p: Pt }, big = 1.4) {
  g.el?.animate([{ scale: '1 1' }, { scale: `${big} ${big * .78}`, offset: .22 }, { scale: '.9 1.1', offset: .5 }, { scale: '1.05 .97', offset: .75 }, { scale: '1 1' }], { duration: 560, easing: 'ease-out' });
  for (let i = 0; i < 2; i++) an(add(c.layer, '<i class="fly-ring"></i>'), [{ transform: at(g.p, 'scale(1)'), opacity: .7 }, { transform: at(g.p, `scale(${2.3 + i * .9})`), opacity: 0 }], 620, { delay: i * 110 });
}

/** After the list closes up, the landing spot has moved; ease everything already in the air over by the same amount. */
function follow(c: Ctx, from: { el: Element | null; p: Pt }, delay: number) {
  c.later(delay, () => requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!from.el?.isConnected) return;
    const now = c.goal();
    if (now.el !== from.el) return;
    const dx = now.p.x - from.p.x, dy = now.p.y - from.p.y;
    from.p.x = now.p.x; from.p.y = now.p.y;
    c.layer.querySelectorAll('.fly-carry').forEach(n => an(n, [{ translate: '0 0' }, { translate: `${dx}px ${dy}px` }], 420, { easing: 'cubic-bezier(.22, .9, .24, 1)' }));
  })));
}

/** The card pours back into its check. */
function gather(c: Ctx) {
  const b = c.box(), m = c.mid(), x = m.x - b.x, y = m.y - b.y;
  const inset = (r: number, squash = 0) => `inset(${y - r + squash}px ${b.w - x - r}px ${b.h - y - r + squash}px ${x - r}px round ${r}px)`;
  c.keep(an(c.row, [{ clipPath: 'inset(0px 0px 0px 0px round 6px)' }, { clipPath: inset(17, 2), offset: .72 }, { clipPath: inset(16) }], 320, { easing: 'cubic-bezier(.6, 0, .25, 1)' }));
}

/** The card pours into its check, and the drop arcs into the count. */
function drop(c: Ctx) {
  c.later(FLOOD, () => gather(c));
  let m: Pt = { x: 0, y: 0 };
  c.before(() => { m = c.mid(); });
  c.after(g => {
    const d = add(c.layer, `<div class="fly-drop">${TICK}</div>`), side = m.x + 190 > innerWidth ? -1 : 1;
    an(d.firstElementChild!, [{ opacity: 1 }, { opacity: 0 }], 140);
    an(d, along(`M${m.x} ${m.y} C${m.x + 70 * side} ${m.y - 64} ${m.x + 190 * side} ${m.y + (g.p.y - m.y) * .35} ${g.p.x} ${g.p.y}`, 28, (p, a, u) => {
      const v = Math.sin(Math.PI * Math.min(1, u * 1.05)), n = 1 - .42 * u;
      return { transform: at(p, `rotate(${a}rad) scale(${n * (1 + .5 * v)}, ${n * (1 - .26 * v)})`) };
    }), 560, { easing: 'cubic-bezier(.45, .05, .75, .75)' });
    c.later(550, () => {
      d.remove(); land(c, g, 1.45);
      for (let i = 0; i < 7; i++) {
        const t = -Math.PI * (.08 + .84 * i / 6), R = 20 + (i % 3) * 9;
        an(add(c.layer, '<i class="fly-dot"></i>'), [0, .25, .5, .75, 1].map(u => ({ transform: at({ x: g.p.x + Math.cos(t) * R * u * 1.5, y: g.p.y + Math.sin(t) * R * u * 2.1 + 46 * u * u }, `scale(${1 - .75 * u})`), opacity: u === 1 ? 0 : 1 })), 520, { easing: 'linear' });
      }
    });
  });
}

/** The card folds into a paper plane, loops once and flies into the count. */
function plane(c: Ctx) {
  c.later(FLOOD, () => {
    const b = c.box(), m = b.h / 2, cx = Math.min(b.w * .36, 260);
    const poly = (v: number[][]) => `polygon(${v.map(p => `${p[0]}px ${p[1]}px`).join(', ')})`;
    const d = add(c.layer, `<div class="fly-plane" style="width:${b.w}px;height:${b.h}px;transform-origin:${cx}px ${m}px;transform:${at(b)}"><i></i><i></i><i></i></div>`);
    const ease = 'cubic-bezier(.55, 0, .2, 1)';
    const fold = (i: number, v: number[][][]) => an(d.children[i], v.map((x, k) => ({ clipPath: poly(x), offset: [0, .42, 1][k], easing: ease })), 540, { easing: 'linear' });
    const nose = [cx + 27, m], notch = [cx - 15, m];
    fold(0, [[[0, 0], [b.w, 0], [b.w, m], [0, m]], [[0, 0], [b.w - m * 1.6, 0], [b.w, m], [0, m]], [[cx - 25, m - 17], [cx - 25, m - 17], nose, notch]]);
    fold(1, [[[0, m], [b.w, m], [b.w, b.h], [0, b.h]], [[0, m], [b.w, m], [b.w - m * 1.6, b.h], [0, b.h]], [notch, nose, [cx - 21, m + 13], [cx - 21, m + 13]]]);
    fold(2, [[[0, m], [b.w, m], [b.w, m], [0, m]], [[0, m], [b.w, m], [b.w, m], [0, m]], [notch, nose, [cx - 9, m + 8], [cx - 13, m + 4]]]);
    c.keep(an(c.row, [{ opacity: 0 }, { opacity: 0 }], 1));
    c.later(540, () => {
      const g = c.goal(), x = b.x + cx, y = b.y + m, R = 26, T = 1000, ease2 = 'cubic-bezier(.35, .1, .6, .9)';
      const path = `M${x} ${y} C${x + 40} ${y + 4} ${x + 72 + R} ${y + 2} ${x + 72 + R} ${y - R} C${x + 72 + R} ${y - 2.3 * R} ${x + 72 - R} ${y - 2.3 * R} ${x + 72 - R} ${y - R} C${x + 72 - R} ${y + 6} ${x + 110} ${y + 4} ${x + 140} ${y + 26} C${x + 190} ${y + 64} ${g.p.x + 130} ${g.p.y - 40} ${g.p.x} ${g.p.y}`;
      const id = 'fly' + Math.random().toString(36).slice(2);
      const t = add(c.layer, `<svg class="fly-trail"><mask id="${id}" maskUnits="userSpaceOnUse" x="-200" y="-200" width="6000" height="6000"><path d="${path}" stroke="#fff" stroke-width="8" pathLength="1" stroke-dasharray="1 1"/></mask><path d="${path}" mask="url(#${id})" stroke="var(--good)" stroke-width="2" stroke-dasharray="1 7" stroke-linecap="round"/></svg>`);
      an(t.querySelector('mask path')!, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], T, { easing: ease2 });
      an(t, [{ opacity: .75 }, { opacity: 0 }], 420, { delay: T - 120 });
      an(d, along(path, 48, (p, a, u) => ({ transform: at({ x: p.x - cx, y: p.y - m }, `rotate(${a}rad) scale(${u < .75 ? 1 : 1 - (u - .75) * 2.6})`) })), T, { easing: ease2 });
      c.later(T, () => { d.remove(); land(c, g, 1.35); });
    });
  });
}

/** The card breaks into tiles from its far edge, and they stream into the count. */
function dust(c: Ctx) {
  c.later(FLOOD, () => {
    const b = c.box(), g = c.goal(), cols = Math.max(12, Math.min(34, Math.round(b.w / 18))), lines = Math.max(3, Math.min(5, Math.round(b.h / 18)));
    const w = b.w / cols, h = b.h / lines, SWEEP = 380, frag = add(c.layer, '<div class="fly-carry"></div>');
    let last = 0;
    for (let i = 0; i < cols; i++) for (let j = 0; j < lines; j++) {
      const x = b.x + (i + .5) * w, y = b.y + (j + .5) * h, k = Math.random(), delay = (cols - 1 - i) / cols * SWEEP + k * 50, dur = 520 + k * 180;
      last = Math.max(last, delay + dur);
      const o = document.createElement('i');
      o.style.cssText = `position:absolute;left:${-w / 2}px;top:${-h / 2}px;width:${w + .5}px;height:${h + .5}px;opacity:0;background:color-mix(in oklab, var(--flood) ${62 + Math.random() * 38}%, ${Math.random() < .18 ? c.color : '#d9ffe6'})`;
      frag.append(o);
      const x1 = x + 20 + k * 60, y1 = y - 30 - Math.random() * 50, x2 = g.p.x + 60 + k * 120, y2 = g.p.y - 10 - Math.random() * 50, f: Keyframe[] = [];
      for (let n = 0; n <= 12; n++) {
        const u = n / 12, v = 1 - u, q = [v * v * v, 3 * v * v * u, 3 * v * u * u, u * u * u], s = u < .3 ? 1 - u * 2.2 : .34 - (u - .3) * .3;
        f.push({ opacity: 1, borderRadius: u < .15 ? '0%' : '40%', transform: n ? at({ x: q[0] * x + q[1] * x1 + q[2] * x2 + q[3] * g.p.x, y: q[0] * y + q[1] * y1 + q[2] * y2 + q[3] * g.p.y }, `rotate(${u * (k * 5 - 1)}rad) scale(${s}, ${s * w / h})`) : at({ x, y }) });
      }
      const a = an(o, f, dur, { delay, easing: 'cubic-bezier(.4, 0, .7, .8)', fill: 'forwards' });
      a.onfinish = () => o.remove();
    }
    c.keep(an(c.row, [{ clipPath: 'inset(0 0 0 0)' }, { clipPath: 'inset(0 100% 0 0)' }], SWEEP, { easing: 'linear' }));
    follow(c, g, SWEEP);
    c.later(last, () => { frag.remove(); land(c, g, 1.55); });
  });
}

const BIRD = `<svg class="fly-bird" viewBox="0 0 150 110">
<g class="wf"><path d="M74 60C78 36 96 18 128 10C122 32 112 50 100 62Z" fill="var(--bird-2)"/></g>
<path d="M66 56C78 44 104 46 146 58L132 62L142 67C118 76 82 80 68 68Z" fill="var(--bird)"/>
<path d="M76 66C62 70 54 60 57 46" fill="none" stroke="var(--bird)" stroke-width="17" stroke-linecap="round"/>
<path d="M76 66C62 70 54 60 57 46" fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round"/>
<path d="M66 60C78 50 100 52 118 58C104 72 82 76 70 69Z" fill="var(--bird)"/>
<g class="jaw"><path class="pouch" d="M53 43L3 53C12 60 26 72 42 66C52 62 56 52 53 43Z" fill="#e58a2e"/><path d="M52 43L2 52.5L3 55L52 48Z" fill="#c96f17"/></g>
<path d="M52 36L3 49C0 50 1 54 4 53L52 46Z" fill="#f6b04a"/>
<circle cx="56" cy="40" r="11.5" fill="var(--bird)"/><circle cx="56" cy="40" r="9" fill="#fff"/><path d="M60 31C67 29 71 33 72 38C67 36 64 36 61 37Z" fill="var(--bird)"/><circle cx="52.5" cy="38.5" r="2" fill="#1a1010"/>
<g class="wn"><path d="M72 60C74 32 92 8 132 -4C130 10 126 20 121 28L127 27C122 38 116 45 110 50L115 51C110 58 104 63 98 65Z" fill="var(--bird)"/><path d="M76 59C80 40 92 24 112 14C106 32 100 48 94 61Z" fill="#fff" opacity=".92"/></g></svg>`;

/** A pelican swoops in, eats the card from its far edge, and drops a check into the count on its way out. */
function pelican(c: Ctx) {
  const IN = 430, EAT = 500, CARRY = 560, OUT = 680;
  c.later(LEAVES.pelican - IN - EAT, () => {
    const b = c.box(), g = c.goal(), carry = add(c.layer, '<div class="fly-carry"></div>'), d = add(carry, BIRD), my = b.y + b.h / 2, q = (s: string) => d.querySelector(s)!;
    const x0 = b.x + b.w + 30, y0 = b.y - 120, x1 = b.x + b.w - 22, y1 = my - 56, x2 = b.x - 6, y2 = my - 58;
    const flap = (depth: number, n: number, ms: number) => ['.wn', '.wf'].forEach(s => an(q(s), Array.from({ length: n * 2 + 1 }, (_, i) => ({ transform: i % 2 ? `scaleY(${depth}) rotate(8deg)` : 'none', easing: 'ease-in-out' })), ms, { easing: 'linear' }));
    an(q('.pouch'), [{ transform: 'scaleY(.35)' }, { transform: 'scaleY(.35)' }], 1);
    an(q('.jaw'), [{ transform: 'none' }, { transform: 'none', offset: .45 }, { transform: 'rotate(-30deg)' }], IN);
    flap(-.55, 2, IN);
    an(d, along(`M${x0} ${y0} C${x0 - 10} ${y0 + 50} ${x1 + 50} ${y1} ${x1} ${y1}`, 16, (p, _a, u) => ({ transform: at(p, `rotate(${-26 * (1 - u)}deg)`) })), IN, { easing: 'cubic-bezier(.3, .2, .6, 1)' });
    c.later(IN, () => {
      flap(.55, 1, EAT);
      an(q('.pouch'), [{ transform: 'scaleY(.4)' }, { transform: 'scaleY(1.25)' }], EAT);
      c.keep(an(c.row, [{ clipPath: 'inset(0 0 0 0)' }, { clipPath: 'inset(0 100% 0 0)' }], EAT, { easing: 'linear' }));
      an(d, [{ transform: at({ x: x1, y: y1 }) }, { transform: at({ x: (x1 + x2) / 2, y: y1 + 4 }) }, { transform: at({ x: x2, y: y2 }) }], EAT, { easing: 'linear' });
    });
    follow(c, g, IN + EAT + 80);
    c.later(IN + EAT, () => {
      const gx = g.p.x, gy = g.p.y, x3 = gx - 8, y3 = Math.max(8, gy - 96);
      an(q('.jaw'), [{ transform: 'rotate(-30deg)' }, { transform: 'none' }], 160);
      an(q('.pouch'), [{ transform: 'scaleY(1.25)' }, { transform: 'scale(1.02, 1.5)', offset: .4 }, { transform: 'scaleY(1.2)' }], CARRY);
      flap(-.6, 2, CARRY);
      an(d, along(`M${x2} ${y2} C${x2 + 26} ${y2 - 34} ${x3 + 70} ${y2 + 10} ${x3} ${y3}`, 18, (p, _a, u) => ({ transform: at(p, `rotate(${-14 * u}deg)`) })), CARRY, { easing: 'ease-in-out' });
      c.later(CARRY, () => {
        an(q('.jaw'), [{ transform: 'none' }, { transform: 'rotate(-26deg)', offset: .35 }, { transform: 'none' }], 420);
        an(q('.pouch'), [{ transform: 'scaleY(1.2)' }, { transform: 'scaleY(.35)' }], 260);
        flap(-.6, 3, OUT);
        const s = add(c.layer, `<div class="fly-drop">${TICK}</div>`);
        an(s, [{ transform: at({ x: g.p.x + 8, y: g.p.y + (y3 + 56 - gy) }, 'scale(.35)') }, { transform: at(g.p, 'scale(.62)') }], 230, { easing: 'cubic-bezier(.5, 0, .9, .6)' });
        c.later(225, () => { s.remove(); land(c, g, 1.5); });
        an(d, [{ transform: at({ x: x3, y: y3 }, 'rotate(-14deg)'), opacity: 1 }, { transform: at({ x: x3, y: y3 - 6 }, 'rotate(-6deg)'), opacity: 1, offset: .35 }, { transform: at({ x: x3 - 70, y: y3 - 110 }, 'rotate(14deg)'), opacity: 0 }], OUT, { easing: 'ease-in' });
        c.later(OUT, () => carry.remove());
      });
    });
  });
}

/** A still copy of the card for the overlay, so the real one can leave the list. */
function ghost(c: Ctx, b: Box): HTMLElement {
  const g = c.row.cloneNode(true) as HTMLElement;
  g.removeAttribute('data-id'); g.classList.add('fly-ghost');
  g.style.width = b.w + 'px'; g.style.height = b.h + 'px'; g.style.gridTemplateColumns = getComputedStyle(c.row).gridTemplateColumns;
  return g;
}
const hide = (c: Ctx) => c.keep(an(c.row, [{ opacity: 0 }, { opacity: 0 }], 1));
/** Fades the card's words and buttons, leaving its color. */
const blank = (c: Ctx) => [...c.row.children].forEach(e => c.keep(an(e, [{ opacity: 1 }, { opacity: 0 }], 140)));

/** The card shrinks along a curve and drops into the count. */
function file(c: Ctx) {
  let b: Box, d: HTMLElement;
  c.later(280, () => c.keep(an(c.row, [{ scale: 1 }, { scale: .97 }], 160)));
  c.before(() => { b = c.box(); const w = c.row.offsetWidth, h = c.row.offsetHeight; b = { x: b.x - (w - b.w) / 2, y: b.y - (h - b.h) / 2, w, h }; d = ghost(c, b); d.style.transform = at(b, 'scale(.97)'); c.layer.append(d); hide(c); });
  c.after(g => {
    const x = g.p.x - b.w / 2, y = g.p.y - b.h / 2;
    an(d, [{ transform: at(b, 'scale(.97)'), opacity: 1, easing: 'cubic-bezier(.5, 0, .6, .6)' }, { transform: at({ x: b.x + (x - b.x) * .45, y: b.y + (y - b.y) * .25 }, 'scale(.55)'), opacity: 1, offset: .5, easing: 'cubic-bezier(.4, .4, .5, 1)' }, { transform: at({ x, y }, 'scale(.04)'), opacity: .3 }], 480, { easing: 'linear' });
    c.later(470, () => { d.remove(); land(c, g, 1.35); });
  });
}

/** Dots in the class color pop off the box. */
function spark(c: Ctx) {
  c.later(90, () => {
    const m = c.mid();
    for (let i = 0; i < 12; i++) {
      const t = i * Math.PI / 6 + .26, R = i % 2 ? 30 : 42, o = add(c.layer, '<i class="fly-dot"></i>'), p = (d: number) => ({ x: m.x + Math.cos(t) * d, y: m.y + Math.sin(t) * d });
      if (i % 2) o.style.background = c.color;
      an(o, [{ opacity: 1, transform: at(p(10)) }, { opacity: 1, offset: .5 }, { opacity: 0, transform: at(p(R), 'scale(.3)') }], 520);
    }
  });
}

/** The card presses into a line, and the line slides off as a ribbon that curls into the count. */
function ribbon(c: Ctx) {
  let b: Box, t: HTMLElement;
  c.later(FLOOD, () => { b = c.box(); blank(c); c.keep(an(c.row, [{ scale: '1 1' }, { scale: `1 ${6 / b.h}` }], 230, { easing: 'cubic-bezier(.6, 0, .2, 1)' })); });
  c.before(() => {
    const y = b.y + b.h / 2, line = `M${b.x + 3} ${y} H${b.x + b.w - 3}`;
    t = add(c.layer, `<svg class="fly-trail" stroke-linecap="round"><path d="${line}" stroke="var(--flood)" stroke-width="6"/><path d="${line}" stroke-width="2"/></svg>`);
    (t.lastElementChild as SVGElement).style.stroke = 'none';
    hide(c);
  });
  c.after(g => {
    const x = b.x + 3, y = b.y + b.h / 2, W = b.w - 6, R = x + W, { x: gx, y: gy } = g.p;
    const d = `M${x} ${y} H${R - 26} C${R + 22} ${y} ${R + 22} ${y + 74} ${R - 40} ${y + 74} C${x + W * .5} ${y + 74} ${x + W * .52} ${y + 20} ${x + W * .4} ${y + 26} C${x + W * .24} ${y + 34} ${x + W * .36} ${y + 120} ${x + W * .5} ${y + 112} C${x + W * .66} ${y + 100} ${x + W * .4} ${gy + 6} ${gx} ${gy}`;
    const [wide, thin] = [...t.children] as SVGPathElement[];
    [wide, thin].forEach(p => p.setAttribute('d', d));
    thin.style.stroke = c.color;
    const L = wide.getTotalLength(), T = 900;
    const go = (p: Element, len: number, lag: number) => an(p, [{ strokeDasharray: `${len} ${L * 2}`, strokeDashoffset: -lag }, { strokeDasharray: `${len * .6} ${L * 2}`, strokeDashoffset: -L - 8 }], T, { easing: 'cubic-bezier(.5, .05, .55, .95)' });
    go(wide, W, 0); go(thin, W * .5, W * .25);
    c.later(T - 60, () => land(c, g));
    c.later(T, () => t.remove());
  });
}

/** The card is cut into thin strips that are pulled down a funnel into the count. */
function genie(c: Ctx) {
  const T = 700;
  let b: Box, N = 44, whole: HTMLElement, wrap: HTMLElement;
  const strips: HTMLElement[] = [];
  c.before(() => {
    wrap = add(c.layer, '<div class="fly-funnel"></div>'); b = c.box(); N = Math.round(Math.max(36, Math.min(64, b.h / 1.5)));
    const h = b.h / N, copy = ghost(c, b);
    for (let i = 0; i < N; i++) {
      const e = add(wrap, `<div class="fly-strip" style="visibility:hidden;width:${b.w}px;height:${h + 1.5}px;transform:${at({ x: b.x, y: b.y + i * h })}"></div>`), g = i ? copy.cloneNode(true) as HTMLElement : copy;
      g.style.transform = `translateY(${-i * h}px)`; e.append(g); strips.push(e);
    }
    whole = copy.cloneNode(true) as HTMLElement; whole.style.transform = at(b); c.layer.append(whole);
    hide(c);
  });
  c.after(g => {
    // Measured from the card's far edge toward the count, so it also works when the count is above.
    const down = g.p.y > b.y + b.h / 2, h = b.h / N, D = Math.max(40, down ? g.p.y - b.y : b.y + b.h - g.p.y);
    const sm = (u: number) => { const v = Math.max(0, Math.min(1, u)); return v * v * (3 - 2 * v); };
    const Y = (v: number, t: number) => { const f = sm(t / .5), l = Math.max(0, (t - .18) / .82) ** 2.1, p = v / b.h; return Math.min(Math.max(D, v), v + l * D * 1.02 + f * (1 - l) * p * p * 46); };
    const X = (v: number, t: number) => { const u = sm(v / D) * sm(t / .5); return [b.x + (g.p.x - 5 - b.x) * u, b.x + b.w + (g.p.x + 5 - b.x - b.w) * u]; };
    whole.remove();
    strips.forEach((e, i) => {
      e.style.visibility = '';
      const from = down ? i * h : b.h - (i + 1) * h, k: Keyframe[] = [];
      for (let n = 0; n <= 26; n++) {
        const t = n / 26, v = Y(from, t), v2 = Y(from + h, t), [l1, r1] = X(v, t), [l2, r2] = X(v2, t), l = Math.min(l1, l2), r = Math.max(r1, r2);
        k.push({ transform: `${at({ x: l, y: down ? b.y + v : b.y + b.h - v2 })} scale(${(r - l) / b.w}, ${Math.max(0, (v2 - v) / h)})` });
      }
      an(e, k, T, { easing: 'linear' });
    });
    // The strips' ends are little steps, so cut them all along the funnel's true edge.
    an(wrap, Array.from({ length: 27 }, (_, n) => {
      const t = n / 26, top = Y(0, t), end = Y(b.h, t), side = (k: 0 | 1) => Array.from({ length: 21 }, (_, i) => { const v = top + (end - top) * i / 20; return `${X(v, t)[k]}px ${down ? b.y + v : b.y + b.h - v}px`; });
      return { clipPath: `polygon(${[...side(0), ...side(1).reverse()].join(', ')})` };
    }), T, { easing: 'linear' });
    c.later(T - 30, () => land(c, g, 1.5));
    c.later(T, () => wrap.remove());
  });
}

/** The card flips into a gold coin that spins through the air into the count. */
function coin(c: Ctx) {
  let x = 0, y = 0;
  c.later(FLOOD, () => {
    const b = c.box(), ox = Math.min(b.w * .4, 260), sx = 46 / b.w, sy = 46 / b.h, turn = 'perspective(500px)';
    x = b.x + ox; y = b.y + b.h / 2;
    c.keep(an(c.row, [{ transformOrigin: `${ox}px 50%` }, { transformOrigin: `${ox}px 50%` }], 1));
    c.keep(c.row.animate([{ background: 'var(--flood)' }, { background: '#e3a92b' }], { duration: 240, fill: 'both', pseudoElement: '::after' }));
    blank(c);
    c.keep(an(c.row, [{ transform: `${turn} rotateX(0deg) scale(1, 1)` }, { transform: `${turn} rotateX(180deg) scale(${(1 + sx) / 2.4}, .8)`, offset: .6 }, { transform: `${turn} rotateX(270deg) scale(${sx}, ${sy})` }], LEAVES.coin - FLOOD, { easing: 'cubic-bezier(.4, 0, .6, 1)' }));
  });
  c.after(g => {
    const d = add(c.layer, `<div class="fly-coin">${TICK}</div>`), up = Math.max(64, y - g.p.y + 40), D = g.p.y - y, B = -2 * (up + Math.sqrt(up * up + up * D)), T = 860;
    an(d, Array.from({ length: 49 }, (_, i) => {
      const t = i / 48;
      return { transform: at({ x: x + (g.p.x - x) * t, y: y + B * t + (D - B) * t * t }, `scale(${t < .6 ? 1.05 : 1.05 - (t - .6) * 1.45}) rotateZ(${-24 * t}deg) scaleY(${Math.cos(Math.PI * (.5 + t * 6.5)).toFixed(3)})`), filter: `brightness(${(1 + .22 * Math.sin(t * Math.PI * 13)).toFixed(2)})` };
    }), T, { easing: 'linear' });
    c.later(T, () => {
      d.remove(); land(c, g, 1.5);
      for (let i = 0; i < 6; i++) {
        const t = -Math.PI * (.05 + .9 * i / 5), m = (R: number, s: number) => at({ x: g.p.x + Math.cos(t) * R, y: g.p.y + Math.sin(t) * R }, `rotate(${t + Math.PI / 2}rad) scaleY(${s})`);
        an(add(c.layer, '<i class="fly-glint"></i>'), [{ transform: m(13, .3), opacity: 1 }, { transform: m(24, 1), opacity: 1, offset: .4 }, { transform: m(33, .1), opacity: 0 }], 420);
      }
    });
  });
}

/** The card shrinks to a spark, shoots up and bursts, and the embers rain into the count. */
function firework(c: Ctx) {
  let b: Box, m: Pt;
  c.later(FLOOD, () => { b = c.box(); gather(c); });
  c.before(() => { m = c.mid(); });
  c.after(g => {
    const bx = b.x + b.w * .56, by = Math.max(110, b.y + 26), path = `M${m.x} ${m.y} C${m.x + 20} ${m.y + 70} ${bx - 20} ${by + 110} ${bx} ${by}`;
    const d = add(c.layer, '<div class="fly-drop"></div>'), t = add(c.layer, `<svg class="fly-trail"><path d="${path}" pathLength="1" stroke="#e3a92b" stroke-width="2.5" stroke-linecap="round"/></svg>`);
    an(t.firstElementChild!, [{ strokeDasharray: '0 2', strokeDashoffset: 0 }, { strokeDasharray: '.35 2', strokeDashoffset: -.3, offset: .5 }, { strokeDasharray: '0 2', strokeDashoffset: -1 }], 430, { easing: 'ease-in' });
    an(d, along(path, 20, (p, a, u) => ({ transform: at(p, `rotate(${a}rad) scale(${.75 - .5 * u}, ${.6 - .45 * u})`) })), 400, { easing: 'ease-in' });
    c.later(400, () => {
      d.remove();
      an(add(c.layer, '<i class="fly-flash"></i>'), [{ transform: at({ x: bx, y: by }, 'scale(.4)'), opacity: 1 }, { transform: at({ x: bx, y: by }, 'scale(4.6)'), opacity: 0 }], 300);
      let last = 0;
      for (let i = 0; i < 75; i++) {
        const z = i / 75 * 2 * Math.PI + Math.random() * .12, R = (i % 3 ? 76 : 38) + Math.random() * 16, ex = bx + Math.cos(z) * R, ey = by + Math.sin(z) * R * .82;
        const o = add(c.layer, '<i class="fly-dot"></i>'), dur = 900 + Math.random() * 260; last = Math.max(last, dur);
        o.style.background = ['var(--flood)', c.color, '#e3a92b'][i % 3];
        const k = Array.from({ length: 25 }, (_, n) => {
          const u = n / 24;
          if (u < .42) { const e = 1 - (1 - u / .42) ** 3; return { transform: at({ x: bx + (ex - bx) * e, y: by + (ey - by) * e }, 'scale(1.25)') }; }
          const v = (u - .42) / .58, e = v * v * (1.6 - .6 * v);
          return { transform: at({ x: ex + (g.p.x - ex) * e, y: ey + 14 * Math.sin(Math.PI * v) + (g.p.y - ey) * v ** 1.5 }, `scale(${1.25 - .75 * v})`) };
        });
        an(o, k, dur, { easing: 'linear' }).onfinish = () => o.remove();
      }
      c.later(last - 60, () => land(c, g, 1.55));
    });
  });
}

/** The styles with a part that leaves the card. The rest are all in motion.css. */
const FLIES: Partial<Record<DoneStyle, (c: Ctx) => void>> = { file, spark, drop, plane, dust, pelican, ribbon, genie, coin, firework };
