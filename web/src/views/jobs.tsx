/**
 * Documents being read, shown wherever you are in the app. Each step is a real step on the server:
 * uploading the file, pulling out its text, then reading it for grading and due dates. No made-up
 * percentages. Close the window or change pages and it keeps going; the little card says when it's done.
 */
import { signal } from '@preact/signals';
import { backend, reload, toast } from '../data/store';
import type { Proposal } from '@core/syllabus';
import { Icon } from '../ui/icons';

export interface UploadResult { status: 'done' | 'waiting'; applied: boolean; added: number; review: { id: string; proposal: Proposal } | null; found: boolean }
interface Stored { status: 'stored'; docId: string; chars: number; scanned: boolean }
export type Stage = 'upload' | 'text' | 'read' | 'done' | 'waiting' | 'error';
export interface DocJob { id: number; courseId: string; name: string; stage: Stage; textNote?: string; result?: UploadResult; error?: string; started: number; ended?: number }

export const jobs = signal<DocJob[]>([]);
/** The job a window is already showing, so the corner card doesn't repeat it. */
export const shownInline = signal<number | null>(null);
let n = 0;
const set = (id: number, patch: Partial<DocJob>) => { jobs.value = jobs.value.map(j => (j.id === id ? { ...j, ...patch } : j)); };
const forget = (id: number, ms: number) => setTimeout(() => { jobs.value = jobs.value.filter(j => j.id !== id); }, ms);

/** What a finished read did, in one line. */
export function resultText(r: UploadResult, name: string): string {
  const work = r.added ? `added ${r.added} assignment${r.added === 1 ? '' : 's'} with due dates` : '';
  if (r.applied) return `Grading set up from ${name}${work ? `, and ${work}` : ''}.`;
  if (r.review) return `Read ${name}. Its grading is ready for you to look over${work ? `, and Inklein ${work}` : ''}.`;
  if (r.added) return `${work[0].toUpperCase() + work.slice(1)} from ${name}.`;
  if (r.status === 'waiting') return `${name} is saved. The AI is busy, so Inklein will finish reading it shortly and let you know.`;
  return r.found ? `Read ${name}. Nothing new: the class is already set up that way.` : `${name} doesn't show a grade breakdown or due dates.`;
}

/** Upload a syllabus and read it, step by step. Resolves with what happened. */
export async function uploadSyllabus(courseId: string, f: File, onStart?: (id: number) => void): Promise<UploadResult | null> {
  const id = ++n;
  onStart?.(id);
  jobs.value = [...jobs.value, { id, courseId, name: f.name, stage: 'upload', started: Date.now() }];
  try {
    const data = await new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => bad(new Error('Couldn\'t open that file.')); r.readAsDataURL(f); });
    const st = await backend.fn<Stored>('docs', '/upload', { courseId, name: f.name, mime: f.type, data, stage: 'store' }, 'POST', { onSent: () => set(id, { stage: 'text' }) });
    set(id, { stage: 'read', textNote: st.scanned ? 'A scan, so the AI reads the pages themselves' : st.chars ? `${Math.max(1, Math.round(st.chars / 1800))} page${st.chars > 2700 ? 's' : ''} of text found` : undefined });
    const r = await backend.fn<UploadResult>('docs', '/read', { courseId, docId: st.docId });
    await reload();
    set(id, { stage: r.status === 'waiting' ? 'waiting' : 'done', result: r, ended: Date.now() });
    forget(id, 9000);
    return r;
  } catch (e) {
    set(id, { stage: 'error', error: (e as Error).message, ended: Date.now() });
    forget(id, 12000);
    return null;
  }
}

const STEPS: { key: Stage; label: string }[] = [{ key: 'upload', label: 'Uploading' }, { key: 'text', label: 'Pulling out the text' }, { key: 'read', label: 'Finding grading and due dates' }];
const order: Record<Stage, number> = { upload: 0, text: 1, read: 2, done: 3, waiting: 3, error: -1 };

/** The steps for one job, as a short checklist. */
export function JobSteps({ j }: { j: DocJob }) {
  const at = order[j.stage];
  return (
    <ol class="job-steps" aria-live="polite">
      {STEPS.map((s, i) => {
        const state = j.stage === 'error' ? (i === 0 ? 'bad' : 'todo') : i < at || (i === 1 && at >= 2) ? 'done' : i === at ? 'now' : 'todo';
        return (
          <li key={s.key} class={state}>
            <span class="js-dot">{state === 'done' ? <Icon name="check" /> : state === 'bad' ? <Icon name="alert" /> : null}</span>
            <span>{s.label}{i === 1 && j.textNote && at >= 2 ? <small>{j.textNote}</small> : null}{state === 'now' && i === 2 ? <small>Usually 5 to 20 seconds</small> : null}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Bottom-corner cards for documents still being read (or just finished) while you're elsewhere. */
export function JobsHost({ hide }: { hide?: boolean }) {
  const list = jobs.value.filter(j => j.id !== shownInline.value);
  if (!list.length || hide) return null;
  return (
    <div class="jobs" role="status">
      {list.map(j => (
        <div key={j.id} class={'job ' + j.stage}>
          <div class="job-h"><Icon name={j.stage === 'error' ? 'alert' : j.stage === 'done' ? 'check' : 'doc'} /><b>{j.name}</b>
            <button class="iconbtn" aria-label="Dismiss" onClick={() => (jobs.value = jobs.value.filter(x => x.id !== j.id))}><Icon name="close" /></button></div>
          {j.stage === 'done' || j.stage === 'waiting' ? <p class="small">{resultText(j.result!, j.name)}</p>
            : j.stage === 'error' ? <p class="small">{j.error}</p> : <JobSteps j={j} />}
        </div>
      ))}
    </div>
  );
}

/** Tell the student when a read finishes, if they've moved on from the window that started it. */
export function announce(r: UploadResult | null, name: string) {
  if (r) toast(resultText(r, name), { ms: 7000 });
}
