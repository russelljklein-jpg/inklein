/**
 * Finishing a task, in the style the student picked (You > Look > Fine-tune). motion.css draws what happens inside the
 * card; this file does the parts that leave it: a drop, a paper plane, tiles or a pelican that carries the task to the
 * "done today" line, or to the Today tab when that line is off screen.
 */
import { profile } from '../data/store';
import { glideShift, reduced } from './motion';

export type DoneStyle = 'pen' | 'wash' | 'quiet' | 'drop' | 'plane' | 'dust' | 'pelican';
export const DONE_STYLES: { id: DoneStyle; name: string; kind: 'Simple' | 'Fun'; blurb: string }[] = [
  { id: 'pen', name: 'Pen stroke', kind: 'Simple', blurb: 'The check is drawn and the words are crossed out.' },
  { id: 'wash', name: 'Color wash', kind: 'Simple', blurb: 'Green spreads across the card, then it lifts away.' },
  { id: 'quiet', name: 'Quiet', kind: 'Simple', blurb: 'A soft check and a quick fade.' },
  { id: 'drop', name: 'Liquid drop', kind: 'Fun', blurb: 'The card pours into its check and splashes into your done count.' },
  { id: 'plane', name: 'Paper plane', kind: 'Fun', blurb: 'The card folds into a plane, does a loop and flies off.' },
  { id: 'dust', name: 'Stardust', kind: 'Fun', blurb: 'The card breaks into tiny tiles that stream away.' },
  { id: 'pelican', name: 'Pelican', kind: 'Fun', blurb: 'A pelican swoops in and scoops it up.' },
];
export const doneStyle = (): DoneStyle => {
  const s = profile.value?.prefs?.doneStyle;
  return DONE_STYLES.some(x => x.id === s) ? s as DoneStyle : 'pen';
};

/** When the task leaves the list, in ms after the tap. The card's own part in motion.css is timed to match. */
const LEAVES: Record<DoneStyle, number> = { pen: 700, wash: 860, quiet: 500, drop: 880, plane: 860, dust: 940, pelican: 1010 };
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
  const flies = !still && (style === 'drop' || style === 'plane' || style === 'dust' || style === 'pelican');
  const layer = flies ? document.createElement('div') : null;
  if (layer) { layer.className = 'fly-layer'; layer.setAttribute('aria-hidden', 'true'); document.body.append(layer); }
  const goal = () => findGoal(own?.()) ?? { el: null, p: { x: innerWidth / 2, y: innerHeight + 30 } };

  const go = () => {
    if (state !== 'on') return;
    state = 'committed';
    document.removeEventListener('visibilitychange', hidden);
    commit();
    // The card may stay on the page as a finished row, so give it back clean once that has drawn.
    requestAnimationFrame(() => requestAnimationFrame(() => onRow.forEach(a => a.cancel())));
  };
  // Leaving the app mid-animation still counts: save it right away.
  const hidden = () => { if (document.visibilityState === 'hidden') go(); };
  document.addEventListener('visibilitychange', hidden);
  later(still ? 300 : LEAVES[style], go);

  if (layer) {
    const box = (): Box => { const r = row.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
    const mid = (): Pt => { const r = row.querySelector('.check')!.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
    const keep = (a: Animation) => { onRow.push(a); return a; };
    const ctx: Ctx = { row, layer, later, keep, box, mid, goal, color: getComputedStyle(row).getPropertyValue('--c').trim() || 'var(--good)' };
    ({ drop, plane, dust, pelican } as Record<string, (c: Ctx) => void>)[style](ctx);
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

/** The card pours back into its check, and the drop arcs into the count. */
function drop(c: Ctx) {
  c.later(FLOOD, () => {
    const b = c.box(), m = c.mid(), x = m.x - b.x, y = m.y - b.y;
    const inset = (r: number, squash = 0) => `inset(${y - r + squash}px ${b.w - x - r}px ${b.h - y - r + squash}px ${x - r}px round ${r}px)`;
    c.keep(an(c.row, [{ clipPath: 'inset(0px 0px 0px 0px round 6px)' }, { clipPath: inset(17, 2), offset: .72 }, { clipPath: inset(16) }], 320, { easing: 'cubic-bezier(.6, 0, .25, 1)' }));
  });
  let m: Pt = { x: 0, y: 0 };
  c.later(LEAVES.drop - 30, () => { m = c.mid(); });
  c.later(LEAVES.drop + 20, () => requestAnimationFrame(() => {
    const g = c.goal(), d = add(c.layer, `<div class="fly-drop">${TICK}</div>`), side = m.x + 190 > innerWidth ? -1 : 1;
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
  }));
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
