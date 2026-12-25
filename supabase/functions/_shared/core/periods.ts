/**
 * Grading periods inside a class: quarters inside semesters inside the year, each with an optional weight.
 *
 *   Year = Semester 1 × 45% + Semester 2 × 55%
 *   Semester 1 = Quarter 1 × 45% + Quarter 2 × 55%   (an exam can be a third part)
 *
 * The tree is optional and per class: a class without one is graded over the whole year, exactly as before.
 * Leaves (a quarter, an exam) hold work: by explicit choice first, then by date. A parent's grade is the weighted
 * average of the children that have grades; a child with nothing graded yet is left out and the rest are scaled
 * up, and the explanation says so. Pure: no I/O, no clock.
 */
import { calculate, fmt, letterFor, type Item, type Policy, type Result } from './grades.ts';

export interface PeriodNode {
  /** Stable within the class (q1, s1, s1x). Assignments point at a leaf by this key. */
  key: string;
  name: string;
  /** Percent of the parent. Null: share equally with the other unweighted siblings. */
  weight: number | null;
  /** A school grading period (by name) whose dates this leaf uses, e.g. "Q1". */
  ref?: string | null;
  /** Dates of its own (YYYY-MM-DD), used when there's no school period to borrow from or to override it. */
  start?: string | null;
  end?: string | null;
  /** An exam or other part with no dates of its own: work lands here only when chosen or clearly an exam. */
  exam?: boolean;
  /**
   * How a semester made of quarters is graded. True: all its work counts together, one running grade, and the
   * quarters only say when it starts and ends. False: each quarter is graded on its own, then combined by weight.
   */
  together?: boolean;
  /** Parts folded into this one (see foldTogether): work placed in one of them by hand counts here. */
  covers?: string[];
  children?: PeriodNode[];
}

export interface PeriodTree {
  preset: PresetId;
  nodes: PeriodNode[];
  /** Which grade the class shows first: the current top-level period (a semester), the current leaf (a quarter) or the year. */
  primary?: 'top' | 'leaf' | 'year';
  /** Who made it: a course document (Inklein keeps it in step with the document) or the student (left alone). */
  from?: 'document' | 'student';
}

export interface SchoolPeriod { name: string; starts_on: string; ends_on: string }

export type PresetId = 'none' | 'quarters' | 'semesters' | 'semesters-quarters' | 'trimesters' | 'packer' | 'custom';

/** Ready-made structures. Weights are equal unless the student changes them; dates come from the school calendar. */
export const PRESETS: { id: PresetId; name: string; blurb: string; tree: () => PeriodNode[] }[] = [
  { id: 'none', name: 'Whole year', blurb: 'One grade for the year. No grading periods.', tree: () => [] },
  { id: 'semesters-quarters', name: 'Semesters with quarters', blurb: 'Two quarters make each semester; two semesters make the year.', tree: () => [
    { key: 's1', name: 'Semester 1', weight: 50, children: [{ key: 'q1', name: 'Quarter 1', weight: 50, ref: 'Q1' }, { key: 'q2', name: 'Quarter 2', weight: 50, ref: 'Q2' }] },
    { key: 's2', name: 'Semester 2', weight: 50, children: [{ key: 'q3', name: 'Quarter 3', weight: 50, ref: 'Q3' }, { key: 'q4', name: 'Quarter 4', weight: 50, ref: 'Q4' }] },
  ] },
  { id: 'quarters', name: 'Quarters', blurb: 'Four quarters make the year.', tree: () => ['1', '2', '3', '4'].map(n => ({ key: 'q' + n, name: 'Quarter ' + n, weight: 25, ref: 'Q' + n })) },
  { id: 'semesters', name: 'Semesters', blurb: 'Two semesters make the year.', tree: () => ['1', '2'].map(n => ({ key: 's' + n, name: 'Semester ' + n, weight: 50, ref: 'S' + n })) },
  { id: 'trimesters', name: 'Trimesters', blurb: 'Three trimesters make the year.', tree: () => ['1', '2', '3'].map(n => ({ key: 't' + n, name: 'Trimester ' + n, weight: null, ref: 'T' + n })) },
  { id: 'packer', name: 'Packer', blurb: "Packer's quarters and semesters, with the school's dates filled in.", tree: () => [
    { key: 's1', name: 'Semester 1', weight: 50, children: [{ key: 'q1', name: 'Quarter 1', weight: 50, ref: 'Q1' }, { key: 'q2', name: 'Quarter 2', weight: 50, ref: 'Q2' }] },
    { key: 's2', name: 'Semester 2', weight: 50, children: [{ key: 'q3', name: 'Quarter 3', weight: 50, ref: 'Q3' }, { key: 'q4', name: 'Quarter 4', weight: 50, ref: 'Q4' }] },
  ] },
];

export function presetTree(id: PresetId): PeriodTree { return { preset: id, nodes: PRESETS.find(p => p.id === id)?.tree() ?? [] }; }

// ---------------------------------------------------------------------------
// Shape checks
// ---------------------------------------------------------------------------

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const KEY = /^[a-z0-9_-]{1,24}$/;

/** Checks and tidies a stored tree. Returns null for anything that isn't a usable tree, so a bad row never breaks a grade. */
export function cleanTree(raw: unknown): PeriodTree | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const keys = new Set<string>();
  const node = (x: unknown, depth: number): PeriodNode | null => {
    if (!x || typeof x !== 'object' || depth > 3) return null;
    const o = x as Record<string, unknown>;
    const key = typeof o.key === 'string' && KEY.test(o.key) && !keys.has(o.key) ? o.key : null;
    const name = typeof o.name === 'string' ? o.name.trim().slice(0, 40) : '';
    if (!key || !name) return null;
    keys.add(key);
    const w = typeof o.weight === 'number' && Number.isFinite(o.weight) && o.weight >= 0 && o.weight <= 100 ? o.weight : null;
    const kids = Array.isArray(o.children) ? o.children.map(c => node(c, depth + 1)).filter((c): c is PeriodNode => !!c) : [];
    const out: PeriodNode = { key, name, weight: w };
    if (typeof o.ref === 'string' && o.ref.trim()) out.ref = o.ref.trim().slice(0, 40);
    if (typeof o.start === 'string' && DATE.test(o.start)) out.start = o.start;
    if (typeof o.end === 'string' && DATE.test(o.end)) out.end = o.end;
    if (o.exam === true && !kids.length) out.exam = true;
    if (typeof o.together === 'boolean' && kids.length) out.together = o.together;
    if (kids.length) out.children = kids;
    return out;
  };
  const nodes = Array.isArray(r.nodes) ? r.nodes.map(n => node(n, 1)).filter((n): n is PeriodNode => !!n) : [];
  const preset = PRESETS.some(p => p.id === r.preset) ? r.preset as PresetId : 'custom';
  const primary = r.primary === 'leaf' || r.primary === 'year' ? r.primary : 'top';
  const from = r.from === 'document' || r.from === 'student' ? r.from : undefined;
  return { preset, nodes, primary, ...(from ? { from } : {}) };
}

/** Problems worth telling the student about: weights that don't add to 100, leaves without dates, overlapping dates. */
export function treeWarnings(tree: PeriodTree, school: SchoolPeriod[]): string[] {
  const out: string[] = [];
  const check = (siblings: PeriodNode[], parent: string) => {
    const set = siblings.filter(n => n.weight != null);
    if (set.length && set.length === siblings.length) {
      const total = set.reduce((a, n) => a + (n.weight ?? 0), 0);
      if (Math.abs(total - 100) > 0.01) out.push(`The parts of ${parent} add up to ${fmt(total)}%, not 100%. Inklein scales them to 100%.`);
    }
    for (const n of siblings) if (n.children?.length) check(n.children, n.name);
  };
  check(tree.nodes, 'the year');
  const spans = leaves(tree).map(l => ({ l, s: spanOf(l, school) })).filter(x => !x.l.exam);
  for (const { l, s } of spans) if (!s) out.push(`${l.name} has no dates yet, so work can't be placed in it by date.`);
  const dated = spans.filter(x => x.s).sort((a, b) => a.s!.start.localeCompare(b.s!.start));
  for (let i = 1; i < dated.length; i++) if (dated[i].s!.start <= dated[i - 1].s!.end) out.push(`${dated[i - 1].l.name} and ${dated[i].l.name} overlap.`);
  return out;
}

// ---------------------------------------------------------------------------
// Quarters graded together or one by one
// ---------------------------------------------------------------------------

const isQuarters = (n: PeriodNode) => (n.children ?? []).filter(c => !c.exam).length > 1;

/** Each semester made of quarters, set to count its work together or quarter by quarter. */
export function withTogether(tree: PeriodTree, together: boolean): PeriodTree {
  return { ...tree, nodes: tree.nodes.map(n => (isQuarters(n) ? { ...n, together } : n)) };
}

/** Whether the tree's semesters count together. Null when it has no semesters made of quarters. */
export function countsTogether(tree: PeriodTree | null): boolean | null {
  const s = (tree?.nodes ?? []).filter(isQuarters);
  return s.length ? s.every(n => n.together === true) : null;
}

/**
 * The school's periods, for a class whose course documents don't say how quarters count: a semester's work counts
 * together unless its quarters were given different weights, or it was set to be graded quarter by quarter.
 */
export function schoolDefault(tree: PeriodTree): PeriodTree {
  return { ...tree, nodes: tree.nodes.map(n => {
    if (!isQuarters(n) || n.together != null) return n;
    const ws = n.children!.filter(c => !c.exam).map(c => c.weight);
    return { ...n, together: ws.every(w => w === ws[0]) };
  }) };
}

/**
 * The tree as it is graded: a semester whose work counts together becomes one period running from its first
 * quarter's start to its last one's end (beside its exam, when it has one). Everything else stays as it is.
 */
export function foldTogether(tree: PeriodTree, school: SchoolPeriod[]): PeriodTree {
  return { ...tree, nodes: tree.nodes.map(n => {
    if (!n.together || !isQuarters(n)) return n;
    const parts = n.children!.filter(c => !c.exam), exams = n.children!.filter(c => c.exam);
    const spans = parts.map(c => spanOf(c, school)).filter((x): x is { start: string; end: string } => !!x);
    const dates = { ref: n.ref ?? n.name, covers: parts.map(c => c.key), ...(spans.length === parts.length ? { start: spans.map(x => x.start).sort()[0], end: spans.map(x => x.end).sort().reverse()[0] } : {}) };
    if (!exams.length) return { key: n.key, name: n.name, weight: n.weight, ...dates };
    const set = parts.every(c => c.weight != null);
    const { together: _t, ...rest } = n;
    return { ...rest, children: [{ key: n.key + 'w', name: `${n.name} work`, weight: set ? parts.reduce((a, c) => a + c.weight!, 0) : null, ...dates }, ...exams] };
  }) };
}

// ---------------------------------------------------------------------------
// Dates and placing work
// ---------------------------------------------------------------------------

export function leaves(tree: PeriodTree | null): PeriodNode[] {
  const out: PeriodNode[] = [];
  const walk = (ns: PeriodNode[]) => { for (const n of ns) n.children?.length ? walk(n.children) : out.push(n); };
  if (tree) walk(tree.nodes);
  return out;
}

/**
 * A school period's name as a short key, so "Quarter 1", "Q1", "1st Quarter", "MP 1" and "Marking Period 1" all
 * match, and "Semester 1", "S1", "Sem 1" and "Fall Semester" do too. Anything else: its name in lower case.
 */
export function refKey(name: string): string {
  const t = name.toLowerCase().replace(/\s+/g, ' ').trim();
  const ord = (x: string) => ({ first: '1', second: '2', third: '3', fourth: '4', '1st': '1', '2nd': '2', '3rd': '3', '4th': '4' } as Record<string, string>)[x] ?? x;
  let m = /^(?:q|qtr|quarter|mp|marking period|term)\s*([1-4])$/.exec(t) ?? /^(first|second|third|fourth|1st|2nd|3rd|4th)\s+(?:quarter|marking period)$/.exec(t);
  if (m) return 'q' + ord(m[1]);
  m = /^(?:s|sem|semester)\s*([12])$/.exec(t) ?? /^(first|second|1st|2nd)\s+semester$/.exec(t);
  if (m) return 's' + ord(m[1]);
  if (/^(fall|autumn) semester$|^semester (fall|autumn)$/.test(t)) return 's1';
  if (/^spring semester$|^semester spring$/.test(t)) return 's2';
  m = /^(?:t|tri|trimester)\s*([1-3])$/.exec(t) ?? /^(first|second|third|1st|2nd|3rd)\s+trimester$/.exec(t);
  if (m) return 't' + ord(m[1]);
  return t;
}

/**
 * A leaf's dates: its own, else its school period's (matched loosely by name). A semester the school doesn't list
 * on its own spans its two quarters. Null when there's nothing to go on.
 */
export function spanOf(n: PeriodNode, school: SchoolPeriod[]): { start: string; end: string } | null {
  const find = (k: string) => school.find(p => refKey(p.name) === k) ?? null;
  let start = n.start ?? null, end = n.end ?? null;
  if (n.ref && (!start || !end)) {
    const k = refKey(n.ref);
    let ref: { starts_on: string; ends_on: string } | null = find(k);
    if (!ref && /^s[12]$/.test(k)) {
      const [a, b] = k === 's1' ? [find('q1'), find('q2')] : [find('q3'), find('q4')];
      if (a && b) ref = { starts_on: a.starts_on, ends_on: b.ends_on };
    }
    start = start ?? ref?.starts_on ?? null; end = end ?? ref?.ends_on ?? null;
  }
  return start && end && end >= start ? { start, end } : null;
}

/** No part of the tree has dates yet (the school's quarters not entered): work can't be placed, so grade the whole year. */
export function undated(tree: PeriodTree, school: SchoolPeriod[]): boolean {
  const ls = leaves(tree).filter(l => !l.exam);
  return ls.length > 0 && ls.every(l => !spanOf(l, school));
}

/**
 * A ready-made structure, optionally with a final exam in each semester (worth `examWeight`% of it; the quarters
 * share the rest). Used by the grading settings and kept here so the shapes match what documents produce.
 */
export function buildTree(shape: 'none' | 'quarters' | 'semesters' | 'semesters-quarters' | 'trimesters', o: { exam?: number | null; primary?: PeriodTree['primary'] } = {}): PeriodTree {
  if (shape === 'none') return { preset: 'none', nodes: [] };
  const exam = o.exam && o.exam > 0 && o.exam < 100 ? o.exam : null;
  if (shape === 'semesters-quarters' || (shape === 'semesters' && exam)) {
    const nodes: PeriodNode[] = ['1', '2'].map(n => {
      const qs: PeriodNode[] = shape === 'semesters-quarters'
        ? [n === '1' ? 1 : 3, n === '1' ? 2 : 4].map(q => ({ key: 'q' + q, name: 'Quarter ' + q, weight: exam ? (100 - exam) / 2 : 50, ref: 'Q' + q }))
        : [{ key: 's' + n + 'w', name: 'Semester ' + n + ' work', weight: 100 - (exam ?? 0), ref: 'S' + n }];
      if (exam) qs.push({ key: 's' + n + 'x', name: 'Semester ' + n + ' exam', weight: exam, exam: true });
      return { key: 's' + n, name: 'Semester ' + n, weight: 50, children: qs };
    });
    return { preset: shape === 'semesters-quarters' && !exam ? 'semesters-quarters' : 'custom', nodes, primary: o.primary ?? 'top' };
  }
  return { ...presetTree(shape), primary: o.primary ?? (shape === 'quarters' ? 'leaf' : 'top') };
}

/** The structure a tree has, for the settings' picker: which shape, and the exam weight if each semester has one. */
export function shapeOf(tree: PeriodTree | null): { shape: 'none' | 'quarters' | 'semesters' | 'semesters-quarters' | 'trimesters' | 'custom'; exam: number | null } {
  if (!tree || !tree.nodes.length) return { shape: 'none', exam: null };
  const ns = tree.nodes;
  const examOf = (n: PeriodNode) => n.children?.find(c => c.exam)?.weight ?? null;
  if (ns.length === 4 && ns.every(n => !n.children?.length && /^q|quarter/i.test(n.key + n.name))) return { shape: 'quarters', exam: null };
  if (ns.length === 3 && ns.every(n => !n.children?.length)) return { shape: 'trimesters', exam: null };
  if (ns.length === 2 && ns.every(n => !n.children?.length)) return { shape: 'semesters', exam: null };
  if (ns.length === 2 && ns.every(n => n.children?.length)) {
    const work = ns[0].children!.filter(c => !c.exam);
    const ex = examOf(ns[0]);
    if (work.length === 2) return { shape: 'semesters-quarters', exam: ex };
    if (work.length === 1) return { shape: 'semesters', exam: ex };
  }
  return { shape: 'custom', exam: null };
}

/** A parent's dates: from its first child's start to its last child's end. */
export function nodeSpan(n: PeriodNode, school: SchoolPeriod[]): { start: string; end: string } | null {
  if (!n.children?.length) return spanOf(n, school);
  const s = n.children.map(c => nodeSpan(c, school)).filter((x): x is { start: string; end: string } => !!x);
  if (!s.length) return null;
  return { start: s.map(x => x.start).sort()[0], end: s.map(x => x.end).sort().reverse()[0] };
}

const EXAM = /\b(final|midterm|mid-term|semester|cumulative)\s+(exam|examination|assessment|test)\b|\bexam\b/i;

/** The part a hand-picked key means: itself, or the semester it's folded into. */
export const leafFor = (ls: PeriodNode[], key: string): PeriodNode | null => ls.find(l => l.key === key) ?? ls.find(l => l.covers?.includes(key)) ?? null;

export interface Placement { key: string | null; how: 'chosen' | 'date' | 'exam' | 'none'; reason: string | null }

/**
 * Which leaf an item belongs to. A choice the student (or a course document) made wins; then an exam leaf takes
 * work that is clearly that exam and falls inside its parent's dates; then the date decides (a date between two
 * periods goes to the next one). No date, no guess.
 */
export function place(item: { title: string; date: string | null }, chosen: string | null | undefined, tree: PeriodTree, school: SchoolPeriod[]): Placement {
  const ls = leaves(tree);
  const mine = chosen ? leafFor(ls, chosen) : null;
  if (mine) return { key: mine.key, how: 'chosen', reason: null };
  const day = item.date?.slice(0, 10) ?? null;
  if (!day) return { key: null, how: 'none', reason: 'No due date, so it isn\'t in a grading period. Choose one for it.' };
  // An exam part of a semester: "Semester 1 final exam" dated inside Semester 1.
  if (EXAM.test(item.title)) {
    const walk = (ns: PeriodNode[]): string | null => {
      for (const n of ns) {
        if (!n.children?.length) continue;
        const exam = n.children.find(c => c.exam && !c.children?.length);
        const span = nodeSpan(n, school);
        if (exam && span && day >= span.start && day <= addDays(span.end, 14)) return exam.key;
        const inner = walk(n.children); if (inner) return inner;
      }
      return null;
    };
    const k = walk(tree.nodes);
    if (k) return { key: k, how: 'exam', reason: null };
  }
  for (const l of ls) {
    if (l.exam) continue;
    const s = spanOf(l, school);
    if (s && day >= s.start && day <= s.end) return { key: l.key, how: 'date', reason: null };
  }
  // Between two periods (the weekend after a quarter ends, a break): it's work for the one about to start.
  const spans = ls.filter(l => !l.exam).map(l => ({ key: l.key, s: spanOf(l, school) })).filter((x): x is { key: string; s: { start: string; end: string } } => !!x.s);
  const next = spans.filter(x => x.s.start > day).sort((a, b) => a.s.start.localeCompare(b.s.start))[0];
  if (next && spans.some(x => x.s.end < day)) return { key: next.key, how: 'date', reason: null };
  return { key: null, how: 'none', reason: 'Its date is outside every grading period. Choose one for it, or check the period dates.' };
}

function addDays(d: string, n: number): string { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }

// ---------------------------------------------------------------------------
// Grades at every level
// ---------------------------------------------------------------------------

export interface NodeResult {
  key: string;
  name: string;
  /** The weight as set (percent of the parent), or null when the siblings share equally. */
  weight: number | null;
  /** The share of its parent actually used (0-1), after leaving out parts with no grades. Null if left out. */
  share: number | null;
  percent: number | null;
  letter: string | null;
  span: { start: string; end: string } | null;
  /** Today falls inside it. */
  current: boolean;
  /** Its dates are still ahead. */
  upcoming: boolean;
  exam: boolean;
  children: NodeResult[];
  /** The leaf's own calculation (categories, items); null for parents. */
  result: Result | null;
  explanation: string[];
  graded: number;
  hasHypothetical: boolean;
}

export interface TreeResult {
  year: NodeResult;
  /** The grade a class shows first, per the tree's `primary`. */
  primary: NodeResult;
  /** Where each item landed. */
  placements: Map<string, Placement>;
  /** Items no period could take (no date, or outside every period). */
  unplaced: { id: string; title: string; reason: string }[];
  warnings: string[];
}

/**
 * Every level of a class's grade. `chosen` maps item id → leaf key for work placed by hand. Each leaf is graded
 * with the class's own policy (categories, drops, missing-work rule) over just its work; parents combine children.
 */
export function calculateTree(policy: Policy, items: Item[], tree: PeriodTree, school: SchoolPeriod[], today: string, chosen: Map<string, string | null> = new Map()): TreeResult {
  return calculateTreeWith(items, it => it.state !== 'ungraded' || !!it.hypothetical, its => {
    const result = calculate(policy, its);
    const graded = result.items.filter(i => i.status === 'counted' && i.state === 'graded').length;
    return { percent: result.percent, letter: result.letter, result, explanation: result.explanation, graded, hasHypothetical: result.hasHypothetical };
  }, policy, tree, school, today, chosen);
}

/** One leaf's grade, however the class is graded (points and categories, or a department's standards). */
export interface LeafGrade { percent: number | null; letter: string | null; result: Result | null; explanation: string[]; graded: number; hasHypothetical: boolean }

/**
 * The period tree for any kind of graded entry: each entry is placed in a leaf by date (or title, for exams),
 * `gradeLeaf` grades a leaf from its entries, and parents combine their children by weight. `counts` says
 * which unplaced entries are worth reporting. calculateTree is this with points; standards classes use scores.
 */
export function calculateTreeWith<T extends { id: string; title: string; date: string | null }>(entries: T[], counts: (e: T) => boolean, gradeLeaf: (es: T[]) => LeafGrade,
  policy: Policy, tree: PeriodTree, school: SchoolPeriod[], today: string, chosen: Map<string, string | null> = new Map()): TreeResult {
  const placements = new Map<string, Placement>();
  const byLeaf = new Map<string, T[]>();
  const unplaced: TreeResult['unplaced'] = [];
  for (const it of entries) {
    const p = place({ title: it.title, date: it.date }, chosen.get(it.id), tree, school);
    placements.set(it.id, p);
    if (p.key) { const list = byLeaf.get(p.key) ?? []; list.push(it); byLeaf.set(p.key, list); }
    else if (counts(it)) unplaced.push({ id: it.id, title: it.title, reason: p.reason ?? '' });
  }

  const build = (n: PeriodNode): NodeResult => {
    const span = nodeSpan(n, school);
    const base = { key: n.key, name: n.name, weight: n.weight, share: null, span, current: !!span && today >= span.start && today <= span.end, upcoming: !!span && today < span.start, exam: !!n.exam };
    if (!n.children?.length) return { ...base, ...gradeLeaf(byLeaf.get(n.key) ?? []), children: [] };
    const kids = n.children.map(build);
    return { ...base, ...combine(kids, policy, n.name), children: kids, result: null };
  };

  const kids = tree.nodes.map(build);
  const year: NodeResult = { key: 'year', name: 'Year', weight: null, share: null, span: null, current: true, upcoming: false, exam: false, children: kids, result: null, ...combine(kids, policy, 'The year') };
  const pickPrimary = (): NodeResult => {
    const mode = tree.primary ?? 'top';
    if (mode === 'year' || !kids.length) return year;
    const top = kids.find(k => k.current) ?? [...kids].reverse().find(k => k.percent != null) ?? kids[0];
    if (mode === 'top') return top;
    let cur = top;
    while (cur.children.length) cur = cur.children.find(k => k.current) ?? [...cur.children].reverse().find(k => k.percent != null) ?? cur.children[0];
    return cur;
  };
  return { year, primary: pickPrimary(), placements, unplaced, warnings: treeWarnings(tree, school) };
}

/** A parent's grade from its children: weights as set, or equal shares, scaled over the children that have a grade. */
function combine(kids: NodeResult[], policy: Policy, name: string): Pick<NodeResult, 'percent' | 'letter' | 'explanation' | 'graded' | 'hasHypothetical'> {
  const withGrade = kids.filter(k => k.percent != null);
  const explanation: string[] = [];
  const graded = kids.reduce((a, k) => a + k.graded, 0);
  const hasHypothetical = kids.some(k => k.hasHypothetical);
  if (!withGrade.length) {
    for (const k of kids) k.share = null;
    return { percent: null, letter: null, explanation: [`${name} has no grades yet.`], graded, hasHypothetical };
  }
  // Weights as set; parts without one share what's left over (or share equally when none has a weight).
  const allSet = kids.every(k => k.weight != null), noneSet = kids.every(k => k.weight == null);
  const setTotal = kids.reduce((a, k) => a + (k.weight ?? 0), 0);
  const unset = kids.filter(k => k.weight == null).length;
  const eff = (k: NodeResult) => noneSet ? 1 : k.weight != null ? k.weight : Math.max(0, 100 - setTotal) / unset;
  const total = withGrade.reduce((a, k) => a + eff(k), 0);
  if (total <= 0) {
    for (const k of kids) k.share = null;
    return { percent: null, letter: null, explanation: [`Every part of ${name.toLowerCase()} has a weight of 0%.`], graded, hasHypothetical };
  }
  let pct = 0;
  for (const k of kids) {
    k.share = k.percent != null ? eff(k) / total : null;
    if (k.percent != null) pct += k.percent * k.share!;
  }
  pct = Math.round(pct * 1e9) / 1e9;
  const parts = withGrade.map(k => `${k.name} ${fmt(k.percent, 2)}% × ${fmt((k.share ?? 0) * 100, 2)}%`);
  explanation.push(`${name} = ${parts.join(' + ')} = ${fmt(pct, 2)}%.`);
  const missing = kids.filter(k => k.percent == null && eff(k) > 0);
  if (missing.length) {
    const names = missing.map(k => k.name);
    explanation.push(`${names.join(' and ')} ${names.length === 1 ? 'has' : 'have'} no grades yet, so ${names.length === 1 ? 'it is' : 'they are'} left out and the rest ${withGrade.length === 1 ? 'counts' : 'count'} for all of ${name.toLowerCase()} for now.`);
  }
  if (noneSet && kids.length > 1) explanation.push('Its parts count equally.');
  else if (!allSet) explanation.push(`Parts without a weight share the ${fmt(Math.max(0, 100 - setTotal))}% left over.`);
  const row = letterFor(pct, policy.scale, policy.roundTo);
  return { percent: pct, letter: row?.letter ?? null, explanation, graded, hasHypothetical };
}

/** Find a node by key anywhere in a result tree. */
export function findNode(root: NodeResult, key: string): NodeResult | null {
  if (root.key === key) return root;
  for (const c of root.children) { const f = findNode(c, key); if (f) return f; }
  return null;
}

/** The results from a leaf up to the year, leaf first: Quarter 2, Semester 1, Year. Empty when the key isn't there. */
export function nodesUpFrom(root: NodeResult, key: string): NodeResult[] {
  if (root.key === key) return [root];
  for (const c of root.children) { const r = nodesUpFrom(c, key); if (r.length) return [...r, root]; }
  return [];
}

/** Of the results above a leaf, the one at the level the class shows first (its quarter, its semester or the year). */
export function shownLevel(up: NodeResult[], primary: PeriodTree['primary']): NodeResult {
  return primary === 'year' ? up[up.length - 1] : primary === 'leaf' ? up[0] : up[Math.max(0, up.length - 2)];
}

/** The path of names to a leaf, for labels: "Semester 1 · Quarter 2". */
export function pathTo(tree: PeriodTree, key: string): string[] {
  const walk = (ns: PeriodNode[], trail: string[]): string[] | null => {
    for (const n of ns) {
      const t = [...trail, n.name];
      if (n.key === key) return t;
      if (n.children) { const r = walk(n.children, t); if (r) return r; }
    }
    return null;
  };
  return walk(tree.nodes, []) ?? [];
}
