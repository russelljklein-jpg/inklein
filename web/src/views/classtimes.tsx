/**
 * Class times: when a class meets each week. Found in the calendar, or typed in. Work from a course document
 * with a date but no time is due at the start of that day's class.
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

/** A quiet row on a class page: its weekly times. */
export function ClassTimesRow({ courseId }: { courseId: string }) {
  const [edit, setEdit] = useState(false);
  const text = meetingText(courseId);
  const found = meetings.value.some(m => m.course_id === courseId && m.source === 'calendar');
  return (
    <>
      <div class="gb-row">
        <button class="gb-link" onClick={() => setEdit(true)}><Icon name="clock" />{text ? `Meets ${text}` : 'Add class times'}{text && found && <small class="faint"> (from your calendar)</small>}</button>
      </div>
      {edit && <ClassTimes courseId={courseId} onClose={() => setEdit(false)} />}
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
