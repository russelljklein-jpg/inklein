/** Grades: the current grade up front, then exactly how it was calculated, then every item behind it. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { addGradeEntry, applyTemplate, deleteCategory, saveCategory, savePolicy } from '../data/actions';
import { assignments, categories, history } from '../data/store';
import type { Category } from '../data/types';
import { courseById, courseColor, courseGrades, courseName, courseRange, courseShort, courseTimeline, currentPeriod, missingInfo, today, visibleCourses, gradeByAssignment } from '../lib/derive';
import { pct, num, dayLabel, localDate } from '../lib/format';
import { now, tz } from '../data/store';
import { countUp } from '../lib/motion';
import { Hero } from '../ui/bits';
import { fmt, scoreNeeded, simulate, TEMPLATES, DEFAULT_SCALE, TEN_POINT_SCALE, type Item, type Result } from '@core/grades';
import { Icon } from '../ui/icons';
import { Callout, Empty, Modal, Seg, Switch } from '../ui/kit';
import { href } from '../ui/router';
import { openAssignment } from './assignment';

export function Grades({ courseId }: { courseId?: string }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => countUp(root.current), [courseId]);
  if (courseId) return <div ref={root} class="page"><ClassGrade courseId={courseId} /></div>;
  const rows = visibleCourses.value;
  const per = currentPeriod.value;
  return (
    <div ref={root}>
      <Hero page="grades" title="Grades" sub={`${rows.length} ${rows.length === 1 ? 'class' : 'classes'}${per ? `, ${per.name}` : ''}`} />
      <div class="page">
        {!rows.length ? <div style={{ marginTop: 18 }}><Empty title="No classes yet">Connect Google Classroom in Settings, or add a class yourself.</Empty></div> : (
          <div class="class-list stagger">
            {rows.map((c, i) => {
              const g = courseGrades.value.get(c.id)!;
              const miss = missingInfo(c.id);
              const tl = courseTimeline(c.id), recent = tl.filter(p => +new Date(p.at) > now.value - 7 * 864e5);
              const delta = recent.length && tl.length > recent.length && g.result.percent != null ? g.result.percent - (tl[tl.length - recent.length - 1].percent ?? 0) : null;
              const missing = g.result.items.filter(x => x.state === 'missing').length;
              const note = g.result.provisional ? 'Grading policy not set, so this is an estimate' : miss.find(m => m.key === 'work') ? 'No work in Classroom' : miss.find(m => m.key === 'grades') ? 'No grades in Classroom yet' : g.policy?.method === 'manual' ? 'Grade entered by you' : null;
              return (
                <a key={c.id} class="class-row" href={href(`/grades/${c.id}`)} style={{ '--c': courseColor(c.id), '--i': i }}>
                  <span class="cr-name">{courseName(c)}{c.term && <span class="sem">{c.term.replace('Semester ', 'S')}</span>}</span>
                  <span class={'letter' + (g.result.letter ? '' : ' none')}>{g.result.letter ?? 'No grade yet'}</span>
                  <Icon name="chevron" />
                  <span class="cr-sub">{g.result.percent != null ? <span data-count>{pct(g.result.percent)}</span> : 'Nothing graded'}
                    {delta != null && Math.abs(delta) >= 0.1 ? <span class={'trend ' + (delta > 0 ? 'up' : 'down')}> {delta > 0 ? '▲' : '▼'} {Math.abs(delta).toFixed(1)} this week</span> : g.result.percent != null ? <span class="faint">, no change this week</span> : null}</span>
                  {(missing > 0 || note) && <span class={'cr-note' + (missing ? ' bad' : '')}>{missing ? `${missing} missing` : note}</span>}
                </a>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function ClassGrade({ courseId }: { courseId: string }) {
  const c = courseById.value.get(courseId);
  const g = courseGrades.value.get(courseId);
  const [policyOpen, setPolicyOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [hyp, setHyp] = useState<Item[]>([]);
  if (!c || !g) return <Empty title="Class not found" />;
  const r = g.result;
  const sim = hyp.length ? simulate(g.engine, g.items, hyp) : null;
  const miss = missingInfo(courseId);
  const rng = courseRange(courseId);
  const items = r.items;
  const aById = new Map(assignments.value.map(a => [a.id, a]));
  return (
    <div>
      <a class="back" href={href('/grades')}><Icon name="back" />All grades</a>
      <div class="class-hero" style={{ '--c': courseColor(c.id) }}>
        <div class="grow"><h1>{courseName(c)}</h1><p>{[c.teacher, c.term, g.policy?.method === 'weighted' ? 'Weighted categories' : g.policy?.method === 'points' ? 'Total points' : g.policy?.method === 'manual' ? 'Grade entered by you' : 'Grading policy not set'].filter(Boolean).join(', ')}</p></div>
        <button class="btn" onClick={() => setPolicyOpen(true)}><Icon name="scale" />Grading policy</button>
        <button class="btn primary" onClick={() => setAdding(true)}><Icon name="plus" />Add grade</button>
      </div>

      {miss.map(m => <div key={m.key} style={{ marginBottom: 10 }}><Callout tone="warn">{m.text}{(m.key === 'policy' || m.key === 'categories' || m.key === 'missing') && <> <button class="link" onClick={() => setPolicyOpen(true)}>Set it up</button></>}{(m.key === 'grades' || m.key === 'work') && <> <button class="link" onClick={() => setAdding(true)}>Add a grade</button></>}</Callout></div>)}

      <div class="card grade-hero">
        <div>
          <div class="label" style={{ marginBottom: 6 }}>Current grade{r.provisional ? ' (estimate)' : ''}</div>
          <div class={'big-grade' + (r.percent == null ? ' none' : '')}>
            <span class="letter">{r.letter ?? (r.percent == null ? 'No grade yet' : '–')}</span>
            {r.percent != null && <span class="pc num" data-count>{pct(r.percent, 2)}</span>}
          </div>
        </div>
        <div class="stack" style={{ gap: 6 }}>
          {r.warnings.map((w, i) => <p key={i} class="small" style={{ color: 'var(--warn)' }}>{w}</p>)}
          {rng && rng.remaining > 0 && rng.low != null && <p class="small muted">The {rng.remaining} graded assignment{rng.remaining > 1 ? 's' : ''} not scored yet can move this anywhere from {pct(rng.low)} (all zeros) to {pct(rng.high)} (all perfect).</p>}
          {sim && <p class="small"><span class="badge accent">What-if</span> With your test scores: <b class="num">{sim.letter} {pct(sim.percent, 2)}</b>. Your actual grade above is unchanged.</p>}
        </div>
      </div>

      <details class="calc" open>
        <summary><Icon name="chevron" />How it's calculated</summary>
        <Breakdown r={r} />
      </details>

      <section class="section">
        <div class="section-head"><h2>Assignments</h2><span class="small muted">{items.filter(i => i.status === 'counted').length} counted</span></div>
        {!items.length ? <Empty title="No graded work yet" action={<button class="btn" onClick={() => setAdding(true)}><Icon name="plus" />Add a grade</button>}>Grades from Google Classroom appear here. Teachers who grade elsewhere: add them yourself.</Empty> : (
          <div class="card" style={{ overflowX: 'auto' }}>
            <table class="tbl">
              <thead><tr><th>Assignment</th><th class="r">Score</th><th class="r">%</th><th class="hide-sm">Category</th><th class="r hide-sm">Weight</th><th class="hide-sm">Date</th><th>Status</th></tr></thead>
              <tbody>
                {[...items].reverse().map(it => {
                  const a = aById.get(it.id); const gr = gradeByAssignment.value.get(it.id);
                  const cat = g.engine.categories.find(x => x.id === it.categoryId);
                  return (
                    <tr key={it.id} class={'click' + (it.status !== 'counted' ? ' excluded' : '')} onClick={() => (openAssignment.value = it.id)}>
                      <td><span class="clip" style={{ display: 'block', maxWidth: 280, fontWeight: 600, color: 'var(--ink)' }}>{it.title}</span></td>
                      <td class="r num">{it.state === 'graded' ? (it.earned != null ? `${num(it.earned)}/${num(it.possible)}` : (aById.get(it.id) && gr?.letter) || '–') : it.possible ? `–/${num(it.possible)}` : '–'}</td>
                      <td class="r num">{it.percent != null ? pct(it.percent) : '–'}</td>
                      <td class="hide-sm">{cat?.name ?? <span class="faint">None</span>}</td>
                      <td class="r num hide-sm">{it.weight !== 1 ? `${fmt(it.weight)}×` : '1×'}</td>
                      <td class="hide-sm faint">{a && (a.due_at || a.due_date) ? dayLabel(a.due_date ?? localDate(a.due_at!, tz.value), today.value) : ''}</td>
                      <td><StatusBadge it={it} source={gr?.source} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <WhatIf courseId={courseId} hyp={hyp} setHyp={setHyp} />
      <GradeHistory courseId={courseId} />
      {policyOpen && <PolicyEditor courseId={courseId} onClose={() => setPolicyOpen(false)} />}
      {adding && <AddGrade courseId={courseId} onClose={() => setAdding(false)} />}
    </div>
  );
}

function StatusBadge({ it, source }: { it: Result['items'][number]; source?: string }) {
  const own = source === 'student' ? <span class="badge outline" title="Entered or changed by you">yours</span> : null;
  if (it.status === 'dropped') return <span class="row" style={{ gap: 4 }}><span class="badge" title={it.reason ?? ''}>Dropped</span>{own}</span>;
  if (it.state === 'missing') return <span class="row" style={{ gap: 4 }}><span class={'badge ' + (it.status === 'counted' ? 'bad' : 'warn')} title={it.reason ?? ''}>{it.status === 'counted' ? 'Missing = 0' : 'Missing'}</span>{own}</span>;
  if (it.state === 'exempt') return <span class="badge">Exempt</span>;
  if (it.state === 'ungraded') return <span class="badge outline">Not graded</span>;
  if (it.extraCredit) return <span class="row" style={{ gap: 4 }}><span class="badge good">Extra credit</span>{own}</span>;
  if (it.status === 'excluded') return <span class="badge warn" title={it.reason ?? ''}>Not counted</span>;
  return own ?? <span class="badge good">Counted</span>;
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
      {r.letter && <p class="small muted">The letter comes from this class's scale. Change the scale in Grading policy.</p>}
    </div>
  );
}

function WhatIf({ courseId, hyp, setHyp }: { courseId: string; hyp: Item[]; setHyp: (h: Item[]) => void }) {
  const g = courseGrades.value.get(courseId)!;
  const cats = g.engine.categories.filter(c => !c.isExtraCredit);
  const [target, setTarget] = useState('');
  const [cat, setCat] = useState(cats[0]?.id ?? '');
  const [poss, setPoss] = useState('100');
  const [score, setScore] = useState('');
  if (g.engine.method === 'manual') return null;
  const need = target && poss ? scoreNeeded(g.engine, [...g.items, ...hyp], Number(target), { categoryId: cat || null, possible: Number(poss) }) : null;
  const add = () => {
    if (score === '' || !poss) return;
    setHyp([...hyp, { id: 'h' + Date.now(), title: `What-if ${hyp.length + 1}`, categoryId: cat || null, date: null, state: 'graded', earned: Number(score), possible: Number(poss), hypothetical: true }]);
    setScore('');
  };
  return (
    <section class="section">
      <div class="section-head"><h2>What if…</h2>{hyp.length > 0 && <button class="link" onClick={() => setHyp([])}>Clear what-ifs</button>}</div>
      <div class="card pad stack">
        <p class="small muted">Try scores without changing your real grades. Nothing here is saved.</p>
        <div class="row" style={{ flexWrap: 'wrap', alignItems: 'end' }}>
          {cats.length > 0 && <label class="field"><span>Category</span><select class="input" value={cat} onChange={e => setCat((e.target as HTMLSelectElement).value)}>{cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
          <label class="field" style={{ width: 110 }}><span>Out of</span><input class="input num" type="number" min={1} value={poss} onInput={e => setPoss((e.target as HTMLInputElement).value)} /></label>
          <label class="field" style={{ width: 110 }}><span>If I get</span><input class="input num" type="number" min={0} step="any" value={score} placeholder="90" onInput={e => setScore((e.target as HTMLInputElement).value)} onKeyDown={e => e.key === 'Enter' && add()} /></label>
          <button class="btn" onClick={add} disabled={score === ''}>Try it</button>
        </div>
        {hyp.length > 0 && <div class="small">{hyp.map(h => <span key={h.id} class="badge accent" style={{ marginRight: 6 }}>{num(h.earned)}/{num(h.possible)} {cats.find(c => c.id === h.categoryId)?.name ?? ''}</span>)}</div>}
        <div class="row" style={{ flexWrap: 'wrap', alignItems: 'end', borderTop: '1px solid var(--line)', paddingTop: 14 }}>
          <label class="field" style={{ width: 150 }}><span>To reach (%)</span><input class="input num" type="number" min={0} max={150} step="any" value={target} placeholder="93" onInput={e => setTarget((e.target as HTMLInputElement).value)} /></label>
          <p class="grow small" style={{ paddingBottom: 9 }}>
            {!need ? 'Enter a target to see the score you need on the next one.' :
              need.status === 'already' ? <>You'll stay at or above {target}% even with a 0 on it (it would leave you at {pct(need.atZero)}).</> :
              need.status === 'impossible' ? <>Not reachable with one {poss}-point assignment. A perfect score gets you to {pct(need.atFull)}.</> :
              <>You need at least <b class="num">{fmt(need.earned)}/{poss}</b> ({pct(need.percent)}) on the next {cats.find(c => c.id === cat)?.name.toLowerCase().replace(/s$/, '') ?? 'assignment'}.</>}
          </p>
        </div>
      </div>
    </section>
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
function PolicyEditor({ courseId, onClose }: { courseId: string; onClose: () => void }) {
  const g = courseGrades.value.get(courseId)!;
  const p = g.policy;
  const cats = categories.value.filter(c => c.course_id === courseId).sort((a, b) => a.sort - b.sort);
  const method = p?.method ?? 'unset';
  const total = cats.filter(c => !c.is_extra_credit).reduce((s, c) => s + Number(c.weight ?? 0), 0);
  const uncategorized = assignments.value.filter(a => a.course_id === courseId && a.counts_for_grade && !a.category_id && gradeByAssignment.value.has(a.id)).length;
  return (
    <Modal title={`Grading policy: ${courseShort(g.course)}`} onClose={onClose} foot={<button class="btn primary" onClick={onClose}>Done</button>}>
      <p class="small muted">Use what your syllabus says. Every change recalculates the grade right away.</p>
      <div class="field"><span>How is this class graded?</span>
        <Seg label="Method" value={method === 'unset' ? 'points' : method} onChange={v => savePolicy(courseId, { method: v })}
          options={[['weighted', 'Weighted categories'], ['points', 'Total points'], ['manual', 'I\'ll enter it']]} />
        {method === 'unset' && <p class="hint">Not set yet. Showing a points total until you choose.</p>}
      </div>
      {method === 'manual' && (
        <div class="row">
          <label class="field grow"><span>Letter</span><select class="input" value={p?.manual_letter ?? ''} onChange={e => savePolicy(courseId, { manual_letter: (e.target as HTMLSelectElement).value || null, manual_percent: null })}>
            <option value="">—</option>{(p?.scale ?? DEFAULT_SCALE).map(s => <option key={s.letter}>{s.letter}</option>)}</select></label>
          <label class="field" style={{ width: 130 }}><span>or percent</span><input class="input num" type="number" step="any" value={p?.manual_percent ?? ''} onChange={e => { const v = (e.target as HTMLInputElement).value; savePolicy(courseId, { manual_percent: v === '' ? null : Number(v) }); }} /></label>
        </div>
      )}
      {method === 'weighted' && (
        <div class="stack" style={{ gap: 8 }}>
          <div class="row"><span class="label grow">Categories</span><span class={'small num ' + (Math.abs(total - 100) > 0.01 ? '' : 'muted')} style={Math.abs(total - 100) > 0.01 ? { color: 'var(--warn)' } : undefined}>Total {fmt(total)}%</span></div>
          {cats.map(c => <CategoryRow key={c.id} c={c} />)}
          <div class="row">
            <button class="btn small" onClick={() => saveCategory({ course_id: courseId, name: `Category ${cats.length + 1}`, weight: 0 })}><Icon name="plus" />Add category</button>
            <span class="grow" />
            <select class="input" style={{ width: 'auto', height: 30, fontSize: 13 }} value="" onChange={e => { const v = (e.target as HTMLSelectElement).value; if (v && confirm('Replace this class\'s categories with the template?')) applyTemplate(courseId, v); }}>
              <option value="">Start from a template…</option>{TEMPLATES.filter(t => t.method === 'weighted').map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          {uncategorized > 0 && <Callout tone="warn">{uncategorized} graded assignment{uncategorized > 1 ? 's have' : ' has'} no category and won't count. Open each one to pick a category.</Callout>}
        </div>
      )}
      {method !== 'manual' && <>
        <div class="field"><span>Missing work</span>
          <Seg label="Missing work" value={p?.missing_policy ?? 'unknown'} onChange={v => savePolicy(courseId, { missing_policy: v })}
            options={[['unknown', 'Not sure'], ['zero', 'Counts as 0'], ['exclude', 'Not counted']]} />
          <p class="hint">“Not sure” leaves missing work out and shows what the grade would be if it counted as zero.</p>
        </div>
        <div class="field"><span>Inside a category</span>
          <Seg label="Category average" value={p?.category_average ?? 'points'} onChange={v => savePolicy(courseId, { category_average: v })}
            options={[['points', 'Add up points'], ['mean', 'Average percentages']]} />
          <p class="hint">Most teachers add up points (a 100-point test counts more than a 10-point quiz). Some average each assignment's percentage equally.</p>
        </div>
      </>}
      <ScaleEditor courseId={courseId} />
    </Modal>
  );
}

function CategoryRow({ c }: { c: Category }) {
  const [name, setName] = useState(c.name), [w, setW] = useState(c.weight == null ? '' : String(c.weight)), [terms, setTerms] = useState(c.match_terms.join(', '));
  return (
    <div class="card" style={{ padding: 10 }}>
      <div class="row">
        <input class="input grow" aria-label="Category name" value={name} onInput={e => setName((e.target as HTMLInputElement).value)} onBlur={() => name.trim() && name !== c.name && saveCategory({ ...c, name: name.trim() })} />
        <input class="input num" style={{ width: 76 }} type="number" min={0} max={100} step="any" aria-label="Weight percent" value={w} onInput={e => setW((e.target as HTMLInputElement).value)} onBlur={() => saveCategory({ ...c, weight: w === '' ? null : Number(w) })} />
        <span class="faint">%</span>
        <button class="iconbtn" aria-label={`Delete ${c.name}`} onClick={() => confirm(`Delete ${c.name}? Its assignments will have no category.`) && deleteCategory(c.id)}><Icon name="trash" /></button>
      </div>
      <div class="row small muted" style={{ marginTop: 8, flexWrap: 'wrap', gap: 14 }}>
        <label class="row" style={{ gap: 6 }}>Drop lowest <input class="input num" type="number" min={0} max={20} style={{ width: 56, height: 28 }} value={c.drop_lowest} onChange={e => saveCategory({ ...c, drop_lowest: Number((e.target as HTMLInputElement).value) || 0 })} /></label>
        <label class="row" style={{ gap: 6 }}><input type="checkbox" checked={c.is_extra_credit} onChange={e => saveCategory({ ...c, is_extra_credit: (e.target as HTMLInputElement).checked })} />Extra credit (on top of 100%)</label>
      </div>
      <label class="row small muted" style={{ marginTop: 8, gap: 6 }}>Words that sort new work here
        <input class="input grow" style={{ height: 28 }} value={terms} placeholder="test, exam" onInput={e => setTerms((e.target as HTMLInputElement).value)}
          onBlur={() => saveCategory({ ...c, match_terms: terms.split(',').map(t => t.trim().toLowerCase()).filter(Boolean) })} /></label>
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
  const [title, setTitle] = useState(''), [earned, setEarned] = useState(''), [possible, setPossible] = useState(''), [cat, setCat] = useState(cats[0]?.id ?? '');
  const [state, setState] = useState<'graded' | 'missing' | 'exempt'>('graded');
  const [date, setDate] = useState(today.value);
  const ok = title.trim() && (state !== 'graded' || (earned !== '' && possible !== ''));
  const submit = async () => {
    if (!ok) return;
    await addGradeEntry(courseId, title.trim(), { state, points_earned: state === 'graded' ? Number(earned) : null, points_possible: possible === '' ? null : Number(possible) }, cat || null, date || null);
    onClose();
  };
  return (
    <Modal title="Add a grade" onClose={onClose} foot={<><button class="btn ghost" onClick={onClose}>Cancel</button><button class="btn primary" disabled={!ok} onClick={submit}>Add</button></>}>
      <label class="field"><span>Assignment</span><input class="input" value={title} onInput={e => setTitle((e.target as HTMLInputElement).value)} placeholder="Quiz 4" /></label>
      <Seg label="State" value={state} onChange={setState} options={[['graded', 'Scored'], ['missing', 'Missing'], ['exempt', 'Exempt']]} />
      <div class="row" style={{ alignItems: 'end' }}>
        {state === 'graded' && <label class="field" style={{ width: 110 }}><span>Score</span><input class="input num" type="number" step="any" min={0} value={earned} onInput={e => setEarned((e.target as HTMLInputElement).value)} /></label>}
        <label class="field" style={{ width: 110 }}><span>Out of</span><input class="input num" type="number" step="any" min={0} value={possible} onInput={e => setPossible((e.target as HTMLInputElement).value)} /></label>
        {cats.length > 0 && <label class="field grow"><span>Category</span><select class="input" value={cat} onChange={e => setCat((e.target as HTMLSelectElement).value)}>{cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="">None</option></select></label>}
      </div>
      <label class="field"><span>Date</span><input class="input" type="date" value={date} onInput={e => setDate((e.target as HTMLInputElement).value)} /></label>
    </Modal>
  );
}
