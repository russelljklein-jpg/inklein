/**
 * Course documents on a class page. Inklein finds and reads them by itself on every sync (course expectations
 * for the grading, unit syllabi and calendars for dated work), so this is only where a student looks when
 * something seems off:
 *  - DocsLine: one quiet line under the grade saying where the grading came from and what's being watched.
 *  - CourseDocs: every document Inklein found, what it took from each, and the last-resort controls
 *    (add a document, upload a copy of a PDF, don't use one, use one for grading, check again).
 */
import { useRef, useState } from 'preact/hooks';
import { addDocLink, chooseDocs, connectGoogle, ignoreDoc, integrationFor, outcomeText, recheckDocs, uploadDoc, useDocForGrading, type DocOutcome } from '../data/actions';
import { courses, docs, now } from '../data/store';
import type { ClassDoc } from '../data/types';
import { courseById, courseShort, setupOf } from '../lib/derive';
import { countsTogether } from '@core/periods';
import { ago } from '../lib/format';
import type { Grading } from '@core/coursedocs';
import { Icon } from '../ui/icons';
import { Callout, Modal } from '../ui/kit';

const classDocs = (courseId: string) => docs.value.filter(d => d.course_id === courseId);
const KIND_ICON: Record<ClassDoc['kind'], string> = { doc: 'doc', sheet: 'grid', slides: 'spread', pdf: 'doc', word: 'doc', other: 'link' };

/** The one line under a class's grade: where its grading came from, and that Inklein is watching its documents. */
export function DocsLine({ courseId, onOpen }: { courseId: string; onOpen: () => void }) {
  const su = setupOf(courseId);
  const list = classDocs(courseId).filter(d => !d.ignored);
  const work = list.reduce((a, d) => a + d.work_added, 0);
  const busy = list.some(d => d.status === 'new' || d.status === 'reading');
  const checked = list.map(d => d.checked_at).filter(Boolean).sort().reverse()[0] ?? null;
  const icon = su.kind === 'document' ? 'doc' : su.kind === 'classroom' ? 'classroom' : su.kind === 'reading' ? 'sync' : su.kind === 'yours' ? 'edit' : su.kind === 'standards' ? 'scale' : 'info';
  // The teacher's gradebook, read on every sync once it's linked: when it was last read, and that the grade follows it.
  const c = courses.value.find(x => x.id === courseId);
  const problem = c?.gradebook_url ? c.gradebook_error : null;
  const book = c?.gradebook_url && !problem && c.gradebook_checked_at ? `gradebook read ${ago(c.gradebook_checked_at, now.value)}${c.gradebook_summary?.letter ? `, says ${c.gradebook_summary.letter}` : ''}` : null;
  const sub = [list.length ? `${list.length} document${list.length === 1 ? '' : 's'}` : null, work ? `${work} assignment${work === 1 ? '' : 's'} from them` : null,
    busy ? 'reading now' : checked ? `checked ${ago(checked, now.value)}` : null, book].filter(Boolean).join(' · ');
  return (
    <button class={'docs-line ' + su.kind} onClick={onOpen} title={su.detail}>
      <Icon name={icon} />
      <span class="grow"><b>{su.label}</b>{sub && <span class="faint"> {sub}</span>}{problem && <span class="docs-problem">Gradebook: {problem}</span>}</span>
      <Icon name="chevron" />
    </button>
  );
}

const STATUS: Record<ClassDoc['status'], string> = {
  new: 'Reading soon', reading: 'Reading now', read: '', waiting: 'Waiting to be read', needs_copy: 'Can\'t read this kind of file', no_access: 'Needs your OK', unreadable: 'Can\'t read',
};

function gradingSummary(g: Grading): string {
  if (g.system) return g.system === 'bio' ? 'Biology department standards' : 'World Language department standards';
  if (g.method === 'points') return 'Total points';
  if (g.method === 'standards') return g.categories.map(c => `${c.name} ×${c.multiplier ?? 1}`).join(', ');
  return g.categories.filter(c => !c.extraCredit).map(c => `${c.name} ${c.weight ?? '?'}%`).join(', ');
}

/** What Inklein took from a document, in a few words. */
function usedText(d: ClassDoc): string {
  if (d.ignored) return d.status === 'needs_copy' ? 'Your uploaded copy is used instead' : 'Not used (you turned it off)';
  if (d.role === 'gradebook') return d.used_for.includes('gradebook') ? 'Teacher\'s gradebook: your grades are filled in from it on every sync' : d.last_error ?? 'A gradebook, but your row wasn\'t found';
  const parts = [d.used_for.includes('grading') ? 'Sets the grading' : d.grading && d.grading.confidence >= 0.8 ? 'Has a grading breakdown' : '',
    d.work_added ? `${d.work_added} assignment${d.work_added === 1 ? '' : 's'}` : d.work_count ? `${d.work_count} dated item${d.work_count === 1 ? '' : 's'}, none to add (already past or in Classroom)` : ''].filter(Boolean);
  if (parts.length) return parts.join(' · ');
  if (d.status === 'read') return 'Nothing about grading or due dates';
  return '';
}

export function CourseDocs({ courseId, onClose, onAdjust }: { courseId: string; onClose: () => void; onAdjust: () => void }) {
  const c = courseById.value.get(courseId);
  const su = setupOf(courseId);
  const list = classDocs(courseId).sort((a, b) => Number(a.ignored) - Number(b.ignored) || (b.used_for.length - a.used_for.length) || (a.title ?? '').localeCompare(b.title ?? ''));
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const replacing = useRef<string | undefined>(undefined);
  const docsOk = integrationFor('drive')?.status === 'connected';
  const run = async (key: string, f: () => Promise<DocOutcome | boolean | null | void>) => {
    setBusy(key); setSaid(null);
    const r = await f();
    setBusy(null);
    if (r && typeof r === 'object') setSaid(outcomeText(r));
  };
  const onFile = async (e: Event) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = '';
    if (f) await run('upload', () => uploadDoc(courseId, f, replacing.current));
    replacing.current = undefined;
  };
  const using = list.find(d => d.used_for.includes('grading'));
  const waiting = list.filter(d => !d.ignored && d.status === 'no_access' && !(['doc', 'sheet', 'slides'] as string[]).includes(d.kind));
  const others = list.filter(d => !d.ignored && d !== using && d.grading && d.grading.confidence >= 0.8);
  return (
    <Modal wide title={`${c ? courseShort(c) : 'Class'} course documents`} onClose={onClose}
      foot={<button class="btn" onClick={onClose}>Done</button>}>
      <p class="small muted">Inklein finds these in Google Classroom and reads them by itself: course expectations and syllabi for how the class is graded, unit syllabi and calendars for homework and due dates. It checks them for changes and adds new work as your teacher posts it. You don't need to do anything here.</p>

      <section class="cd-grading">
        <h3>How it's graded</h3>
        <p><b>{su.label}</b></p>
        <p class="small muted">{su.detail}</p>
        {using?.grading && <p class="small">{gradingSummary(using.grading)}{using.grading.periods ? countsTogether({ preset: 'custom', nodes: using.grading.periods }) === true ? '. All of a semester\'s work counts together.' : countsTogether({ preset: 'custom', nodes: using.grading.periods }) === false ? '. Each quarter is graded on its own, then combined.' : '. Grading periods from the document too.' : ''}</p>}
        <div class="cd-actions">
          <button class="btn small" onClick={onAdjust}><Icon name="edit" />Adjust the grading</button>
          {others.map(d => <button key={d.id} class="btn small" disabled={!!busy} onClick={() => run('g' + d.id, () => useDocForGrading(courseId, d.id))}>Use "{d.title}" instead</button>)}
        </div>
      </section>

      {docsOk && waiting.length > 0 && <Callout tone="warn">{waiting.length === 1 ? 'One PDF or Word file needs' : `${waiting.length} PDF or Word files need`} your OK before Inklein can read {waiting.length === 1 ? 'it' : 'them'}. <button class="link" disabled={!!busy} onClick={() => run('pick', () => chooseDocs(courseId))}>{busy === 'pick' ? 'Opening…' : 'Choose them in Google'}</button>. Google lets Inklein open PDF and Word files only after you choose them.</Callout>}
      {!docsOk && <Callout tone="warn">Inklein can't open Google Docs in this class yet. <button class="link" onClick={() => connectGoogle('drive', `/grades/${courseId}`)}>Allow Inklein to read class documents</button></Callout>}

      <section>
        <div class="cd-head"><h3>Documents</h3>
          <button class="btn ghost small" disabled={!!busy} onClick={() => run('recheck', () => recheckDocs(courseId))}><Icon name="sync" />{busy === 'recheck' ? 'Checking…' : 'Check again now'}</button></div>
        {!list.length ? <p class="small muted">{c?.source === 'classroom' ? 'No course documents in this class in Classroom yet. Inklein looks again on every sync.' : 'This class isn\'t from Classroom. Add its syllabus or course expectations below.'}</p>
          : <ul class="cd-list">
            {list.map(d => {
              const st = d.status === 'no_access' && (['doc', 'sheet', 'slides'] as string[]).includes(d.kind) ? 'Can\'t open' : STATUS[d.status];
              return (
                <li key={d.id} class={d.ignored ? 'off' : ''}>
                  <Icon name={KIND_ICON[d.kind]} />
                  <div class="grow">
                    <div class="cd-title">{d.url ? <a href={d.url} target="_blank" rel="noreferrer">{d.title ?? 'Untitled document'}</a> : <span>{d.title ?? 'Uploaded document'}</span>}
                      {st && <span class={'cd-tag' + (d.status === 'needs_copy' || d.status === 'no_access' || d.status === 'unreadable' ? ' warn' : '')}>{st}</span>}</div>
                    <div class="xs muted">{usedText(d)}{d.checked_at && !d.ignored ? `${usedText(d) ? ' · ' : ''}checked ${ago(d.checked_at, now.value)}` : ''}</div>
                    {d.status === 'needs_copy' && !d.ignored && <div class="xs">Inklein can't read this kind of file. <button class="link" disabled={!!busy} onClick={() => { replacing.current = d.id; pick.current?.click(); }}>Upload a copy</button></div>}
                    {d.status === 'no_access' && !d.ignored && (['doc', 'sheet', 'slides'] as string[]).includes(d.kind) && <div class="xs">Your Google account can't open this file. Ask your teacher to share it with you, or upload a copy.</div>}
                    {d.status === 'no_access' && !d.ignored && !(['doc', 'sheet', 'slides'] as string[]).includes(d.kind) && <div class="xs">Inklein can open this only once you choose it. <button class="link" disabled={!!busy} onClick={() => run('pick', () => chooseDocs(courseId, [d.file_id]))}>Choose it in Google</button></div>}
                  </div>
                  <button class="link small" disabled={!!busy} onClick={() => ignoreDoc(courseId, d.id, !d.ignored)}>{d.ignored ? 'Use it' : 'Don\'t use'}</button>
                </li>
              );
            })}
          </ul>}
      </section>

      <section class="cd-add">
        <h3>Add a document</h3>
        <p class="xs muted">Only if Inklein missed one, or your teacher shares it somewhere other than Classroom.</p>
        <form class="cd-link" onSubmit={e => { e.preventDefault(); if (link.trim()) run('link', async () => { const r = await addDocLink(courseId, link.trim()); if (r) setLink(''); return r; }); }}>
          <input class="input" type="url" inputMode="url" placeholder="Paste a Google Docs, Sheets or Slides link" value={link} onInput={e => setLink((e.target as HTMLInputElement).value)} aria-label="Document link" />
          <button class="btn small" type="submit" disabled={!link.trim() || !!busy}>{busy === 'link' ? 'Reading…' : 'Add'}</button>
        </form>
        {docsOk && <button class="btn ghost small" disabled={!!busy} onClick={() => run('pick', () => chooseDocs(courseId))}><Icon name="doc" />Choose from Google Drive</button>}
        <button class="btn ghost small" disabled={!!busy} onClick={() => { replacing.current = undefined; pick.current?.click(); }}><Icon name="upload" />{busy === 'upload' ? 'Reading…' : 'Upload a PDF or Word file'}</button>
        <input ref={pick} type="file" accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain" hidden onChange={onFile} />
        {said && <p class="small" role="status">{said}</p>}
      </section>
    </Modal>
  );
}
