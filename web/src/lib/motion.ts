/** Motion helpers: rows glide to new places (FLIP), numbers count up. All respect reduced motion. */
export const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

let pending: Map<string, DOMRect> | null = null;

/** Remember where every row is, just before a change that moves rows around. */
export function capture(root: ParentNode | null | undefined) {
  if (!root || reduced()) return;
  pending = new Map();
  root.querySelectorAll<HTMLElement>('[data-id]').forEach(n => {
    const r = n.getBoundingClientRect();
    if (r.bottom > -300 && r.top < innerHeight + 300) pending!.set(n.dataset.id!, r);
  });
}

/** After the change renders: slide each row from where it was to where it is. */
export function play(root: ParentNode | null | undefined) {
  if (!root || !pending) return;
  const before = pending; pending = null;
  root.querySelectorAll<HTMLElement>('[data-id]').forEach(n => {
    const was = before.get(n.dataset.id!);
    if (!was) return;
    const r = n.getBoundingClientRect(), dx = was.left - r.left, dy = was.top - r.top;
    if (Math.abs(dy) < 1 && Math.abs(dx) < 1) return;
    n.animate([{ transform: `translate3d(${dx}px, ${dy}px, 0)` }, { transform: 'none' }], { duration: 280, easing: 'cubic-bezier(.2, .8, .2, 1)' });
  });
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
