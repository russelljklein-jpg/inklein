/** Search everything: assignments, classes and folders. Opens with the search button, / or ⌘K. The app's other keys are heard here too. */
import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { folders, notes } from '../data/store';
import { courseColor, courseName, courseShort, courseById, dueDayOf, liveAssignments, today, visibleCourses } from '../lib/derive';
import { dayLabel } from '../lib/format';
import { onUndoKey } from '../data/undo';
import { Icon } from '../ui/icons';
import { asking } from '../ui/kit';
import { go } from '../ui/router';
import { openAssignment } from './assignment';
import { GUIDES, GuideLink } from './guides';
import { notesOpen, showNote, textOf } from './notes';

export const searchOpen = signal(false);

if (typeof addEventListener === 'function') addEventListener('keydown', e => {
  const typing = (e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]');
  if (e.key.toLowerCase() === 'z') onUndoKey(e, searchOpen.value || !!asking.value);
  else if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) { e.preventDefault(); searchOpen.value = true; }
  else if (e.key === 'n' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); notesOpen.value = !notesOpen.value; }
});

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function Search() {
  const [q, setQ] = useState('');
  const [k, setK] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (searchOpen.value) { setQ(''); setK(0); setTimeout(() => input.current?.focus(), 30); } }, [searchOpen.value]);
  if (!searchOpen.value) return null;
  const close = () => (searchOpen.value = false);
  const words = norm(q).split(/\s+/).filter(Boolean);
  const hit = (...s: (string | null | undefined)[]) => { const h = norm(s.filter(Boolean).join(' ')); return words.every(w => h.includes(w)); };
  const t = today.value;
  type R = { key: string; title: string; sub: string; color: string; icon: string; run: () => void };
  const res: R[] = !words.length ? [] : [
    ...visibleCourses.value.filter(c => hit(courseName(c), c.teacher)).map(c => ({ key: 'c' + c.id, title: courseName(c), sub: 'Class', color: courseColor(c.id), icon: 'grades', run: () => go(`/grades/${c.id}`) })),
    ...folders.value.filter(f => hit(f.name)).map(f => ({ key: 'f' + f.id, title: f.name, sub: 'Folder', color: courseColor(f.course_id), icon: 'folder', run: () => go('/notes/' + f.id) })),
    ...notes.value.filter(n => hit(n.title, textOf(n.body))).map(n => ({ key: 'n' + n.id, title: n.title || textOf(n.body).slice(0, 60) || 'Untitled note', sub: 'Note', color: courseColor(n.course_id), icon: 'doc', run: () => showNote(n.id) })),
    ...liveAssignments.value.filter(a => hit(a.title, courseShort(courseById.value.get(a.course_id ?? '')), a.kind))
      .sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || (dueDayOf(a) ?? 'z').localeCompare(dueDayOf(b) ?? 'z'))
      .map(a => ({ key: a.id, title: a.title, sub: [courseShort(courseById.value.get(a.course_id ?? '')), dueDayOf(a) ? 'due ' + dayLabel(dueDayOf(a)!, t).replace(/^(Today|Tomorrow|Yesterday)$/, w => w.toLowerCase()) : null, a.status === 'done' ? 'done' : null].filter(Boolean).join(', '), color: courseColor(a.course_id), icon: 'check', run: () => (openAssignment.value = a.id) })),
  ].slice(0, 30);
  // Guides go last, and still show when someone's own work fills the list.
  res.push(...Object.values(GUIDES).filter(g => q.trim().length > 2 && hit(g.title, g.words, 'guide help how to')).map(g => ({ key: g.path, title: g.title, sub: 'Guide', color: 'var(--ink-3)', icon: 'help', run: () => window.open(g.path, '_blank', 'noopener') })));
  const pick = (r?: R) => { if (!r) return; close(); r.run(); };
  return (
    <div class="modal-wrap search-wrap" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
      <div class="modal search" role="dialog" aria-modal="true" aria-label="Search">
        <div class="search-in">
          <Icon name="search" />
          <input ref={input} value={q} placeholder="Search assignments, notes, classes, folders" aria-label="Search"
            onInput={e => { setQ((e.target as HTMLInputElement).value); setK(0); }}
            onKeyDown={e => { if (e.key === 'Escape') close(); else if (e.key === 'ArrowDown') { e.preventDefault(); setK(Math.min(k + 1, res.length - 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setK(Math.max(0, k - 1)); } else if (e.key === 'Enter') pick(res[k]); }} />
          <button class="btn small ghost" onClick={close}>Close</button>
        </div>
        {words.length > 0 && <div class="results" role="listbox">
          {res.length ? res.map((r, i) => (
            <button key={r.key} role="option" aria-selected={i === k} class="result" style={{ '--c': r.color }} onMouseEnter={() => setK(i)} onClick={() => pick(r)}>
              <span class="ri"><Icon name={r.icon} /></span><span class="grow"><b>{r.title}</b><small>{r.sub}</small></span>
            </button>)) : <p class="small muted" style={{ padding: 16 }}>Nothing matches “{q}”. Looking for how to do something? <GuideLink>See the guides</GuideLink></p>}
        </div>}
      </div>
    </div>
  );
}
