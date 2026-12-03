/**
 * A small window that floats over the page: drag it by its top bar, resize it from either bottom corner, and it
 * remembers where you left it. On phones it becomes a sheet from the bottom. Used by Notes and the Classroom viewer.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from './icons';

type Box = { x: number; y: number; w: number; h: number };
const phone = () => matchMedia('(max-width: 640px)').matches;
const MIN_W = 300, MIN_H = 260;
function fit(b: Box): Box {
  const W = innerWidth, H = innerHeight;
  const w = Math.min(Math.max(b.w, MIN_W), W - 16), h = Math.min(Math.max(b.h, MIN_H), H - 16);
  return { w, h, x: Math.min(Math.max(b.x, 8), W - w - 8), y: Math.min(Math.max(b.y, 8), H - h - 8) };
}
function firstBox(key: string, def: () => Box): Box {
  try { const b = JSON.parse(localStorage.getItem(key) || 'null'); if (b && [b.x, b.y, b.w, b.h].every(Number.isFinite)) return fit(b); } catch { /* none saved */ }
  return fit(def());
}

export function FloatWin({ name, title, icon, label, onClose, tools, below, children, def, class: cls, onWidth }: {
  /** Where its size and place are remembered. */ name: string;
  title: ComponentChildren; icon?: string; label: string; onClose: () => void;
  /** Buttons in the top bar, before close. */ tools?: ComponentChildren;
  /** A row under the top bar that doesn't scroll (search, filters). */ below?: ComponentChildren;
  children: ComponentChildren; def: () => Box; class?: string; onWidth?: (w: number) => void;
}) {
  const key = 'ik.win.' + name;
  const [box, setBox] = useState<Box>(() => firstBox(key, def));
  const el = useRef<HTMLDivElement>(null);
  const live = useRef(box); live.current = box;
  useEffect(() => { onWidth?.(box.w); }, [box.w]);
  useEffect(() => {
    const onResize = () => setBox(b => fit(b));
    addEventListener('resize', onResize);
    return () => removeEventListener('resize', onResize);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && el.current?.contains(document.activeElement) && !(document.activeElement as HTMLElement)?.closest?.('textarea, input')) onClose(); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);

  // While the pointer is down the box is set straight on the element (no re-render per frame); it's kept when the pointer lets go.
  const track = (e: PointerEvent, how: 'move' | 'l' | 'r') => {
    if (phone() || e.button !== 0) return;
    if (how === 'move' && (e.target as HTMLElement).closest('button, input, a, label, select')) return;
    e.preventDefault();
    const n = el.current!; const s = { ...live.current }, x0 = e.clientX, y0 = e.clientY;
    let b = s;
    n.classList.add('moving');
    const move = (m: PointerEvent) => {
      const dx = m.clientX - x0, dy = m.clientY - y0;
      b = fit(how === 'move' ? { ...s, x: s.x + dx, y: s.y + dy }
        : how === 'r' ? { ...s, w: s.w + dx, h: s.h + dy }
        : { ...s, x: s.x + Math.min(dx, s.w - MIN_W), w: s.w - dx, h: s.h + dy });
      n.style.transform = `translate3d(${b.x}px, ${b.y}px, 0)`; n.style.width = b.w + 'px'; n.style.height = b.h + 'px';
    };
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      n.classList.remove('moving');
      setBox(b); try { localStorage.setItem(key, JSON.stringify(b)); } catch { /* private mode */ }
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  };

  return (
    <div ref={el} class={'nwin' + (cls ? ' ' + cls : '')} role="dialog" aria-label={label}
      style={{ transform: `translate3d(${box.x}px, ${box.y}px, 0)`, width: box.w + 'px', height: box.h + 'px' }}>
      <header class="nw-head" onPointerDown={e => track(e, 'move')}>
        {icon && <Icon name={icon} class="nw-ico" />}
        <b class="nw-title">{title}</b>
        <span class="grow" />
        {tools}
        <button class="iconbtn" aria-label={`Close ${label}`} title="Close (Esc)" onClick={onClose}><Icon name="close" /></button>
      </header>
      {below}
      <div class="nw-body">{children}</div>
      <span class="nw-grip l" aria-hidden="true" onPointerDown={e => track(e, 'l')} />
      <span class="nw-grip r" aria-hidden="true" onPointerDown={e => track(e, 'r')} />
    </div>
  );
}
