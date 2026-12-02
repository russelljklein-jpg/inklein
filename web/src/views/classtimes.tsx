/**
 * Class times, and looking over work Inklein read from a syllabus.
 *  - ClassTimes: when a class meets each week. Found in the calendar, or typed in. Work from a syllabus
 *    with a date but no time is due at the start of that day's class.
 *  - SyllabusReview: everything Inklein added from a class's documents, with the uncertain ones first.
 *    Fix any row in place, remove one, or say it all looks right.
 */
import { useState } from 'preact/hooks';
import { removeAssignment, saveClassTimes, setDue, updateAssignment } from '../data/actions';
import { assignments, meetings, now, tz } from '../data/store';
import type { Assignment } from '../data/types';
import { courseById, courseShort, dueDayOf, today } from '../lib/derive';
import { clock } from '../lib/format';
import { Icon } from '../ui/icons';
import { Modal } from '../ui/kit';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const toMin = (v: string) => { const [h, m] = v.split(':').map(Number); return h * 60 + (m || 0); };
const pretty = (m: number) => { const h = Math.floor(m / 60), mm = m % 60, ap = h >= 12 ? 'PM' : 'AM'; return `${((h + 11) % 12) + 1}${mm ? ':' + String(mm).padStart(2, '0') : ''} ${ap}`; };

/** "Mon 9 AM, Wed 1:10 PM". */
export function meetingText(courseId: string): string {
  const list = meetings.value.filter(m => m.course_id === courseId).sort((a, b) => a.weekday - b.weekday || a.start_min - b.start_min);
  return list.map(m => `${DAYS[m.weekday].slice(0, 3)} ${pretty(m.start_min)}`).join(', ');
}

/** Syllabus work in this class that's still ahead. */
const docWork = (courseId: string) => assignments.value.filter(a => a.course_id === courseId && a.source === 'syllabus' && !a.hidden && !a.source_removed && a.status !== 'done' && (dueDayOf(a) ?? '') >= today.value);

/** The two quiet rows on a class page: its weekly times, and work from its syllabus waiting for a look. */
export function ClassTimesRow({ courseId }: { courseId: string }) {
  const [edit, setEdit] = useState(false);
  const [review, setReview] = useState(false);
  const text = meetingText(courseId);
  const found = meetings.value.some(m => m.course_id === courseId && m.source === 'calendar');
  const work = docWork(courseId), unseen = work.filter(a => !a.reviewed_at), noTime = work.filter(a => a.due_time_source === 'unknown');
  return (
    <>
      <div class="gb-row">
        <button class="gb-link" onClick={() => setEdit(true)}><Icon name="clock" />{text ? `Meets ${text}` : 'Add class times'}{text && found && <small class="faint"> (from your calendar)</small>}</button>
        {work.length > 0 && <button class={'gb-link' + (noTime.length ? ' attn' : '')} onClick={() => setReview(true)}><Icon name="doc" />
          {unseen.length ? `${unseen.length} from the syllabus to look over` : `${work.length} from the syllabus`}{noTime.length ? `, ${noTime.length} without a time` : ''}</button>}
      </div>
      {edit && <ClassTimes courseId={courseId} onClose={() => setEdit(false)} />}
      {review && <SyllabusReview courseId={courseId} onClose={() => setReview(false)} />}
    </>
  );
}

export function ClassTimes({ courseId, onClose }: { courseId: string; onClose: () => void }) {
  const c = courseById.value.get(courseId);
  const start = meetings.value.filter(m => m.course_id === courseId).sort((a, b) => a.weekday - b.weekday || a.start_min - b.start_min)
    .map(m => ({ weekday: m.weekday, start_min: m.start_min, end_min: m.end_min }));
  const fromCal = meetings.value.some(m => m.course_id === courseId && m.source === 'calendar');
  const [rows, setRows] = useState(start.length ? start : [{ weekday: 0, start_min: 8 * 60 + 30, end_min: 9 * 60 + 15 }]);
  const [busy, setBusy] = useState(false);
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const ok = rows.every(r => r.end_min > r.start_min);
  const save = async () => { setBusy(true); if (await saveClassTimes(courseId, rows)) onClose(); setBusy(false); };
  return (
    <Modal title={`When ${c ? courseShort(c) : 'this class'} meets`} onClose={onClose}
      foot={<><button class="btn ghost" onClick={onClose}>Cancel</button><button class="btn primary" disabled={!ok || busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <p class="small muted">Work from the syllabus with a date but no time is due when class starts that day.{fromCal ? ' Inklein found these in your calendar; change anything that\'s off.' : ''}</p>
      <div class="meet-rows">
        {rows.map((r, i) => (
          <div key={i} class="meet-row">
            <select class="input" aria-label="Day" value={r.weekday} onChange={e => set(i, { weekday: +(e.target as HTMLSelectElement).value })}>{DAYS.map((d, k) => <option key={d} value={k}>{d}</option>)}</select>
            <input class="input" type="time" aria-label="Starts" value={hm(r.start_min)} onChange={e => set(i, { start_min: toMin((e.target as HTMLInputElement).value) })} />
            <span class="faint">to</span>
            <input class="input" type="time" aria-label="Ends" value={hm(r.end_min)} onChange={e => set(i, { end_min: toMin((e.target as HTMLInputElement).value) })} />
            <button class="iconbtn" aria-label="Remove this time" onClick={() => setRows(rows.filter((_, k) => k !== i))}><Icon name="close" /></button>
          </div>
        ))}
      </div>
      <button class="btn small" onClick={() => setRows([...rows, { ...(rows[rows.length - 1] ?? { start_min: 8 * 60 + 30, end_min: 9 * 60 + 15 }), weekday: Math.min(6, (rows[rows.length - 1]?.weekday ?? -1) + 1) }])}><Icon name="plus" />Add a day</button>
      {!ok && <p class="xs" style={{ color: 'var(--bad)' }}>Each class has to end after it starts.</p>}
      {!rows.length && <p class="xs faint">With no times, Inklein keeps looking for this class in your calendar.</p>}
    </Modal>
  );
}

function timeOf(a: Assignment): string { return a.due_at ? (() => { const d = new Date(a.due_at); const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz.value, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d); return `${parts.find(p => p.type === 'hour')!.value}:${parts.find(p => p.type === 'minute')!.value}`; })() : ''; }
const WHERE: Record<string, string> = { doc: 'Time from the syllabus', class: 'Start of class', student: 'Set by you', unknown: 'No time yet' };

export function SyllabusReview({ courseId, onClose }: { courseId: string; onClose: () => void }) {
  const c = courseById.value.get(courseId);
  const [times, setTimes] = useState(false);
  const list = docWork(courseId).sort((x, y) => Number(y.due_time_source === 'unknown') - Number(x.due_time_source === 'unknown') || (dueDayOf(x) ?? '').localeCompare(dueDayOf(y) ?? ''));
  const unknown = list.filter(a => a.due_time_source === 'unknown').length;
  const allGood = async () => {
    const at = new Date(now.value).toISOString();
    for (const a of list.filter(x => !x.reviewed_at)) await updateAssignment(a.id, { reviewed_at: at });
    onClose();
  };
  if (times) return <ClassTimes courseId={courseId} onClose={() => setTimes(false)} />;
  return (
    <Modal wide title={`From the ${c ? courseShort(c) : ''} syllabus`} onClose={onClose}
      foot={<><button class="btn ghost" onClick={onClose}>Later</button><button class="btn primary" disabled={!list.length} onClick={allGood}><Icon name="check" />Looks right</button></>}>
      <p class="small muted">Inklein added these from the class's documents. Fix anything that's off right here; your changes stick even if the document is read again.</p>
      {unknown > 0 && <div class="callout warn"><Icon name="clock" /><div class="grow">{unknown === 1 ? 'One has' : `${unknown} have`} a date but no time, because Inklein doesn't know when {c ? courseShort(c) : 'this class'} meets that day. <button class="link" onClick={() => setTimes(true)}>Add class times</button> or set a time below.</div></div>}
      {!list.length ? <p class="small">Nothing ahead from the syllabus.</p> : <div class="review-list">
        {list.map(a => {
          const day = dueDayOf(a) ?? '', time = timeOf(a), src = a.due_time_source ?? (a.due_at ? 'doc' : 'unknown');
          return (
            <div key={a.id} class={'review-row' + (src === 'unknown' ? ' unsure' : '') + (a.reviewed_at ? ' seen' : '')}>
              <input class="input rv-title" aria-label="Title" value={a.title} onChange={e => { const v = (e.target as HTMLInputElement).value.trim(); if (v && v !== a.title) updateAssignment(a.id, { title: v }); }} />
              <input class="input rv-date" type="date" aria-label={`Due date for ${a.title}`} value={day} onChange={e => setDue(a, (e.target as HTMLInputElement).value || null, time || null)} />
              <input class="input rv-time" type="time" aria-label={`Due time for ${a.title}`} value={time} onChange={e => setDue(a, day, (e.target as HTMLInputElement).value || null)} />
              <span class={'rv-src' + (src === 'unknown' ? ' warn' : '')}>{WHERE[src] ?? ''}{src === 'class' && a.due_at ? ` (${clock(a.due_at, tz.value)})` : ''}</span>
              <button class="iconbtn" aria-label={`Remove ${a.title}`} title="Not real work? Remove it" onClick={() => removeAssignment(a)}><Icon name="trash" /></button>
            </div>
          );
        })}
      </div>}
      {list.length > 0 && <p class="xs faint">{list.length} still ahead. Work with dates that have passed isn't added.</p>}
    </Modal>
  );
}
