/**
 * A small window that floats over the page: drag it by its top bar, resize it from any edge or corner, and it
 * remembers where you left it. On phones it becomes a sheet from the bottom; drag its top to make it taller or shorter. Used by Notes and the Classroom viewer.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from './icons';

type Box = { x: number; y: number; w: number; h: number };
const phone = () => matchMedia('(max-width: 640px)').matches;
const MIN_W = 300, MIN_H = 260;
/** The edges and corners that resize it, named by the sides they move. */
const GRIPS = ['t', 'b', 'l', 'r', 'tl', 'tr', 'bl', 'br'];
/** The box after dragging those sides by (dx, dy). The opposite sides stay where they are. */
function stretch(s: Box, sides: string, dx: number, dy: number): Box {
  const R = s.x + s.w, B = s.y + s.h, b = { ...s };
  const mid = (lo: number, v: number, hi: number) => Math.max(lo, Math.min(v, hi));
  if (sides.includes('l')) { b.x = mid(8, s.x + dx, R - MIN_W); b.w = R - b.x; }
  if (sides.includes('r')) b.w = mid(MIN_W, s.w + dx, innerWidth - 8 - s.x);
  if (sides.includes('t')) { b.y = mid(8, s.y + dy, B - MIN_H); b.h = B - b.y; }
  if (sides.includes('b')) b.h = mid(MIN_H, s.h + dy, innerHeight - 8 - s.y);
  return b;
}
/** How tall the phone sheet is, as a percent of the screen. */
const SHEET = 82, sheetFit = (v: number) => Math.max(35, Math.min(v, 96));
const save = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* private mode */ } };
function firstSheet(key: string) {
  try { const v = JSON.parse(localStorage.getItem(key) || 'null'); if (Number.isFinite(v)) return sheetFit(v); } catch { /* none saved */ }
  return SHEET;
}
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
  const [sheet, setSheet] = useState(() => firstSheet(key + '.sheet'));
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
  const track = (e: PointerEvent, how: string) => {
    if (e.button !== 0) return;
    if (how === 'move' && (e.target as HTMLElement).closest('button, input, a, label, select')) return;
    if (phone()) { if (how === 'move') trackSheet(e); return; }
    e.preventDefault();
    const n = el.current!; const s = { ...live.current }, x0 = e.clientX, y0 = e.clientY;
    let b = s;
    n.classList.add('moving');
    const move = (m: PointerEvent) => {
      const dx = m.clientX - x0, dy = m.clientY - y0;
      b = how === 'move' ? fit({ ...s, x: s.x + dx, y: s.y + dy }) : stretch(s, how, dx, dy);
      n.style.transform = `translate3d(${b.x}px, ${b.y}px, 0)`; n.style.width = b.w + 'px'; n.style.height = b.h + 'px';
    };
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      n.classList.remove('moving');
      setBox(b); save(key, b);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  };

  const trackSheet = (e: PointerEvent) => {
    e.preventDefault();
    const n = el.current!, y0 = e.clientY; let v = sheet;
    n.classList.add('moving');
    const move = (m: PointerEvent) => { v = sheetFit(sheet + (y0 - m.clientY) / innerHeight * 100); n.style.setProperty('--sheet', String(v)); };
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      n.classList.remove('moving');
      setSheet(v); save(key + '.sheet', v);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  };
  // The bottom right corner also takes the arrow keys.
  const onGripKey = (e: KeyboardEvent) => {
    const d = ({ ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] } as Record<string, number[]>)[e.key];
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    const b = stretch(live.current, 'br', d[0], d[1]); setBox(b); save(key, b);
  };

  return (
    <div ref={el} class={'nwin' + (cls ? ' ' + cls : '')} role="dialog" aria-label={label}
      style={{ transform: `translate3d(${box.x}px, ${box.y}px, 0)`, width: box.w + 'px', height: box.h + 'px', '--sheet': sheet }}>
      <header class="nw-head" onPointerDown={e => track(e, 'move')}>
        {icon && <Icon name={icon} class="nw-ico" />}
        <b class="nw-title">{title}</b>
        <span class="grow" />
        {tools}
        <button class="iconbtn" aria-label={`Close ${label}`} title="Close (Esc)" onClick={onClose}><Icon name="close" /></button>
      </header>
      {below}
      <div class="nw-body">{children}</div>
      {GRIPS.map(g => g === 'br'
        ? <span key={g} class="nw-grip br" role="slider" tabIndex={0} aria-label={`Resize ${label}`} aria-valuenow={Math.round(box.w)} aria-valuetext={`${Math.round(box.w)} by ${Math.round(box.h)}`}
            title="Drag to resize" onPointerDown={e => track(e, g)} onKeyDown={onGripKey} />
        : <span key={g} class={'nw-grip ' + g} aria-hidden="true" onPointerDown={e => track(e, g)} />)}
    </div>
  );
}
