/** Motion helpers: rows glide to new places (FLIP), numbers count up. All respect reduced motion. */
export const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** What glides: rows by their id, and the headings, buttons and sections around them by a data-flip name. */
const MOVES = '[data-id], [data-flip]';
const keyOf = (n: HTMLElement) => n.dataset.id ?? 'flip:' + n.dataset.flip;
const EASE = 'cubic-bezier(.22, .9, .24, 1)';

let pending: { at: Map<string, DOMRect>; entering?: string; t: number } | null = null;
const gliding = new WeakMap<HTMLElement, Animation>();
let clipTimer = 0;

/**
 * Remember where everything is, just before a change that moves rows around. `entering` is a row the change sends
 * to another list: it fades in there instead of flying across the page.
 */
export function capture(root: ParentNode | null | undefined, entering?: string) {
  if (!root || reduced()) return;
  const at = new Map<string, DOMRect>();
  root.querySelectorAll<HTMLElement>(MOVES).forEach(n => {
    const r = n.getBoundingClientRect();
    if (r.bottom > -300 && r.top < innerHeight + 300) at.set(keyOf(n), r);
  });
  pending = { at, entering, t: performance.now() };
}

/** After the change renders: slide everything from where it was to where it is. */
export function play(root: HTMLElement | null | undefined) {
  if (!root || !pending) return;
  const { at, entering, t } = pending; pending = null;
  if (performance.now() - t > 250) return;   // left over from a page that doesn't glide
  const all = [...root.querySelectorAll<HTMLElement>(MOVES)];
  // A second change can land mid-glide. Everything was captured where it appeared, so stop and start again from there.
  all.forEach(n => gliding.get(n)?.cancel());
  const now = all.map(n => n.getBoundingClientRect());
  const moved = new Map<Element, { x: number; y: number }>();
  const duration = entering ? 420 : 280;
  all.forEach((n, i) => {
    // Rows sit inside days inside weeks, so each one only makes up the distance its container doesn't already cover.
    const up = n.parentElement?.closest(MOVES), base = (up && moved.get(up)) || { x: 0, y: 0 };
    const key = keyOf(n), was = key === entering ? undefined : at.get(key);
    const total = was ? { x: was.left - now[i].left, y: was.top - now[i].top } : base;
    moved.set(n, total);
    const dx = total.x - base.x, dy = total.y - base.y;
    if (Math.abs(dy) >= 1 || Math.abs(dx) >= 1) {
      gliding.set(n, n.animate([{ transform: `translate3d(${dx}px, ${dy}px, 0)` }, { transform: 'none' }], { duration, easing: EASE }));
    }
    // The row that moved lists, and anything that only exists because of it ("1 done today"), fades in where it lands.
    if (entering && !was) n.animate([{ opacity: 0 }, {}], { duration: 320, delay: 80, easing: 'ease-out', fill: 'backwards' });
  });
  if (!entering) return;
  // Days clip their rows so they can fold; let rows show past that edge while they glide.
  root.classList.add('gliding');
  clearTimeout(clipTimer);
  clipTimer = window.setTimeout(() => root.classList.remove('gliding'), duration);
}

/** How far an element still is from where it will rest, while it or anything around it glides. */
export function glideShift(el: Element): { x: number; y: number } {
  let x = 0, y = 0;
  for (let n = el as HTMLElement | null; n; n = n.parentElement) {
    if (gliding.get(n)?.playState !== 'running') continue;
    const m = new DOMMatrix(getComputedStyle(n).transform);
    x += m.m41; y += m.m42;
  }
  return { x, y };
}

/**
 * Big numbers tick up to their value. Writes only to the existing text node (which the view owns),
 * and stops the moment the view changes the number itself.
 */
export function countUp(root: ParentNode | null | undefined, selector = '[data-count]') {
  if (!root || reduced()) return;
  root.querySelectorAll<HTMLElement>(selector).forEach(el => {
    const node = el.firstChild;
    if (!node || node.nodeType !== 3 || el.dataset.counted) return;
    el.dataset.counted = '1';
    const text = node as Text, txt = text.data, m = txt.match(/-?\d+(\.\d+)?/);
    if (!m) return;
    const end = parseFloat(m[0]), dec = m[1] ? m[1].length - 1 : 0, t0 = performance.now(), dur = 700;
    let wrote = txt;
    const step = (t: number) => {
      if (text.data !== wrote) return;               // the view changed it; leave it alone
      const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      wrote = k < 1 ? txt.replace(m[0], (end * e).toFixed(dec)) : txt;
      text.data = wrote;
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}
