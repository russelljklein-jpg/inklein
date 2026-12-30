/** One assignment: the card used everywhere, its menu, its detail panel, and the add form. */
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { addAssignment, planFor, removeAssignment, saveGrade, setCounts, setDone, setDue, setStandards, updateAssignment, deleteGrade } from '../data/actions';
import { ClassTimes } from './classtimes';
import { PeriodSelect } from './periodpick';
import { assignments, categories, changes, docs, folders, tz } from '../data/store';
import type { Assignment, Difficulty, Importance, Kind } from '../data/types';
import { courseById, courseColor, courseName, courseShort, dueDayOf, gradeByAssignment, gradingPeriodsOf, isOverdue, outOfFor, periodDateOf, skillInfo, today, visibleCourses } from '../lib/derive';
import { levelName, levelOf } from '@core/skills';
import { addDays, ago, dayLabel, dueText, mins, num } from '../lib/format';
import { now } from '../data/store';
import { guessDifficulty, guessImportance, estimateMinutes } from '@core/work';
import { zonedTime } from '@core/dates';
import { LONG, minutesLeft, partNumber, partsOf } from '../lib/parts';
import { PartList, splitOpen } from './split';
import { Icon } from '../ui/icons';
import { Modal, Panel, Seg, type MenuItem } from '../ui/kit';
import { teacherNote } from '../lib/details';
import { rows } from '../lib/work';
import { openBeside } from '../lib/side';
import { Instructions, Materials, viewInApp } from './classroomwin';
import { folderPick, moveToFolder, newFolder, startSelect } from './folders';
import { needLine } from './today';
import { pctText } from '@core/priority';
import { route } from '../ui/router';

export const openAssignment = signal<string | null>(null);
/** The assignment whose panel shows its settings rather than its instructions. */
const editing = signal<string | null>(null);
/** Open an assignment straight to its settings, for places where changing it is the point. */
export function editAssignment(id: string) { editing.value = id; openAssignment.value = id; }
export const addOpen = signal<Partial<Assignment> | null>(null);

const IMP_LABEL: Record<Importance, string> = { normal: 'Normal', high: 'High', critical: 'Critical' };
const DIFF: Record<Difficulty, string> = { easy: 'easy', moderate: 'medium', challenging: 'hard' };

export function assignmentMenu(a: Assignment, part?: number): MenuItem[] {
  const t = today.value, parts = partsOf(a), on = parts ? (part != null ? parts[part]?.day : null) : a.planned_on;
  const items: MenuItem[] = [
    { label: 'Edit', icon: 'edit', run: () => editAssignment(a.id) },
    { label: a.status === 'done' ? 'Mark not done' : parts ? 'Mark all of it done' : 'Mark done', icon: 'check', run: () => setDone(a, a.status !== 'done') },
    { sep: true, label: '' }, { heading: true, label: parts && part != null ? `Work on part ${partNumber(parts, part)}` : 'Work on it' },
    { label: 'Today', icon: 'calendar', on: on === t, run: () => planFor(a, t, part) },
    { label: 'Tomorrow', icon: 'calendar', on: on === addDays(t, 1), run: () => planFor(a, addDays(t, 1), part) },
  ];
  const due = dueDayOf(a);
  if (due && due > addDays(t, 1)) items.push({ label: `The day before it's due (${dayLabel(addDays(due, -1), t)})`, icon: 'calendar', run: () => planFor(a, addDays(due, -1), part) });
  if (a.planned_on && !parts) items.push({ label: 'Clear plan', icon: 'close', run: () => planFor(a, null) });
  if (a.status !== 'done') items.push({ label: parts ? 'Change how it\'s split…' : 'Split it up…', icon: 'split', run: () => (splitOpen.value = a.id) });
  // The everyday choices up front; the rest is one step further in.
  const more: MenuItem[] = [{ heading: true, label: 'Importance' }];
  for (const v of ['normal', 'high', 'critical'] as Importance[]) more.push({ label: IMP_LABEL[v], on: a.importance === v, run: () => updateAssignment(a.id, { importance: v, importance_source: 'student' }) });
  items.push({ sep: true, label: '' });
  if (a.link) items.push({ label: 'Open in Classroom', icon: 'external', href: a.link, external: true });
  more.push({ sep: true, label: '' }, { label: 'Select', icon: 'check', run: () => startSelect(a.id) });
  more.push({ label: a.folder_id ? 'Move to another folder…' : 'Add to a folder…', icon: 'folder', run: () => (folderPick.value = [a.id]) });
  items.push({ label: 'Importance, folder, select', icon: 'more', more });
  items.push(a.source === 'classroom' ? { label: 'Hide from Inklein', icon: 'eyeoff', danger: true, run: () => removeAssignment(a) } : { label: 'Delete', icon: 'trash', danger: true, run: () => removeAssignment(a) });
  return items;
}

// ---------------------------------------------------------------------------
// Detail panel
// ---------------------------------------------------------------------------
export function AssignmentPanel() {
  const id = openAssignment.value;
  const a = id ? assignments.value.find(x => x.id === id) : null;
  if (!a) return null;
  // The teacher's instructions come first. With none to read, there's only the edit page.
  if (editing.value !== a.id && (teacherNote(a) || a.materials?.length)) return <Read a={a} key={'read' + a.id} />;
  return <Detail a={a} key={a.id} />;
}

const closePanel = () => { editing.value = null; openAssignment.value = null; };

/** Mark done and pick a day: the same buttons on both pages. */
function PlanButtons({ a }: { a: Assignment }) {
  const t = today.value;
  const r = rows.value.find(x => x.a.id === a.id), split = !!partsOf(a);
  return <>
    <button class={'qa' + (a.status === 'done' ? ' on' : '')} onClick={() => setDone(a, a.status !== 'done')}><Icon name="check" />{a.status === 'done' ? 'Done' : 'Mark done'}</button>
    {a.status !== 'done' && !split && <button class="qa" onClick={() => planFor(a, t)} aria-pressed={r?.day === t}>Do today</button>}
    {a.status !== 'done' && !split && (!r?.due || r.due >= addDays(t, 1)) && <button class="qa" onClick={() => planFor(a, addDays(t, 1))} aria-pressed={r?.day === addDays(t, 1)}>Do tomorrow</button>}
  </>;
}

/** What the teacher wrote and attached, in Classroom or the course document, with Edit one tap away. */
function Read({ a }: { a: Assignment }) {
  const c = a.course_id ? courseById.value.get(a.course_id) : null;
  const g = gradeByAssignment.value.get(a.id);
  const r = rows.value.find(x => x.a.id === a.id);
  const note = teacherNote(a);
  const mats = a.materials ?? [];
  const graded = !!g && g.state !== 'ungraded';
  const facts = [dueDayOf(a) ? dueText(a, today.value, tz.value) : 'No due date', a.status !== 'done' && r && mins(r.minutes), a.max_points != null && `${num(a.max_points)} points`].filter(Boolean);
  return (
    <Panel onClose={closePanel} title={<h2 style={{ fontSize: 19, lineHeight: 1.25 }}>{a.title}</h2>}
      sub={<span class="row" style={{ gap: 6 }}><span class="dot" style={{ '--c': courseColor(a.course_id) }} />{courseName(c)}</span>}
      actions={<button class="btn small" onClick={() => (editing.value = a.id)}><Icon name="edit" />Edit</button>}>
      <div class="sheet-acts">
        <PlanButtons a={a} />
        {a.status !== 'done' && (partsOf(a) || minutesLeft(a) >= LONG) && <button class="qa" onClick={() => (splitOpen.value = a.id)}><Icon name="split" />{partsOf(a) ? 'Change the split' : 'Split it up'}</button>}
        {a.link && <a class="qa go" href={a.link} target="_blank" rel="noopener" onClick={e => openBeside(a.link!, e)}><Icon name={a.source === 'syllabus' ? 'doc' : 'classroom'} />{a.source === 'syllabus' ? 'Open the document' : 'Open in Classroom'}</a>}
      </div>
      <p class="small muted" style={{ marginTop: 14 }}>{facts.join(' · ')}</p>
      {partsOf(a) && <div class="detail-sec" style={{ marginTop: 14 }}><h3>Work times</h3><PartList a={a} /></div>}
      {a.course_id && graded && <p class="small" style={{ marginTop: 4 }}>Grade: <b>{gradeLine(g, a.counts_for_grade, a.counts_for_grade ? skillInfo(a) : null)}</b></p>}
      {a.source_removed && <RemovedNote a={a} />}
      {note && <div class="detail-sec" style={{ marginTop: 14 }}><h3>Instructions</h3><Instructions text={note} /></div>}
      {mats.length > 0 && <div class="detail-sec" style={{ marginTop: 14 }}><h3>Attached</h3><Materials mats={mats} /></div>}
      {a.source === 'syllabus' && <div class="detail-sec"><p class="xs faint"><DocSource a={a} /></p></div>}
    </Panel>
  );
}

function RemovedNote({ a }: { a: Assignment }) {
  return <div class="callout warn" style={{ marginTop: 12 }}><Icon name="alert" /><div class="grow">{a.source === 'syllabus' ? 'No longer in the course document it came from.' : 'Removed from Google Classroom.'} Kept here so nothing you added is lost.</div></div>;
}

function Detail({ a }: { a: Assignment }) {
  const c = a.course_id ? courseById.value.get(a.course_id) : null;
  const t = today.value;
  const g = gradeByAssignment.value.get(a.id);
  const cats = categories.value.filter(x => x.course_id === a.course_id);
  const imp = guessImportance({ title: a.title, kind: a.kind, maxPoints: a.max_points });
  const diff = guessDifficulty({ kind: a.kind });
  const est = estimateMinutes({ title: a.title, courseId: a.course_id, kind: a.kind, difficulty: a.difficulty },
    assignments.value.filter(x => x.actual_minutes && x.id !== a.id).map(x => ({ title: x.title, courseId: x.course_id, kind: x.kind, estMinutes: x.est_minutes, actualMinutes: x.actual_minutes })));
  const hist = changes.value.filter(x => x.assignment_id === a.id).slice(0, 6);
  const close = closePanel;
  const hasDetails = !!teacherNote(a) || (a.materials ?? []).length > 0;
  const imported = a.source === 'classroom';
  // Work the student (or a gradebook or course document) added, not Classroom's: everything about it can be edited.
  // Graded and done, it's a grade entry rather than a task, so the planning parts step aside.
  const gradeOnly = !imported && a.status === 'done' && a.counts_for_grade && !!a.course_id;
  const catSelect = cats.length > 0 && (
    <select class="input" aria-label="Category" value={a.category_id ?? ''} onChange={e => updateAssignment(a.id, { category_id: (e.target as HTMLSelectElement).value || null, category_source: 'student' })}>
      <option value="">No category</option>{cats.map(x => <option key={x.id} value={x.id}>{x.name}{x.weight != null ? ` (${num(x.weight)}%)` : ''}</option>)}
    </select>
  );
  const r = rows.value.find(x => x.a.id === a.id);
  const parts = partsOf(a);
  const need = r ? needLine(r) : '';
  // A department-standards class (Bio): the work counts toward standards, not as a share of points.
  const sk = a.counts_for_grade ? skillInfo(a) : null;
  return (
    <Panel onClose={close} title={imported ? <h2 style={{ fontSize: 19, lineHeight: 1.25 }}>{a.title}</h2>
      : <input class="title-edit" value={a.title} aria-label="Assignment name" maxLength={500}
          onChange={e => { const v = (e.target as HTMLInputElement).value.trim(); if (v && v !== a.title) updateAssignment(a.id, { title: v }); else (e.target as HTMLInputElement).value = a.title; }} />}
      sub={<span class="row" style={{ gap: 6 }}><span class="dot" style={{ '--c': courseColor(a.course_id) }} />{courseName(c)}</span>}>
      {hasDetails && <button class="link small" style={{ marginBottom: 12 }} onClick={() => (editing.value = null)}>Back to instructions</button>}
      {!gradeOnly && <div class="sheet-acts">
        <PlanButtons a={a} />
        {a.link && (a.source === 'syllabus'
          ? <a class="qa go" href={a.link} target="_blank" rel="noopener" onClick={e => openBeside(a.link!, e)}><Icon name="doc" />Open the document</a>
          : <a class="qa go" href={a.link} target="_blank" rel="noopener" title="Instructions and files, inside Inklein" onClick={e => { if (!viewInApp(a, e)) openBeside(a.link!, e); }}><Icon name="classroom" />Open in Classroom</a>)}
      </div>}
      {a.source_removed && <RemovedNote a={a} />}
      {!gradeOnly && <div class="facts3">
        <div><b>{r?.due ? dueText(a, t, tz.value) : 'No due date'}</b><span>{imported ? <><Icon name="lock" />set in Classroom</> : 'due'}</span></div>
        <div><b>{mins(r?.minutes ?? 30)}</b><span>{parts?.some(p => p.done_on) ? 'left to do' : DIFF[a.difficulty ?? 'moderate']}</span></div>
        {sk ? <div><b class="sk-for" title={sk.standards.join(', ')}>{sk.standards.length ? sk.standards.join(' · ') : 'Not named'}</b><span>{sk.standards.length === 1 ? 'standard it scores' : sk.standards.length ? 'standards it scores' : 'standard'}</span></div>
          : <div><b>{r?.worth != null ? pctText(r.worth) : '–'}</b><span>{r?.worth != null ? `of ${courseShort(c)} grade` : a.counts_for_grade && c ? 'grade share unknown' : 'not graded'}</span></div>}
      </div>}
      {a.source === 'syllabus' && a.status !== 'done' && <DueNote a={a} />}
      {need && <p class="small" style={{ marginTop: 10 }}>{need}</p>}

      {gradeOnly && (
        <div class="detail-sec" style={{ marginTop: 14 }}>
          <h3>Details</h3>
          <div class="kv"><span>Date</span><DueEditor a={a} /></div>
          <div class="kv"><span>To-do</span><button class="link small" onClick={() => setDone(a, false)}>Put it on my to-do list</button></div>
        </div>
      )}

      {!gradeOnly && <div class="detail-sec" style={{ marginTop: 14 }}>
        <h3>Plan</h3>
        {!imported && <div class="kv"><span>Due</span><DueEditor a={a} /></div>}
        {parts && <><PartList a={a} /><button class="link small" onClick={() => (splitOpen.value = a.id)}>Change how it's split</button></>}
        {!parts && <><div class="kv"><span>Work on it</span>
          <span class="row">
            <input class="input" type="date" style={{ maxWidth: 170 }} value={a.planned_on ?? ''} aria-label="Work on it"
              onChange={e => planFor(a, (e.target as HTMLInputElement).value || null)} />
            {a.planned_on && <button class="link" onClick={() => planFor(a, null)}>Clear</button>}
          </span>
        </div>
        <div class="kv"><span>How long</span>
          <span class="row"><MinutesInput value={a.est_minutes} label="Estimated minutes" onSave={v => updateAssignment(a.id, { est_minutes: v, est_source: 'student' })} />
            {a.est_source !== 'student' && <span class="xs faint" title={est.reason}>estimate</span>}</span>
        </div>
        {a.status !== 'done' && <button class="btn small split-btn" onClick={() => (splitOpen.value = a.id)}><Icon name="split" />Split it up</button>}</>}
      </div>}

      {!gradeOnly && <details class="detail-sec more-sec">
        <summary class="link">More: how hard, importance, folder</summary>
        <div class="kv"><span>How hard</span>
          <Seg label="Difficulty" value={a.difficulty ?? diff.value} onChange={v => updateAssignment(a.id, { difficulty: v as Difficulty, difficulty_source: 'student' })} options={[['easy', 'Easy'], ['moderate', 'Medium'], ['challenging', 'Hard']]} />
        </div>
        <div class="kv"><span>Importance</span>
          <Seg label="Importance" value={a.importance ?? imp.value} onChange={v => updateAssignment(a.id, { importance: v, importance_source: 'student' })} options={[['normal', 'Normal'], ['high', 'High'], ['critical', 'Critical']]} />
        </div>
        <div class="kv"><span>Folder</span>
          <select class="input" value={a.folder_id ?? ''} onChange={e => { const v = (e.target as HTMLSelectElement).value; if (v === '+') newFolder.value = { ids: [a.id], course_id: a.course_id }; else moveToFolder([a.id], v || null); }}>
            <option value="">None</option>{folders.value.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}<option value="+">New folder…</option>
          </select>
        </div>
        {a.status === 'done' && <div class="kv"><span>It took</span><MinutesInput value={a.actual_minutes} label="Minutes it took" onSave={v => updateAssignment(a.id, { actual_minutes: v })} /></div>}
      </details>}

      {a.course_id && (
        <div class="detail-sec">
          <div class="row"><h3 class="grow">Grade</h3><span class="grade-now">{gradeLine(g, a.counts_for_grade, sk)}</span></div>
          {/* Where the grade counts: its standards in a standards class, its category otherwise. Always in view, one tap to change. */}
          {a.counts_for_grade && sk && <StandardPick a={a} sk={sk} />}
          {a.counts_for_grade && !sk && catSelect && <div class="kv counts-under"><span>Category</span>{catSelect}</div>}
          {a.counts_for_grade && gradingPeriodsOf(a.course_id) && <div class="kv counts-under"><span>Counts in</span>
            <PeriodSelect courseId={a.course_id} title={a.title} date={periodDateOf(a)} chosen={a.period_key} onPick={k => updateAssignment(a.id, { period_key: k })} /></div>}
          {!a.counts_for_grade && <p class="why counts-under">{a.counts_source === 'document' ? 'The course expectations say work like this doesn\'t count, so it\'s left out of the grade.' : 'Left out of the grade.'}{' '}
            <button type="button" class="link small" onClick={() => setCounts(a, true)}>Count it</button></p>}
          {/* Opened from Grades, changing the grade is why you're here; from the list it's one tap away. */}
          <details class="grade-edit" open={gradeOnly || route.value.parts[0] === 'grades'}>
          <summary class="link small">{g?.state === 'graded' ? 'Change the grade' : 'Enter a grade'}</summary>
          <label class="row small muted" style={{ marginTop: 8 }}><input type="checkbox" checked={a.counts_for_grade} onChange={e => setCounts(a, (e.target as HTMLInputElement).checked)} /> Counts toward the grade</label>
          {a.counts_for_grade && <GradeEditor a={a} />}
          </details>
          {g?.source === 'student' && g.classroom_earned != null && <p class="why">You changed this grade. Classroom says {num(g.classroom_earned)}/{num(g.classroom_possible)}.</p>}
        </div>
      )}

      <div class="detail-sec">
        <p class="xs faint">{a.source === 'classroom' ? `From Google Classroom. Last synced ${ago(a.last_synced_at, now.value)}.` : a.source === 'syllabus' ? <DocSource a={a} />
          : a.source === 'gradebook' ? 'From your teacher\'s gradebook. Inklein keeps its grade in step; if Classroom posts it too, Classroom\'s copy takes over.' : 'Added by you.'}</p>
        {hist.map(h => <p key={h.id} class="xs faint">{changeText(h)} · {ago(h.at, now.value)}</p>)}
        <div class="row" style={{ marginTop: 6 }}>
          {a.source === 'classroom'
            ? <button class="btn small ghost danger" onClick={() => { removeAssignment(a); close(); }}><Icon name="eyeoff" />Hide</button>
            : <button class="btn small ghost danger" onClick={() => { removeAssignment(a); close(); }}><Icon name="trash" />Delete</button>}
        </div>
      </div>
    </Panel>
  );
}

/** The standards a grade counts under, as toggles: picked here, they replace what the assignment's name says. */
function StandardPick({ a, sk }: { a: Assignment; sk: NonNullable<ReturnType<typeof skillInfo>> }) {
  const on = new Set(sk.standards);
  const toggle = (st: string) => setStandards(a, sk.system.standards.filter(s => (s === st ? !on.has(s) : on.has(s))));
  return (
    <div class="kv counts-under"><span>{sk.system.standards.length > 1 ? 'Standards' : 'Standard'}</span>
      <span class="std-pick">
        {sk.system.standards.map(st => <button key={st} type="button" class={'chip' + (on.has(st) ? ' on' : '')} aria-pressed={on.has(st)} onClick={() => toggle(st)}>{st}</button>)}
        {sk.from === 'name' ? <small class="faint">{sk.standards.length ? 'from its name' : 'its name doesn\'t say: pick one'}</small>
          : sk.from === 'picked' ? <button type="button" class="link xs" onClick={() => setStandards(a, null)}>Use its name</button> : null}
        <button type="button" class="link xs" onClick={() => setCounts(a, false)}>Doesn't count</button>
      </span>
    </div>
  );
}

/** The grade in one line: "18/20, 90%", "Missing", "Not graded yet", with where it came from. */
function gradeLine(g: { state: string; points_earned: number | null; points_possible: number | null; source: string } | null | undefined, counts: boolean, sk?: ReturnType<typeof skillInfo>): string {
  if (!counts) return 'Doesn\'t count';
  if (!g || g.state === 'ungraded') return 'Not graded yet';
  if (g.state === 'missing') return 'Missing';
  if (g.state === 'exempt') return 'Exempt';
  const from = g.source === 'classroom' ? ' · Classroom' : g.source === 'gradebook' ? ' · gradebook' : ' · yours';
  // A standards score is a level, not a percentage: 3 out of 4 in Bio is Meets, not 75%.
  if (sk?.level) return `${sk.system.rule === 'bio' && g.points_earned != null && g.points_possible ? `${num(g.points_earned)}/${num(g.points_possible)}: ` : ''}${levelName(sk.system, sk.level)}${from}`;
  if (g.points_earned != null && g.points_possible) return `${num(g.points_earned)}/${num(g.points_possible)}, ${Math.round(g.points_earned / g.points_possible * 1000) / 10}%${from}`;
  return 'Graded' + from;
}

function changeText(h: { kind: string; old: Record<string, unknown> | null; new: Record<string, unknown> | null }): string {
  switch (h.kind) {
    case 'created': return 'Imported';
    case 'due_changed': return 'Your teacher changed the deadline';
    case 'title_changed': return `Renamed from “${h.old?.title}”`;
    case 'graded': return `Graded ${h.new?.earned}/${h.new?.possible}`;
    case 'regraded': return `Grade changed to ${h.new?.earned}/${h.new?.possible}`;
    case 'removed': return 'Removed from Classroom';
    case 'turned_in': return 'Turned in';
    default: return h.kind.replace(/_/g, ' ');
  }
}

/** Where a syllabus deadline's time came from, and what to do when there isn't one. */
/** Where work from a course document came from, and whether Inklein still keeps it in step. */
function DocSource({ a }: { a: Assignment }) {
  const d = a.doc_id ? docs.value.find(x => x.id === a.doc_id) : null;
  const name = d?.title ?? 'a course document';
  return (
    <>
      From {d?.url ? <a href={d.url} target="_blank" rel="noopener">{name}</a> : name}{a.unit ? `, ${a.unit}` : ''}.{' '}
      {a.student_edited ? 'You edited it, so Inklein leaves it as you set it.' : 'Inklein checks the document and updates this if your teacher changes it.'}
    </>
  );
}

function DueNote({ a }: { a: Assignment }) {
  const [times, setTimes] = useState(false);
  const c = a.course_id ? courseById.value.get(a.course_id) : null;
  const src = a.due_time_source;
  return (
    <>
      {src === 'unknown' ? <div class="callout warn" style={{ marginTop: 10 }}><Icon name="clock" /><div class="grow">The document gives the date, not a time, and Inklein doesn't know when {c ? courseShort(c) : 'this class'} meets that day. {a.course_id && <button class="link" onClick={() => setTimes(true)}>Add class times</button>} or set a time below.</div></div>
        : <p class="xs faint" style={{ marginTop: 8 }}>{src === 'class' ? 'Due when class starts that day (the document gives no time).' : src === 'doc' ? 'Due time from the document.' : src === 'student' ? 'You set this deadline.' : ''}</p>}
      {times && a.course_id && <ClassTimes courseId={a.course_id} onClose={() => setTimes(false)} />}
    </>
  );
}

function DueEditor({ a }: { a: Assignment }) {
  const day = dueDayOf(a) ?? '';
  const time = a.due_at ? new Intl.DateTimeFormat('en-GB', { timeZone: tz.value, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(a.due_at)) : '';
  return (
    <span class="row" style={{ flexWrap: 'wrap', gap: 6 }}>
      <input class="input" type="date" style={{ flex: '1 1 140px', minWidth: 0, maxWidth: 170 }} value={day} aria-label="Due date"
        onChange={e => setDue(a, (e.target as HTMLInputElement).value || null, time || null)} />
      <input class="input" type="time" style={{ flex: '1 1 104px', minWidth: 0, maxWidth: 130 }} value={time} aria-label="Due time" disabled={!day}
        onChange={e => setDue(a, day, (e.target as HTMLInputElement).value || null)} />
    </span>
  );
}

function MinutesInput({ value, onSave, label }: { value: number | null; onSave: (v: number | null) => void; label: string }) {
  return <input class="input num" type="number" min={1} max={6000} step={5} style={{ width: 90 }} aria-label={label} placeholder="min" value={value ?? ''}
    onChange={e => { const v = parseInt((e.target as HTMLInputElement).value); onSave(isFinite(v) && v > 0 ? v : null); }} />;
}

/** Score, state and extras for one gradebook item. Missing, exempt, ungraded and zero are separate choices. */
export function GradeEditor({ a }: { a: Assignment }) {
  const g = gradeByAssignment.value.get(a.id);
  const state = g?.state ?? 'ungraded';
  const [earned, setEarned] = useState(g?.points_earned == null ? '' : String(g.points_earned));
  const sk = skillInfo(a);
  // Out of what Classroom says, else the class's scale: 4 in a Bio standards class, not 100.
  const usual = sk ? sk.outOf : outOfFor(a.course_id);
  const [possible, setPossible] = useState(g?.points_possible == null ? (a.max_points != null ? String(a.max_points) : usual != null ? String(usual) : '') : String(g.points_possible));
  // Undo (or a sync) can change the grade while this is open: show what it says now.
  useEffect(() => setEarned(g?.points_earned == null ? '' : String(g.points_earned)), [g?.points_earned]);
  useEffect(() => { if (g?.points_possible != null) setPossible(String(g.points_possible)); }, [g?.points_possible]);
  const save = (patch: Parameters<typeof saveGrade>[1]) => saveGrade(a, patch);
  const commit = () => {
    const e = earned === '' ? null : Number(earned), p = possible === '' ? null : Number(possible);
    if (e == null) return;
    if (p == null || !isFinite(p) || !isFinite(e)) return;
    save({ state: 'graded', points_earned: e, points_possible: p });
  };
  return (
    <div class="stack" style={{ gap: 10 }}>
      <Seg label="Grade state" value={state} onChange={v => {
        if (v === 'graded') { if (earned !== '') commit(); else save({ state: 'ungraded' }); return; }
        save({ state: v, points_earned: null });
        setEarned('');
      }} options={[['graded', 'Scored'], ['ungraded', 'Not graded'], ['missing', 'Missing'], ['exempt', 'Exempt']]} />
      {/* World Language work is scored as a level (EE+, ME, AE+…), never as points out of 100. */}
      {sk && sk.system.rule !== 'bio' ? (
        <div class="std-pick" role="group" aria-label="Level">
          {sk.system.levels.filter(l => l.pct > 0).map(l => {
            const on = state === 'graded' && !!sk.level && levelOf(sk.system, sk.level)?.label === l.label;
            return <button key={l.label} type="button" class={'chip' + (on ? ' on' : '')} aria-pressed={on} title={l.name}
              onClick={() => { setEarned(String(l.pct)); setPossible('100'); save({ state: 'graded', points_earned: l.pct, points_possible: 100 }); }}>{l.label}</button>;
          })}
          {state === 'graded' && sk.level && <span class="small muted">{levelOf(sk.system, sk.level)?.name}</span>}
        </div>
      ) : <div class="row">
        <input class="input num" type="number" step="any" min={0} style={{ width: 88 }} aria-label="Points earned" placeholder="Score" value={earned}
          onInput={e => setEarned((e.target as HTMLInputElement).value)} onBlur={commit} onKeyDown={e => e.key === 'Enter' && commit()} />
        <span class="faint">/</span>
        <input class="input num" type="number" step="any" min={0} style={{ width: 88 }} aria-label="Points possible" placeholder="Out of" value={possible}
          onInput={e => setPossible((e.target as HTMLInputElement).value)} onBlur={commit} onKeyDown={e => e.key === 'Enter' && commit()} />
        {earned !== '' && possible !== '' && Number(possible) > 0 && (sk?.system.rule === 'bio'
          ? Number(possible) === 4 && <span class="small muted">{levelName(sk.system, String(Math.max(1, Math.min(4, Math.round(Number(earned))))))}</span>
          : <span class="small muted num">{num((Number(earned) / Number(possible)) * 100)}%</span>)}
      </div>}
      <div class="row small muted" style={{ flexWrap: 'wrap', gap: 14 }}>
        <label class="row" style={{ gap: 6 }}><input type="checkbox" checked={!!g?.extra_credit} onChange={e => save({ extra_credit: (e.target as HTMLInputElement).checked })} />Extra credit</label>
        <label class="row" style={{ gap: 6 }}>Weight <input class="input num" type="number" step="any" min={0} style={{ width: 64, height: 30 }} value={g?.weight ?? 1}
          onChange={e => save({ weight: Number((e.target as HTMLInputElement).value) || 1 })} aria-label="Assignment weight" />×</label>
        {g && <button class="link" onClick={() => { deleteGrade(a); setEarned(''); }}>Clear grade</button>}
      </div>
      <p class="why">{state === 'missing' ? 'Missing isn\'t the same as a zero. Whether it counts as zero depends on the class policy.' : state === 'exempt' ? 'Exempt work never counts.' : state === 'ungraded' ? 'Not counted until it has a score.' : g?.source === 'classroom' ? 'From Google Classroom.' : 'Entered by you.'}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Add
// ---------------------------------------------------------------------------
export function AddAssignment() {
  const init = addOpen.value;
  const [title, setTitle] = useState(init?.title ?? '');
  const [course, setCourse] = useState(init?.course_id ?? visibleCourses.value[0]?.id ?? '');
  const [due, setDue] = useState(init?.due_date ?? '');
  const [time, setTime] = useState('');
  const [kind, setKind] = useState<Kind | ''>('');
  const [points, setPoints] = useState('');
  const [est, setEst] = useState('');
  const [busy, setBusy] = useState(false);
  if (!init) return null;
  const close = () => (addOpen.value = null);
  const submit = async (e: Event) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    let due_at: string | null = null, due_date: string | null = null;
    if (due && time) { due_at = zonedTime(due, +time.slice(0, 2) * 60 + +time.slice(3, 5), tz.value).toISOString(); }
    else if (due) due_date = due;
    const a = await addAssignment({ title: title.trim(), course_id: course || null, due_at, due_date, kind: kind || undefined, est_minutes: est ? +est : undefined, planned_on: init.planned_on ?? null }, points ? +points : null);
    setBusy(false);
    if (a) close();
  };
  return (
    <Modal title="Add assignment" onClose={close} foot={<><button class="btn ghost" onClick={close}>Cancel</button><button class="btn primary" form="add-form" disabled={busy || !title.trim()}>Add</button></>}>
      <form id="add-form" class="stack" onSubmit={submit}>
        <label class="field"><span>What is it?</span><input class="input" value={title} onInput={e => setTitle((e.target as HTMLInputElement).value)} placeholder="Chapter 7 questions" required maxLength={500} /></label>
        <label class="field"><span>Class</span>
          <select class="input" value={course} onChange={e => setCourse((e.target as HTMLSelectElement).value)}>
            {visibleCourses.value.map(c => <option key={c.id} value={c.id}>{courseName(c)}</option>)}<option value="">No class (personal)</option>
          </select></label>
        <div class="row" style={{ alignItems: 'end' }}>
          <label class="field grow"><span>Due date</span><input class="input" type="date" value={due} onInput={e => setDue((e.target as HTMLInputElement).value)} /></label>
          <label class="field" style={{ width: 130 }}><span>Time (optional)</span><input class="input" type="time" value={time} disabled={!due} onInput={e => setTime((e.target as HTMLInputElement).value)} /></label>
        </div>
        <details class="more-sec">
        <summary class="link">More: kind, points, minutes</summary>
        <div class="row" style={{ alignItems: 'end' }}>
          <label class="field grow"><span>Kind</span>
            <select class="input" value={kind} onChange={e => setKind((e.target as HTMLSelectElement).value as Kind)}>
              <option value="">Guess from the title</option>{['assignment', 'test', 'quiz', 'project', 'essay', 'reading', 'lab', 'other'].map(k => <option key={k} value={k}>{k[0].toUpperCase() + k.slice(1)}</option>)}
            </select></label>
          <label class="field" style={{ width: 110 }}><span>Points</span><input class="input num" type="number" min={0} step="any" value={points} placeholder="—" onInput={e => setPoints((e.target as HTMLInputElement).value)} /></label>
          <label class="field" style={{ width: 110 }}><span>Minutes</span><input class="input num" type="number" min={1} value={est} placeholder="auto" onInput={e => setEst((e.target as HTMLInputElement).value)} /></label>
        </div>
        <p class="hint">Add points to count it in the grade. Left alone, Inklein works out the kind and time from the name.</p>
        </details>
      </form>
    </Modal>
  );
}
