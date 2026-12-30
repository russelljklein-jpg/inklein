/**
 * Folders and selecting several tasks at once. A folder groups the parts of one big job so the list
 * shows one row per day instead of every part. Select: shift- or ⌘-click rows, or "Select" from a task's menu.
 */
import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { okAfterDue, setDone, updateAssignment } from '../data/actions';
import { assignments, backend, drop, folders, notes, put, toast } from '../data/store';
import { toastUndo } from '../data/undo';
import type { Assignment, Folder } from '../data/types';
import { courseShort, courseById, liveAssignments, today, visibleCourses } from '../lib/derive';
import { addDays, monthDay, weekdayLong } from '../lib/format';
import { capture } from '../lib/motion';
import { Icon } from '../ui/icons';
import { Modal, askText, openMenu, type MenuItem } from '../ui/kit';
import { go } from '../ui/router';

export const selected = signal<Set<string>>(new Set());
export const selecting = signal(false);
/** Task ids waiting for a folder to be picked. */
export const folderPick = signal<string[] | null>(null);
export const newFolder = signal<{ ids: string[]; course_id: string | null } | null>(null);

export function startSelect(id?: string) { selecting.value = true; selected.value = new Set(id ? [id] : []); }
export function toggleSelect(id: string) {
  const s = new Set(selected.value);
  if (s.has(id)) s.delete(id); else s.add(id);
  selected.value = s; selecting.value = true;
}
export function clearSelect() { selecting.value = false; selected.value = new Set(); }

const fail = (e: unknown) => toast((e as Error).message || 'That didn\'t save.', { tone: 'error' });

export async function moveToFolder(ids: string[], folderId: string | null) {
  const f = folders.value.find(x => x.id === folderId);
  capture(document.querySelector('.page'));
  const prev = ids.map(id => [id, assignments.value.find(a => a.id === id)?.folder_id ?? null] as const);
  for (const id of ids) {
    const a = assignments.value.find(x => x.id === id);
    if (a) put(assignments, { ...a, folder_id: folderId });
  }
  try {
    await Promise.all(ids.map(id => backend.update<Assignment>('assignments', { id }, { folder_id: folderId })));
    toastUndo(folderId ? `${ids.length === 1 ? 'Added' : `${ids.length} added`} to ${f?.name ?? 'folder'}` : `Taken out of the folder`,
      () => Promise.all(prev.map(([id, fid]) => updateAssignment(id, { folder_id: fid }))));
  } catch (e) { for (const [id, fid] of prev) { const a = assignments.value.find(x => x.id === id); if (a) put(assignments, { ...a, folder_id: fid }); } fail(e); }
}

export async function createFolder(name: string, courseId: string | null, ids: string[]) {
  try {
    const f = await backend.insert<Folder>('folders', { name: name.trim(), course_id: courseId });
    put(folders, f);
    if (ids.length) await moveToFolder(ids, f.id);
    else toast(`Made ${f.name}`);
    return f;
  } catch (e) { fail(e); return null; }
}

export async function renameFolder(f: Folder, name: string) {
  put(folders, { ...f, name });
  try { put(folders, await backend.update<Folder>('folders', { id: f.id }, { name })); } catch (e) { put(folders, f); fail(e); }
}

/** Ungroup: the parts stay, the folder goes. */
export async function removeFolder(f: Folder) {
  capture(document.querySelector('.page'));
  const parts = assignments.value.filter(a => a.folder_id === f.id), inside = notes.value.filter(n => n.folder_id === f.id);
  drop(folders, f.id);
  for (const a of parts) put(assignments, { ...a, folder_id: null });
  for (const n of inside) put(notes, { ...n, folder_id: null });
  try { await backend.remove('folders', { id: f.id }); toast(`Ungrouped ${f.name}`); }
  catch (e) { put(folders, f); for (const a of parts) put(assignments, a); for (const n of inside) put(notes, n); fail(e); }
}

export function folderMenu(f: Folder, partIds: string[]): MenuItem[] {
  const open = liveAssignments.value.filter(a => a.folder_id === f.id && a.status !== 'done');
  return [
    { label: 'Rename', icon: 'edit', run: async () => { const n = await askText('Rename folder', f.name); if (n) renameFolder(f, n); } },
    { label: `Mark ${partIds.length > 1 ? 'these' : 'this'} done`, icon: 'check', run: () => { capture(document.querySelector('.page')); for (const id of partIds) { const a = assignments.value.find(x => x.id === id); if (a) setDone(a, true); } } },
    { label: 'Select parts', icon: 'check', run: () => { selecting.value = true; selected.value = new Set(open.map(a => a.id)); } },
    { label: 'Open folder', icon: 'folder', href: '#/notes/' + f.id },
    { sep: true, label: '' },
    { label: 'Ungroup (keep the tasks)', icon: 'close', danger: true, run: () => removeFolder(f) },
  ];
}

/** The bar that appears while tasks are selected. */
export function SelectBar() {
  if (!selecting.value) return null;
  const ids = [...selected.value], n = ids.length, t = today.value;
  const list = () => ids.map(id => assignments.value.find(a => a.id === id)).filter(Boolean) as Assignment[];
  const move = (e: MouseEvent) => openMenu(e, [
    { heading: true, label: 'Work on them' },
    ...[0, 1, 2, 3, 4, 5, 6].map(k => addDays(t, k)).map(d => ({ label: d === t ? 'Today' : d === addDays(t, 1) ? 'Tomorrow' : `${weekdayLong(d)}, ${monthDay(d)}`, run: async () => {
      if (!(await okAfterDue(list(), d))) return;
      capture(document.querySelector('.page'));
      for (const a of list()) updateAssignment(a.id, { planned_on: d });
      toast('Moved. Deadlines stay the same.'); clearSelect();
    } })),
  ], true);
  return (
    <div class="selectbar" role="toolbar" aria-label={`${n} selected`}>
      <b>{n} selected</b>
      <button class="btn small" disabled={!n} onClick={() => { capture(document.querySelector('.page')); for (const a of list()) setDone(a, true); clearSelect(); }}><Icon name="check" />Done</button>
      <button class="btn small" disabled={!n} onClick={move}><Icon name="calendar" />Move</button>
      <button class="btn small" disabled={!n} onClick={() => (folderPick.value = ids)}><Icon name="folder" />Folder</button>
      <button class="btn small ghost" onClick={clearSelect}>Cancel</button>
    </div>
  );
}

/** Pick a folder for some tasks, or make a new one. */
export function FolderPicker() {
  const ids = folderPick.value;
  if (!ids) return null;
  const close = () => (folderPick.value = null);
  const first = assignments.value.find(a => a.id === ids[0]);
  const inOne = first?.folder_id && ids.every(id => assignments.value.find(a => a.id === id)?.folder_id === first.folder_id);
  return (
    <Modal title={ids.length > 1 ? `Folder for ${ids.length} tasks` : 'Folder'} onClose={close}>
      <div class="choices">
        {folders.value.map(f => <button key={f.id} class="choice" role="radio" aria-checked={!!inOne && first?.folder_id === f.id} onClick={() => { moveToFolder(ids, f.id); close(); clearSelect(); }}>
          <b>{f.name}</b><span>{f.course_id ? courseShort(courseById.value.get(f.course_id)) + ', ' : ''}{assignments.value.filter(a => a.folder_id === f.id).length} tasks</span></button>)}
        <button class="choice" onClick={() => { newFolder.value = { ids, course_id: first?.course_id ?? null }; close(); }}><b><Icon name="plus" /> New folder</b></button>
        {inOne && <button class="choice" onClick={() => { moveToFolder(ids, null); close(); clearSelect(); }}><b>Take out of the folder</b></button>}
      </div>
    </Modal>
  );
}

/** Make a folder. From the + button there's nothing chosen yet, so pick the parts here. */
export function NewFolder() {
  const nf = newFolder.value;
  const [name, setName] = useState('');
  const [cid, setCid] = useState<string>(nf?.course_id ?? '');
  const [pick, setPick] = useState<Set<string>>(new Set(nf?.ids ?? []));
  if (!nf) return null;
  const close = () => { newFolder.value = null; setName(''); setPick(new Set()); };
  const choosing = !nf.ids.length;
  const open = liveAssignments.value.filter(a => a.status !== 'done' && (!cid || a.course_id === cid)).sort((a, b) => (a.due_at ?? a.due_date ?? 'z').localeCompare(b.due_at ?? b.due_date ?? 'z'));
  // A new folder opens, so you see where it lives and can add notes to it.
  const save = async () => { if (!name.trim()) return; const f = await createFolder(name, cid || null, [...pick]); close(); clearSelect(); if (f && !nf.ids.length) go('/notes/' + f.id); };
  return (
    <Modal title="New folder" onClose={close} foot={<><button class="btn ghost" onClick={close}>Cancel</button><button class="btn primary" disabled={!name.trim()} onClick={save}>Make folder</button></>}>
      <label class="field"><span>Name</span><input class="input" autoFocus value={name} placeholder="Gilded Age DBQ" onInput={e => setName((e.target as HTMLInputElement).value)} onKeyDown={e => e.key === 'Enter' && save()} /></label>
      <label class="field"><span>Class</span><select class="input" value={cid} onChange={e => setCid((e.target as HTMLSelectElement).value)}><option value="">Any</option>{visibleCourses.value.map(c => <option key={c.id} value={c.id}>{courseShort(c)}</option>)}</select></label>
      {choosing ? <div class="field"><span>Put in it</span>
        <div class="picklist">{open.slice(0, 40).map(a => <label key={a.id} class="pick"><input type="checkbox" checked={pick.has(a.id)} onChange={() => { const s = new Set(pick); if (s.has(a.id)) s.delete(a.id); else s.add(a.id); setPick(s); }} /><span>{a.title}</span></label>)}</div>
      </div> : <p class="small muted">{nf.ids.length} task{nf.ids.length > 1 ? 's' : ''} will go in it.</p>}
    </Modal>
  );
}
