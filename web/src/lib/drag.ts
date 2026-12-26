import { haptic } from './haptics';
/**
 * Drag a task by its handle (mouse, pen or finger) onto any day, in any position. A line shows where
 * it will land and a tag names the day. Works on touch screens: the handle owns its gestures.
 */
export interface Drop { id: string; day: string; ids: string[] }
export interface SortOpts {
  /** null when the day is fine; otherwise a warning for the tag (the drop still happens, after onDrop asks). */
  check: (id: string, day: string) => string | null;
  label: (day: string) => string;
  onDrop: (d: Drop) => void;
  /** Open a closed week (its data-week) that the task is being held over. */
  openWeek?: (k: string) => void;
}

/** How long to hold a task over a closed week before it opens. */
const HOLD = 350;
/** Where an element sits on the page, leaving out any transform on it. */
const pageTop = (n: HTMLElement) => { let t = 0; for (let e: HTMLElement | null = n; e; e = e.offsetParent as HTMLElement | null) t += e.offsetTop; return t; };

export function attachSortable(root: HTMLElement, opts: SortOpts): () => void {
  const down = (e: PointerEvent) => {
    const handle = (e.target as HTMLElement).closest<HTMLElement>('[data-handle]');
    if (!handle || !root.contains(handle) || e.button > 0) return;
    const row = handle.closest<HTMLElement>('.task[data-id]');
    if (!row) return;
    e.preventDefault();
    try { handle.setPointerCapture(e.pointerId); } catch { /* synthetic events have no live pointer */ }
    const id = row.dataset.id!;
    const startX = e.clientX, startY = e.clientY, startTop = pageTop(row) - scrollY;
    let x = e.clientX, y = e.clientY, sideways = false, moved = false, raf = 0, target: Drop | null = null, warn: string | null = null;
    let over: string | null = null, overSince = 0;
    const line = document.createElement('div'); line.className = 'drop-line'; line.style.opacity = '0';
    const tag = document.createElement('div'); tag.className = 'drop-tag'; tag.style.opacity = '0';

    const shown = () => [...root.querySelectorAll<HTMLElement>('[data-drop]')].filter(d => d.offsetParent !== null);
    // A day inside a week that's folded shut can't be aimed at until the week opens.
    const days = () => shown().filter(d => !d.closest('.week.shut'));
    const peek = (now: number) => {
      const week = [...root.querySelectorAll<HTMLElement>('.week.shut[data-week]')].find(w => { const r = w.getBoundingClientRect(); return y >= r.top && y <= r.bottom && (!sideways || (x >= r.left && x <= r.right)); });
      const k = week?.dataset.week ?? null;
      if (k !== over) { over = k; overSince = now; }
      else if (k && now - overSince > HOLD) { over = null; haptic(); opts.openWeek?.(k); }
    };
    const start = () => {
      moved = true;
      // Days side by side (a wide window): the row follows the pointer across as well as up and down.
      sideways = new Set(shown().map(d => Math.round(d.getBoundingClientRect().left))).size > 1;
      document.body.append(line, tag);
      row.classList.add('lifted'); root.classList.add('dragging'); document.body.classList.add('dragging');
      haptic();
    };
    const place = () => {
      const all = days();
      if (!all.length) return;
      let best = all[0], dist = Infinity;
      for (const d of all) {
        const r = d.getBoundingClientRect();
        const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0, dx = !sideways ? 0 : x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
        // The column under the pointer comes first, then the nearest day in it.
        const dd = dx * 1e4 + dy;
        if (dd < dist) { dist = dd; best = d; }
      }
      const day = best.dataset.drop!;
      const shut = best.classList.contains('shut');
      const items = shut ? [] : [...best.querySelectorAll<HTMLElement>('.task[data-id]:not(.done)')].filter(n => n !== row && n.offsetParent !== null && !n.closest('.shut'));
      let k = items.findIndex(n => { const r = n.getBoundingClientRect(); return y < r.top + r.height / 2; });
      if (k < 0) k = items.length;
      const head = best.querySelector<HTMLElement>('.day-head')!.getBoundingClientRect();
      const ref = items.length ? (k < items.length ? items[k].getBoundingClientRect().top - 4 : items[items.length - 1].getBoundingClientRect().bottom - 1) : head.bottom + 5;
      const box = (items[0] ?? best).getBoundingClientRect();
      warn = opts.check(id, day);
      line.style.cssText = `opacity:1;top:${ref + scrollY}px;left:${box.left + 6}px;width:${box.width - 12}px;${warn ? 'background:var(--warn);box-shadow:none' : ''}`;
      tag.textContent = warn ? `${opts.label(day)}: ${warn}` : opts.label(day);
      tag.style.cssText = `opacity:1;top:${ref + scrollY}px;left:${Math.max(8, box.right - tag.offsetWidth - 10)}px;${warn ? 'background:var(--warn);color:#1b1206' : ''}`;
      const ids = items.map(n => n.dataset.id!); ids.splice(k, 0, id);
      target = { id, day, ids };
    };
    const tick = (now: number) => {
      if (y < 90) scrollBy(0, -Math.ceil((90 - y) / 6));
      else if (y > innerHeight - 150) scrollBy(0, Math.ceil((y - innerHeight + 150) / 6));
      row.style.transform = `translate(${sideways ? x - startX : 0}px, ${y - startY + startTop - (pageTop(row) - scrollY)}px) scale(1.02)`;
      peek(now);
      place();
      raf = requestAnimationFrame(tick);
    };
    const move = (ev: PointerEvent) => {
      x = ev.clientX; y = ev.clientY;
      if (!moved && (Math.abs(y - startY) > 4 || Math.abs(x - startX) > 12)) { start(); raf = requestAnimationFrame(tick); }
    };
    const up = () => {
      cancelAnimationFrame(raf);
      handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up);
      line.remove(); tag.remove();
      root.classList.remove('dragging'); document.body.classList.remove('dragging');
      if (!moved) return;
      const from = row.style.transform;
      // Drop first, while the row is still where the finger left it, so it glides from there to its new place.
      // A drop with a warning goes back first; onDrop then asks, and moves it only if the student says so.
      if (target && !warn) opts.onDrop(target);
      row.classList.remove('lifted');
      row.style.transform = '';
      if (!target || warn) row.animate([{ transform: from }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.25, 1.15, .4, 1)' });
      if (target && warn) opts.onDrop(target);
    };
    handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
  };
  root.addEventListener('pointerdown', down);
  return () => root.removeEventListener('pointerdown', down);
}
