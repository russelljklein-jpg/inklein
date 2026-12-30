/** Grades: the current grade up front, then exactly how it was calculated, then every item behind it. */
import { openBeside } from '../lib/side';
import { ClassTimesRow } from './classtimes';
import { Fragment } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { addGradeEntry, addSkillScores, applyTemplate, chooseDocs, connectGoogle, deleteCategory, integrationFor, deleteSkillScore, saveCategory, saveGrade, savePolicy, setCounts, setScorePeriod, setStandards, suggestCategory, updateAssignment, useDeptSystem } from '../data/actions';
import { assignments, backend, categories, docs, history, policies, profile, skillScores, toast } from '../data/store';
import { asOne } from '../data/undo';
import type { Assignment, Category } from '../data/types';
import { type CourseGrade, courseById, courseColor, courseGrades, courseName, courseRange, courseShort, courseTimeline, currentPeriod, dueDayOf, gradeDayOf, gradingPeriodsOf, schoolPeriods, schoolTree, setupOf, itemsInPeriod, simulateGrade, simulateSkills, whatIfPeriods, type WhatIfGrade, today, visibleCourses, gradeByAssignment, gpaYears, outOfFor, skillInfo, codeFor, type Setup } from '../lib/derive';
import { pct, num, dayLabel, localDate } from '../lib/format';
import { now, tz } from '../data/store';
import { countUp } from '../lib/motion';
import { Hero } from '../ui/bits';
import { cleanTree, countsTogether, findNode, type NodeResult, type PeriodTree } from '@core/periods';
import { PeriodSelect } from './periodpick';
import { GpaPoints, PastGpa } from './gpa';
import { PeriodTreeEditor, useTreeDraft } from './periods';
import { calculate, fmt, scoreNeeded, TEMPLATES, DEFAULT_SCALE, TEN_POINT_SCALE, type Item, type Result, type ScaleRow } from '@core/grades';
import { similarity } from '@core/work';
import { levelOf, SKILL_SYSTEMS, suggestSystem, type SkillResult, type SkillSystem, type SystemKey } from '@core/skills';
import { parseGrades, type Pasted } from '../lib/paste';
import { CourseDocs, DocsLine } from './coursedocs';
import { FixGrade, type FixStep, type FixTool } from './fixgrade';
import { Icon } from '../ui/icons';
import { Callout, Empty, Modal, Seg, Switch, askConfirm } from '../ui/kit';
import { href } from '../ui/router';
import { openAssignment } from './assignment';
import { viewInApp } from './classroomwin';

export function Grades({ courseId }: { courseId?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const [past, setPast] = useState(false), [years, setYears] = useState(false), [points, setPoints] = useState(false);
  useEffect(() => countUp(root.current), [courseId]);
  if (courseId) return <div ref={root} class="page"><ClassGrade courseId={courseId} /></div>;
  const rows = visibleCourses.value;
  const per = currentPeriod.value;
  return (
    <div ref={root}>
      <Hero page="grades" title="Grades" sub={`${rows.length} ${rows.length === 1 ? 'class' : 'classes'}${per ? `, ${per.name}` : ''}`}>
        {gpaYears.value && profile.value?.prefs.showGpa !== false && <div class="gpa">
          {gpaYears.value.current && <div class="gpa-stat"><b class="num" data-count>{gpaYears.value.current.value.toFixed(2)}</b><span>{gpaYears.value.current.label} GPA<small>{gpaYears.value.current.classes} {gpaYears.value.current.classes === 1 ? 'class' : 'classes'}</small></span></div>}
          {gpaYears.value.cumulative && <button class="gpa-stat" aria-expanded={years} onClick={() => setYears(!years)}><b class="num">{gpaYears.value.cumulative.value.toFixed(2)}</b><span>Cumulative<small>{gpaYears.value.cumulative.note}</small></span><Icon name="down" class="chev" /></button>}
          {years && gpaYears.value.years.length > 1 && <div class="gpa-by">{gpaYears.value.years.map(y => <span key={y.label} class={y.current ? 'on' : ''}><i>{y.label}</i>{y.gpa.toFixed(2)}</span>)}</div>}
          {(gpaYears.value.cumulative ? years : gpaYears.value.missing.length > 0) && <button class="gpa-add" onClick={() => setPast(true)}><Icon name={gpaYears.value.missing.length ? 'plus' : 'edit'} />{gpaYears.value.missing.length ? 'Add past years' : 'Edit past years'}</button>}
        </div>}
        <a class="hero-close" href={href('/settings/classes')}><Icon name="edit" /><span>Edit classes</span></a>
      </Hero>
      {past && <PastGpa onClose={() => setPast(false)} onPoints={() => { setPast(false); setPoints(true); }} />}
      {points && <GpaPoints onClose={() => setPoints(false)} />}
      <div class="page">
        {driveMissing() && <div class="drive-ask card">
          <span class="su-ico"><Icon name="drive" /></span>
          <span class="grow"><b>Let Inklein read your course documents</b><span>Inklein reads the Docs, Sheets and Slides your teachers attach in Classroom, sets up each class's grading, and adds homework and due dates from them. Read-only, and only files posted in your classes.</span></span>
          <button class="btn primary" onClick={() => connectGoogle('drive', '/grades')}><Icon name="drive" />Connect Google Docs</button>
        </div>}
        {!driveMissing() && waitingDocs() > 0 && <div class="drive-ask card">
          <span class="su-ico"><Icon name="drive" /></span>
          <span class="grow"><b>{waitingDocs() === 1 ? 'One PDF or Word file needs' : `${waitingDocs()} PDF or Word files need`} your OK</b><span>Inklein reads your class Docs, Sheets and Slides by itself. Google lets it open PDF and Word files only after you choose them, so choose {waitingDocs() === 1 ? 'this one' : 'these'} once.</span></span>
          <button class="btn primary" onClick={() => chooseDocs()}><Icon name="drive" />Choose files</button>
        </div>}
        {!rows.length ? <div style={{ marginTop: 18 }}><Empty title="No classes yet">Connect Google Classroom in Settings, or add a class yourself.</Empty></div> : (
          <div class="class-list">
            {rows.map(c => {
              const g = courseGrades.value.get(c.id)!;
              const tl = courseTimeline(c.id), recent = tl.filter(p => +new Date(p.at) > now.value - 7 * 864e5);
              // A score with no date of its own only shows the day it was added, which isn't a change this week.
              const delta = !g.tree && !g.skills && recent.every(p => p.how !== 'added' && p.how !== 'undated') && recent.length && tl.length > recent.length && g.shown.percent != null ? g.shown.percent - (tl[tl.length - recent.length - 1].percent ?? 0) : null;
              const missing = g.flat.items.filter(x => x.state === 'missing').length;
              const su = setupOf(c.id);
              const work = assignments.value.some(a => a.course_id === c.id);
              return (
                <a key={c.id} class="class-row" href={href(`/grades/${c.id}`)} style={{ '--c': courseColor(c.id) }}>
                  <span class="cr-name">{courseName(c)}{c.term && <span class="sem">{c.term.replace('Semester ', 'S')}</span>}</span>
                  <span class={'letter' + (g.shown.letter ? '' : ' none')}>{g.shown.letter ?? (g.shown.percent != null ? pct(g.shown.percent) : '–')}</span>
                  <Icon name="chevron" />
                  <span class="cr-sub">{g.shown.percent != null ? <><span data-count>{pct(g.shown.percent)}</span>{g.tree && g.shown.label ? <span class="faint"> {g.shown.label}</span> : null}</> : work ? 'Nothing graded yet' : 'No work yet'}
                    {delta != null && Math.abs(delta) >= 0.1 ? <span class={'trend ' + (delta > 0 ? 'up' : 'down')}> {delta > 0 ? '▲' : '▼'} {Math.abs(delta).toFixed(1)} this week</span> : null}</span>
                  <span class="cr-note">
                    {missing > 0 && <span class="bad">{missing} missing</span>}
                    {/* Where the grading came from is on the class's page. Here, only what's unfinished or a rough estimate. */}
                    {['reading', 'copy', 'estimate', 'manual'].includes(su.kind) && <span class={'cr-src' + (su.kind === 'reading' ? ' busy' : '')}>{su.kind === 'reading' && <Icon name="sync" />}{su.label}</span>}
                  </span>
                </a>
              );
            })}
          </div>
        )}
        {rows.length > 0 && <p class="disclaim">Estimates from Classroom and what you've entered. Your teachers' gradebooks are the official grades.</p>}
      </div>
    </div>
  );
}

/** Classroom is connected but Docs isn't, so course documents can't be read. The one thing worth asking for. */
// Only PDF and Word files need choosing (drive.file); class Docs, Sheets and Slides are read by themselves.
const waitingDocs = () => new Set(docs.value.filter(d => !d.ignored && d.status === 'no_access' && !(['doc', 'sheet', 'slides'] as string[]).includes(d.kind) && !courseById.value.get(d.course_id)?.hidden).map(d => d.file_id)).size;
const driveMissing = () => integrationFor('classroom')?.status === 'connected' && integrationFor('drive')?.status !== 'connected';

function ClassGrade({ courseId }: { courseId: string }) {
  const c = courseById.value.get(courseId);
  const g = courseGrades.value.get(courseId);
  const [policyOpen, setPolicyOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [reading, setReading] = useState(false);
  const [fix, setFix] = useState<FixStep | null>(null);
  // Which grading period the breakdown below shows: the current one unless the student picks another ('all' = the whole year).
  const [view, setView] = useState<string | null>(null);
  const [every, setEvery] = useState(false);
  if (!c || !g) return <Empty title="Class not found" />;
  const vk = g.tree ? view ?? g.tree.focus : null;
  const vNode = g.tree && vk && vk !== 'all' ? findNode(g.tree.res.year, vk) : null;
  const r = g.tree ? (vk === 'all' ? g.flat : vNode?.result ?? g.result) : g.result;
  const items = r.items;
  const newest = [...items].reverse(), recent = shortList(newest, i => i.state !== 'ungraded');
  const aById = new Map(assignments.value.map(a => [a.id, a]));
  const shown = g.shown;
  const st = shown.percent != null ? standing(shown.percent, g.engine.scale) : null;
  const rst = r.percent != null ? standing(r.percent, g.engine.scale) : null;
  const gb = c.gradebook_url;
  const skNow = g.skills ? (vk && vk !== 'all' && g.skills.byLeaf?.get(vk)) || g.skills.result : null;
  const su = setupOf(courseId);
  const hasWork = assignments.value.some(a => a.course_id === courseId);
  const hasCats = g.engine.categories.length > 0;
  // Every way to fix this grade starts in one place, which leads to the editor that does it.
  const tool = (t: FixTool) => { setFix(null); ({ policy: setPolicyOpen, docs: setReading, add: setAdding, paste: setPasting })[t](true); };
  return (
    <div>
      <a class="back" href={href('/grades')}><Icon name="back" />All grades</a>
      <div class="class-hero" style={{ '--c': courseColor(c.id) }}>
        <div class="grow"><h1>{courseName(c)}</h1>{c.teacher && <p>{c.teacher}</p>}</div>
        {gb && <a class="btn ghost" href={gb} target="_blank" rel="noopener" title={c.gradebook_title ?? 'The teacher\'s gradebook'}><Icon name="external" />Gradebook</a>}
        <button class="btn ghost fix-grade" onClick={() => setFix('start')}><Icon name="edit" />Fix a grade</button>
      </div>

      <div class="card grade-hero" style={{ '--c': courseColor(c.id) }}>
        <div class={'big-grade' + (shown.percent == null ? ' none' : '')}>
          <span class={'letter' + (skNow?.letters ? ' two' : '')}>{skNow?.letters ? skNow.letters.slice().reverse().join(' or ') : shown.letter ?? (shown.percent == null ? 'No grade yet' : '–')}</span>
          {shown.percent != null && !skNow?.letters && <span class="pc num" data-count>{pct(shown.percent, 2)}</span>}
          {g.tree && shown.label && <span class="gh-period">{shown.label}</span>}
        </div>
        {g.skills ? <SkillsSummary sk={skNow!} system={g.skills.system} /> : st && <Standing st={st} percent={shown.percent!} />}
        {(g.tree ? g.flat : r).warnings.map((w, i) => <p key={i} class="small" style={{ color: 'var(--warn)', gridColumn: '1 / -1' }}>{w}</p>)}
        <DocsLine courseId={courseId} onOpen={() => setFix(gb && c.gradebook_error ? 'gradebook' : 'math')} />
      </div>

      {g.tree && <PeriodBreakdown g={g} view={vk} onView={setView} onEdit={() => setPolicyOpen(true)} />}

      {g.skills ? <><SkillCards courseId={courseId} onAdd={() => setAdding(true)} /><SkillWork courseId={courseId} /></>
        : g.engine.method === 'standards' ? <KindGroups r={r} color={courseColor(c.id)} />
        : <Categories r={r} st={rst} color={courseColor(c.id)} title={g.tree ? (vk === 'all' ? 'Whole year' : vNode?.name) : undefined} />}

      {!g.skills && <section class="section">
        <div class="section-head"><h2>Every grade{g.tree && <span class="faint"> · {vk === 'all' ? 'whole year' : vNode?.name}</span>}</h2><span class="small muted">{items.filter(i => i.status === 'counted').length} counted</span></div>
        {!items.length ? <Empty title={hasWork ? 'Nothing graded yet' : 'No work in Classroom yet'}>{hasWork ? 'Grades show up here as your teacher enters them in Classroom.' : 'Assignments show up here when your teacher posts them, or when Inklein finds them in the syllabus.'}</Empty> : (
          <div class="card" style={{ overflow: 'hidden' }}>
            <table class="tbl">
              <thead><tr><th>Assignment</th><th class="r">Score</th><th class="r">%</th>{hasCats && <th class="hide-sm">Category</th>}<th class="hide-sm">Date</th><th><span class="sr">Status</span></th><th class="r"><span class="sr">Classroom</span></th></tr></thead>
              <tbody>
                {(every ? newest : recent).map(it => {
                  const a = aById.get(it.id); const gr = gradeByAssignment.value.get(it.id);
                  const cat = g.engine.categories.find(x => x.id === it.categoryId);
                  return (
                    <tr key={it.id} class={'click' + (it.status !== 'counted' ? ' excluded' : '')} onClick={() => (openAssignment.value = it.id)}>
                      <td style={{ fontWeight: 600, color: 'var(--ink)', overflowWrap: 'anywhere' }}>{it.title}</td>
                      <td class="r num">{it.state === 'graded' ? (it.earned != null ? `${num(it.earned)}/${num(it.possible)}` : (aById.get(it.id) && gr?.letter) || '–') : it.possible ? `–/${num(it.possible)}` : '–'}</td>
                      <td class="r num">{it.percent != null ? pct(it.percent) : '–'}</td>
                      {hasCats && <td class="hide-sm">{cat?.name ?? <span class="faint">None</span>}{g.engine.method === 'standards' && cat ? <span class="faint"> ({fmt(cat.multiplier ?? 1)}×)</span> : null}</td>}
                      <td class="hide-sm faint">{a && (a.due_at || a.due_date) ? dayLabel(a.due_date ?? localDate(a.due_at!, tz.value), today.value) : ''}</td>
                      <td><StatusBadge it={it} source={gr?.source} /></td>
                      <td class="r">{a?.link && <a class="row-open" href={a.link} target="_blank" rel="noopener" aria-label={`Open ${it.title} in Classroom`} title="Open in Classroom" onClick={e => { e.stopPropagation(); if (!viewInApp(a, e)) openBeside(a.link!, e); }}><Icon name="external" /></a>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <MoreRows all={newest.length} some={recent.length} open={every} onToggle={() => setEvery(!every)} />
          </div>
        )}
      </section>}

      {!g.skills && (shown.percent != null || (g.tree && g.hasGrades)) && <WhatIf key={courseId} courseId={courseId} />}
      {g.skills && <SkillWhatIf key={courseId} courseId={courseId} />}

      {!g.skills && <details class="calc">
        <summary><Icon name="chevron" />Show the math</summary>
        <Breakdown r={r} />
      </details>}
      <GradeHistory courseId={courseId} />
      <ClassTimesRow courseId={courseId} />
      <p class="disclaim">An estimate from Classroom and what you've entered. Your teacher's gradebook is the official grade.</p>
      {fix && <FixGrade courseId={courseId} start={fix} onClose={() => setFix(null)} onTool={tool} />}
      {policyOpen && <PolicyEditor courseId={courseId} onClose={() => setPolicyOpen(false)} />}
      {adding && (g.skills ? <AddScores courseId={courseId} onClose={() => setAdding(false)} /> : <AddGrade courseId={courseId} onClose={() => setAdding(false)} />)}
      {pasting && <PasteGrades courseId={courseId} onClose={() => setPasting(false)} />}
      {reading && <CourseDocs courseId={courseId} onClose={() => setReading(false)} onAdjust={() => { setReading(false); setPolicyOpen(true); }} />}
    </div>
  );
}

/** A long list opens on its latest few, work with a grade (or missing) first; a short one shows whole. */
const FEW = 8;
function shortList<T>(list: T[], matters: (x: T) => boolean): T[] {
  if (list.length <= FEW) return list;
  const m = list.filter(matters);
  return (m.length ? m : list).slice(0, FEW);
}
function MoreRows({ all, some, open, onToggle }: { all: number; some: number; open: boolean; onToggle: () => void }) {
  if (all <= some) return null;
  return <button class="more-rows" aria-expanded={open} onClick={onToggle}>{open ? 'Show fewer' : `Show all ${all} assignments`}<Icon name={open ? 'up' : 'down'} /></button>;
}

const METHOD_NAME: Record<string, string> = { weighted: 'Weighted categories', skills: 'Standards-based', standards: 'Standards-based', points: 'Total points', manual: 'Grade you entered', unset: 'Grading not set up' };

interface St { cur: ScaleRow; up: ScaleRow | null; down: ScaleRow | null; floor: number; ceil: number }
/** The letter you have, the cutoff that keeps it, and the cutoff for the next one up. */
function standing(percent: number, scale: ScaleRow[]): St | null {
  const s = [...scale].sort((a, b) => b.min - a.min);
  const i = s.findIndex(x => percent >= x.min);
  if (i < 0) return null;
  return { cur: s[i], up: i > 0 ? s[i - 1] : null, down: s[i + 1] ?? null, floor: s[i].min, ceil: i > 0 ? s[i - 1].min : 100 };
}

function Standing({ st, percent }: { st: St; percent: number }) {
  const pos = Math.max(4, Math.min(96, ((percent - st.floor) / Math.max(0.01, st.ceil - st.floor)) * 100));
  return (
    <div class="standing">
      <div class="st-rail">
        <span class="st-fill" style={{ width: `${pos}%` }} />
        <span class="st-you" style={{ left: `${pos}%` }}><b class="num">{fmt(percent, 1)}</b></span>
      </div>
      <div class="st-ends">
        <span><b class="num">{fmt(st.floor)}</b> {st.cur.letter}{st.down && <> cutoff</>}</span>
        <span class="r">{st.up ? <><b class="num">{fmt(st.ceil)}</b> {st.up.letter}</> : <><b class="num">100</b> top</>}</span>
      </div>
      <p class="small">{percent - st.floor < 0.05 ? <>Right at the {st.cur.letter} cutoff</> : <>You're <b>{fmt(percent - st.floor, 1)}</b> into {st.cur.letter}</>}{st.up && <>, <b>{fmt(st.ceil - percent, 1)}</b> to go for {st.up.letter}</>}.</p>
    </div>
  );
}

/**
 * A class's grading periods, folded away until opened: the year, each semester and quarter with its grade and how
 * much it counts. Picking a quarter shows its categories and grades below. Weights live in Fix a grade, "Set it yourself".
 */
function PeriodBreakdown({ g, view, onView, onEdit }: { g: CourseGrade; view: string | null; onView: (k: string) => void; onEdit: () => void }) {
  const t = g.tree!;
  const row = (n: NodeResult, depth: number): preact.JSX.Element => {
    const leaf = !n.children.length, on = leaf && view === n.key;
    const share = n.share != null ? `${fmt(n.share * 100, 1)}%` : n.weight != null ? `${fmt(n.weight)}%` : '';
    const body = <>
      <span class="pb-name">{n.name}{n.current && <i class="pb-now">Now</i>}{n.upcoming && <i class="pb-soon">Ahead</i>}</span>
      <span class="pb-w faint" title={n.key === 'year' ? '' : 'Share of the level above it'}>{n.key === 'year' ? '' : share}</span>
      <span class="pb-g num">{n.percent != null ? <><b>{n.letter ?? ''}</b> {pct(n.percent, 2)}</> : <span class="faint">No grades</span>}</span>
    </>;
    return <Fragment key={n.key}>
      {leaf ? <button class={'pb-row leaf' + (on ? ' on' : '')} style={{ '--d': depth }} aria-pressed={on} onClick={() => onView(n.key)}>{body}</button>
        : <div class={'pb-row' + (n.key === 'year' ? ' year' : '')} style={{ '--d': depth }}>{body}</div>}
      {n.children.map(c => row(c, depth + 1))}
    </Fragment>;
  };
  const explain = [t.res.year, ...t.res.year.children].flatMap(n => n.explanation.filter(x => x.includes('=') || x.includes('no grades yet') || x.includes('equally') || x.includes('left over')));
  return (
    <details class="card periods">
      <summary><Icon name="chevron" /><span class="grow"><b>Grading periods</b><span class="small muted"> {t.res.year.percent != null ? `Year ${pct(t.res.year.percent, 2)}` : 'No grades yet'}</span></span></summary>
      <div class="pb">
        {row(t.res.year, 0)}
        <button class={'pb-row leaf all' + (view === 'all' ? ' on' : '')} aria-pressed={view === 'all'} onClick={() => onView('all')}><span class="pb-name">Every grade this year, together</span><span /><span class="pb-g num">{g.flat.percent != null ? pct(g.flat.percent, 2) : ''}</span></button>
      </div>
      {explain.length > 0 && <div class="pb-math small muted">{explain.map((x, i) => <p key={i}>{x}</p>)}</div>}
      {t.res.unplaced.length > 0 && <p class="small" style={{ color: 'var(--warn)' }}>{t.res.unplaced.length === 1 ? `"${t.res.unplaced[0].title}" isn't in any grading period.` : `${t.res.unplaced.length} graded items aren't in any grading period.`} Open {t.res.unplaced.length === 1 ? 'it' : 'one'} to choose a period.</p>}
      {t.res.warnings.map((w, i) => <p key={i} class="small" style={{ color: 'var(--warn)' }}>{w}</p>)}
      <button class="link small" onClick={onEdit}>Change grading periods or weights</button>
    </details>
  );
}

/** Each category as a bar (50–100%), with the class's cutoffs marked. */
function Categories({ r, st, color, title }: { r: Result; st: St | null; color: string; title?: string }) {
  const cats = r.categories.filter(c => c.id && (c.counted || c.weight));
  if (!cats.length || (r.method !== 'weighted' && r.method !== 'standards')) return null;
  const x = (v: number) => Math.max(0, Math.min(100, (v - 50) * 2));
  return (
    <section class="section">
      <div class="section-head"><h2>{r.method === 'standards' ? 'Summative and formative' : 'Categories'}{title && <span class="faint"> · {title}</span>}</h2></div>
      <div class="cats card pad" style={{ '--c': color }}>
        {cats.map(c => (
          <div key={c.id} class="cat">
            <span class="cat-n"><b>{c.name}</b><small>{r.method === 'standards' ? `each counts ${fmt(c.multiplier ?? 1)}×` : `${fmt(c.weight)}% of grade`}{c.counted ? `, ${c.counted} graded` : ''}</small></span>
            <span class="cat-track">
              <i style={{ width: `${c.average == null ? 0 : x(c.average)}%` }} />
              {st && <em class="mk" style={{ left: `${x(st.floor)}%` }} title={`${st.cur.letter} cutoff, ${fmt(st.floor)}`} />}
              {st?.up && <em class="mk up" style={{ left: `${x(st.ceil)}%` }} title={`${st.up.letter} cutoff, ${fmt(st.ceil)}`} />}
            </span>
            <b class="cat-v num">{c.average != null ? pct(c.average) : '–'}</b>
          </div>
        ))}
        {st && <p class="xs faint">Lines: {st.cur.letter} at {fmt(st.floor)}{st.up ? `, ${st.up.letter} at ${fmt(st.ceil)}` : ''}. Bars start at 50%.</p>}
      </div>
    </section>
  );
}

function StatusBadge({ it, source }: { it: Result['items'][number]; source?: string }) {
  const own = source === 'student' ? <span class="badge outline" title="Entered or changed by you">yours</span>
    : source === 'gradebook' ? <span class="badge outline" title="From the teacher's gradebook. A grade from Classroom replaces it.">gradebook</span> : null;
  if (it.status === 'dropped') return <span class="row" style={{ gap: 4 }}><span class="badge" title={it.reason ?? ''}>Dropped</span>{own}</span>;
  if (it.state === 'missing') return <span class="row" style={{ gap: 4 }}><span class={'badge ' + (it.status === 'counted' ? 'bad' : 'warn')} title={it.reason ?? ''}>{it.status === 'counted' ? 'Missing = 0' : 'Missing'}</span>{own}</span>;
  if (it.state === 'exempt') return <span class="badge">Exempt</span>;
  if (it.state === 'ungraded') return <span class="badge outline">Not graded</span>;
  if (it.extraCredit) return <span class="row" style={{ gap: 4 }}><span class="badge good">Extra credit</span>{own}</span>;
  if (it.status === 'excluded') return <span class="badge warn" title={it.reason ?? ''}>Not counted</span>;
  return own;
}

/** The calculation in a table and in words. */
const SHADES = ['#3b5b8c', '#7a9a3a', '#b8742c', '#8a4f9e', '#2f8f8a', '#a8455a', '#5f6b7a'];
export function Breakdown({ r }: { r: Result }) {
  const cats = r.categories.filter(c => r.method === 'weighted' || c.counted);
  const shade = (id: string) => SHADES[cats.findIndex(c => c.id === id) % SHADES.length];
  return (
    <div class="card pad stack">
      {r.method === 'weighted' && cats.length > 0 && <>
        <div class="bar-split" aria-hidden="true">{cats.filter(c => c.contribution).map(c => <i key={c.id} style={{ width: `${(c.contribution! / Math.max(100, r.percent ?? 100)) * 100}%`, '--c': shade(c.id) }} title={`${c.name}: ${fmt(c.contribution)} points`} />)}</div>
        <table class="tbl">
          <thead><tr><th>Category</th><th class="r">Average</th><th class="r">Weight</th><th class="r">Adds</th><th class="r hide-sm">Graded</th></tr></thead>
          <tbody>{cats.map(c => (
            <tr key={c.id} class={c.average == null ? 'excluded' : ''}>
              <td><span class="dot" style={{ '--c': shade(c.id), borderRadius: 3, marginRight: 8 }} /><b>{c.name}</b>{c.isExtraCredit && <span class="badge good" style={{ marginLeft: 6 }}>extra</span>}</td>
              <td class="r num">{c.average != null ? pct(c.average, 2) : 'no grades'}</td>
              <td class="r num">{c.weight != null ? `${fmt(c.weight)}%` : '–'}{c.share != null && Math.abs(c.share * 100 - (c.weight ?? 0)) > 0.01 && <span class="faint"> → {fmt(c.share * 100, 1)}%</span>}</td>
              <td class="r num"><b>{c.contribution != null ? `${fmt(c.contribution)} pts` : '–'}</b></td>
              <td class="r num hide-sm faint">{c.counted}{c.dropped ? ` (+${c.dropped} dropped)` : ''}</td>
            </tr>))}
            {r.percent != null && <tr><td><b>Total</b></td><td /><td /><td class="r num"><b>{pct(r.percent, 2)}</b></td><td class="hide-sm" /></tr>}
          </tbody>
        </table>
      </>}
      <ul class="explain">{r.explanation.map((e, i) => <li key={i}>{e}</li>)}</ul>
      {r.assumptions.length > 0 && <div class="stack" style={{ gap: 4 }}><div class="label">Assumptions</div>{r.assumptions.map((a, i) => <p key={i} class="small muted">{a}</p>)}</div>}
      {r.letter && <p class="small muted">The letter comes from this class's scale.</p>}
    </div>
  );
}

/** The kind of grading period a class has, for asking about it: quarter, semester, trimester. */
const periodWord = (names: string[]) => ['quarter', 'semester', 'trimester'].find(w => names.some(n => n.toLowerCase().startsWith(w))) ?? 'grading period';

/** Asks which quarter or semester a what-if score counts in, starting on the current one. Nothing in a whole-year class. */
function WhatIfPeriod({ periods, value, onPick }: { periods: ReturnType<typeof whatIfPeriods>; value: string | null; onPick: (key: string) => void }) {
  if (!periods || !value) return null;
  const { options, current } = periods;
  const ask = `Which ${periodWord(options.map(o => o.name))} does it count in?`;
  return (
    <div class="field wi-period"><span>{ask}</span>
      {options.length <= 4
        ? <Seg label={ask} value={value} onChange={onPick} options={options.map(o => [o.key, o.name])} />
        : <select class="input" aria-label={ask} value={value} onChange={e => onPick((e.target as HTMLSelectElement).value)}>
            {options.map(o => <option key={o.key} value={o.key}>{o.name}{o.key === current ? ' (now)' : ''}</option>)}
          </select>}
    </div>
  );
}

/** What the grade would be, at the level the class shows, then the quarter or year around it. */
function WhatIfResult({ sim }: { sim: WhatIfGrade }) {
  const { main, also } = sim, was = main.before.percent;
  const diff = was != null && main.percent != null ? main.percent - was : null;
  return <>
    {main.name ? `${main.name} grade` : 'Grade'} would be <b class="num">{main.letter ?? '–'} {pct(main.percent, 2)}</b>
    {diff != null && diff !== 0 && <span class={'trend ' + (diff > 0 ? 'up' : 'down')}> {diff > 0 ? '▲' : '▼'} {Math.abs(diff).toFixed(2)}</span>}
    {also.length > 0 && <small class="wi-also">{also.map(l => <span key={l.name}>{l.name} <b class="num">{l.letter ?? ''} {pct(l.percent, 2)}</b></span>)}</small>}
  </>;
}

/** Try a score on one thing at a time: a real assignment that isn't graded yet, or one you make up. Nothing is saved. */
function WhatIf({ courseId }: { courseId: string }) {
  const g = courseGrades.value.get(courseId)!;
  const cats = g.engine.categories.filter(c => !c.isExtraCredit);
  const usesCats = g.engine.method === 'weighted' || g.engine.method === 'standards';
  const mainCat = cats.find(c => /test|summative|major/i.test(c.name))?.id ?? cats[0]?.id ?? '';
  const [at, setAt] = useState<string | null>(null);
  const [mode, setMode] = useState<'real' | 'made'>('real');
  const [pick, setPick] = useState('');
  const [cat, setCat] = useState(mainCat);
  const [poss, setPoss] = useState(outOfFor(courseId) ?? 100);
  const [score, setScore] = useState<number | null>(null);
  if (g.engine.method === 'manual') return null;

  const periods = whatIfPeriods(g);
  const key = periods ? periods.options.find(o => o.key === at)?.key ?? periods.current : g.tree?.focus ?? null;
  // The work due in that period, and work with no date to say which one it's in.
  const pending = itemsInPeriod(g, key, true).filter(i => i.state === 'ungraded' && (i.possible ?? 0) > 0);
  const made = mode === 'made' || !pending.length;
  const it = made ? null : pending.find(p => p.id === pick) ?? pending[0];
  const max = made ? poss : (it?.possible ?? 100);
  const items: Item[] = score == null ? g.items
    : it ? g.items.map(i => (i.id === it.id ? { ...i, state: 'graded' as const, earned: score, hypothetical: true } : i))
    : [...g.items, { id: 'x', title: 'Made-up', categoryId: (usesCats ? cat : null) || null, date: today.value, state: 'graded', earned: score, possible: poss, hypothetical: true }];
  const sim = score != null ? simulateGrade(g, items, [it?.id ?? 'x'], key) : null;
  // "What keeps your letter" is worked out where the work lands: the picked grading period in a class that has them.
  const scope = itemsInPeriod(g, key);
  const keepLetter = key ? calculate(g.engine, scope).letter : g.shown.letter;
  const keep = keepLetter ? g.engine.scale.find(s => s.letter === keepLetter) : null;
  const where = periods?.options.find(o => o.key === key)?.name ?? (g.tree && key ? findNode(g.tree.res.year, key)?.name : null);
  const need = keep ? scoreNeeded(g.engine, it ? scope.filter(x => x.id !== it.id) : scope, keep.min, { categoryId: it ? it.categoryId : (usesCats ? cat : null) || null, possible: max }) : null;
  const set = (n: number | null) => setScore(n == null || Number.isNaN(n) ? null : Math.max(0, Math.min(max * 1.5, n)));
  const catName = (id: string) => cats.find(c => c.id === id)?.name ?? '';

  return (
    <section class="section whatif">
      <div class="section-head"><h2>What if</h2></div>
      <div class="card pad stack">
        <WhatIfPeriod periods={periods} value={key} onPick={k => { setAt(k); if (!made) setScore(null); }} />
        {pending.length > 0 && <Seg label="What to try" value={mode} onChange={v => { setMode(v); setScore(null); }} options={[['real', 'A real assignment'], ['made', 'Make one up']]} />}
        {!made ? (
          <label class="field"><span>Assignment</span>
            <select class="input" value={it?.id ?? ''} onChange={e => { setPick((e.target as HTMLSelectElement).value); setScore(null); }}>
              {pending.map(p => <option key={p.id} value={p.id}>{p.title}{p.possible ? ` (${num(p.possible)} pts)` : ''}</option>)}
            </select>
          </label>
        ) : (
          <div class="wi-made">
            {usesCats && cats.length > 0 && <label class="field grow"><span>Category</span>
              <select class="input" value={cat} onChange={e => { setCat((e.target as HTMLSelectElement).value); setScore(null); }}>
                {cats.map(c => <option key={c.id} value={c.id}>{c.name}{g.engine.method === 'standards' ? ` (counts ${fmt(c.multiplier ?? 1)}×)` : c.weight != null ? ` (${fmt(c.weight)}%)` : ''}</option>)}
              </select></label>}
            <label class="field" style={{ width: 120 }}><span>Worth (points)</span>
              <input class="input num" type="number" min={1} step="any" value={poss} aria-label="Points the made-up assignment is worth" onInput={e => { setPoss(Math.max(1, Number((e.target as HTMLInputElement).value) || 1)); setScore(null); }} /></label>
          </div>
        )}
        <div class="wi">
          <div class="wi-top"><span class="grow">{it ? 'Score' : `Score on a made-up ${usesCats ? catName(cat).toLowerCase().replace(/s$/, '') || 'assignment' : 'assignment'}`}</span>
            <input class="input num wi-in" type="number" min={0} step="any" value={score ?? ''} placeholder="–" aria-label="Score" onInput={e => { const x = (e.target as HTMLInputElement).value; set(x === '' ? null : Number(x)); }} />
            <span class="faint num">/ {num(max)}</span></div>
          <input type="range" class={'range' + (score == null ? ' unset' : '')} min={0} max={max} step={max > 20 ? 1 : 0.5} value={score ?? max} aria-label="Slide a score" onInput={e => set(Number((e.target as HTMLInputElement).value))} />
          {need && keep && <small class="faint">{need.status === 'already' ? `Your ${keep.letter}${where ? ` in ${where}` : ''} is safe whatever you get.` : need.status === 'impossible' ? `This alone can't hold your ${keep.letter}${where ? ` in ${where}` : ''}.` : `${fmt(need.earned)}/${num(max)} or better keeps your ${keep.letter}${where ? ` in ${where}` : ''}.`}</small>}
        </div>
        <div class={'wi-result' + (sim ? ' on' : '')}>
          {sim ? <WhatIfResult sim={sim} /> : 'Slide or type a score to see the grade.'}
        </div>
      </div>
    </section>
  );
}

/** Paste grades copied from a teacher's Google Sheet or gradebook site; check the matches; save. */
function PasteGrades({ courseId, onClose }: { courseId: string; onClose: () => void }) {
  const [text, setText] = useState('');
  const [skip, setSkip] = useState<Set<number>>(new Set());
  // Inklein's own reader handles tables and "Quiz 3 18/20" lines. Anything else is read by AI, once, after a pause in typing.
  const [ai, setAi] = useState<{ for: string; rows: Pasted[] | null; busy: boolean; err: string | null }>({ for: '', rows: null, busy: false, err: null });
  const local = parseGrades(text);
  const wantsAi = !!text.trim() && !local.length && /\d/.test(text) && text.trim().length > 12;
  useEffect(() => {
    if (!wantsAi || ai.for === text) return;
    const t = setTimeout(async () => {
      setAi({ for: text, rows: null, busy: true, err: null });
      try { const r = await backend.fn<{ rows: Pasted[] }>('docs', '/paste', { courseId, text }); setAi({ for: text, rows: r.rows, busy: false, err: null }); }
      catch (e) { setAi({ for: text, rows: null, busy: false, err: (e as Error).message }); }
    }, 700);
    return () => clearTimeout(t);
  }, [text, wantsAi]);
  const mine = assignments.value.filter(a => a.course_id === courseId);
  const found = local.length ? local : ai.for === text && ai.rows ? ai.rows : [];
  const rows = found.map(p => {
    const best = mine.map(a => ({ a, s: similarity(a.title, p.title) })).sort((x, y) => y.s - x.s)[0];
    return { p, match: best && best.s >= 0.6 ? best.a : null };
  });
  const save = async () => {
    let n = 0;
    await asOne(async () => { for (const [i, r] of rows.entries()) {
      if (skip.has(i)) continue;
      if (r.match) await saveGrade(r.match, { state: 'graded', points_earned: r.p.earned, points_possible: r.p.possible });
      else await addGradeEntry(courseId, r.p.title, { state: 'graded', points_earned: r.p.earned, points_possible: r.p.possible }, undefined, today.value);
      n++;
    } });
    toast(`Saved ${n} grade${n === 1 ? '' : 's'}`);
    onClose();
  };
  const go = rows.length - skip.size;
  return (
    <Modal title="Paste grades" onClose={onClose} foot={<><button class="btn ghost" onClick={onClose}>Cancel</button><button class="btn primary" disabled={!go} onClick={save}>Save {go || ''}</button></>}>
      <p class="small muted">Copy your grades from the teacher's sheet or gradebook site, in any layout, and paste them here.</p>
      <textarea class="input" rows={5} value={text} placeholder={'Quiz 3\t18\t20\nLab report 45/50'} onInput={e => { setText((e.target as HTMLTextAreaElement).value); setSkip(new Set()); }} />
      {rows.length > 0 && <div class="picklist">{rows.map((r, i) => (
        <label key={i} class="pick"><input type="checkbox" checked={!skip.has(i)} onChange={() => { const s = new Set(skip); if (s.has(i)) s.delete(i); else s.add(i); setSkip(s); }} />
          <span class="grow"><b>{r.p.title}</b> <span class="num">{num(r.p.earned)}/{num(r.p.possible)}</span><br /><small class="faint">{r.match ? `Updates “${r.match.title}”` : 'New'}</small></span></label>))}</div>}
      {wantsAi && (ai.busy || ai.for !== text) && <p class="small muted row" style={{ gap: 8 }}><i class="imp-spin" />Reading the grades…</p>}
      {text && !rows.length && !(wantsAi && (ai.busy || ai.for !== text)) && <p class="small" style={{ color: 'var(--warn)' }}>{ai.err ?? 'No scores found. Copy the rows that show each assignment with its score.'}</p>}
    </Modal>
  );
}

function GradeHistory({ courseId }: { courseId: string }) {
  const h = history.value.filter(x => x.course_id === courseId).slice(-8).reverse();
  if (!h.length) return null;
  const title = (id: string | null) => assignments.value.find(a => a.id === id)?.title ?? 'A removed assignment';
  const sc = (x: Record<string, unknown> | null) => x?.points_earned != null ? `${num(Number(x.points_earned))}/${num(Number(x.points_possible))}` : (x?.state as string) ?? '–';
  return (
    <section class="section">
      <details><summary class="link">Change history</summary>
        <div class="card pad stack" style={{ marginTop: 10, gap: 6 }}>
          {h.map(x => <p key={x.id} class="small"><b>{title(x.assignment_id)}</b>: {x.change === 'created' ? `added ${sc(x.new)}` : x.change === 'deleted' ? `removed (was ${sc(x.old)})` : `${sc(x.old)} → ${sc(x.new)}`} <span class="faint">by {x.actor === 'sync' ? 'Classroom sync' : 'you'}, {new Date(x.at).toLocaleDateString()}</span></p>)}
        </div>
      </details>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Policy editor
// ---------------------------------------------------------------------------
const METHODS: [string, string, string][] = [
  ['weighted', 'Weighted categories', 'Tests 50%, homework 20%…'],
  ['standards', 'Standards-based', 'Summatives and formatives, or a department system'],
  ['points', 'Total points', 'Points earned ÷ points possible'],
  ['manual', 'I\'ll enter the grade', 'Type the grade from your teacher'],
];

function PolicyEditor({ courseId, onClose }: { courseId: string; onClose: () => void }) {
  const g = courseGrades.value.get(courseId)!;
  const p = g.policy;
  const cats = categories.value.filter(c => c.course_id === courseId).sort((a, b) => a.sort - b.sort);
  const method = p?.method ?? 'unset';
  const total = cats.filter(c => !c.is_extra_credit).reduce((s, c) => s + Number(c.weight ?? 0), 0);
  const uncategorized = assignments.value.filter(a => a.course_id === courseId && a.counts_for_grade && !a.category_id && gradeByAssignment.value.has(a.id)).length;
  const [suggest, setSuggest] = useState<{ key: SystemKey; then: string } | null>(null);
  const dept = suggestSystem(courseName(g.course));
  const apply = (m: string) => {
    if (m === 'standards' && !cats.some(c => Number(c.multiplier) !== 1)) applyTemplate(courseId, 'standards');
    else savePolicy(courseId, { method: m as 'weighted', ...(m === 'standards' ? { category_average: 'mean' as const } : {}) });
  };
  const sb = method === 'standards' || method === 'skills';
  const pick = (m: string) => {
    if (m === 'standards' && sb) return;
    if (m === 'standards' && dept) return setSuggest({ key: dept, then: 'standards' });
    apply(m);
  };
  const kind = method === 'skills' ? p?.skill_system ?? 'bio' : 'sf';
  const pickKind = (k: string) => { if (k === kind) return; if (k === 'sf') apply('standards'); else useDeptSystem(courseId, k as SystemKey); };
  const usesCats = method === 'weighted' || method === 'standards';
  return (
    <Modal title={`How ${courseShort(g.course)} is graded`} onClose={onClose} foot={<button class="btn primary" onClick={onClose}>Done</button>}>
      <div class="choices" role="radiogroup" aria-label="Method">
        {METHODS.map(([v, l, d]) => <button key={v} role="radio" aria-checked={method === v || (v === 'standards' && sb)} class="choice" onClick={() => pick(v)}><b>{l}</b><span>{d}</span></button>)}
      </div>
      {sb && (
        <div class="dept-now">
          <span class="label">Type</span>
          <Seg label="Type of standards-based" value={kind} onChange={pickKind} options={[['sf', 'Summative / formative'], ['bio', 'Biology dept.'], ['language', 'World Language']]} />
          <p class="small muted">{method === 'skills' ? SKILL_SYSTEMS[kind as SystemKey].blurb : 'Each summative counts as much as two formatives. Set the kinds below.'}</p>
          {dept && kind !== dept && <p class="small"><span class="badge good">Recommended</span> {SKILL_SYSTEMS[dept].name} for {courseShort(g.course)}. <button class="link" onClick={() => pickKind(dept)}>Use it</button></p>}
        </div>
      )}
      {method === 'manual' && (
        <div class="row">
          <label class="field grow"><span>Letter</span><select class="input" value={p?.manual_letter ?? ''} onChange={e => savePolicy(courseId, { manual_letter: (e.target as HTMLSelectElement).value || null, manual_percent: null })}>
            <option value="">—</option>{(p?.scale ?? DEFAULT_SCALE).map(s => <option key={s.letter}>{s.letter}</option>)}</select></label>
          <label class="field" style={{ width: 120 }}><span>or percent</span><input class="input num" type="number" step="any" value={p?.manual_percent ?? ''} onChange={e => { const v = (e.target as HTMLInputElement).value; savePolicy(courseId, { manual_percent: v === '' ? null : Number(v) }); }} /></label>
        </div>
      )}
      {usesCats && (
        <div class="stack" style={{ gap: 8 }}>
          <div class="row"><span class="label grow">{method === 'standards' ? 'Kinds of assessment' : 'Categories'}</span>
            {method === 'weighted' && <span class="small num" style={Math.abs(total - 100) > 0.01 ? { color: 'var(--warn)', fontWeight: 700 } : { color: 'var(--ink-3)' }}>Total {fmt(total)}%</span>}</div>
          {cats.map(c => <CategoryRow key={c.id} c={c} standards={method === 'standards'} />)}
          <div class="row" style={{ flexWrap: 'wrap' }}>
            <button class="btn small" onClick={() => saveCategory({ course_id: courseId, name: method === 'standards' ? 'New kind' : `Category ${cats.length + 1}`, weight: method === 'standards' ? null : 0, multiplier: 1 })}><Icon name="plus" />Add</button>
            {method === 'weighted' && <select class="input" style={{ width: 'auto', height: 32, fontSize: 13 }} value="" aria-label="Start from a template" onChange={async e => { const v = (e.target as HTMLSelectElement).value; if (v && await askConfirm('Replace this class\'s categories?', { ok: 'Replace' })) applyTemplate(courseId, v); }}>
              <option value="">Use a template…</option>{TEMPLATES.filter(t => t.method === 'weighted').map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>}
          </div>
          {uncategorized > 0 && <Callout tone="warn">{uncategorized} graded assignment{uncategorized > 1 ? 's have' : ' has'} no {method === 'standards' ? 'kind' : 'category'}{method === 'weighted' ? ' and won\'t count' : ' and counts 1×'}.</Callout>}
        </div>
      )}
      {method !== 'manual' && method !== 'skills' && <>
        <div class="field"><span>Missing work</span>
          <Seg label="Missing work" value={p?.missing_policy ?? 'unknown'} onChange={v => savePolicy(courseId, { missing_policy: v })}
            options={[['unknown', 'Not sure'], ['zero', 'Counts as 0'], ['exclude', 'Not counted']]} />
        </div>
        {method !== 'standards' && <div class="field"><span>Inside a category</span>
          <Seg label="Category average" value={p?.category_average ?? 'points'} onChange={v => savePolicy(courseId, { category_average: v })}
            options={[['points', 'Add up points'], ['mean', 'Average the percents']]} />
        </div>}
      </>}
      {method !== 'manual' && <PeriodsEditor courseId={courseId} />}
      <ScaleEditor courseId={courseId} />
      {suggest && <DeptPrompt initial={suggest.key} onUse={async k => { setSuggest(null); await useDeptSystem(courseId, k); }}
        onSkip={() => { const t = suggest.then; setSuggest(null); if (t === 'standards') apply('standards'); }} skipLabel={suggest.then === 'standards' ? 'No, summative and formative' : 'Cancel'} />}
    </Modal>
  );
}

/** "Recommended: use the department system?" for science and language classes. */
function DeptPrompt({ initial, onUse, onSkip, skipLabel }: { initial: SystemKey; onUse: (k: SystemKey) => void; onSkip: () => void; skipLabel: string }) {
  const [key, setKey] = useState<SystemKey>(initial);
  const sys = SKILL_SYSTEMS[key];
  return (
    <Modal title={`Use the ${sys.name}?`} onClose={onSkip}
      foot={<><button class="btn ghost" onClick={onSkip}>{skipLabel}</button><button class="btn primary" onClick={() => onUse(key)}>Use it</button></>}>
      <span class="badge good" style={{ justifySelf: 'start' }}>Recommended</span>
      <p>{sys.blurb}</p>
      <div class="dept-stds">{sys.standards.map(n => <span key={n}>{n}</span>)}</div>
      <Seg label="Department" value={key} onChange={setKey} options={[['bio', 'Biology department'], ['language', 'World Language']]} />
    </Modal>
  );
}

/** Bio: each standard's level and what would raise the letter. Language: the skill averages. */
/** A Bio standard's name with its skill number: "Skill 1: Collaboration". Other systems aren't numbered. */
export const skillTitle = (system: SkillSystem, name: string, sep = ': ') => system.rule === 'bio' ? `Skill ${system.standards.indexOf(name) + 1}${sep}${name}` : name;

function SkillsSummary({ sk, system }: { sk: SkillResult; system: SkillSystem }) {
  return (
    <div class="sk-sum">
      <div class="sk-levels">{sk.standards.map(s => (
        <span key={s.name} class={'sk-lv' + (s.pct == null ? ' none' : '') + (s.tie ? ' tie' : '')}>
          <b class="num">{s.pct == null ? '–' : s.tie ? s.tie.join(' or ') : system.rule === 'bio' ? s.level : fmt(s.pct, 0)}</b>
          <small>{skillTitle(system, s.name, ' · ')}</small>
          {s.tie && <small class="sk-est">{s.estimate ? `est. ${s.estimate.level}` : 'tied, no guess'}</small>}
        </span>
      ))}</div>
      {/* A tie (multi-mode) is the teacher's call: every letter it could give, and Inklein's labeled guess. */}
      {sk.letters && <p class="small sk-tie-note"><b>{sk.letters.slice().reverse().join(' or ')}</b>, depending on how your teacher breaks the tie{sk.standards.filter(x => x.tie).length > 1 ? 's' : ''}.
        {sk.estimated ? <> Estimated <b>{sk.estimated.letter}</b>: {sk.estimated.why}.</> : ' No clear trend to guess from.'} Counted as {sk.letter} until it's decided.</p>}
      {sk.next && <p class="small">{sk.next}</p>}
    </div>
  );
}

const levelTone = (system: SkillSystem, label: string) => {
  const l = levelOf(system, label);
  return !l ? '' : l.pct >= 95 ? 'top' : l.pct >= 88 ? 'ok' : l.pct >= 78 ? 'mid' : 'low';
};

/** Each standard with every score under it, newest first. */
function SkillCards({ courseId, onAdd }: { courseId: string; onAdd: () => void }) {
  const g = courseGrades.value.get(courseId)!;
  const { system, result, unsorted, upcoming, unplaced } = g.skills!;
  const due = (a: Assignment) => { const d = dueDayOf(a); return d ? dayLabel(d, today.value) : null; };
  const chosenFor = (x: { id: string; assignmentId: string | null }) => (x.assignmentId ? assignments.value.find(a => a.id === x.assignmentId)?.period_key : null) ?? skillScores.value.find(s => s.id === x.id)?.period_key ?? null;
  const state = (a: Assignment) => gradeByAssignment.value.get(a.id)?.state === 'missing' ? 'Missing' : a.status === 'done' ? 'Turned in' : null;
  return (
    <section class="section">
      <div class="section-head"><h2>Standards</h2><button class="btn small" onClick={onAdd}><Icon name="plus" />Add scores</button></div>
      {unsorted.length > 0 && (
        <div class="card pad stack" style={{ gap: 8, marginBottom: 12 }}>
          <b class="small">{unsorted.length === 1 ? 'Which standard is this grade for?' : `Which standard are these ${unsorted.length} grades for?`}</b>
          <p class="xs muted">Nothing in their names says. Pick once and Inklein counts them there.</p>
          {unsorted.map(({ a, level }) => (
            <div key={a.id} class="lv-pick"><span class="grow">{a.title} <span class={'lv ' + levelTone(system, level)}>{level}</span></span>
              <select class="input" style={{ width: 190 }} aria-label={`Standard for ${a.title}`} value="" onChange={e => { const v = (e.target as HTMLSelectElement).value; if (v) setStandards(a, [v]); }}>
                <option value="">Pick a standard</option>{system.standards.map(st => <option key={st} value={st}>{st}</option>)}
              </select></div>
          ))}
        </div>
      )}
      <div class="stds">
        {result.standards.map(s => (
          <div key={s.name} class="card std" style={{ '--c': courseColor(courseId) }}>
            <div class="std-head">
              <span class="grow"><b>{skillTitle(system, s.name)}</b><small>{s.scores.length ? `${s.scores.length} score${s.scores.length === 1 ? '' : 's'}${s.scores.every(x => x.from === 'gradebook') ? ' from the gradebook' : ''}${system.rule === 'bio' ? ', most common counts' : ', averaged'}` : 'No scores yet'}{(upcoming.get(s.name)?.length ?? 0) > 0 ? ` · ${upcoming.get(s.name)!.length} coming` : ''}</small></span>
              {s.pct != null && <span class={'lv big ' + (s.tie ? 'tie ' : '') + (system.rule === 'bio' ? levelTone(system, s.level!) : s.pct >= 95 ? 'top' : s.pct >= 88 ? 'ok' : s.pct >= 78 ? 'mid' : 'low')}>{s.tie ? s.tie.join(' or ') : system.rule === 'bio' ? s.level : `${fmt(s.pct, 0)}%`}</span>}
            </div>
            {s.tie && <p class="std-tie xs">Multi-mode: {s.tie.join(' and ')} are tied, and your teacher decides which counts.{' '}
              {s.estimate ? <>Estimated <b>{s.estimate.level}</b>: {s.estimate.why}. A guess, not a grade.</> : 'No clear trend in your last three, so no guess.'}</p>}
            {s.scores.length > 0 && <ul class="std-list">{s.scores.map(x => (
              <li key={x.id}>
                <span class="grow std-name">{x.code && <span class="std-code" title={`Standard ${x.code}`}>{x.code}</span>}{x.assignmentId ? <button class="link plain" onClick={() => (openAssignment.value = x.assignmentId)}>{x.title}</button> : <span>{x.title}</span>}
                  {x.date && <small> {dayLabel(x.date, today.value)}</small>}{x.from === 'grade' ? <small class="faint src"> · from its grade</small> : x.from === 'gradebook' ? <small class="faint src"> · gradebook</small> : null}</span>
                <span class={'lv ' + levelTone(system, x.level)} title={levelOf(system, x.level)?.name}>{levelOf(system, x.level)?.label ?? x.level}</span>
                <PeriodSelect small courseId={courseId} title={x.title} date={x.date} chosen={chosenFor(x)} onPick={k => x.assignmentId ? updateAssignment(x.assignmentId, { period_key: k }) : setScorePeriod(x.id, k)} />
                {/* The teacher's own score stays as the gradebook has it: it changes or goes when the teacher changes it there. */}
                {x.from === 'gradebook' ? <span class="iconbtn sm gap" aria-hidden="true" />
                  : x.from !== 'grade' ? <button class="iconbtn sm" aria-label={`Delete ${x.title} ${s.name} score`} onClick={() => deleteSkillScore(x.id)}><Icon name="close" /></button>
                  : x.assignmentId && <button class="iconbtn sm" aria-label={`${x.title} doesn't count`} title="Doesn't count" onClick={() => { const a = assignments.value.find(y => y.id === x.assignmentId); if (a) setCounts(a, false); }}><Icon name="close" /></button>}
              </li>
            ))}</ul>}
            {(upcoming.get(s.name)?.length ?? 0) > 0 && <ul class="std-list std-next" aria-label={`${s.name}: not graded yet`}>{upcoming.get(s.name)!.map(a => (
              <li key={a.id}>
                <span class="grow std-name">{codeFor(s.name, a.title) && <span class="std-code" title={`Standard ${codeFor(s.name, a.title)}`}>{codeFor(s.name, a.title)}</span>}<button class="link plain" onClick={() => (openAssignment.value = a.id)}>{a.title}</button>
                  {due(a) && <small> {due(a)}</small>}{state(a) && <small class="faint"> · {state(a)}</small>}</span>
                <span class="lv none" title="Not graded yet">–</span>
                <button class="iconbtn sm" aria-label={`${a.title} doesn't count`} title="Doesn't count" onClick={() => setCounts(a, false)}><Icon name="close" /></button>
              </li>
            ))}</ul>}
          </div>
        ))}
      </div>
      {unplaced.length > 0 && <details class="std-unplaced">
        <summary class="xs faint">{unplaced.length === 1 ? '1 assignment doesn\'t say which standard it scores' : `${unplaced.length} assignments don't say which standard they score`}{system.rule === 'bio' ? ' (no number like 2.1 in the name)' : ''}. Pick one, or take out what isn't graded.</summary>
        <ul class="std-list">{unplaced.map(a => (
          <li key={a.id}><span class="grow"><button class="link plain" onClick={() => (openAssignment.value = a.id)}>{a.title}</button>{due(a) && <small> {due(a)}</small>}</span>
            <button class="iconbtn sm" aria-label={`${a.title} doesn't count`} title="Doesn't count" onClick={() => setCounts(a, false)}><Icon name="close" /></button></li>
        ))}</ul>
      </details>}
      <details class="calc"><summary><Icon name="chevron" />How it's calculated</summary><ul class="explain">{result.explanation.map((e, i) => <li key={i}>{e}</li>)}</ul></details>
    </section>
  );
}

/** Every piece of work in a standards class, graded or not, with the standard its grade counts under. */
function SkillWork({ courseId }: { courseId: string }) {
  const g = courseGrades.value.get(courseId)!;
  const { result, upcoming, system: sys } = g.skills!;
  // Each assignment's standards: where its scores count, or (not graded yet) where its numbers or name place it.
  const byAssignment = new Map<string, string[]>();
  const put = (id: string, st: string) => { const l = byAssignment.get(id) ?? []; if (!l.includes(st)) l.push(st); byAssignment.set(id, l); };
  for (const s of result.standards) for (const x of s.scores) if (x.assignmentId) put(x.assignmentId, s.name);
  for (const [st, list] of upcoming) for (const a of list) put(a.id, st);
  const gm = gradeByAssignment.value;
  const work = assignments.value.filter(a => a.course_id === courseId && !a.hidden && a.counts_for_grade)
    .sort((a, b) => (dueDayOf(b) ?? '').localeCompare(dueDayOf(a) ?? ''));
  const [every, setEvery] = useState(false);
  if (!work.length) return null;
  const recent = shortList(work, a => ['graded', 'missing', 'exempt'].includes(gm.get(a.id)?.state ?? ''));
  return (
    <section class="section">
      <div class="section-head"><h2>Every assignment</h2><span class="small muted">{work.filter(a => gm.get(a.id)?.state === 'graded').length} graded</span></div>
      <div class="card" style={{ overflow: 'hidden' }}>
        <table class="tbl">
          <thead><tr><th>Assignment</th><th class="r">Score</th><th class="hide-sm">Standard</th><th class="hide-sm">Date</th></tr></thead>
          <tbody>{(every ? work : recent).map(a => {
            const gr = gm.get(a.id);
            // World Language work shows its level (ME, AE+), never points out of 100.
            const lv = sys.rule !== 'bio' && gr?.state === 'graded' ? skillInfo(a)?.level ?? null : null;
            const score = lv ? levelOf(sys, lv)?.label ?? lv
              : gr?.state === 'graded' && gr.points_earned != null ? `${num(Number(gr.points_earned))}/${num(Number(gr.points_possible ?? a.max_points ?? 0))}`
              : gr?.state === 'missing' ? 'Missing' : gr?.state === 'exempt' ? 'Exempt' : sys.rule !== 'bio' ? '–' : `–/${a.max_points != null ? num(Number(a.max_points)) : '–'}`;
            const due = dueDayOf(a);
            return (
              <tr key={a.id} class="click" onClick={() => (openAssignment.value = a.id)}>
                <td>{a.title}</td><td class="r num">{score}</td><td class="hide-sm muted">{byAssignment.get(a.id)?.join(', ') ?? ''}</td><td class="hide-sm muted">{due ? dayLabel(due, today.value) : ''}</td>
              </tr>
            );
          })}</tbody>
        </table>
        <MoreRows all={work.length} some={recent.length} open={every} onToggle={() => setEvery(!every)} />
      </div>
    </section>
  );
}

/** Enter one assessment's level on each standard. */
/**
 * What if, for a standards class: made-up assessments scored on any of the standards, counting in the grading
 * period you pick when the class has them. The grade it would give; nothing is saved.
 */
function SkillWhatIf({ courseId }: { courseId: string }) {
  const g = courseGrades.value.get(courseId)!;
  const sys = g.skills!.system;
  const [tries, setTries] = useState<Record<string, string>[]>([{}]);
  const extra = tries.flatMap((lv, i) => Object.entries(lv).filter(([, v]) => v).map(([standard, level]) => ({ id: `wi-${i}-${standard}`, standard, level, title: `What if ${i + 1}`, date: today.value, assignmentId: null })));
  const [at, setAt] = useState<string | null>(null);
  const periods = whatIfPeriods(g);
  const key = periods ? periods.options.find(o => o.key === at)?.key ?? periods.current : g.tree?.focus ?? null;
  const sim = extra.length ? simulateSkills(courseId, extra, key) : null;
  const set = (i: number, st: string, v: string) => setTries(tries.map((t, j) => (j === i ? { ...t, [st]: v } : t)));
  return (
    <section class="section whatif">
      <div class="section-head"><h2>What if</h2>{extra.length > 0 && <button class="link small" onClick={() => setTries([{}])}>Clear</button>}</div>
      <div class="card pad stack">
        <WhatIfPeriod periods={periods} value={key} onPick={setAt} />
        {tries.map((lv, i) => (
          <div key={i} class="stack" style={{ gap: 8 }}>
            <span class="label">{tries.length > 1 ? `Made-up assessment ${i + 1}` : 'A made-up assessment'}</span>
            {sys.standards.map(st => (
              <div key={st} class="lv-pick"><span class="grow">{st}</span>
                {sys.rule === 'bio'
                  ? <div class="seg" role="group" aria-label={`What if ${st}`}>{['', '1', '2', '3', '4'].map(v => <button key={v} aria-pressed={(lv[st] ?? '') === v} onClick={() => set(i, st, v)}>{v || '–'}</button>)}</div>
                  : <select class="input" style={{ width: 200 }} aria-label={`What if ${st}`} value={lv[st] ?? ''} onChange={e => set(i, st, (e.target as HTMLSelectElement).value)}>
                      <option value="">Not scored</option>{sys.levels.map(l => <option key={l.label} value={l.label}>{l.name ? `${l.label}, ${l.name}` : l.label}</option>)}</select>}
              </div>
            ))}
          </div>
        ))}
        <button class="btn small ghost" style={{ justifySelf: 'start' }} onClick={() => setTries([...tries, {}])}><Icon name="plus" />Another assessment</button>
        <div class={'wi-result' + (sim ? ' on' : '')}>
          {sim ? <><WhatIfResult sim={sim} />
            <SkillsSummary sk={sim.standards} system={sys} /></>
            : 'Pick scores to see the grade. Nothing here is saved.'}
        </div>
      </div>
    </section>
  );
}

function AddScores({ courseId, onClose }: { courseId: string; onClose: () => void }) {
  const g = courseGrades.value.get(courseId)!;
  const sys = g.skills!.system;
  const work = assignments.value.filter(a => a.course_id === courseId && !a.hidden).sort((a, b) => (b.due_at ?? b.due_date ?? '').localeCompare(a.due_at ?? a.due_date ?? ''));
  const [which, setWhich] = useState(work[0]?.id ?? 'other');
  const [name, setName] = useState('');
  // Dated by the work itself, so a score typed in weeks later still lands in the quarter the work was due.
  const [typed, setDate] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const [lv, setLv] = useState<Record<string, string>>({});
  const a = work.find(x => x.id === which);
  const title = which === 'other' ? name.trim() : a?.title ?? '';
  const date = typed ?? (a ? gradeDayOf(a, gradeByAssignment.value.get(a.id)) : null) ?? today.value;
  const period = picked === undefined ? a?.period_key ?? null : picked;
  const n = Object.values(lv).filter(Boolean).length;
  const save = async () => {
    await addSkillScores(courseId, { title, assignmentId: a?.id ?? null, date: date || null, levels: lv, period });
    if (a && period !== (a.period_key ?? null)) await updateAssignment(a.id, { period_key: period });
    onClose();
  };
  return (
    <Modal title="Add scores" onClose={onClose} foot={<><button class="btn ghost" onClick={onClose}>Cancel</button><button class="btn primary" disabled={!title || !n} onClick={save}>Save {n || ''}</button></>}>
      <div class="row" style={{ flexWrap: 'wrap', alignItems: 'end' }}>
        <label class="field grow" style={{ minWidth: 200 }}><span>Assessment</span>
          <select class="input" value={which} onChange={e => { setWhich((e.target as HTMLSelectElement).value); setDate(null); setPicked(undefined); }}>
            {work.map(w => <option key={w.id} value={w.id}>{w.title}</option>)}<option value="other">Something else…</option>
          </select></label>
        <label class="field" style={{ width: 160 }}><span>Date</span><input class="input" type="date" value={date} onInput={e => setDate((e.target as HTMLInputElement).value)} /></label>
      </div>
      {gradingPeriodsOf(courseId) && <label class="field"><span>Counts in</span><PeriodSelect courseId={courseId} title={title} date={date || null} chosen={period} onPick={setPicked} /></label>}
      {which === 'other' && <label class="field"><span>Name</span><input class="input" value={name} placeholder="Lab 4: enzymes" onInput={e => setName((e.target as HTMLInputElement).value)} /></label>}
      <div class="stack" style={{ gap: 10 }}>
        {sys.standards.map(st => (
          <div key={st} class="lv-pick"><span class="grow">{st}</span>
            {sys.rule === 'bio'
              ? <div class="seg" role="group" aria-label={st}>{['', '1', '2', '3', '4'].map(v => <button key={v} aria-pressed={(lv[st] ?? '') === v} onClick={() => setLv({ ...lv, [st]: v })}>{v || '–'}</button>)}</div>
              : <select class="input" style={{ width: 200 }} aria-label={st} value={lv[st] ?? ''} onChange={e => setLv({ ...lv, [st]: (e.target as HTMLSelectElement).value })}>
                  <option value="">Not scored</option>{sys.levels.map(l => <option key={l.label} value={l.label}>{l.name ? `${l.label}, ${l.name}` : l.label}</option>)}</select>}
          </div>
        ))}
      </div>
      <p class="xs faint">Only the standards this assessment scored. Leave the rest at –.</p>
    </Modal>
  );
}

/** Summative/formative classes: each kind with the work that falls under it. */
function KindGroups({ r, color }: { r: Result; color: string }) {
  const kinds = r.categories.filter(c => c.id);
  if (!kinds.length) return null;
  const none = r.items.filter(i => !i.categoryId && i.state === 'graded');
  return (
    <section class="section">
      <div class="section-head"><h2>Summative and formative</h2></div>
      <div class="stds">
        {kinds.map(k => {
          const its = r.items.filter(i => i.categoryId === k.id && i.state !== 'ungraded').reverse();
          return (
            <div key={k.id} class="card std" style={{ '--c': color }}>
              <div class="std-head">
                <span class="grow"><b>{k.name}</b><small>each counts {fmt(k.multiplier ?? 1)}×, {k.counted} graded</small></span>
                {k.average != null && <span class="lv big ok">{pct(k.average)}</span>}
              </div>
              {its.length > 0 ? <ul class="std-list">{its.map(i => (
                <li key={i.id} class={i.status !== 'counted' ? 'excluded' : ''}>
                  <span class="grow"><button class="link plain" onClick={() => (openAssignment.value = i.id)}>{i.title}</button></span>
                  <span class="num small">{i.earned != null ? `${num(i.earned)}/${num(i.possible)}` : i.state}</span>
                  <b class="num">{i.percent != null ? pct(i.percent) : '–'}</b>
                </li>
              ))}</ul> : <p class="small muted" style={{ margin: 0 }}>Nothing graded yet.</p>}
            </div>
          );
        })}
      </div>
      {none.length > 0 && <p class="small" style={{ color: 'var(--warn)' }}>{none.length} graded assignment{none.length > 1 ? 's aren\'t' : ' isn\'t'} marked summative or formative. Open {none.length > 1 ? 'them' : 'it'} to pick.</p>}
    </section>
  );
}

function CategoryRow({ c, standards }: { c: Category; standards: boolean }) {
  const [name, setName] = useState(c.name), [w, setW] = useState(c.weight == null ? '' : String(c.weight)), [m, setM] = useState(String(c.multiplier ?? 1)), [terms, setTerms] = useState(c.match_terms.join(', '));
  const [more, setMore] = useState(false);
  return (
    <div class="card" style={{ padding: 10 }}>
      <div class="row">
        <input class="input grow" aria-label="Name" value={name} onInput={e => setName((e.target as HTMLInputElement).value)} onBlur={() => name.trim() && name !== c.name && saveCategory({ ...c, name: name.trim() })} />
        {standards ? <>
          <span class="faint small">counts</span>
          <input class="input num" style={{ width: 64 }} type="number" min={0.5} max={20} step={0.5} aria-label="Counts how many times" value={m} onInput={e => setM((e.target as HTMLInputElement).value)} onBlur={() => Number(m) > 0 && saveCategory({ ...c, multiplier: Number(m) })} />
          <span class="faint">×</span>
        </> : <>
          <input class="input num" style={{ width: 72 }} type="number" min={0} max={100} step="any" aria-label="Weight percent" value={w} onInput={e => setW((e.target as HTMLInputElement).value)} onBlur={() => saveCategory({ ...c, weight: w === '' ? null : Number(w) })} />
          <span class="faint">%</span>
        </>}
        <button class="iconbtn" aria-label={`More for ${c.name}`} aria-expanded={more} onClick={() => setMore(!more)}><Icon name="more" /></button>
      </div>
      {more && <div class="stack" style={{ gap: 8, marginTop: 10 }}>
        <div class="row small" style={{ flexWrap: 'wrap', gap: 14 }}>
          <label class="row" style={{ gap: 6 }}>Drop lowest <input class="input num" type="number" min={0} max={20} style={{ width: 56, height: 30 }} value={c.drop_lowest} onChange={e => saveCategory({ ...c, drop_lowest: Number((e.target as HTMLInputElement).value) || 0 })} /></label>
          {!standards && <label class="row" style={{ gap: 6 }}><input type="checkbox" checked={c.is_extra_credit} onChange={e => saveCategory({ ...c, is_extra_credit: (e.target as HTMLInputElement).checked })} />Extra credit</label>}
        </div>
        <label class="field"><span>Words that sort new work here</span>
          <input class="input" value={terms} placeholder="test, exam" onInput={e => setTerms((e.target as HTMLInputElement).value)}
            onBlur={() => saveCategory({ ...c, match_terms: terms.split(',').map(t => t.trim().toLowerCase()).filter(Boolean) })} /></label>
        <button class="btn small danger" style={{ justifySelf: 'start' }} onClick={async () => (await askConfirm(`Delete ${c.name}?`, { ok: 'Delete', danger: true })) && deleteCategory(c.id)}><Icon name="trash" />Delete</button>
      </div>}
    </div>
  );
}

/**
 * Quarter and semester weighting for one class: the school's (Settings) unless the class has its own, which a
 * course document sets when it says, or the student sets here.
 */
function PeriodsEditor({ courseId }: { courseId: string }) {
  const p = policies.value.find(x => x.course_id === courseId);
  const school = schoolTree.value;
  const { tree, latest, put } = useTreeDraft(p?.periods != null ? cleanTree(p.periods) : null, t => savePolicy(courseId, { periods: t }));
  const fromDoc = docs.value.find(d => d.course_id === courseId && !d.ignored && d.grading?.periods?.length);
  const docTree: PeriodTree | null = fromDoc?.grading?.periods ? { preset: 'custom', primary: 'top', nodes: fromDoc.grading.periods, from: 'document' } : null;
  const own = tree;   // null: the school's
  const usingSchool = own == null && !!school;
  const usingDoc = !!docTree && !!own && JSON.stringify(own.nodes.map(n => ({ ...n }))) === JSON.stringify(docTree.nodes);
  const extra: [string, string][] = [...(school ? [['school', 'Same as my school\'s (Settings)'] as [string, string]] : []), ...(docTree ? [['doc', `What "${fromDoc!.title}" says`] as [string, string]] : [])];
  return (
    <div class="stack" style={{ gap: 8 }}>
      <div class="row"><span class="label grow">Grading periods</span>
        {own?.from === 'document' && fromDoc && <span class="small faint">From {fromDoc.title}</span>}</div>
      <PeriodTreeEditor tree={usingSchool ? school : own} current={() => (latest.current == null && school ? school : latest.current)} school={schoolPeriods.value} locked={usingSchool} extra={extra}
        picked={usingSchool ? 'school' : usingDoc ? 'doc' : undefined}
        onPick={v => v === 'school' ? put(null) : v === 'doc' && docTree ? put(docTree) : undefined}
        onChange={(t, o) => {
          // Dates, names and which grade shows first don't change what the document says; weights and parts make it the student's.
          const keep = o.kind === 'dates' || o.kind === 'name' || o.kind === 'primary';
          const from = keep ? latest.current?.from ?? 'student' : 'student';
          // "Whole year" while the school has periods is saved as an empty tree, so the school's don't apply here.
          put(t && t.nodes.length ? { ...t, from } : school ? { preset: 'none', nodes: [], from: 'student' } : null, o.save);
        }} />
      {usingSchool && <p class="small">{countsTogether(school) ? 'This class uses your school\'s grading periods. All of a semester\'s work counts together unless its course documents say otherwise.' : 'This class uses your school\'s grading periods.'} <button class="link" onClick={() => put({ ...school!, from: 'student' })}>Change them for this class only</button></p>}
      {docTree && !usingDoc && !usingSchool && <p class="small">"{fromDoc!.title}" describes grading periods. <button class="link" onClick={() => put(docTree)}>Use what it says</button></p>}
      {!school && !schoolPeriods.value.length && own && own.nodes.length > 0 && <p class="xs muted">Set your school's grading periods in Settings once and every class can use them.</p>}
    </div>
  );
}

function ScaleEditor({ courseId }: { courseId: string }) {
  const p = courseGrades.value.get(courseId)!.policy;
  const scale = p?.scale?.length ? p.scale : DEFAULT_SCALE;
  const [open, setOpen] = useState(false);
  return (
    <div class="field"><span>Letter scale</span>
      <div class="row small"><span class="grow muted">{scale.slice(0, 4).map(s => `${s.letter} ≥ ${fmt(s.min)}`).join(', ')}…</span><button class="link" onClick={() => setOpen(!open)}>{open ? 'Close' : 'Edit'}</button></div>
      {open && <div class="stack" style={{ gap: 6 }}>
        <div class="row"><button class="btn small" onClick={() => savePolicy(courseId, { scale: DEFAULT_SCALE })}>A = 93+ (with ±)</button><button class="btn small" onClick={() => savePolicy(courseId, { scale: TEN_POINT_SCALE })}>A = 90+ (no ±)</button></div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 6 }}>
          {scale.map((s, i) => <label key={s.letter} class="row small" style={{ gap: 6 }}><b style={{ width: 24 }}>{s.letter}</b>≥<input class="input num" style={{ height: 30 }} type="number" step="any" value={s.min}
            onChange={e => savePolicy(courseId, { scale: scale.map((x, k) => (k === i ? { ...x, min: Number((e.target as HTMLInputElement).value) } : x)) })} /></label>)}
        </div>
        <div class="row small"><span class="grow muted">Round before picking a letter</span>
          <Switch label="Round to whole number" on={p?.round_to === 0} onChange={v => savePolicy(courseId, { round_to: v ? 0 : null })} /></div>
      </div>}
    </div>
  );
}

function AddGrade({ courseId, onClose }: { courseId: string; onClose: () => void }) {
  const cats = categories.value.filter(c => c.course_id === courseId);
  const [title, setTitle] = useState(''), [earned, setEarned] = useState(''), [possible, setPossible] = useState(String(outOfFor(courseId) ?? '')), [picked, setPicked] = useState<string | null>(null);
  // Follows the title ("Memo 2" into Formative) until the student picks one.
  const cat = picked ?? (title.trim() ? suggestCategory(courseId, title, possible === '' ? null : Number(possible)) : null) ?? '';
  const [state, setState] = useState<'graded' | 'missing' | 'exempt'>('graded');
  const [date, setDate] = useState(today.value);
  const [period, setPeriod] = useState<string | null>(null);
  const ok = title.trim() && (state !== 'graded' || (earned !== '' && possible !== ''));
  const submit = async () => {
    if (!ok) return;
    await addGradeEntry(courseId, title.trim(), { state, points_earned: state === 'graded' ? Number(earned) : null, points_possible: possible === '' ? null : Number(possible) }, picked == null ? undefined : picked || null, date || null, period);
    onClose();
  };
  return (
    <Modal title="Add a grade" onClose={onClose} foot={<><button class="btn ghost" onClick={onClose}>Cancel</button><button class="btn primary" disabled={!ok} onClick={submit}>Add</button></>}>
      <label class="field"><span>Assignment</span><input class="input" value={title} onInput={e => setTitle((e.target as HTMLInputElement).value)} placeholder="Quiz 4" /></label>
      <Seg label="State" value={state} onChange={setState} options={[['graded', 'Scored'], ['missing', 'Missing'], ['exempt', 'Exempt']]} />
      <div class="row" style={{ alignItems: 'end' }}>
        {state === 'graded' && <label class="field" style={{ width: 110 }}><span>Score</span><input class="input num" type="number" step="any" min={0} value={earned} onInput={e => setEarned((e.target as HTMLInputElement).value)} /></label>}
        <label class="field" style={{ width: 110 }}><span>Out of</span><input class="input num" type="number" step="any" min={0} value={possible} onInput={e => setPossible((e.target as HTMLInputElement).value)} /></label>
        {cats.length > 0 && <label class="field grow"><span>Category</span><select class="input" value={cat} onChange={e => setPicked((e.target as HTMLSelectElement).value)}>{cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="">None</option></select></label>}
      </div>
      <label class="field"><span>Date</span><input class="input" type="date" value={date} onInput={e => setDate((e.target as HTMLInputElement).value)} /></label>
      {gradingPeriodsOf(courseId) && <label class="field"><span>Counts in</span><PeriodSelect courseId={courseId} title={title} date={date || null} chosen={period} onPick={setPeriod} /></label>}
    </Modal>
  );
}
