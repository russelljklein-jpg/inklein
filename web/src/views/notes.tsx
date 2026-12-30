/**
 * Notes, like sticky notes in a small window that floats over whatever page you're on. Every note is open and
 * editable right where it sits: no separate editor. Saved as you type.
 *
 * Folders keep their own page (a folder holds the parts of a big job and its notes), reached from Today.
 */
import { signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { assignments, backend, drop, folders, notes, now, put, toast } from '../data/store';
import { forget, remember, toastUndo } from '../data/undo';
import type { Folder, Note, NoteColor } from '../data/types';
import { courseById, courseColor, courseShort, today, visibleCourses } from '../lib/derive';
import { ago } from '../lib/format';
import { play } from '../lib/motion';
import { rows } from '../lib/work';
import { Hero } from '../ui/bits';
import { FloatWin } from '../ui/floatwin';
import { Icon } from '../ui/icons';
import { askConfirm, openMenu, type MenuItem } from '../ui/kit';
import { go, href } from '../ui/router';
import { folderMenu, removeFolder } from './folders';
import { TaskRow } from './today';

export const COLORS: { id: NoteColor; label: string; hex: string }[] = [
  { id: 'yellow', label: 'Yellow', hex: '#f0c23b' }, { id: 'orange', label: 'Orange', hex: '#ef8a3c' },
  { id: 'pink', label: 'Pink', hex: '#ec7aa6' }, { id: 'purple', label: 'Purple', hex: '#9b7ae8' },
  { id: 'blue', label: 'Blue', hex: '#4f97e8' }, { id: 'green', label: 'Green', hex: '#4cbb7f' }, { id: 'gray', label: 'Gray', hex: '#9a9a9a' },
];
const hexOf = (c: NoteColor | null) => COLORS.find(x => x.id === c)?.hex ?? null;

/** The notes window, and what a new note should start with (a folder, a class) when something asks for one. */
export const notesOpen = signal(false);
const start = signal<{ folder_id: string | null; course_id: string | null; at: number } | null>(null);
/** The note to bring into view and put the cursor in (from search). */
const focusNote = signal<string | null>(null);

export const newNote = (folder_id: string | null = null, course_id: string | null = null) => { notesOpen.value = true; start.value = { folder_id, course_id, at: Date.now() }; };
export const showNote = (id: string) => { notesOpen.value = true; focusNote.value = id; };

const fail = (e: unknown) => toast((e as Error).message || 'That didn\'t save.', { tone: 'error' });
/** Pinned first. Then notes never dragged anywhere (newest edit on top, so a new note shows at the top), then
 *  notes in the order the student dragged them into. */
const sorted = (list: Note[]) => [...list].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned)
  || Number(a.position != null) - Number(b.position != null)
  || (a.position != null && b.position != null ? a.position - b.position : b.updated_at.localeCompare(a.updated_at)));

/**
 * Move one note to just before or after another, then number every note in the new order so it sticks. Only
 * notes whose number changed are saved. A note keeps its pinned state: it moves among notes like it.
 */
function moveNote(id: string, targetId: string, after: boolean) {
  if (id === targetId) return;
  const all = sorted(notes.value);
  const moving = all.find(n => n.id === id), target = all.find(n => n.id === targetId);
  if (!moving || !target || !!moving.pinned !== !!target.pinned) return;
  const rest = all.filter(n => n.id !== id);
  rest.splice(rest.indexOf(target) + (after ? 1 : 0), 0, moving);
  rest.forEach((n, i) => { if (n.position !== i + 1) patchNote(n, { position: i + 1 }); });
}
/** The note just before (-1) or after (+1) this one, among notes with the same pinned state. */
function neighbour(n: Note, dir: -1 | 1): Note | undefined {
  const group = sorted(notes.value).filter(x => !!x.pinned === !!n.pinned);
  return group[group.findIndex(x => x.id === n.id) + dir];
}
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const stripCache = document.createElement('div');
/** A note's body is kept as rich HTML (lists included); plain text out of it for search and previews. */
export function textOf(html: string): string {
  stripCache.innerHTML = html;
  return (stripCache.textContent ?? '').replace(/\s+/g, ' ').trim();
}

export async function deleteNote(n: Note) {
  drop(notes, n.id);
  try {
    await backend.remove('notes', { id: n.id });
    toastUndo(`Deleted ${n.title || 'note'}`, async () => {
      try { const { id: _id, user_id: _u, created_at: _c, updated_at: _up, ...rest } = n; const back = await backend.insert<Note>('notes', rest); put(notes, back); reborn.set(n.id, back.id); } catch (e) { fail(e); }
    });
  } catch (e) { put(notes, n); fail(e); }
}

/** A deleted note that was put back has a new id. */
const reborn = new Map<string, string>();
async function patchNote(n: Note, patch: Partial<Note>) {
  put(notes, { ...n, ...patch });
  const saved = backend.update<Note>('notes', { id: n.id }, patch);
  // Words typed in a note have the text box's own undo. This is for its color, place, size, folder and class.
  const change = 'body' in patch ? null : remember(`Change to ${n.title || 'note'}`, () => {
    let id = n.id; while (reborn.has(id)) id = reborn.get(id)!;
    const cur = notes.value.find(x => x.id === id);
    return cur && patchNote(cur, Object.fromEntries(Object.keys(patch).map(k => [k, n[k as keyof Note]])));
  }, { saved });
  try { put(notes, await saved); } catch (e) { forget(change); put(notes, n); fail(e); }
}

const colorMenu = (n: Note): MenuItem[] => [
  { heading: true, label: 'Color' },
  ...[{ id: null, label: 'No color' }, ...COLORS].map(c => ({ label: c.label, on: n.color === c.id, run: () => patchNote(n, { color: c.id as NoteColor | null }) })),
];
function noteMenu(n: Note): MenuItem[] {
  return [
    { heading: true, label: 'Folder' },
    { label: 'No folder', on: !n.folder_id, run: () => patchNote(n, { folder_id: null }) },
    ...folders.value.map(f => ({ label: f.name, on: n.folder_id === f.id, run: () => patchNote(n, { folder_id: f.id, course_id: n.course_id ?? f.course_id }) })),
    { heading: true, label: 'Class' },
    { label: 'No class', on: !n.course_id, run: () => patchNote(n, { course_id: null }) },
    ...visibleCourses.value.map(c => ({ label: courseShort(c), on: n.course_id === c.id, run: () => patchNote(n, { course_id: c.id }) })),
    { sep: true, label: '' },
    ...(neighbour(n, -1) ? [{ label: 'Move earlier', icon: 'up', run: () => moveNote(n.id, neighbour(n, -1)!.id, false) }] : []),
    ...(neighbour(n, 1) ? [{ label: 'Move later', icon: 'down', run: () => moveNote(n.id, neighbour(n, 1)!.id, true) }] : []),
    ...(n.width ? [{ sep: true, label: '' }, { label: 'Fit width to the row', icon: 'expand', run: () => patchNote(n, { width: null }) }] : []),
    { sep: true, label: '' },
    { label: 'Delete note', icon: 'trash', danger: true, run: () => deleteNote(n) },
  ];
}

/** A textarea that grows with what's in it, so a whole note is always visible. */
function grow(el: HTMLTextAreaElement | null) { if (!el) return; el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; }
/** Grow again whenever the textarea gets wider or narrower (the window was resized), so text never hides. */
function useGrow(ref: { current: HTMLTextAreaElement | null }) {
  useEffect(() => {
    const el = ref.current; if (!el || typeof ResizeObserver === 'undefined') return;
    let w = el.clientWidth;
    const ro = new ResizeObserver(() => { if (el.clientWidth !== w) { w = el.clientWidth; grow(el); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** An older note's body was saved as plain text; show it the same way in the rich body (one <br> per line). */
const asBodyHtml = (body: string) => (/<[a-z][\s\S]*>/i.test(body) ? body : escapeHtml(body).split('\n').map(l => l || '<br>').join('<br>'));

/** The narrowest and shortest a note can be dragged, and how far one arrow-key press on the corner moves it. */
const MIN_W = 180, MIN_H = 30, STEP = 20;

/**
 * Drag a note's bottom-right corner to resize it: sideways for its width, up and down for how tall its text is.
 * A note with a chosen width keeps it, and the notes beside it on the same row stretch or shrink to fill what's
 * left (they wrap to the next row when there's no room). Double-click the corner, or choose "Fit width to the
 * row", to go back to sharing the row evenly.
 */
function useResize(n: Note, root: { current: HTMLElement | null }, body: { current: HTMLElement | null }) {
  const [w, setW] = useState<number | null>(n.width ?? null);
  const [resizing, setResizing] = useState(false);
  useEffect(() => { if (!resizing) setW(n.width ?? null); }, [n.width]);
  const room = () => root.current?.parentElement?.clientWidth ?? Infinity;
  const clamp = (x: number) => Math.round(Math.max(MIN_W, Math.min(room(), x)));
  const commit = (x: number | null) => {
    setW(x);
    const cur = notes.value.find(v => v.id === n.id);
    if (cur && (cur.width ?? null) !== x) patchNote(cur, { width: x });
  };
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || !root.current) return;
    e.preventDefault();
    const grip = e.currentTarget as HTMLElement;
    const x0 = e.clientX, y0 = e.clientY, w0 = root.current.getBoundingClientRect().width;
    const b = body.current, h0 = b?.getBoundingClientRect().height ?? 0;
    let last = w0;
    grip.setPointerCapture(e.pointerId);
    setResizing(true);
    const move = (ev: PointerEvent) => {
      last = clamp(w0 + ev.clientX - x0); setW(last);
      if (b) b.style.height = Math.round(Math.max(MIN_H, h0 + ev.clientY - y0)) + 'px';
    };
    const end = () => {
      grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', end); grip.removeEventListener('pointercancel', end);
      setResizing(false);
      if (Math.abs(last - w0) >= 2) commit(last);
    };
    grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', end); grip.addEventListener('pointercancel', end);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const now = w ?? root.current?.getBoundingClientRect().width ?? MIN_W;
    const b = body.current;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); commit(clamp(now + (e.key === 'ArrowRight' ? STEP : -STEP))); }
    else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && b) { e.preventDefault(); b.style.height = Math.max(MIN_H, b.getBoundingClientRect().height + (e.key === 'ArrowDown' ? STEP : -STEP)) + 'px'; }
    else if (e.key === 'Home') { e.preventDefault(); commit(MIN_W); }
    else if (e.key === 'End') { e.preventDefault(); commit(clamp(room())); }
    else if (e.key === 'Enter' || e.key === 'Escape' || e.key === 'Delete' || e.key === 'Backspace') { if (w != null) { e.preventDefault(); e.stopPropagation(); commit(null); } }
  };
  const grip = (
    <div class="kn-grip" role="slider" tabIndex={0} aria-label={`Resize ${n.title || 'note'}`}
      aria-valuemin={MIN_W} aria-valuenow={w ?? undefined} aria-valuetext={w ? `${w} pixels wide` : 'Fits the row'}
      title="Drag to resize. Double-click to fit the row." onPointerDown={onPointerDown} onDblClick={() => commit(null)} onKeyDown={onKeyDown} />
  );
  return { w, resizing, grip };
}

/**
 * Drag a note by its handle (top-right, on hover) or by the empty part of its footer to put it somewhere else.
 * A small card with its title follows the pointer, the note itself fades where it was, a bar shows where it
 * will land, and letting go saves the new order.
 */
function useReorder(n: Note, root: { current: HTMLElement | null }) {
  const [dragging, setDragging] = useState(false);
  const start = (e: PointerEvent) => {
    const el = root.current, grid = el?.parentElement;
    if (e.button !== 0 || !el || !grid) return;
    e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY;
    const scroller = el.closest('.nw-body') as HTMLElement | null ?? document.scrollingElement as HTMLElement | null;
    let on = false, ghost: HTMLElement | null = null, drop: { el: HTMLElement; id: string; after: boolean } | null = null;
    const clear = () => { if (drop) delete drop.el.dataset.drop; drop = null; };
    const move = (ev: PointerEvent) => {
      if (!on) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
        on = true; setDragging(true);
        ghost = document.createElement('div');
        ghost.className = 'kn-ghost' + (el.classList.contains('tinted') ? ' tinted' : '');
        ghost.style.cssText = el.style.cssText.replace(/transform[^;]*;?/, '');
        ghost.textContent = n.title || textOf(n.body).slice(0, 60) || 'Note';
        document.body.appendChild(ghost);
      }
      // Near the top or bottom of the window, scroll so a note can travel past what's on screen.
      if (scroller) {
        const r = scroller === document.scrollingElement ? { top: 0, bottom: innerHeight } : scroller.getBoundingClientRect();
        if (ev.clientY < r.top + 40) scroller.scrollTop -= 12; else if (ev.clientY > r.bottom - 40) scroller.scrollTop += 12;
      }
      if (ghost) ghost.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 12}px)`;
      const hit = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest('.knote:not(.compose)') as HTMLElement | null;
      clear();
      if (!hit || hit === el || hit.parentElement !== grid || !hit.dataset.id) return;
      const r = hit.getBoundingClientRect();
      // One note to a row: before or after by height. Several to a row: by which half the pointer is over.
      const stacked = r.width > grid.clientWidth * 0.7;
      const after = stacked ? ev.clientY > r.top + r.height / 2 : ev.clientX > r.left + r.width / 2;
      hit.dataset.drop = stacked ? (after ? 'b' : 't') : (after ? 'r' : 'l');
      drop = { el: hit, id: hit.dataset.id, after };
    };
    const end = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
      ghost?.remove();
      const d = drop; clear();
      if (!on) return;
      setDragging(false);
      if (d) moveNote(n.id, d.id, d.after);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  };
  /** The empty part of the footer drags too, with a mouse (on a touch screen it's left for scrolling). */
  const fromFooter = (e: PointerEvent) => {
    const t = e.target as HTMLElement;
    if (e.pointerType === 'mouse' && (t === e.currentTarget || t.classList.contains('grow') || t.classList.contains('kn-when'))) start(e);
  };
  const handle = <button class="kn-move" type="button" aria-label={`Move ${n.title || 'note'}`} title="Drag to move" onPointerDown={start}
    onKeyDown={e => {
      const dir = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : 0;
      const nb = dir && neighbour(n, dir as -1 | 1);
      if (nb) { e.preventDefault(); moveNote(n.id, nb.id, dir > 0); }
    }}><Icon name="move" /></button>;
  return { dragging, handle, fromFooter };
}

// ---------- one note, editable in place ----------
function InlineNote({ n, showFolder = true }: { n: Note; showFolder?: boolean }) {
  const [title, setTitle] = useState(n.title);
  const editingRef = useRef(false);
  const timer = useRef(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLElement>(null);
  const bodyHtml = useRef(n.body);
  // Take the server's copy unless the student is mid-edit, so a save coming back never moves the cursor
  // (and never clobbers the rich text mid-keystroke, which replacing innerHTML on every render would do).
  useEffect(() => {
    if (editingRef.current) return;
    setTitle(n.title);
    bodyHtml.current = n.body;
    if (bodyRef.current) bodyRef.current.innerHTML = asBodyHtml(n.body);
  }, [n.title, n.body]);
  useLayoutEffect(() => { if (bodyRef.current) bodyRef.current.innerHTML = asBodyHtml(n.body); }, []);
  useEffect(() => {
    if (focusNote.value !== n.id) return;
    focusNote.value = null;
    if (n.collapsed) patchNote(n, { collapsed: false });
    root.current?.scrollIntoView({ block: 'nearest' });
    bodyRef.current?.focus();
  }, [focusNote.value]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const save = (t: string, html: string) => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const cur = notes.value.find(x => x.id === n.id);
      if (cur && (cur.title !== t.trim() || cur.body !== html)) patchNote(cur, { title: t.trim(), body: html });
    }, 450);
  };
  const flush = () => {
    editingRef.current = false;
    clearTimeout(timer.current);
    const cur = notes.value.find(x => x.id === n.id);
    if (cur && (cur.title !== title.trim() || cur.body !== bodyHtml.current)) patchNote(cur, { title: title.trim(), body: bodyHtml.current });
  };
  const onBodyInput = () => {
    const html = bodyRef.current?.innerHTML ?? '';
    bodyHtml.current = html;
    save(title, html);
  };
  const list = (kind: 'insertUnorderedList' | 'insertOrderedList') => {
    bodyRef.current?.focus();
    document.execCommand(kind);
    onBodyInput();
  };
  const c = n.course_id ? courseById.value.get(n.course_id) : null;
  const f = showFolder && n.folder_id ? folders.value.find(x => x.id === n.folder_id) : null;
  const hex = hexOf(n.color);
  const empty = !n.title && !textOf(n.body);
  const { w, resizing, grip } = useResize(n, root, bodyRef);
  const { dragging, handle, fromFooter } = useReorder(n, root);
  return (
    <article ref={root} class={'knote' + (hex ? ' tinted' : '') + (n.collapsed ? ' collapsed' : '') + (w ? ' sized' : '') + (resizing ? ' resizing' : '') + (dragging ? ' dragging' : '')} data-id={n.id}
      data-title={n.title} data-empty={empty || undefined} style={{ ...(hex ? { '--nc': hex } : {}), ...(w ? { '--kw': w + 'px' } : {}) }}
      onFocusIn={() => (editingRef.current = true)} onFocusOut={e => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) flush(); }}>
      <input class="kn-title" value={title} placeholder="Title" aria-label="Title" maxLength={200}
        onInput={e => { const v = (e.target as HTMLInputElement).value; setTitle(v); save(v, bodyHtml.current); }}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); bodyRef.current?.focus(); } }} />
      {!n.collapsed && <div ref={bodyRef} class="kn-body" contentEditable data-placeholder="Note" role="textbox" aria-multiline="true"
        aria-label={`Note${n.title ? ': ' + n.title : ''}`} onInput={onBodyInput} />}
      <footer class="kn-foot" onPointerDown={fromFooter}>
        {c && <span class="note-tag" style={{ '--c': courseColor(c.id) }}>{courseShort(c)}</span>}
        {f && <a class="note-tag folder" href={href('/notes/' + f.id)}><Icon name="folder" />{f.name}</a>}
        <span class="kn-when">{ago(n.updated_at, now.value)}</span>
        <span class="grow" />
        <span class="kn-tools">
          {!n.collapsed && <button class="kn-btn" aria-label="Bulleted list" title="Bulleted list" onMouseDown={e => e.preventDefault()} onClick={() => list('insertUnorderedList')}><Icon name="list" /></button>}
          {!n.collapsed && <button class="kn-btn" aria-label="Numbered list" title="Numbered list" onMouseDown={e => e.preventDefault()} onClick={() => list('insertOrderedList')}><Icon name="listnum" /></button>}
          <button class={'kn-btn' + (n.pinned ? ' on' : '')} aria-pressed={n.pinned} aria-label={n.pinned ? 'Unpin' : 'Pin to the top'} title={n.pinned ? 'Unpin' : 'Pin'} onClick={() => patchNote(n, { pinned: !n.pinned })}><Icon name="pin" /></button>
          <button class="kn-btn" aria-label="Color" title="Color" onClick={e => openMenu(e, colorMenu(n))}><Icon name="palette" /></button>
          <button class="kn-btn" aria-pressed={n.collapsed} aria-label={n.collapsed ? 'Expand' : 'Collapse'} title={n.collapsed ? 'Expand' : 'Collapse'} onClick={() => patchNote(n, { collapsed: !n.collapsed })}><Icon name={n.collapsed ? 'down' : 'up'} /></button>
          <button class="kn-btn" aria-label={`More for ${n.title || 'note'}`} title="More" onClick={e => openMenu(e, noteMenu(n))}><Icon name="more" /></button>
        </span>
      </footer>
      {grip}
      {handle}
    </article>
  );
}

// ---------- taking a new note ----------
/** "Take a note…" is a real text field from the start, so the first key typed is never lost. The title shows once you're in it. */
function Composer({ folderId = null, courseId = null }: { folderId?: string | null; courseId?: string | null }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [pre, setPre] = useState<{ folder_id: string | null; course_id: string | null }>({ folder_id: folderId, course_id: courseId });
  const box = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => grow(bodyRef.current), [body, open]);
  useGrow(bodyRef);
  // Something asked for a new note (the + button, a folder): carry its folder and class, put the cursor in.
  useEffect(() => {
    const s = start.value;
    if (!s || folderId) return;
    start.value = null;
    setPre({ folder_id: s.folder_id, course_id: s.course_id }); setOpen(true);
    requestAnimationFrame(() => bodyRef.current?.focus());
  }, [start.value]);
  const done = async () => {
    const t = title.trim(), b = body;
    setTitle(''); setBody(''); setOpen(false);
    bodyRef.current?.blur();
    if (!t && !b.trim()) return;
    try { put(notes, await backend.insert<Note>('notes', { title: t, body: b, folder_id: pre.folder_id, course_id: pre.course_id })); }
    catch (e) { fail(e); setTitle(t); setBody(b); setOpen(true); }
    setPre({ folder_id: folderId, course_id: courseId });
  };
  const f = pre.folder_id ? folders.value.find(x => x.id === pre.folder_id) : null;
  return (
    <div ref={box} class={'knote compose' + (open ? ' composing' : '')} onFocusIn={() => setOpen(true)}
      onFocusOut={e => { if (!box.current?.contains(e.relatedTarget as Node)) done(); }}
      onKeyDown={e => { if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); e.stopPropagation(); done(); } }}>
      {open && <input class="kn-title" value={title} placeholder="Title" aria-label="Title" maxLength={200}
        onInput={e => setTitle((e.target as HTMLInputElement).value)} onKeyDown={e => { if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); bodyRef.current?.focus(); } }} />}
      <textarea ref={bodyRef} class="kn-body" rows={1} value={body} placeholder="Take a note…" aria-label="New note"
        onInput={e => { const el = e.target as HTMLTextAreaElement; setBody(el.value); grow(el); }} />
      {open && <footer class="kn-foot">
        {f && <span class="note-tag folder"><Icon name="folder" />{f.name}</span>}
        <span class="grow" />
        <button class="btn small ghost" onMouseDown={e => e.preventDefault()} onClick={done}>Done</button>
      </footer>}
    </div>
  );
}

// ---------- the window ----------
export function NotesWindow() {
  const [q, setQ] = useState('');
  const [searching, setSearching] = useState(false);
  const [folder, setFolder] = useState<string | null>(null);
  if (!notesOpen.value) return null;
  const words = norm(q).split(/\s+/).filter(Boolean);
  const hit = (n: Note) => { const h = norm(`${n.title} ${textOf(n.body)} ${courseShort(courseById.value.get(n.course_id ?? ''))}`); return words.every(w => h.includes(w)); };
  const list = sorted(notes.value.filter(n => (!folder || n.folder_id === folder) && hit(n)));
  const pinned = list.filter(n => n.pinned), rest = list.filter(n => !n.pinned);
  const usedFolders = folders.value.filter(f => notes.value.some(n => n.folder_id === f.id)).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <FloatWin name="notes" label="Notes" title="Notes" icon="note" onClose={() => (notesOpen.value = false)}
      def={() => { const w = 400, h = Math.min(620, innerHeight - 230); return { w, h, x: innerWidth - w - 24, y: 78 }; }}
      tools={<button class={'iconbtn' + (searching ? ' on' : '')} aria-label="Search notes" aria-pressed={searching} onClick={() => { const s2 = !searching; setSearching(s2); if (!s2) setQ(''); }}><Icon name="search" /></button>}
      below={<>
        {searching && <label class="nw-search"><Icon name="search" /><input autoFocus value={q} placeholder="Search notes" aria-label="Search notes"
          onInput={e => setQ((e.target as HTMLInputElement).value)} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setSearching(false); setQ(''); } }} /></label>}
        {usedFolders.length > 0 && <div class="nw-chips" role="tablist" aria-label="Folders">
          <button role="tab" aria-selected={!folder} class="chip" onClick={() => setFolder(null)}>All<span class="chip-n">{notes.value.length}</span></button>
          {usedFolders.map(f => <button key={f.id} role="tab" aria-selected={folder === f.id} class="chip" style={{ '--c': courseColor(f.course_id) }} onClick={() => setFolder(folder === f.id ? null : f.id)}>
            <Icon name="folder" />{f.name}<span class="chip-n">{notes.value.filter(n => n.folder_id === f.id).length}</span></button>)}
        </div>}
      </>}>
      {!words.length && <Composer key="compose" />}
      {pinned.length > 0 && <h3 class="nw-h">Pinned</h3>}
      {pinned.length > 0 && <div class="nw-grid">{pinned.map(n => <InlineNote key={n.id} n={n} />)}</div>}
      {pinned.length > 0 && rest.length > 0 && <h3 class="nw-h">Others</h3>}
      {rest.length > 0 && <div class="nw-grid">{rest.map(n => <InlineNote key={n.id} n={n} />)}</div>}
      {!list.length && (words.length ? <p class="nw-empty">No notes match “{q}”.</p> : <p class="nw-empty">Notes you take show up here, ready to edit. Anything: what to ask a teacher, a reading list, a plan for the weekend.</p>)}
    </FloatWin>
  );
}

/** The button in the top bar that opens and closes the window. */
export function NotesButton() {
  return <button class={'iconbtn' + (notesOpen.value ? ' on' : '')} aria-label="Notes" aria-pressed={notesOpen.value} title="Notes (N)" onClick={() => (notesOpen.value = !notesOpen.value)}><Icon name="note" /></button>;
}

// ---------- a folder's page ----------
export function FolderPage({ folderId }: { folderId: string }) {
  const f = folders.value.find(x => x.id === folderId);
  if (!f) return <div class="page narrow"><div class="empty" style={{ marginTop: 40 }}><h3>That folder isn't here anymore</h3><a class="btn" href={href('/')}>Go to Today</a></div></div>;
  const list = sorted(notes.value.filter(n => n.folder_id === f.id));
  return (
    <div>
      <Hero page="notes" title={f.name} sub={folderSub(f)}>
        <div class="hero-actions"><button class="btn" onClick={e => openMenu(e, folderPageMenu(f))}><Icon name="more" />Folder</button></div>
      </Hero>
      <div class="page folder-page">
        <FolderTasks f={f} />
        <h2 class="notes-h">Notes</h2>
        <div class="nw-grid page-grid">
          <Composer folderId={f.id} courseId={f.course_id} />
          {list.map(n => <InlineNote key={n.id} n={n} showFolder={false} />)}
        </div>
      </div>
    </div>
  );
}

function folderSub(f: Folder): string {
  const parts = assignments.value.filter(a => a.folder_id === f.id && !a.hidden);
  const done = parts.filter(a => a.status === 'done').length;
  const c = f.course_id ? courseShort(courseById.value.get(f.course_id)) : null;
  return [c, parts.length ? `${done} of ${parts.length} tasks done` : 'No tasks yet'].filter(Boolean).join(', ');
}

function folderPageMenu(f: Folder): MenuItem[] {
  const open = assignments.value.filter(a => a.folder_id === f.id && a.status !== 'done').map(a => a.id);
  const base = folderMenu(f, open).filter(m => m.label !== 'Select parts' && !m.label.startsWith('Ungroup') && !m.sep);
  return [
    ...base.filter(m => open.length || !m.label.startsWith('Mark')),
    { label: 'Class', heading: true },
    { label: 'No class', on: !f.course_id, run: () => setFolderClass(f, null) },
    ...visibleCourses.value.map(c => ({ label: courseShort(c), on: f.course_id === c.id, run: () => setFolderClass(f, c.id) })),
    { sep: true, label: '' },
    { label: 'Delete folder (keep its tasks and notes)', icon: 'trash', danger: true, run: async () => {
      if (await askConfirm(`Delete ${f.name}?`, { body: 'Its tasks and notes stay; they just won\'t be in a folder.', ok: 'Delete folder', danger: true })) {
        for (const n of notes.value.filter(x => x.folder_id === f.id)) put(notes, { ...n, folder_id: null });
        await removeFolder(f); go('/');
      }
    } },
  ];
}

async function setFolderClass(f: Folder, courseId: string | null) {
  put(folders, { ...f, course_id: courseId });
  try { put(folders, await backend.update<Folder>('folders', { id: f.id }, { course_id: courseId })); } catch (e) { put(folders, f); fail(e); }
}

/** A folder's tasks: what's left first, finished ones folded away. */
function FolderTasks({ f }: { f: Folder }) {
  const [showDone, setShowDone] = useState(false);
  const root = useRef<HTMLElement>(null);
  useLayoutEffect(() => { play(root.current); });
  const t = today.value;
  const mine = rows.value.filter(r => r.a.folder_id === f.id).sort((x, y) => (x.dueMs ?? 9e15) - (y.dueMs ?? 9e15));
  const open = mine.filter(r => r.a.status !== 'done'), done = mine.filter(r => r.a.status === 'done');
  return (
    <section class="folder-tasks" ref={root}>
      <h2 class="notes-h">Tasks</h2>
      {mine.length === 0 ? <p class="small muted folder-empty">No tasks in this folder. On Today, choose Select, pick the parts of the job, then Folder.</p> : <>
        {open.map((r, i) => <TaskRow key={r.a.id} r={r} t={t} i={i} plain />)}
        {!open.length && <p class="small muted folder-empty">Everything in this folder is done.</p>}
        {done.length > 0 && <div class={'done-today' + (showDone ? '' : ' shut')} data-flip="done"><button class="done-toggle" onClick={() => setShowDone(!showDone)} aria-expanded={showDone}><span class="done-pip"><Icon name="check" /></span>{done.length} done<Icon name="down" class="chev" /></button></div>}
        {showDone && done.map((r, i) => <TaskRow key={r.a.id} r={r} t={t} i={i} />)}
      </>}
    </section>
  );
}
