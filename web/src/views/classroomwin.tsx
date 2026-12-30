/**
 * Classroom work, inside Inklein: the instructions, the due date and points, and the attached files, with
 * Google Drive files, Docs, Slides, Sheets, Forms and videos previewed right in the window.
 *
 * Google doesn't let Classroom itself be shown inside another site, so turning work in still happens on
 * Classroom: one button opens it beside Inklein.
 */
import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { assignments, tz } from '../data/store';
import type { Assignment } from '../data/types';
import { courseById, courseColor, courseName, today } from '../lib/derive';
import { dueText, num } from '../lib/format';
import { openBeside } from '../lib/side';
import { FloatWin } from '../ui/floatwin';
import { Icon } from '../ui/icons';

export const viewing = signal<string | null>(null);

/** Open a Classroom assignment in the in-app window. A held ⌘/Ctrl/Shift, or a middle click, opens Classroom itself. */
export function viewInApp(a: Assignment, e?: MouseEvent): boolean {
  if (e && (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1)) return false;
  e?.preventDefault(); e?.stopPropagation();
  viewing.value = a.id;
  return true;
}

type Mat = Assignment['materials'][number] & { driveId?: string };
/** A URL Google allows inside a frame for this file, or null when it has to open in its own tab. */
export function previewOf(m: Mat): string | null {
  const u = m.url ?? '';
  const id = m.driveId ?? /\/d\/([\w-]{20,})/.exec(u)?.[1] ?? /[?&]id=([\w-]{20,})/.exec(u)?.[1];
  if (/docs\.google\.com\/document\//.test(u) && id) return `https://docs.google.com/document/d/${id}/preview`;
  if (/docs\.google\.com\/presentation\//.test(u) && id) return `https://docs.google.com/presentation/d/${id}/preview`;
  if (/docs\.google\.com\/spreadsheets\//.test(u) && id) return `https://docs.google.com/spreadsheets/d/${id}/preview`;
  if (/docs\.google\.com\/forms\//.test(u)) return u.includes('embedded=true') ? u : u + (u.includes('?') ? '&' : '?') + 'embedded=true';
  if (m.type === 'drive' && id) return `https://drive.google.com/file/d/${id}/preview`;
  const yt = /(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/|youtube\.com\/embed\/)([\w-]{6,})/.exec(u)?.[1];
  if (yt) return `https://www.youtube-nocookie.com/embed/${yt}`;
  return null;
}
const KIND: Record<string, string> = { drive: 'Drive file', link: 'Link', video: 'Video', form: 'Form' };
const kindOf = (m: Mat) => /document\//.test(m.url ?? '') ? 'Google Doc' : /presentation\//.test(m.url ?? '') ? 'Slides' : /spreadsheets\//.test(m.url ?? '') ? 'Sheet' : KIND[m.type] ?? 'File';

const STATE: Record<string, string> = { TURNED_IN: 'Turned in', RETURNED: 'Returned', RECLAIMED_BY_STUDENT: 'Unsubmitted', CREATED: 'Assigned', NEW: 'Assigned' };

/** Teacher instructions as written: paragraphs kept, web addresses made into links. */
export function Instructions({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g);
  return <div class="cw-text">{parts.map((p, i) => i % 2 ? <a key={i} href={p} target="_blank" rel="noopener">{p}</a> : p)}</div>;
}

/** The files attached to the work, one previewed at a time. */
export function Materials({ mats, first = null }: { mats: Mat[]; first?: number | null }) {
  const [open, setOpen] = useState<number | null>(first);
  return <div class="cw-mats">{mats.map((m, i) => <Material key={i} m={m} open={open === i && !!previewOf(m)} onToggle={() => setOpen(open === i ? null : i)} />)}</div>;
}

function Material({ m, open, onToggle }: { m: Mat; open: boolean; onToggle: () => void }) {
  const src = previewOf(m);
  return (
    <div class={'cw-mat' + (open ? ' open' : '')}>
      <div class="cw-mat-row">
        <span class="cw-mat-ico"><Icon name={m.type === 'link' ? 'link' : m.type === 'video' ? 'play' : 'doc'} /></span>
        <span class="grow"><b>{m.title}</b><small>{kindOf(m)}</small></span>
        {src && <button class="btn small ghost" aria-expanded={open} onClick={onToggle}>{open ? 'Hide' : 'Preview'}</button>}
        {m.url && <a class="iconbtn" href={m.url} target="_blank" rel="noopener" aria-label={`Open ${m.title} in a new tab`} title="Open in a new tab"><Icon name="external" /></a>}
      </div>
      {open && src && <div class="cw-frame"><iframe src={src} title={m.title} loading="lazy" allow="autoplay; encrypted-media; fullscreen" referrerpolicy="no-referrer-when-downgrade" /></div>}
    </div>
  );
}

export function ClassroomWindow() {
  const id = viewing.value;
  const a = id ? assignments.value.find(x => x.id === id) : null;
  if (!a) return null;
  const c = a.course_id ? courseById.value.get(a.course_id) : null;
  const mats = (a.materials ?? []) as Mat[];
  const st = a.submission_state ? STATE[a.submission_state] : null;
  const late = a.late && a.status !== 'done';
  return (
    <FloatWin name="classroom" label="Classroom assignment" icon="classroom" title={courseName(c)} class="cwin" onClose={() => (viewing.value = null)}
      def={() => { const w = Math.min(640, innerWidth - 48), h = Math.min(760, innerHeight - 100); return { w, h, x: Math.max(24, (innerWidth - w) / 2), y: 70 }; }}
      tools={a.link && <a class="btn small primary" href={a.link} target="_blank" rel="noopener" onClick={e => openBeside(a.link!, e)}><Icon name="external" />Turn in on Classroom</a>}>
      <div class="cw-top" style={{ '--c': courseColor(a.course_id) }}>
        <h2 class="cw-title">{a.title}</h2>
        <div class="cw-facts">
          <span><Icon name="clock" />{a.due_at || a.due_date ? dueText(a, today.value, tz.value) : 'No due date'}</span>
          {a.max_points != null && <span>{num(a.max_points)} points</span>}
          {st && <span class={'cw-state' + (late ? ' bad' : a.submission_state === 'TURNED_IN' || a.submission_state === 'RETURNED' ? ' good' : '')}>{late ? 'Missing' : st}</span>}
        </div>
      </div>
      {a.description?.trim() ? <section class="cw-sec"><h3>Instructions</h3><Instructions text={a.description} /></section>
        : <p class="cw-none">No instructions from the teacher.</p>}
      {mats.length > 0 && <section class="cw-sec">
        <h3>Attached</h3>
        <Materials key={a.id} mats={mats} first={0} />
        <p class="cw-hint">Previews use your Google sign-in in this browser. If one asks you to sign in or request access, open it in a new tab instead.</p>
      </section>}
    </FloatWin>
  );
}
