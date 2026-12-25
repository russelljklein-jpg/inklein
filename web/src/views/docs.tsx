/**
 * The teacher's gradebook: read the class's linked Google Sheet and review new or changed grades before saving.
 * (Course documents, the grading and dated work Inklein reads by itself, live in coursedocs.tsx.)
 */
import { useEffect, useState } from 'preact/hooks';
import { addGradeEntry, connectGoogle, integrationFor, saveGrade } from '../data/actions';
import { assignments, backend, settings, toast } from '../data/store';
import { courseById, courseShort, today } from '../lib/derive';
import { num } from '../lib/format';
import { fmt } from '@core/grades';
import { Icon } from '../ui/icons';
import { Modal } from '../ui/kit';

/** The admin switch for the reading service (course documents still get Inklein's own readers when it's off). */
export const syllabusOn = () => !!(settings.value.features as Record<string, boolean> | undefined)?.syllabus_ai;

function DriveNeeded({ courseId, msg, retry }: { courseId: string; msg: string; retry: () => void }) {
  const needs = /Connect Google/i.test(msg) || integrationFor('drive')?.status !== 'connected';
  return (
    <div class="doc-msg">
      <p>{msg}</p>
      {needs ? <button class="btn primary" onClick={async () => { await connectGoogle('drive', `/grades/${courseId}`); retry(); }}><Icon name="drive" />Connect Google Docs</button>
        : <button class="btn" onClick={retry}>Try again</button>}
    </div>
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
      {err ? <DriveNeeded courseId={courseId} msg={err} retry={() => setTries(n => n + 1)} /> : rows == null ? <div role="status"><p class="small muted">Reading the sheet…</p><div class="sk-group" style={{ marginTop: 14 }} aria-hidden="true">{[0, 1, 2, 3, 4].map(i => <i key={i} class="sk" style={{ height: 44 }} />)}</div></div> : <>
        <p class="small muted">{title}. {changes ? `${changes} new or changed.` : 'Everything matches what Inklein has.'}</p>
        {rows.length > 0 ? <div class="picklist">{rows.map((r, i) => (
          <label key={i} class={'pick' + (r.change === 'same' ? ' same' : '')}><input type="checkbox" checked={on.has(i)} onChange={() => { const s = new Set(on); if (s.has(i)) s.delete(i); else s.add(i); setOn(s); }} />
            <span class="grow"><b>{r.title}</b> <span class="num">{num(r.earned)}/{num(r.possible)}</span><br />
              <small class="faint">{r.change === 'new' ? (r.match ? `New grade for “${r.match.title}”` : 'Not in Inklein yet. Adds it.') : r.change === 'changed' ? (r.current?.earned != null ? `Inklein has ${num(r.current.earned)}${r.current.possible ? '/' + num(r.current.possible) : ''}` : `No grade in Inklein yet`) : 'Same as Inklein'}</small></span>
            <span class={'badge ' + (r.change === 'same' ? '' : r.change === 'new' ? 'good' : 'warn')}>{r.change === 'same' ? 'Same' : r.change === 'new' ? 'New' : 'Changed'}</span></label>
        ))}</div> : <p class="small">No scores found in that sheet.</p>}
      </>}
    </Modal>
  );
}
