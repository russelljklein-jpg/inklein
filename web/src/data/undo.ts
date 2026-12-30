/**
 * What ⌘Z (Ctrl+Z on Windows) takes back: the student's own recent changes, newest first, for as long as the app
 * stays open. The Undo button on a message takes back the same change, so it can't be undone twice.
 */
import { dismissToast, toast, toasts, user, type Toast } from './store';

export interface Change {
  text: string;
  run: () => unknown;
  /** Settles once the change has reached the server. Undoing waits for it, so the two can't arrive out of order. */
  saved?: Promise<unknown>;
  toastId?: number;
  /** The server said no, so there's nothing to take back. */
  refused?: boolean;
}
interface Step { who: string | undefined; changes: Change[] }

const KEEP = 50;
let steps: Step[] = [];
/** Changes made in the same instant (moving five tasks at once) are one step. */
let open: Step | null = null;
let undoing = false;
let group: Step | null = null;

/**
 * Remember how to take a change back. Call it as the change is made, before waiting for the server, and `forget`
 * it if the server refuses. `join` adds it to the last step, for one action that takes several saves.
 */
export function remember(text: string, run: () => unknown, opts: { saved?: Promise<unknown>; join?: boolean } = {}): Change | null {
  if (undoing) return null;   // taking something back isn't a new change
  const c: Change = { text, run, saved: opts.saved };
  if (group) { if (!group.changes.length) steps = [...steps, group].slice(-KEEP); group.changes.push(c); return c; }
  const step = opts.join ? steps[steps.length - 1] : open;
  if (step) { step.changes.push(c); return c; }
  open = { who: user.value?.id, changes: [c] };
  steps = [...steps, open].slice(-KEEP);
  queueMicrotask(() => { open = null; });
  return c;
}

/** Everything changed while `work` runs is one step, for saves that go out one after another. */
export async function asOne<T>(work: () => Promise<T>): Promise<T> {
  const step: Step = group = { who: user.value?.id, changes: [] };
  try { return await work(); } finally { if (group === step) group = null; }
}

/** The server refused it (and the screen is already back as it was). */
export function forget(c: Change | null) {
  if (!c) return;
  c.refused = true;
  unlist(c);
}
function unlist(c: Change) {
  for (const s of steps) s.changes = s.changes.filter(x => x !== c);
  steps = steps.filter(s => s.changes.length);
}

async function takeBack(changes: Change[]) {
  for (const c of [...changes].reverse()) {
    if (c.toastId != null) dismissToast(c.toastId);
    if (c.saved) await c.saved.catch(() => {});
    if (c.refused) continue;
    undoing = true;
    let done: unknown;
    try { done = c.run(); } finally { undoing = false; }
    await Promise.resolve(done).catch(e => toast((e as Error).message || 'That didn\'t save.', { tone: 'error' }));
  }
}

/** Say what happened, with an Undo button. Pass the change if it's already remembered. */
export function toastUndo(text: string, change: Change | null | (() => unknown), opts: { ms?: number; choices?: Toast['choices'] } = {}) {
  const c = typeof change === 'function' ? remember(text, change) : change;
  if (!c) { if (typeof change !== 'function') toast(text, opts); return; }
  c.toastId = toast(text, { ...opts, action: { label: 'Undo', run: () => { unlist(c); void takeBack([c]); } } });
}

let last: Promise<unknown> = Promise.resolve();
/** Take back the last step. Pressing it again before one finishes takes back the one before, in order. */
export function undoLast(): Promise<unknown> {
  return (last = last.then(async () => {
    steps = steps.filter(s => s.who === user.value?.id);
    const s = steps.pop();
    if (!s) { toast('Nothing to undo', { ms: 2000 }); return; }
    if (open === s) open = null;
    const seen = Math.max(0, ...toasts.value.map(t => t.id));
    await takeBack(s.changes);
    if (toasts.value.some(t => t.id > seen && t.tone === 'error')) return;   // it says what went wrong
    const n = s.changes.length;
    toast(n > 1 ? `Undid ${n} changes` : `Undid “${s.changes[0].text}”`, { ms: 2600 });
  }).catch(() => {}));
}

/** Typing keeps its own undo: a text box takes back letters, not the last thing done in Inklein. */
const isTyping = (el: HTMLElement | null) => !!el?.closest?.('textarea, [contenteditable]:not([contenteditable="false"]), input:not([type=checkbox], [type=radio], [type=range], [type=button], [type=color], [type=file])');

export function onUndoKey(e: KeyboardEvent, busy: boolean) {
  if (e.key.toLowerCase() !== 'z' || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.defaultPrevented) return;
  if (busy || isTyping(e.target as HTMLElement | null) || !user.value) return;
  e.preventDefault();
  if (!e.repeat) void undoLast();   // holding the keys down takes back one step, not everything
}
