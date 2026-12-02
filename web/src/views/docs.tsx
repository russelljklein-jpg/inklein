/**
 * Reading course documents (stage 2).
 *  - SyllabusReader: pick the syllabus, Kestrel reads it (Gemini; only that document is sent), and shows
 *    what it found. Nothing changes until "Use this".
 *  - GradebookCheck: read the teacher's linked Google Sheet and review new or changed grades before saving.
 */
import { useEffect, useState } from 'preact/hooks';
import { addGradeEntry, applyProposal, connectGoogle, integrationFor, saveGrade } from '../data/actions';
import { assignments, backend, reload, settings, toast } from '../data/store';
import type { Proposal } from '@core/syllabus';
import { courseById, courseShort, today } from '../lib/derive';
import { num } from '../lib/format';
import { fmt } from '@core/grades';
import { Icon } from '../ui/icons';
import { Modal } from '../ui/kit';

export const syllabusOn = () => !!(settings.value.features as Record<string, boolean> | undefined)?.syllabus_ai;

interface Candidate { fileId: string; title: string; url: string | null; score: number; from: string }
interface ReadResult { id: string; status: string; proposal: Proposal | null; title: string; url: string | null }
interface UploadResult { status: 'done' | 'waiting'; applied: boolean; added: number; review: { id: string; proposal: Proposal } | null; found: boolean }

function DriveNeeded({ courseId, msg, retry }: { courseId: string; msg: string; retry: () => void }) {
  const needs = /Connect Google Drive/i.test(msg) || integrationFor('drive')?.status !== 'connected';
  return (
    <div class="doc-msg">
      <p>{msg}</p>
      {needs ? <button class="btn primary" onClick={async () => { await connectGoogle('drive', `/grades/${courseId}`); retry(); }}><Icon name="drive" />Connect Google Drive</button>
        : <button class="btn" onClick={retry}>Try again</button>}
    </div>
  );
}

const METHOD: Record<string, string> = { weighted: 'Weighted categories', points: 'Total points', standards: 'Standards-based', unknown: 'Not stated' };

export function SyllabusReader({ courseId, onClose }: { courseId: string; onClose: () => void }) {
  const c = courseById.value.get(courseId);
  const [files, setFiles] = useState<Candidate[] | null>(null);
  const [pick, setPick] = useState('');
  const [link, setLink] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<ReadResult | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    setErr(''); setFiles(null);
    backend.fn<{ files: Candidate[] }>('docs', '/candidates', { courseId })
      .then(r => { setFiles(r.files); setPick(r.files.find(f => f.score > 0)?.fileId ?? r.files[0]?.fileId ?? ''); })
      .catch(e => { setErr((e as Error).message); setFiles([]); });
  }, [courseId, tries]);
  const read = async () => {
    setBusy(true); setErr('');
    try { setRes(await backend.fn<ReadResult>('docs', '/syllabus', link.trim() ? { courseId, url: link.trim() } : { courseId, fileId: pick })); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };
  const p = res?.proposal;
  const apply = async () => { if (!p || !res) return; setBusy(true); await applyProposal(courseId, p, { readId: res.id, url: res.url }); setBusy(false); onClose(); };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 6_000_000) { setErr('That file is over 6 MB. Try a smaller copy, or paste a Google Doc link.'); return; }
    setBusy(true); setErr('');
    try {
      const data = await new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => bad(new Error('Couldn\'t read that file.')); r.readAsDataURL(f); });
      const r = await backend.fn<UploadResult>('docs', '/upload', { courseId, name: f.name, mime: f.type, data });
      await reload();
      const work = r.added ? `added ${r.added} assignment${r.added === 1 ? '' : 's'} with due dates` : '';
      if (r.review) { setRes({ id: r.review.id, status: 'ok', proposal: r.review.proposal, title: f.name, url: null }); if (work) toast(`${work.charAt(0).toUpperCase() + work.slice(1)}.`); }
      else if (r.applied) { toast(`Grading set up from ${f.name}${work ? `, and ${work}` : ''}.`, { ms: 6000 }); onClose(); }
      else if (r.added) { toast(`${work.charAt(0).toUpperCase() + work.slice(1)} from ${f.name}.`, { ms: 6000 }); onClose(); }
      else if (r.status === 'waiting') { toast('Gemini is busy right now. Inklein saved the file and will keep trying, then set up the class.', { ms: 7000 }); onClose(); }
      else setErr(r.found ? 'Read it. The class is already set up the same way, and there were no new due dates.' : 'That file doesn\'t show a grade breakdown or due dates. Try another one.');
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  if (res) return (
    <Modal title={p ? 'Found in the syllabus' : 'No grading policy found'} onClose={onClose}
      foot={<><button class="btn ghost" onClick={() => setRes(null)}>Try another file</button>{p && <button class="btn primary" disabled={busy} onClick={apply}>Use this</button>}</>}>
      <p class="small muted">From <b>{res.url ? <a href={res.url} target="_blank" rel="noopener">{res.title}</a> : res.title}</b>{c ? `, ${courseShort(c)}` : ''}.</p>
      {!p ? <p>That file doesn't say how the grade is calculated. Try a different one.</p> : <>
        <div class={'conf' + (p.confidence < 0.7 ? ' low' : '')}>{p.confidence >= 0.85 ? 'Read clearly' : p.confidence >= 0.7 ? 'Mostly clear. Give it a look.' : 'Unsure. Check this against the syllabus.'}</div>
        <div class="prop">
          <div class="kv"><span>How it's graded</span><b>{METHOD[p.method]}</b></div>
          {p.categories.map(k => (
            <div key={k.name} class="kv"><span>{k.name}{k.extraCredit && <small class="faint"> extra credit</small>}</span>
              <b class="num">{p.method === 'standards' ? `counts ${fmt(k.multiplier ?? 1)}×` : k.weight != null ? `${fmt(k.weight)}%` : '–'}{k.dropLowest ? <small class="faint"> (lowest {k.dropLowest} dropped)</small> : null}</b></div>
          ))}
          {p.scale && <div class="kv"><span>Letter cutoffs</span><span class="small">{p.scale.filter(s => s.min > 0).map(s => `${s.letter} ${fmt(s.min)}`).join(', ')}</span></div>}
          {p.missing !== 'unknown' && <div class="kv"><span>Missing work</span><b>{p.missing === 'zero' ? 'Counts as zero' : 'Not counted until turned in'}</b></div>}
        </div>
        {p.notes.length > 0 && <ul class="explain">{p.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
        {p.evidence.length > 0 && <div class="quotes">{p.evidence.map((e, i) => <q key={i}>{e}</q>)}</div>}
        <p class="xs faint">“Use this” replaces this class's categories and sorts your work into them. You can change anything after.</p>
      </>}
    </Modal>
  );

  return (
    <Modal title={`Read the ${c ? courseShort(c) : ''} syllabus`} onClose={onClose}
      foot={<><button class="btn ghost" onClick={onClose}>Cancel</button><button class="btn primary" disabled={busy || (!pick && !link.trim())} onClick={read}>{busy ? 'Reading…' : 'Read it'}</button></>}>
      <p class="small muted">Kestrel sends only this one document to Google's Gemini to find the grading policy. Never your grades or name.</p>
      {err ? <DriveNeeded courseId={courseId} msg={err} retry={() => setTries(n => n + 1)} /> : files == null ? <p class="small muted">Looking through the class's files…</p> : <>
        {files.length > 0 ? <div class="picklist">{files.map(f => (
          <label key={f.fileId} class="pick"><input type="radio" name="syl" checked={!link.trim() && pick === f.fileId} onChange={() => { setPick(f.fileId); setLink(''); }} />
            <span class="grow"><b>{f.title}</b>{f.score >= 6 && <span class="badge good" style={{ marginLeft: 6 }}>likely</span>}<br /><small class="faint">{f.from}</small></span></label>
        ))}</div> : <p class="small muted">No files found in this class.</p>}
      </>}
      <label class="field"><span>Or paste a Google Drive link</span><input class="input" value={link} placeholder="https://docs.google.com/document/d/…" onInput={e => setLink((e.target as HTMLInputElement).value)} /></label>
      <label class="field"><span>Or upload the syllabus</span>
        <input class="input" type="file" accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain" disabled={busy}
          onChange={e => upload((e.target as HTMLInputElement).files?.[0])} />
        <small class="faint">PDF, Word or text, up to 6 MB. Inklein sets up grading if the class has none and adds assignments with due dates.</small>
      </label>
    </Modal>
  );
}

interface SheetRow { title: string; earned: number; possible: number; match: { id: string; title: string } | null; current: { earned: number | null; possible: number | null } | null; change: 'new' | 'changed' | 'same' }

export function GradebookCheck({ courseId, onClose }: { courseId: string; onClose: () => void }) {
  const [rows, setRows] = useState<SheetRow[] | null>(null);
  const [title, setTitle] = useState('');
  const [err, setErr] = useState('');
  const [on, setOn] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    setErr(''); setRows(null);
    backend.fn<{ rows: SheetRow[]; title: string }>('docs', '/gradebook', { courseId })
      .then(r => { setRows(r.rows); setTitle(r.title); setOn(new Set(r.rows.map((x, i) => (x.change === 'same' ? -1 : i)).filter(i => i >= 0))); })
      .catch(e => setErr((e as Error).message));
  }, [courseId, tries]);
  const save = async () => {
    if (!rows) return;
    setBusy(true);
    let n = 0;
    for (const i of on) {
      const r = rows[i], a = r.match ? assignments.value.find(x => x.id === r.match!.id) : null;
      if (a) await saveGrade(a, { state: 'graded', points_earned: r.earned, points_possible: r.possible });
      else await addGradeEntry(courseId, r.title, { state: 'graded', points_earned: r.earned, points_possible: r.possible }, null, today.value);
      n++;
    }
    setBusy(false);
    toast(`Saved ${n} grade${n === 1 ? '' : 's'} from the sheet`);
    onClose();
  };
  const changes = rows?.filter(r => r.change !== 'same').length ?? 0;
  return (
    <Modal title="Teacher's sheet" onClose={onClose}
      foot={<><button class="btn ghost" onClick={onClose}>Cancel</button>{rows && <button class="btn primary" disabled={!on.size || busy} onClick={save}>Save {on.size || ''}</button>}</>}>
      {err ? <DriveNeeded courseId={courseId} msg={err} retry={() => setTries(n => n + 1)} /> : rows == null ? <p class="small muted">Reading the sheet…</p> : <>
        <p class="small muted">{title}. {changes ? `${changes} new or changed.` : 'Everything matches what Kestrel has.'}</p>
        {rows.length > 0 ? <div class="picklist">{rows.map((r, i) => (
          <label key={i} class={'pick' + (r.change === 'same' ? ' same' : '')}><input type="checkbox" checked={on.has(i)} onChange={() => { const s = new Set(on); if (s.has(i)) s.delete(i); else s.add(i); setOn(s); }} />
            <span class="grow"><b>{r.title}</b> <span class="num">{num(r.earned)}/{num(r.possible)}</span><br />
              <small class="faint">{r.change === 'new' ? (r.match ? `New grade for “${r.match.title}”` : 'Not in Kestrel yet. Adds it.') : r.change === 'changed' ? (r.current?.earned != null ? `Kestrel has ${num(r.current.earned)}${r.current.possible ? '/' + num(r.current.possible) : ''}` : `No grade in Kestrel yet`) : 'Same as Kestrel'}</small></span>
            <span class={'badge ' + (r.change === 'same' ? '' : r.change === 'new' ? 'good' : 'warn')}>{r.change === 'same' ? 'Same' : r.change === 'new' ? 'New' : 'Changed'}</span></label>
        ))}</div> : <p class="small">No scores found in that sheet.</p>}
      </>}
    </Modal>
  );
}
