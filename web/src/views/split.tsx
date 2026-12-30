/** Split a long assignment into smaller work times: how many, then which day and how long for each. Inklein fills in the lightest days before it's due. */
import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { okAfterDue, planFor, setPartDone, splitWork } from '../data/actions';
import { assignments } from '../data/store';
import type { Assignment, WorkPart } from '../data/types';
import { dueDayOf, today } from '../lib/derive';
import { addDays, dayLabel, mins } from '../lib/format';
import { capture } from '../lib/motion';
import { evenSizes, goodCount, lightDays, minutesLeft, partsOf } from '../lib/parts';
import { workRows } from '../lib/work';
import { Icon } from '../ui/icons';
import { Modal, Seg } from '../ui/kit';

export const splitOpen = signal<string | null>(null);

/** The days its parts could go on: from today to the day before it's due, two weeks at most. */
export function daysFor(a: Assignment): string[] {
  const t = today.value, due = dueDayOf(a), last = !due || due < t ? addDays(t, 6) : due === t ? t : addDays(due, -1), out: string[] = [];
  for (let d = t; d <= last && out.length < 14; d = addDays(d, 1)) out.push(d);
  return out;
}
const loadWithout = (a: Assignment) => (day: string) => workRows.value.reduce((m, r) => m + (!r.done && r.day === day && r.a.id !== a.id ? r.minutes : 0), 0);
const plan = (a: Assignment, n: number): WorkPart[] => {
  const sizes = evenSizes(minutesLeft(a), n), days = lightDays(sizes, daysFor(a), loadWithout(a));
  return sizes.map((minutes, i) => ({ day: days[i], minutes, done_on: null }));
};

export function SplitHost() {
  const a = splitOpen.value ? assignments.value.find(x => x.id === splitOpen.value) : null;
  return a ? <Split a={a} key={a.id} /> : null;
}

function Split({ a }: { a: Assignment }) {
  const t = today.value, now = partsOf(a), did = now?.filter(p => p.done_on) ?? [];
  const [parts, setParts] = useState<WorkPart[]>(() => now ? now.filter(p => !p.done_on).sort((x, y) => x.day.localeCompare(y.day)) : plan(a, goodCount(minutesLeft(a))));
  const close = () => (splitOpen.value = null);
  const set = (k: number, p: Partial<WorkPart>) => setParts(parts.map((x, i) => (i === k ? { ...x, ...p } : x)));
  const others = loadWithout(a), due = dueDayOf(a), total = parts.reduce((m, p) => m + p.minutes, 0);
  const ok = parts.every(p => p.day && p.minutes > 0);
  const save = async () => {
    if (!(await okAfterDue([a], parts.reduce((m, p) => (p.day > m ? p.day : m), '')))) return;
    capture(document.querySelector('.page'));
    splitWork(a, [...did, ...parts]); close();
  };
  // One more or fewer than usual stays possible: whatever it's split into now is always on the list.
  const counts = [...new Set([...(did.length ? [1] : []), 2, 3, 4, 5, 6, parts.length])].sort((x, y) => x - y);
  return (
    <Modal title="Split it up" onClose={close} foot={<>
      {now && <button class="btn ghost" onClick={() => { capture(document.querySelector('.page')); splitWork(a, null); close(); }}>Put it back together</button>}
      <button class="btn ghost" onClick={close}>Cancel</button><button class="btn primary" disabled={!ok} onClick={save}>{now ? 'Save' : `Split into ${parts.length}`}</button></>}>
      <div class="stack split" style={{ gap: 14 }}>
        <p class="small muted"><b>{a.title}</b>{due ? `, due ${dayLabel(due, t)}` : ''}. {did.length ? `${did.length} done. ` : ''}The due date stays the same.</p>
        <div class="row" style={{ flexWrap: 'wrap', gap: 10 }}><span class="small muted">{did.length ? 'Work times left' : 'Work times'}</span>
          <Seg label="How many work times" value={String(parts.length)} onChange={v => setParts(plan(a, +v))} options={counts.map(n => [String(n), String(n)])} /></div>
        <ol class="split-list">
          {parts.map((p, k) => (
            <li key={k}>
              <b>{did.length + k + 1}</b>
              <span class="grow"><input class="input" type="date" min={t} value={p.day} aria-label={`Day for part ${did.length + k + 1}`} onChange={e => set(k, { day: (e.target as HTMLInputElement).value })} />
                <small>{p.day ? `${dayLabel(p.day, t)}, ${others(p.day) ? `${mins(others(p.day))} of other work` : 'nothing else'}` : 'Pick a day'}</small></span>
              <span class="split-min"><input class="input num" type="number" min={5} max={600} step={5} value={p.minutes || ''} aria-label={`Minutes for part ${did.length + k + 1}`} onChange={e => set(k, { minutes: Math.max(0, Math.min(600, parseInt((e.target as HTMLInputElement).value) || 0)) })} /><small>min</small></span>
            </li>
          ))}
        </ol>
        <p class="xs faint">{mins(total)} in all. Inklein picked your lightest days{due && due > t ? ' before it\'s due' : ''}.</p>
      </div>
    </Modal>
  );
}

/** In an assignment's details: its parts, each to check off or move. */
export function PartList({ a }: { a: Assignment }) {
  const parts = partsOf(a);
  if (!parts) return null;
  return (
    <ul class="part-list">
      {parts.map((p, k) => ({ p, k })).sort((x, y) => Number(!x.p.done_on) - Number(!y.p.done_on) || x.p.day.localeCompare(y.p.day)).map(({ p, k }, i) => (
        <li key={k} class={p.done_on ? 'done' : ''}>
          <button class="check" role="checkbox" aria-checked={!!p.done_on} aria-label={`${p.done_on ? 'Mark not done' : 'Mark done'}: part ${i + 1}`} onClick={() => setPartDone(a, k, !p.done_on)}><Icon name="check" /></button>
          <span class="grow">Part {i + 1}<small>{mins(p.minutes)}</small></span>
          {p.done_on ? <small class="faint">Done</small> : <input class="input" type="date" value={p.day} aria-label={`Day for part ${i + 1}`} onChange={e => { const v = (e.target as HTMLInputElement).value; if (v) planFor(a, v, k); }} />}
        </li>
      ))}
    </ul>
  );
}
