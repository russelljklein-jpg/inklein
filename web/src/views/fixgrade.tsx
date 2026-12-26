/**
 * "Fix a grade": the one place to start when a class's grade looks off. It asks what's wrong in the student's own
 * words, then shows only the fix for that: one assignment, a missing grade, how the grade is worked out, or the
 * teacher's gradebook. Problems Inklein can already see are listed first.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { readLinkedGradebook, setCounts, updateAssignment, updateCourse } from '../data/actions';
import { assignments, categories, docs, now } from '../data/store';
import type { Assignment } from '../data/types';
import { courseById, courseGrades, courseShort, dueDayOf, gradeByAssignment, periodDateOf, setupOf, skillInfo, today } from '../lib/derive';
import { ago, dayLabel, num, pct } from '../lib/format';
import { googleFileOf } from '../lib/paste';
import { publishedCsvOf } from '@core/paste';
import { levelOf } from '@core/skills';
import { Icon } from '../ui/icons';
import { Modal, Seg } from '../ui/kit';
import { go } from '../ui/router';
import { GUIDES, GuideLink } from './guides';
import { openAssignment } from './assignment';
import { PeriodSelect } from './periodpick';

export type FixStep = 'start' | 'work' | 'missing' | 'math' | 'gradebook';
type Show = 'graded' | 'ungraded' | 'out';
/** The editors a fix can end in; the class page opens them. */
export type FixTool = 'policy' | 'docs' | 'add' | 'paste';

const TITLE: Record<Exclude<FixStep, 'start'>, string> = {
  work: 'Fix an assignment', missing: 'Add a missing grade', math: 'Fix how it\'s calculated', gradebook: 'Match the teacher\'s gradebook',
};

export function FixGrade({ courseId, start = 'start', onClose, onTool }: { courseId: string; start?: FixStep; onClose: () => void; onTool: (t: FixTool) => void }) {
  const [step, setStep] = useState<FixStep>(start);
  const [show, setShow] = useState<Show>('graded');
  const body = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  // A new step starts at its top, with the keyboard on it.
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    body.current?.closest('.modal')?.scrollTo(0, 0);
    body.current?.querySelector<HTMLElement>('button')?.focus();
  }, [step]);
  const c = courseById.value.get(courseId), g = courseGrades.value.get(courseId);
  if (!c || !g) return null;
  const toWork = (s: Show) => { setShow(s); setStep('work'); };
  return (
    <Modal wide={step === 'work'} title={step === 'start' ? 'What looks off?' : TITLE[step]} onClose={onClose}>
      <div class="fix" ref={body}>
        <div class="fix-top">
          {step !== 'start' && <button class="back" onClick={() => setStep('start')}><Icon name="back" />Something else</button>}
          {/* Changes save as they're made, so the grade here answers "did that fix it?" */}
          <span class="fix-now" aria-live="polite">{courseShort(c)} now: <b class="num">{[g.shown.letter, g.shown.percent != null ? pct(g.shown.percent, 1) : null].filter(Boolean).join(' ') || 'no grade yet'}</b></span>
        </div>
        {step === 'start' && <Start courseId={courseId} go={setStep} toWork={toWork} onTool={onTool} onClose={onClose} />}
        {step === 'work' && <Work courseId={courseId} show={show} setShow={setShow} onClose={onClose} />}
        {step === 'missing' && <div class="fix-list">
          <Row icon="edit" title="It's in Inklein, but has no score" sub="Find the assignment and type the score" onClick={() => toWork('ungraded')} />
          <Row icon="plus" title={g.skills ? 'Add scores yourself' : 'Add one grade'} sub={g.skills ? 'One assessment, each standard it scored' : 'Work that isn\'t in Inklein at all'} onClick={() => onTool('add')} />
          {!g.skills && <Row icon="list" title="Paste a list of grades" sub="Copied from another site or sheet, in any layout" onClick={() => onTool('paste')} />}
          <Row icon="link" title="Use the teacher's gradebook" sub="Inklein fills in your grades from its link" onClick={() => setStep('gradebook')} />
        </div>}
        {step === 'math' && <Maths courseId={courseId} toWork={toWork} onTool={onTool} />}
        {step === 'gradebook' && <Gradebook courseId={courseId} />}
      </div>
    </Modal>
  );
}

function Row({ icon, title, sub, onClick, warn }: { icon: string; title: string; sub: string; onClick: () => void; warn?: boolean }) {
  return <button class={'fix-row' + (warn ? ' warn' : '')} onClick={onClick}><Icon name={icon} /><span class="grow"><b>{title}</b><span>{sub}</span></span><Icon name="chevron" /></button>;
}

function Start({ courseId, go: to, toWork, onTool, onClose }: { courseId: string; go: (s: FixStep) => void; toWork: (s: Show) => void; onTool: (t: FixTool) => void; onClose: () => void }) {
  const c = courseById.value.get(courseId)!, g = courseGrades.value.get(courseId)!;
  const method = g.policy?.method;
  const uncat = method === 'weighted' ? g.items.filter(i => i.state === 'graded' && !i.categoryId).length : 0;
  const unplaced = g.tree?.res.unplaced.length ?? 0;
  const waiting = docs.value.filter(d => d.course_id === courseId && !d.ignored && d.status === 'no_access').length;
  return <>
    {(uncat > 0 || unplaced > 0 || waiting > 0 || (c.gradebook_url && c.gradebook_error)) && <section>
      <h3 class="fix-h">Inklein noticed</h3>
      <div class="fix-list">
        {uncat > 0 && <Row warn icon="alert" title={uncat === 1 ? '1 grade has no category' : `${uncat} grades have no category`} sub="So it isn't counted. Pick a category" onClick={() => toWork('graded')} />}
        {unplaced > 0 && <Row warn icon="alert" title={unplaced === 1 ? '1 grade isn\'t in any quarter' : `${unplaced} grades aren't in any quarter`} sub="Pick the grading period it counts in" onClick={() => toWork('graded')} />}
        {waiting > 0 && <Row warn icon="alert" title={waiting === 1 ? '1 class document can\'t be opened' : `${waiting} class documents can't be opened`} sub="It may say how the class is graded" onClick={() => onTool('docs')} />}
        {c.gradebook_url && c.gradebook_error && <Row warn icon="alert" title="The teacher's gradebook can't be read" sub={c.gradebook_error} onClick={() => to('gradebook')} />}
      </div>
    </section>}
    <div class="fix-list">
      <Row icon="edit" title="One assignment is wrong" sub={g.skills ? 'Its score, its standard, or it shouldn\'t count' : 'Its score, its category, or it shouldn\'t count'} onClick={() => toWork('graded')} />
      <Row icon="plus" title="A grade is missing" sub="Add one, or paste a whole list" onClick={() => to('missing')} />
      <Row icon="scale" title="The grades are right, but the total is wrong" sub="Weights, quarters, or how missing work counts" onClick={() => to('math')} />
      <Row icon="grid" title="It doesn't match my teacher's gradebook" sub={c.gradebook_url ? 'See the one Inklein is reading' : 'Link it and Inklein follows it'} onClick={() => to('gradebook')} />
    </div>
    <p class="fix-also small">
      {c.link && <a class="link" href={c.link} target="_blank" rel="noopener">Open in Classroom</a>}
      <button class="link" onClick={() => { onClose(); go('/settings/classes'); }}>Rename, recolor or hide this class</button>
      <GuideLink to={GUIDES.fix.path}>Not sure? Read the guide</GuideLink>
    </p>
  </>;
}

/** Every assignment in the class with what decides how it counts right on its row; its name opens everything else. */
function Work({ courseId, show, setShow, onClose }: { courseId: string; show: Show; setShow: (s: Show) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const g = courseGrades.value.get(courseId)!, gm = gradeByAssignment.value;
  const method = g.policy?.method;
  const cats = method === 'weighted' || method === 'standards' ? categories.value.filter(x => x.course_id === courseId).sort((a, b) => a.sort - b.sort) : [];
  const kindOf = (a: Assignment): Show => !a.counts_for_grade ? 'out' : ['graded', 'missing', 'exempt'].includes(gm.get(a.id)?.state ?? '') ? 'graded' : 'ungraded';
  const all = assignments.value.filter(a => a.course_id === courseId && !a.hidden)
    .sort((a, b) => (dueDayOf(b) ?? '').localeCompare(dueDayOf(a) ?? ''));
  const words = q.trim().toLowerCase();
  const list = words ? all.filter(a => a.title.toLowerCase().includes(words)) : all.filter(a => kindOf(a) === show);
  const n = (s: Show) => all.filter(a => kindOf(a) === s).length;
  const score = (a: Assignment) => {
    const gr = gm.get(a.id), sk = a.counts_for_grade ? skillInfo(a) : null;
    if (sk && sk.system.rule !== 'bio' && sk.level && gr?.state === 'graded') return levelOf(sk.system, sk.level)?.label ?? sk.level;
    if (gr?.state === 'missing') return 'Missing';
    if (gr?.state === 'exempt') return 'Exempt';
    return gr?.state === 'graded' && gr.points_earned != null ? `${num(Number(gr.points_earned))}/${num(Number(gr.points_possible ?? a.max_points ?? 0))}` : gr?.letter || 'No score';
  };
  const open = (a: Assignment) => { onClose(); openAssignment.value = a.id; };
  return <>
    <p class="small muted">Tap an assignment to change its score{g.skills ? ' or standard' : ''}.{cats.length > 0 && ' Change its category right here.'}</p>
    <input class="input" type="search" placeholder="Search every assignment" aria-label="Search every assignment" value={q} onInput={e => setQ((e.target as HTMLInputElement).value)} />
    {!words && <Seg label="Show" value={show} onChange={setShow} options={[['graded', `Graded ${n('graded')}`], ['ungraded', `No score ${n('ungraded')}`], ['out', `Not counted ${n('out')}`]]} />}
    {!list.length ? <p class="small muted">{words ? 'No assignment has that name.' : show === 'graded' ? 'Nothing graded yet.' : show === 'out' ? 'Every assignment counts.' : 'Everything has a score.'}</p>
      : <ul class="fix-work">{list.map(a => {
        const due = dueDayOf(a);
        return (
          <li key={a.id}>
            <button class="fw-name" onClick={() => open(a)}><b>{a.title}</b><span><span class="num">{score(a)}</span>{due && ` · ${dayLabel(due, today.value)}`}</span></button>
            {a.counts_for_grade ? <span class="fw-set">
              {cats.length > 0 && !g.skills && <select class={'input' + (!a.category_id ? ' none' : '')} aria-label={`Category for ${a.title}`} value={a.category_id ?? ''}
                onChange={e => updateAssignment(a.id, { category_id: (e.target as HTMLSelectElement).value || null, category_source: 'student' })}>
                <option value="">No category</option>{cats.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>}
              <PeriodSelect small courseId={courseId} title={a.title} date={periodDateOf(a)} chosen={a.period_key} onPick={k => updateAssignment(a.id, { period_key: k })} />
              <button class="link small" aria-label={`Don't count ${a.title}`} onClick={() => setCounts(a, false)}>Don't count</button>
            </span> : <span class="fw-set"><button class="link small" aria-label={`Count ${a.title}`} onClick={() => setCounts(a, true)}>Count it</button></span>}
          </li>
        );
      })}</ul>}
  </>;
}

/** Where the calculation came from, then the two ways to change it. */
function Maths({ courseId, toWork, onTool }: { courseId: string; toWork: (s: Show) => void; onTool: (t: FixTool) => void }) {
  const su = setupOf(courseId), g = courseGrades.value.get(courseId)!;
  const n = docs.value.filter(d => d.course_id === courseId && !d.ignored).length;
  const cats = g.policy?.method === 'weighted' ? g.engine.categories.filter(c => !c.isExtraCredit).map(c => `${c.name} ${num(c.weight ?? 0)}%`).join(', ') : '';
  return <>
    <div class="fix-said"><span class="xs muted">Right now</span><b>{su.label}</b>{cats && <span class="small">{cats}</span>}<span class="small muted">{su.detail}</span></div>
    <div class="fix-list">
      <Row icon="scale" title="Set it yourself" sub="Weights, quarters, missing work and letter cutoffs" onClick={() => onTool('policy')} />
      <Row icon="doc" title="Use a different document" sub={n ? `See the ${n === 1 ? 'one' : n} Inklein read, or add one it missed` : 'Add the syllabus or course expectations'} onClick={() => onTool('docs')} />
      {g.engine.categories.length > 0 && !g.skills && <Row icon="move" title="Work is in the wrong category" sub="Like homework counted as a test" onClick={() => toWork('graded')} />}
    </div>
  </>;
}

/** The teacher's gradebook: read right away once linked and on every sync after, so there's only its link to set. */
function Gradebook({ courseId }: { courseId: string }) {
  const c = courseById.value.get(courseId)!;
  const [url, setUrl] = useState(c.gradebook_url ?? '');
  const [busy, setBusy] = useState(false);
  const clean = url.trim(), valid = /^https?:\/\/\S+$/i.test(clean);
  const readable = valid && !!(googleFileOf(clean) || publishedCsvOf(clean));
  const save = async (next: string | null) => {
    setBusy(true);
    await updateCourse(c.id, { gradebook_url: next, gradebook_source: next ? 'student' : null, gradebook_title: null, gradebook_checked_at: null, gradebook_summary: null, gradebook_error: null });
    if (next && readable) await readLinkedGradebook(c.id);
    setBusy(false);
  };
  return <>
    {c.gradebook_url && <div class="fix-said"><span class="xs muted">Linked now</span>
      <a class="link" href={c.gradebook_url} target="_blank" rel="noopener">{c.gradebook_title ?? 'The teacher\'s gradebook'}</a>
      <span class="small muted">{c.gradebook_error ?? (c.gradebook_checked_at ? `Read ${ago(c.gradebook_checked_at, now.value)}${c.gradebook_summary?.letter ? `, and it says ${c.gradebook_summary.letter}` : ''}. Inklein reads it again on every sync.` : 'Not read yet.')}</span></div>}
    <form class="stack" style={{ gap: 10 }} onSubmit={e => { e.preventDefault(); if (valid && clean !== c.gradebook_url) save(clean); }}>
      <label class="field"><span>{c.gradebook_url ? 'Wrong one? Paste the right link' : 'Paste the link to your teacher\'s gradebook'}</span>
        <input class="input" type="url" inputMode="url" placeholder="https://docs.google.com/spreadsheets/…" value={url} onInput={e => setUrl((e.target as HTMLInputElement).value)} /></label>
      <p class="small muted">{valid && !readable ? 'Inklein can keep this link handy, but it can only read grades from Google Sheets and Docs. For another site, paste your grades instead.' : 'Inklein fills in your grades from a Google Sheet or Doc and keeps them up to date.'}</p>
      <div class="row">
        <button class="btn primary" type="submit" disabled={busy || !valid || clean === c.gradebook_url}>{busy ? 'Saving…' : 'Save the link'}</button>
        {c.gradebook_url && c.gradebook_source === 'student' && <button class="btn ghost" type="button" disabled={busy} onClick={() => { setUrl(''); save(null); }}>Remove the link</button>}
      </div>
    </form>
  </>;
}
