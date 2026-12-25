import { Fragment } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { buildTree, cleanTree, countsTogether, leaves, refKey, shapeOf, spanOf, treeWarnings, undated, withTogether, type PeriodNode, type PeriodTree } from '@core/periods';
import { Icon } from '../ui/icons';
import { Seg, Switch } from '../ui/kit';

/**
 * The grading-periods editor, for the whole school (Settings) and for one class. A ready-made shape to start from,
 * then every part editable: its name, its weight, its dates, removing it, adding a part (an exam, a quarter).
 */
export type Shape = 'none' | 'quarters' | 'semesters' | 'semesters-quarters' | 'trimesters';
const SHAPES: [Shape, string][] = [['none', 'Whole year'], ['quarters', 'Quarters'], ['semesters', 'Semesters'], ['semesters-quarters', 'Semesters made of quarters'], ['trimesters', 'Trimesters']];
export const mapNodes = (ns: PeriodNode[], f: (n: PeriodNode) => PeriodNode | null): PeriodNode[] =>
  ns.map(n => f({ ...n, ...(n.children ? { children: mapNodes(n.children, f) } : {}) })).filter((n): n is PeriodNode => !!n);
const shortDay = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
const weightOf = (v: string) => (v === '' ? null : Math.max(0, Math.min(100, Number(v))));
let seq = 0;
const newKey = (t: PeriodTree | null) => { const used = new Set(leaves(t).map(l => l.key).concat((t?.nodes ?? []).map(n => n.key))); let k: string; do k = 'p' + (++seq).toString(36) + Date.now().toString(36).slice(-3); while (used.has(k)); return k; };

/**
 * Edits that land at once and save in order, so quick changes (two dates in a row, typing while a save finishes)
 * never undo each other.
 */
export function useTreeDraft(initial: PeriodTree | null, persist: (t: PeriodTree | null) => Promise<void> | void) {
  const [tree, setTree] = useState<PeriodTree | null>(initial);
  const latest = useRef(tree), queue = useRef<Promise<void>>(Promise.resolve());
  const put = (t: PeriodTree | null, save = true) => {
    latest.current = t; setTree(t);
    if (save) queue.current = queue.current.then(async () => { if (latest.current === t) await persist(t); });
  };
  return { tree, latest, put };
}

/** A new shape keeps dates already typed for the same quarter or semester, and the period it shows first. */
export function reshape(shape: Shape, exam: number | null, had: PeriodTree | null): PeriodTree {
  const was = countsTogether(had);
  const built = buildTree(shape, { exam, primary: had?.primary });
  const t = shape === 'semesters-quarters' ? withTogether(built, was ?? true) : built;
  const dated = new Map(leaves(had).filter(l => l.start || l.end).map(l => [l.key, l]));
  return { ...t, nodes: mapNodes(t.nodes, n => { const o = dated.get(n.key); return o && !n.children?.length ? { ...n, start: o.start ?? null, end: o.end ?? null } : n; }) };
}

type Kind = 'shape' | 'weight' | 'dates' | 'name' | 'parts' | 'primary';

interface Props {
  tree: PeriodTree | null;
  /** The school's periods, for dates a part borrows by name. */
  school: { name: string; starts_on: string; ends_on: string }[];
  /** A part changed; `save` false while typing. `kind` says what changed (a weight makes a document's setup the student's). */
  onChange: (t: PeriodTree | null, o: { save: boolean; kind: Kind }) => void;
  /** Extra choices before the shapes ("Same as my school's"), and which one is picked instead of the tree's shape. */
  extra?: [string, string][];
  picked?: string;
  onPick?: (v: string) => void;
  /** Read-only rows (a class using the school's periods). */
  locked?: boolean;
  /** The tree as it is right now (the draft's latest), so edits made before a re-render build on each other. */
  current?: () => PeriodTree | null;
}

export function PeriodTreeEditor({ tree, school, onChange, extra = [], picked, onPick, locked, current }: Props) {
  const now = () => (current ? current() : tree);
  const has = !!tree && tree.nodes.length > 0;
  const { shape, exam } = shapeOf(has ? tree : null);
  const value = picked ?? (has ? (shape === 'custom' ? 'custom' : shape) : 'none');
  const edit = (key: string, patch: Partial<PeriodNode>, kind: Kind, save = true) => {
    const t = now();
    if (t) onChange({ ...t, nodes: mapNodes(t.nodes, n => (n.key === key ? { ...n, ...patch } : n)) }, { save, kind });
  };
  const remove = (key: string) => {
    const t = now();
    if (t) onChange({ ...t, preset: 'custom', nodes: mapNodes(t.nodes, n => (n.key === key ? null : n)).map(n => (n.children && !n.children.length ? { ...n, children: undefined } : n)) }, { save: true, kind: 'parts' });
  };
  const add = (parent: string | null, isExam: boolean) => {
    const tree = now();
    if (!tree) return;
    const name = isExam ? 'Exam' : 'New period';
    const part: PeriodNode = isExam ? { key: newKey(tree), name, weight: null, exam: true } : { key: newKey(tree), name, weight: null, ref: name };
    const nodes = parent ? mapNodes(tree.nodes, n => (n.key === parent ? { ...n, children: [...(n.children ?? []), part] } : n)) : [...tree.nodes, part];
    onChange({ ...tree, preset: 'custom', nodes }, { save: true, kind: 'parts' });
  };
  const warnings = has ? treeWarnings(tree!, school).filter(w => !w.includes('no dates yet')) : [];   // each row already says so
  if (has && undated(tree!, school)) warnings.unshift('None of these have dates yet, so the grade is for the whole year. Add the dates (or your school\'s quarters in Settings) to grade by period.');
  const together = countsTogether(has ? tree : null);
  const foldedAll = together === true && !tree!.nodes.some(n => n.children?.some(c => c.exam));   // no quarter grades to show first
  const row = (n: PeriodNode, parent: string, depth: number, folded: boolean): preact.JSX.Element => {
    const leaf = !n.children?.length;
    const span = leaf && !n.exam ? spanOf(n, school) : null;
    const own = !!(n.start || n.end);
    return (
      <Fragment key={n.key}>
        <div class="pe-row" style={{ '--d': depth }}>
          <span class="pe-name">
            {locked ? <b>{n.name}</b> : <input class="pe-title" value={n.name} aria-label="Period name" maxLength={40}
              onInput={e => edit(n.key, { name: (e.target as HTMLInputElement).value }, 'name', false)}
              onChange={e => edit(n.key, { name: (e.target as HTMLInputElement).value.trim() || n.name }, 'name')} />}
            {leaf && !n.exam && <small class="faint">{span ? `${shortDay(span.start)} to ${shortDay(span.end)}` : 'no dates yet'}</small>}
            {n.exam && <small class="faint">placed by title ("final", "exam")</small>}
          </span>
          {!(folded && !n.exam) && <label class="pe-w"><input class="input num" type="number" min="0" max="100" step="any" value={n.weight ?? ''} placeholder="equal" disabled={locked} aria-label={`${n.name} weight percent`}
            onInput={e => edit(n.key, { weight: weightOf((e.target as HTMLInputElement).value) }, 'weight', false)}
            onChange={e => edit(n.key, { weight: weightOf((e.target as HTMLInputElement).value) }, 'weight')} /><span class="faint">% of {parent}</span></label>}
          {!locked && <button class="iconbtn" aria-label={`Remove ${n.name}`} onClick={() => remove(n.key)}><Icon name="close" /></button>}
        </div>
        {leaf && !n.exam && !locked && (!span || own) && (
          <div class="pe-dates" style={{ '--d': depth }}>
            <input class="input" type="date" aria-label={`${n.name} starts`} value={n.start ?? span?.start ?? ''} onChange={e => edit(n.key, { start: (e.target as HTMLInputElement).value || null }, 'dates')} />
            <span class="faint">to</span>
            <input class="input" type="date" aria-label={`${n.name} ends`} value={n.end ?? span?.end ?? ''} onChange={e => edit(n.key, { end: (e.target as HTMLInputElement).value || null }, 'dates')} />
          </div>
        )}
        {leaf && !n.exam && !locked && span && !own && <div class="pe-dates" style={{ '--d': depth }}><button class="link xs" onClick={() => edit(n.key, { start: span.start, end: span.end }, 'dates')}>Different dates for this one</button></div>}
        {!leaf && !locked && <div class="pe-add" style={{ '--d': depth + 1 }}>
          <button class="link xs" onClick={() => add(n.key, false)}><Icon name="plus" />Add a period</button>
          {!n.children!.some(c => c.exam) && <button class="link xs" onClick={() => add(n.key, true)}><Icon name="plus" />Add an exam</button>}
        </div>}
        {n.children?.map(c => row(c, n.name, depth + 1, n.together === true))}
      </Fragment>
    );
  };
  return (
    <div class="stack pe" style={{ gap: 8 }}>
      <select class="input" aria-label="Grading periods" value={value} onChange={e => {
        const v = (e.target as HTMLSelectElement).value;
        if (extra.some(([k]) => k === v) || v === 'custom') return onPick?.(v);
        onChange(v === 'none' ? null : reshape(v as Shape, v === 'semesters' || v === 'semesters-quarters' ? exam : null, now()), { save: true, kind: 'shape' });
      }}>
        {extra.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        {SHAPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        {value === 'custom' && <option value="custom">Your own</option>}
      </select>
      {!locked && has && (shape === 'semesters' || shape === 'semesters-quarters') && (
        <div class="row small"><span class="grow">Each semester has a final exam</span>
          <Switch label="Each semester has a final exam" on={exam != null} onChange={v => onChange(reshape(shape, v ? 20 : null, now()), { save: true, kind: 'shape' })} /></div>
      )}
      {has && <>
        {together != null && !locked && <div class="field"><span>How quarters count</span>
          <Seg label="How quarters count" value={together ? 'together' : 'separate'} onChange={v => { const t = now(); if (t) onChange(withTogether(t, v === 'together'), { save: true, kind: 'weight' }); }}
            options={[['together', 'One semester grade'], ['separate', 'Each on its own']]} />
          <small class="faint">{together ? 'All of a semester\'s work counts together. Quarters only set when it starts and ends.' : 'Each quarter gets a grade, and the semester combines them by these weights.'}</small></div>}
        <div class="pe-tree">{tree!.nodes.map(n => row(n, 'the year', 0, false))}</div>
        {!locked && <div class="pe-add"><button class="link xs" onClick={() => add(null, false)}><Icon name="plus" />Add a period</button>
          {!tree!.nodes.some(c => c.exam) && <button class="link xs" onClick={() => add(null, true)}><Icon name="plus" />Add a final exam for the year</button>}</div>}
        {warnings.map((w, i) => <p key={i} class="small" style={{ color: 'var(--warn)' }}>{w}</p>)}
        {!locked && <div class="field"><span>Show first</span>
          <Seg label="Show first" value={foldedAll && tree!.primary === 'leaf' ? 'top' : tree!.primary ?? 'top'} onChange={v => onChange({ ...tree!, primary: v }, { save: true, kind: 'primary' })}
            options={[['top', tree!.nodes[0]?.children?.length ? 'This semester' : 'This period'], ...(!foldedAll && tree!.nodes.some(n => n.children?.length) ? [['leaf', 'This quarter'] as ['leaf', string]] : []), ['year', 'The year']]} />
        </div>}
      </>}
    </div>
  );
}

/** Which school period row a part's dates live in: matched by name ("Q1", "Quarter 1"…). */
export function schoolRowFor<R extends { id: string; name: string }>(n: PeriodNode, rows: R[]): R | null {
  const k = refKey(n.ref ?? n.name), k2 = refKey(n.name);
  return rows.find(r => refKey(r.name) === k) ?? rows.find(r => refKey(r.name) === k2) ?? null;
}

export { cleanTree };
