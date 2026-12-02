/**
 * Notes and folders. Quick notes and sticky notes, saved as you type. Folders live here too: a folder
 * holds the parts of a big job (its tasks) and any notes for it, so everything for that job is in one place.
 */
import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { assignments, backend, drop, folders, notes, now, put, toast } from '../data/store';
import type { Folder, Note, NoteColor } from '../data/types';
import { courseById, courseColor, courseShort, today, visibleCourses } from '../lib/derive';
import { ago } from '../lib/format';
import { capture } from '../lib/motion';
import { rows } from '../lib/work';
import { Hero } from '../ui/bits';
import { Icon } from '../ui/icons';
import { Panel, askConfirm, askText, openMenu, type MenuItem } from '../ui/kit';
import { go, href } from '../ui/router';
import { folderMenu, newFolder, removeFolder, renameFolder } from './folders';
import { TaskRow } from './today';

export const COLORS: { id: NoteColor; label: string; hex: string }[] = [
  { id: 'yellow', label: 'Yellow', hex: '#f0c23b' }, { id: 'orange', label: 'Orange', hex: '#ef8a3c' },
  { id: 'pink', label: 'Pink', hex: '#ec7aa6' }, { id: 'purple', label: 'Purple', hex: '#9b7ae8' },
  { id: 'blue', label: 'Blue', hex: '#4f97e8' }, { id: 'green', label: 'Green', hex: '#4cbb7f' }, { id: 'gray', label: 'Gray', hex: '#9a9a9a' },
];
const hexOf = (c: NoteColor | null) => COLORS.find(x => x.id === c)?.hex ?? null;

/** The note open in the editor. A new note has no id until there's something in it. */
export const editing = signal<{ id: string | null; folder_id: string | null; course_id: string | null } | null>(null);
export const newNote = (folder_id: string | null = null, course_id: string | null = null) => { editing.value = { id: null, folder_id, course_id }; };

const fail = (e: unknown) => toast((e as Error).message || 'That didn\'t save.', { tone: 'error' });
const sorted = (list: Note[]) => [...list].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updated_at.localeCompare(a.updated_at));
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export async function deleteNote(n: Note) {
  capture(document.querySelector('.page'));
  drop(notes, n.id);
  try {
    await backend.remove('notes', { id: n.id });
    toast(`Deleted ${n.title || 'note'}`, { action: { label: 'Undo', run: async () => {
      try { const { id: _id, user_id: _u, created_at: _c, updated_at: _up, ...rest } = n; put(notes, await backend.insert<Note>('notes', rest)); } catch (e) { fail(e); }
    } } });
  } catch (e) { put(notes, n); fail(e); }
}

async function patchNote(n: Note, patch: Partial<Note>) {
  put(notes, { ...n, ...patch });
  try { put(notes, await backend.update<Note>('notes', { id: n.id }, patch)); } catch (e) { put(notes, n); fail(e); }
}

function noteMenu(n: Note): MenuItem[] {
  return [
    { label: n.pinned ? 'Unpin' : 'Pin to the top', icon: 'flag', run: () => patchNote(n, { pinned: !n.pinned }) },
    { heading: true, label: 'Color' },
    ...[{ id: null, label: 'No color' }, ...COLORS].map(c => ({ label: c.label, on: n.color === c.id, run: () => patchNote(n, { color: c.id as NoteColor | null }) })),
    { sep: true, label: '' },
    { label: 'Delete', icon: 'trash', danger: true, run: () => deleteNote(n) },
  ];
}

// ---------- the page ----------
export function NotesView({ folderId }: { folderId?: string }) {
  const [q, setQ] = useState('');
  const f = folderId ? folders.value.find(x => x.id === folderId) : null;
  if (folderId && !f) return <div class="page narrow"><div class="empty" style={{ marginTop: 40 }}><h3>That folder isn't here anymore</h3><a class="btn" href={href('/notes')}>All notes</a></div></div>;
  const words = norm(q).split(/\s+/).filter(Boolean);
  const hit = (n: Note) => { const h = norm(`${n.title} ${n.body} ${courseShort(courseById.value.get(n.course_id ?? ''))}`); return words.every(w => h.includes(w)); };
  const list = sorted(notes.value.filter(n => (!f || n.folder_id === f.id) && hit(n)));
  const total = notes.value.length;
  return (
    <div>
      <Hero page="notes" title={f ? f.name : 'Notes'} sub={f ? folderSub(f) : `${total} ${total === 1 ? 'note' : 'notes'}, ${folders.value.length} ${folders.value.length === 1 ? 'folder' : 'folders'}`} />
      <div class="page notes-page">
        <Sidebar current={f?.id ?? null} />
        <div class="notes-main">
          <div class="notes-tools">
            <label class="notes-search"><Icon name="search" /><input value={q} placeholder={f ? `Search ${f.name}` : 'Search notes'} aria-label="Search notes" onInput={e => setQ((e.target as HTMLInputElement).value)} /></label>
            <button class="btn primary" onClick={() => newNote(f?.id ?? null, f?.course_id ?? null)}><Icon name="plus" />New note</button>
            {f && <button class="iconbtn" aria-label={`More for ${f.name}`} onClick={e => openMenu(e, folderPageMenu(f))}><Icon name="more" /></button>}
          </div>
          {f && <FolderTasks f={f} />}
          {f && <h2 class="notes-h">Notes</h2>}
          {list.length ? <div class="note-grid">{list.map(n => <NoteCard key={n.id} n={n} showFolder={!f} />)}</div>
            : words.length ? <p class="small muted" style={{ padding: '18px 2px' }}>No notes match “{q}”.</p>
            : <div class="empty"><h3>{f ? 'No notes in this folder yet' : 'No notes yet'}</h3><p class="small">{f ? 'Notes you add here stay with this folder\'s tasks.' : 'Jot down anything: what to ask a teacher, a reading list, a plan for the weekend.'}</p>
              <button class="btn" onClick={() => newNote(f?.id ?? null, f?.course_id ?? null)}><Icon name="plus" />New note</button></div>}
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
        await removeFolder(f); go('/notes');
      }
    } },
  ];
}

async function setFolderClass(f: Folder, courseId: string | null) {
  put(folders, { ...f, course_id: courseId });
  try { put(folders, await backend.update<Folder>('folders', { id: f.id }, { course_id: courseId })); } catch (e) { put(folders, f); fail(e); }
}

function Sidebar({ current }: { current: string | null }) {
  const count = (id: string) => notes.value.filter(n => n.folder_id === id).length + assignments.value.filter(a => a.folder_id === id && !a.hidden && a.status !== 'done').length;
  const list = [...folders.value].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <nav class="notes-side" aria-label="Folders">
      <a class="side-item" href={href('/notes')} aria-current={current === null ? 'page' : undefined}><Icon name="list" /><span class="grow">All notes</span><small>{notes.value.length}</small></a>
      <div class="side-h">Folders</div>
      {list.map(f => (
        <a key={f.id} class="side-item" href={href('/notes/' + f.id)} aria-current={current === f.id ? 'page' : undefined} style={{ '--c': courseColor(f.course_id) }}
          onContextMenu={e => openMenu(e, [{ label: 'Rename', icon: 'edit', run: async () => { const n = await askText('Rename folder', f.name); if (n) renameFolder(f, n); } }])}>
          <Icon name="folder" /><span class="grow">{f.name}</span><small>{count(f.id) || ''}</small>
        </a>))}
      <button class="side-item add" onClick={() => (newFolder.value = { ids: [], course_id: null })}><Icon name="plus" /><span class="grow">New folder</span></button>
    </nav>
  );
}

/** A folder's tasks: what's left first, finished ones folded away. */
function FolderTasks({ f }: { f: Folder }) {
  const [showDone, setShowDone] = useState(false);
  const t = today.value;
  const mine = rows.value.filter(r => r.a.folder_id === f.id).sort((x, y) => (x.dueMs ?? 9e15) - (y.dueMs ?? 9e15));
  const open = mine.filter(r => r.a.status !== 'done'), done = mine.filter(r => r.a.status === 'done');
  return (
    <section class="folder-tasks">
      <h2 class="notes-h">Tasks</h2>
      {mine.length === 0 ? <p class="small muted folder-empty">No tasks in this folder. On Today, choose Select, pick the parts of the job, then Folder.</p> : <>
        {open.map((r, i) => <TaskRow key={r.a.id} r={r} t={t} i={i} />)}
        {!open.length && <p class="small muted folder-empty">Everything in this folder is done.</p>}
        {done.length > 0 && <div class={'done-today' + (showDone ? '' : ' shut')}><button class="done-toggle" onClick={() => setShowDone(!showDone)} aria-expanded={showDone}><span class="done-pip"><Icon name="check" /></span>{done.length} done<Icon name="down" class="chev" /></button></div>}
        {showDone && done.map((r, i) => <TaskRow key={r.a.id} r={r} t={t} i={i} />)}
      </>}
    </section>
  );
}

function NoteCard({ n, showFolder }: { n: Note; showFolder: boolean }) {
  const c = n.course_id ? courseById.value.get(n.course_id) : null;
  const f = showFolder && n.folder_id ? folders.value.find(x => x.id === n.folder_id) : null;
  const hex = hexOf(n.color);
  return (
    <article class={'note-card' + (hex ? ' tinted' : '')} style={hex ? { '--nc': hex } : undefined}
      onContextMenu={e => openMenu(e, noteMenu(n))}>
      <button class="note-open" onClick={() => (editing.value = { id: n.id, folder_id: n.folder_id, course_id: n.course_id })} aria-label={`Open note: ${n.title || 'Untitled'}`}>
        {n.title && <b class="note-title">{n.title}</b>}
        {n.body && <span class="note-body">{n.body}</span>}
        {!n.title && !n.body && <span class="note-body faint">Empty note</span>}
      </button>
      <footer class="note-foot">
        {n.pinned && <Icon name="flag" class="note-pin" />}
        {c && <span class="note-tag" style={{ '--c': courseColor(c.id) }}>{courseShort(c)}</span>}
        {f && <a class="note-tag folder" href={href('/notes/' + f.id)}><Icon name="folder" />{f.name}</a>}
        <span class="grow" />
        <span class="xs faint">{ago(n.updated_at, now.value)}</span>
        <button class="note-more" aria-label={`More for ${n.title || 'note'}`} onClick={e => openMenu(e, noteMenu(n))}><Icon name="more" /></button>
      </footer>
    </article>
  );
}

// ---------- the editor ----------
/** Saves as you type (a moment after you stop), and once more when it closes. */
export function NoteEditor() {
  const ed = editing.value;
  const existing = ed?.id ? notes.value.find(n => n.id === ed.id) ?? null : null;
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const id = useRef<string | null>(null);
  const timer = useRef(0);
  const pending = useRef<Promise<void> | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const titleRef = useRef(title); titleRef.current = title;
  const key = ed ? (ed.id ?? 'new') : null;
  useEffect(() => {
    if (!ed) return;
    id.current = ed.id; setTitle(existing?.title ?? ''); setBody(existing?.body ?? ''); setState('idle');
    setTimeout(() => (ed.id ? bodyRef.current : document.querySelector<HTMLInputElement>('.note-ed-title'))?.focus(), 60);
  }, [key]);
  useEffect(() => { const el = bodyRef.current; if (el) { el.style.height = 'auto'; el.style.height = Math.max(220, el.scrollHeight) + 'px'; } }, [body, key]);
  if (!ed) return null;
  const cur = () => id.current ? notes.value.find(n => n.id === id.current) ?? null : null;

  const save = async (patch: Partial<Note>) => {
    setState('saving');
    const run = async () => {
      try {
        const n = cur();
        if (n) put(notes, await backend.update<Note>('notes', { id: n.id }, patch));
        else {
          const made = await backend.insert<Note>('notes', { title: '', body: '', folder_id: ed.folder_id, course_id: ed.course_id, ...patch });
          id.current = made.id; put(notes, made);
        }
        setState('saved');
      } catch (e) { setState('error'); fail(e); }
    };
    pending.current = (pending.current ?? Promise.resolve()).then(run);
    await pending.current;
  };
  const later = (patch: Partial<Note>) => {
    const n = cur(); if (n) put(notes, { ...n, ...patch });
    clearTimeout(timer.current);
    setState('saving');
    timer.current = window.setTimeout(() => save({ title: titleRef.current, body: bodyRef.current?.value ?? '' }), 500);
  };
  const close = async () => {
    clearTimeout(timer.current);
    const n = cur();
    const t = title.trim(), b = body;
    if (n && (n.title !== t || n.body !== b)) await save({ title: t, body: b });
    else if (!n && (t || b.trim())) await save({ title: t, body: b });
    editing.value = null;
  };
  const n = cur();
  const set = (patch: Partial<Note>) => { if (n) patchNote(n, patch); else save({ title: title.trim(), body, ...patch }); };
  const color = n?.color ?? null;
  const folderId = n ? n.folder_id : ed.folder_id, courseId = n ? n.course_id : ed.course_id;
  return (
    <Panel title={n ? 'Note' : 'New note'} sub={state === 'saving' ? 'Saving…' : state === 'saved' || n ? `Saved${n ? ', ' + ago(n.updated_at, now.value) : ''}` : 'Saves as you type'} onClose={close}
      actions={n ? <button class="iconbtn" aria-label="More" onClick={e => openMenu(e, [
        { label: n.pinned ? 'Unpin' : 'Pin to the top', icon: 'flag', run: () => patchNote(n, { pinned: !n.pinned }) },
        { label: 'Delete', icon: 'trash', danger: true, run: () => { clearTimeout(timer.current); editing.value = null; deleteNote(n); } },
      ])}><Icon name="more" /></button> : undefined}>
      <div class="note-ed" style={color ? { '--nc': hexOf(color)! } : undefined}>
        <input class="note-ed-title" value={title} placeholder="Title" aria-label="Title" maxLength={200}
          onInput={e => { const v = (e.target as HTMLInputElement).value; setTitle(v); titleRef.current = v; later({ title: v }); }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); bodyRef.current?.focus(); } }} />
        <textarea ref={bodyRef} class="note-ed-body" value={body} placeholder="Write something…" aria-label="Note"
          onInput={e => { const v = (e.target as HTMLTextAreaElement).value; setBody(v); later({ body: v }); }} />
        <div class="note-ed-opts">
          <div class="swatches" role="radiogroup" aria-label="Color">
            <button role="radio" aria-checked={!color} class="sw none" title="No color" aria-label="No color" onClick={() => set({ color: null })} />
            {COLORS.map(c => <button key={c.id} role="radio" aria-checked={color === c.id} class="sw" title={c.label} aria-label={c.label} style={{ '--nc': c.hex }} onClick={() => set({ color: c.id })} />)}
          </div>
          <label class="field"><span>Folder</span>
            <select class="input" value={folderId ?? ''} onChange={e => { const v = (e.target as HTMLSelectElement).value || null; if (n) patchNote(n, { folder_id: v }); else editing.value = { ...ed, folder_id: v }; }}>
              <option value="">None</option>{folders.value.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select></label>
          <label class="field"><span>Class</span>
            <select class="input" value={courseId ?? ''} onChange={e => { const v = (e.target as HTMLSelectElement).value || null; if (n) patchNote(n, { course_id: v }); else editing.value = { ...ed, course_id: v }; }}>
              <option value="">None</option>{visibleCourses.value.map(c => <option key={c.id} value={c.id}>{courseShort(c)}</option>)}
            </select></label>
        </div>
      </div>
    </Panel>
  );
}
