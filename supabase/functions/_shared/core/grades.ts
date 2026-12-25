/**
 * The one grade engine. The dashboard, gradebook, insights, projections and what-if calculator
 * all call these functions, on the web and on the server. Pure: no I/O, no dates from the clock.
 *
 * Rules that never bend:
 *  - Missing, exempt, ungraded and a zero are different. Missing work is only counted as zero
 *    when the class's policy says so; when the policy doesn't say, it isn't counted and the
 *    result says what the grade would be if it were.
 *  - Hypothetical scores are marked and never mixed into actual results unless the caller
 *    explicitly simulates.
 *  - Every number comes with an explanation of how it was reached.
 */

export type GradeState = 'graded' | 'missing' | 'exempt' | 'ungraded';
export type Method = 'unset' | 'weighted' | 'points' | 'standards' | 'skills' | 'manual';

export interface ScaleRow { letter: string; min: number; gpa?: number | null }

export interface Category {
  id: string;
  name: string;
  /** Percent of the final grade (weighted method). */
  weight: number | null;
  dropLowest: number;
  /** Counts on top of 100% instead of sharing it. */
  isExtraCredit: boolean;
  /** Standards-based method: how many times one assessment in this category counts (summative 2, formative 1). */
  multiplier?: number | null;
}

export interface Policy {
  method: Method;
  /** 'points': a category's average is its points earned over points possible.
   *  'mean': each assignment's percentage counts equally (times its own weight). */
  categoryAverage: 'points' | 'mean';
  missingPolicy: 'unknown' | 'zero' | 'exclude';
  scale: ScaleRow[];
  /** Decimals kept before the letter is chosen (89.5 → 90 with 0). null = exact. */
  roundTo: number | null;
  manualPercent?: number | null;
  manualLetter?: string | null;
  categories: Category[];
}

export interface Item {
  id: string;
  title: string;
  categoryId: string | null;
  /** When it was due or graded (ISO); used for grading periods and the timeline. */
  date: string | null;
  /** When the grade appeared, for the timeline. Falls back to `date`. */
  gradedAt?: string | null;
  state: GradeState;
  earned: number | null;
  possible: number | null;
  letter?: string | null;
  weight?: number | null;
  extraCredit?: boolean;
  hypothetical?: boolean;
}

export type ItemStatus = 'counted' | 'dropped' | 'excluded';

export interface ItemResult {
  id: string;
  title: string;
  categoryId: string | null;
  state: GradeState;
  status: ItemStatus;
  reason: string | null;
  earned: number | null;
  possible: number | null;
  /** This item's own percentage, when it has one. */
  percent: number | null;
  weight: number;
  extraCredit: boolean;
  hypothetical: boolean;
}

export interface CategoryResult {
  id: string;
  name: string;
  weight: number | null;
  /** Share of the final grade after empty categories are left out (0-1). */
  share: number | null;
  average: number | null;
  /** Percentage points this category adds to the final grade. */
  contribution: number | null;
  earned: number;
  possible: number;
  counted: number;
  dropped: number;
  isExtraCredit: boolean;
  /** Standards-based: how many times each item in this category counts. */
  multiplier?: number;
}

export interface Result {
  method: Method;
  percent: number | null;
  letter: string | null;
  gpa: number | null;
  /** True when no policy is set and the result is a stand-in points total. */
  provisional: boolean;
  categories: CategoryResult[];
  items: ItemResult[];
  /** Plain sentences: how the number was calculated. */
  explanation: string[];
  /** Assumptions the calculation had to make. */
  assumptions: string[];
  /** Things the student should fix or know. */
  warnings: string[];
  /** When missing work isn't counted only because the policy is unknown: the grade if it counted as zero. */
  ifMissingCountsAsZero: { percent: number | null; letter: string | null; missing: number } | null;
  hasHypothetical: boolean;
}

const EPS = 1e-9;
/** Rounds away float noise (0.1 + 0.2) without changing any real value. */
const r6 = (x: number) => Math.round(x * 1e9) / 1e9;

/** Short, friendly number: 36.8, 92, 91.25. */
export function fmt(x: number | null | undefined, dp = 2): string {
  if (x == null || !isFinite(x)) return '–';
  const v = Number(x.toFixed(dp));
  return String(v);
}
export function fmtPct(x: number | null | undefined, dp = 1): string { return x == null ? '–' : fmt(x, dp) + '%'; }

export function sortedScale(scale: ScaleRow[]): ScaleRow[] { return [...scale].sort((a, b) => b.min - a.min); }

export function letterFor(percent: number | null, scale: ScaleRow[], roundTo: number | null = null): ScaleRow | null {
  if (percent == null) return null;
  const p = roundTo == null ? percent : Number(percent.toFixed(roundTo));
  for (const row of sortedScale(scale)) if (p + EPS >= row.min) return row;
  return null;
}

/** A letter-only grade counts as the middle of its range (A- between 90 and 93 → 91.5). The top letter uses min..100. */
export function letterMidpoint(letter: string, scale: ScaleRow[]): number | null {
  const s = sortedScale(scale), i = s.findIndex(r => r.letter.toLowerCase() === letter.trim().toLowerCase());
  if (i < 0) return null;
  const hi = i === 0 ? Math.max(100, s[0].min) : s[i - 1].min;
  return r6((s[i].min + hi) / 2);
}

interface Valued { earned: number; possible: number; pct: number | null; w: number; ec: boolean }

function valueOf(it: Item, p: Policy, notes: Set<string>, missingUnknown: { n: number }): { v?: Valued; reason?: string } {
  const w = it.weight == null ? 1 : Math.max(0, it.weight);
  switch (it.state) {
    case 'exempt': return { reason: 'Exempt' };
    case 'ungraded': return { reason: 'Not graded yet' };
    case 'missing': {
      if (p.missingPolicy === 'zero') {
        if (!it.possible) return { reason: 'Missing, but its point value is unknown, so it isn\'t counted' };
        notes.add('Missing work counts as zero, as this class\'s policy says.');
        return { v: { earned: 0, possible: it.possible * w, pct: 0, w, ec: false } };
      }
      if (p.missingPolicy === 'exclude') return { reason: 'Missing: this class doesn\'t count missing work until it\'s graded' };
      missingUnknown.n++;
      return { reason: 'Missing: not counted, because this class\'s policy on missing work isn\'t set' };
    }
    case 'graded': {
      let earned = it.earned, possible = it.possible;
      if ((earned == null || possible == null) && it.letter) {
        const mid = letterMidpoint(it.letter, p.scale);
        if (mid == null) return { reason: `Letter "${it.letter}" isn't on this class's scale` };
        earned = mid; possible = 100;
        notes.add('Letter-only grades count as the middle of their range on the scale.');
      }
      if (earned == null || possible == null) return { reason: 'No score entered' };
      const ec = !!it.extraCredit || (possible === 0 && earned > 0);
      if (possible === 0 && !ec) return { reason: 'Worth 0 points' };
      return { v: { earned: earned * w, possible: ec ? 0 : possible * w, pct: possible > 0 ? (earned / possible) * 100 : null, w, ec } };
    }
  }
}

function averageOf(vals: Valued[], mode: 'points' | 'mean'): number | null {
  const reg = vals.filter(v => !v.ec), ec = vals.filter(v => v.ec);
  if (mode === 'points') {
    const poss = reg.reduce((a, v) => a + v.possible, 0);
    if (poss <= 0) return null;
    return r6((vals.reduce((a, v) => a + v.earned, 0) / poss) * 100);
  }
  const wsum = reg.reduce((a, v) => a + v.w, 0);
  if (wsum <= 0) return null;
  const base = reg.reduce((a, v) => a + (v.pct ?? 0) * v.w, 0) / wsum;
  // Extra credit in a percentage-average category: its percentage, as a share of one regular item.
  const bonus = ec.reduce((a, v) => a + (v.pct ?? v.earned) * v.w, 0) / wsum;
  return r6(base + bonus);
}

/** Calculate a class grade. `opts.period` keeps only items dated inside it. */
export function calculate(policy: Policy, items: Item[], opts: { period?: { start: string; end: string } } = {}): Result {
  const p: Policy = { ...policy, scale: policy.scale?.length ? policy.scale : DEFAULT_SCALE };
  const notes = new Set<string>(), warnings: string[] = [], explanation: string[] = [];
  const missingUnknown = { n: 0 };
  const cats = new Map(p.categories.map(c => [c.id, c]));
  const inPeriod = (it: Item) => !opts.period || !it.date || (it.date.slice(0, 10) >= opts.period.start && it.date.slice(0, 10) <= opts.period.end);

  const out: ItemResult[] = [];
  const byCat = new Map<string | null, { it: ItemResult; v: Valued }[]>();
  const useCategories = p.method === 'weighted' || p.method === 'standards' || p.categories.length > 0;

  for (const it of items) {
    const base: ItemResult = {
      id: it.id, title: it.title, categoryId: it.categoryId && cats.has(it.categoryId) ? it.categoryId : null, state: it.state,
      status: 'excluded', reason: null, earned: it.earned, possible: it.possible,
      percent: it.state === 'graded' && it.earned != null && it.possible ? r6((it.earned / it.possible) * 100) : null,
      weight: it.weight == null ? 1 : it.weight, extraCredit: !!it.extraCredit, hypothetical: !!it.hypothetical,
    };
    if (it.state === 'graded' && base.percent == null && it.letter) base.percent = letterMidpoint(it.letter, p.scale);
    out.push(base);
    if (!inPeriod(it)) { base.reason = 'Outside this grading period'; continue; }
    const { v, reason } = valueOf(it, p, notes, missingUnknown);
    if (!v) { base.reason = reason ?? null; continue; }
    if (p.method === 'weighted' && !base.categoryId) { base.reason = 'No category, so it isn\'t counted. Pick one.'; continue; }
    base.status = 'counted';
    if (p.method === 'standards') {
      const m = Math.max(0, cats.get(base.categoryId ?? '')?.multiplier ?? 1);
      v.w *= m; v.earned *= m; v.possible *= m; base.weight = r6(base.weight * m);
    }
    const key = useCategories ? base.categoryId : null;
    if (!byCat.has(key)) byCat.set(key, []);
    byCat.get(key)!.push({ it: base, v });
  }

  // Drop the lowest N in each category that asks for it (lowest percentage first, earliest on ties).
  for (const [cid, list] of byCat) {
    const c = cid ? cats.get(cid) : null;
    if (!c || !c.dropLowest) continue;
    const regular = list.filter(x => !x.v.ec && x.v.pct != null);
    if (regular.length <= c.dropLowest) {
      if (regular.length) notes.add(`${c.name} drops its lowest ${c.dropLowest}, but only once there are more than ${c.dropLowest} grades.`);
      continue;
    }
    const order = items.map(i => i.id);
    const lowest = [...regular].sort((a, b) => (a.v.pct! - b.v.pct!) || (order.indexOf(a.it.id) - order.indexOf(b.it.id))).slice(0, c.dropLowest);
    for (const x of lowest) { x.it.status = 'dropped'; x.it.reason = `Dropped: one of the lowest ${c.dropLowest} in ${c.name}`; }
    byCat.set(cid, list.filter(x => !lowest.includes(x)));
  }

  const catResults: CategoryResult[] = [];
  let percent: number | null = null;
  let provisional = false;

  const catSummary = (c: Category | null, list: { v: Valued }[]): CategoryResult => ({
    id: c?.id ?? 'none', name: c?.name ?? 'Other', weight: c?.weight ?? null, share: null,
    average: averageOf(list.map(x => x.v), p.categoryAverage),
    contribution: null,
    earned: r6(list.reduce((a, x) => a + x.v.earned, 0)), possible: r6(list.reduce((a, x) => a + x.v.possible, 0)),
    counted: list.length, dropped: out.filter(i => i.status === 'dropped' && i.categoryId === (c?.id ?? null)).length,
    isExtraCredit: !!c?.isExtraCredit,
    ...(c?.multiplier != null ? { multiplier: c.multiplier } : {}),
  });

  if (p.method === 'weighted') {
    for (const c of p.categories) catResults.push(catSummary(c, byCat.get(c.id) ?? []));
    const regular = catResults.filter(c => !c.isExtraCredit);
    const configured = regular.reduce((a, c) => a + (c.weight ?? 0), 0);
    if (!p.categories.length) warnings.push('This class uses weighted categories, but none are set up yet.');
    else if (Math.abs(configured - 100) > 0.01) warnings.push(`The category weights add up to ${fmt(configured)}%, not 100%. Grades are scaled to fill 100%.`);
    const active = regular.filter(c => c.average != null && (c.weight ?? 0) > 0);
    const activeWeight = active.reduce((a, c) => a + (c.weight ?? 0), 0);
    if (activeWeight > 0) {
      let sum = 0;
      for (const c of active) {
        c.share = (c.weight ?? 0) / activeWeight;
        const exact = c.share * c.average!;
        c.contribution = r6(exact);
        sum += exact;
      }
      for (const c of catResults.filter(c => c.isExtraCredit && c.average != null)) {
        const exact = ((c.weight ?? 0) / 100) * c.average!;
        c.contribution = r6(exact);
        sum += exact;
      }
      percent = r6(sum);
      const empty = regular.filter(c => c.average == null && (c.weight ?? 0) > 0);
      for (const c of active) {
        const shareTxt = Math.abs(c.share! * 100 - (c.weight ?? 0)) > 0.005
          ? `It's worth ${fmt(c.weight)}% of the grade, which is ${fmt(c.share! * 100)}% of the categories that have grades so far`
          : `It counts for ${fmt(c.weight)}% of the overall grade`;
        explanation.push(`The ${c.name} category has an average of ${fmtPct(c.average, 2)}. ${shareTxt}, so it contributes ${fmt(c.contribution)} percentage points.`);
      }
      for (const c of catResults.filter(c => c.isExtraCredit && c.contribution != null))
        explanation.push(`${c.name} is extra credit worth up to ${fmt(c.weight)}% on top. At ${fmtPct(c.average, 2)}, it adds ${fmt(c.contribution)} points.`);
      if (empty.length) {
        const names = empty.map(c => `${c.name} (${fmt(c.weight)}%)`).join(', ');
        notes.add(`${names} ${empty.length > 1 ? 'have' : 'has'} no grades yet, so the other categories are scaled up to fill 100%.`);
      }
      const parts = catResults.filter(c => c.contribution != null).map(c => fmt(c.contribution));
      explanation.push(`Adding the categories: ${parts.join(' + ')} = ${fmtPct(percent, 2)}.`);
    } else if (p.categories.length) {
      explanation.push('No category has a counted grade yet, so there is no overall grade.');
    }
  } else if (p.method === 'standards') {
    // Every assessment's percentage is averaged; one in a ×2 category (summative) counts twice as much as one in a ×1 category (formative).
    const groups = [...p.categories.map(c => ({ c: c as Category | null, list: byCat.get(c.id) ?? [] })), { c: null, list: byCat.get(null) ?? [] }].filter(g => g.c || g.list.length);
    for (const g of groups) catResults.push({ ...catSummary(g.c, g.list), average: averageOf(g.list.map(x => x.v), 'mean') });
    const all = groups.flatMap(g => g.list).filter(x => !x.v.ec);
    const wsum = all.reduce((a, x) => a + x.v.w, 0);
    percent = averageOf(groups.flatMap(g => g.list).map(x => x.v), 'mean');
    if (percent != null && wsum > 0) {
      const parts: string[] = [], nums: string[] = [], dens: string[] = [];
      for (const [i, g] of groups.entries()) {
        const cr = catResults[i], reg = g.list.filter(x => !x.v.ec), w = reg.reduce((a, x) => a + x.v.w, 0);
        if (!reg.length) continue;
        cr.share = w / wsum; cr.contribution = r6(cr.share * (cr.average ?? 0));
        const m = g.c?.multiplier ?? 1;
        parts.push(`${g.c?.name ?? 'Other'}: ${reg.length} graded, averaging ${fmtPct(cr.average, 2)}, each counting ${fmt(m)}×`);
        nums.push(`${fmt(m)} × ${fmt(r6(reg.reduce((a, x) => a + (x.v.pct ?? 0) * (x.v.w / m), 0)))}`); dens.push(`${fmt(m)} × ${fmt(r6(w / m))}`);
      }
      explanation.push(...parts.map(x => x + '.'));
      explanation.push(`Every assessment's percentage is averaged, each counted by its multiplier: (${nums.join(' + ')}) ÷ (${dens.join(' + ')}) = ${fmtPct(percent, 2)}.`);
    } else explanation.push('Nothing has been graded yet.');
    if (byCat.get(null)?.length) notes.add('Assessments with no category count once (1×).');
  } else if (p.method === 'points' || p.method === 'unset') {
    provisional = p.method === 'unset';
    const all = [...byCat.values()].flat();
    for (const [cid, list] of byCat) catResults.push(catSummary(cid ? cats.get(cid)! : null, list));
    const avg = averageOf(all.map(x => x.v), p.categoryAverage);
    percent = avg;
    if (provisional) notes.add('No grading breakdown has been found for this class yet, so every point counts the same (a plain points total).');
    if (avg != null) {
      const e = r6(all.reduce((a, x) => a + x.v.earned, 0)), po = r6(all.reduce((a, x) => a + x.v.possible, 0));
      explanation.push(p.categoryAverage === 'points'
        ? `You've earned ${fmt(e)} of ${fmt(po)} possible points. ${fmt(e)} ÷ ${fmt(po)} = ${fmtPct(avg, 2)}.`
        : `Each assignment's percentage counts equally (times its weight). Their average is ${fmtPct(avg, 2)}.`);
      if (all.some(x => x.v.ec)) explanation.push('Extra credit points are added to what you earned without adding to the points possible.');
    } else explanation.push('Nothing has been graded yet.');
  } else if (p.method === 'skills') {
    // Department standards: the letter and percentage come from core/skills (passed in as manualPercent/manualLetter).
    percent = p.manualPercent ?? null;
  } else if (p.method === 'manual') {
    if (p.manualPercent != null) { percent = p.manualPercent; explanation.push(`You entered this grade yourself: ${fmtPct(percent, 2)}.`); }
    else if (p.manualLetter) {
      percent = letterMidpoint(p.manualLetter, p.scale);
      explanation.push(`You entered a letter grade (${p.manualLetter}). For averages it counts as ${fmtPct(percent, 2)}, the middle of its range.`);
    } else explanation.push('This class is set to a grade you enter yourself, and none is entered yet.');
  }

  let row = letterFor(percent, p.scale, p.roundTo);
  if ((p.method === 'skills' && p.manualLetter) || (p.method === 'manual' && p.manualLetter && p.manualPercent == null))   // a letter set by a rule or by you is the letter, even at a range edge
    row = sortedScale(p.scale).find(s => s.letter.toLowerCase() === p.manualLetter!.toLowerCase()) ?? row;
  if (p.roundTo != null && percent != null && Number(percent.toFixed(p.roundTo)) !== Number(percent.toFixed(6)))
    notes.add(`The percentage is rounded to ${p.roundTo === 0 ? 'a whole number' : p.roundTo + ' decimal places'} before the letter is chosen.`);

  const uncategorized = out.filter(i => i.reason?.startsWith('No category')).length;
  if (uncategorized) warnings.push(`${uncategorized} grade${uncategorized > 1 ? 's have' : ' has'} no category and ${uncategorized > 1 ? 'aren\'t' : 'isn\'t'} counted.`);

  let ifZero: Result['ifMissingCountsAsZero'] = null;
  if (missingUnknown.n > 0) {
    const alt = calculate({ ...p, missingPolicy: 'zero' }, items, opts);
    ifZero = { percent: alt.percent, letter: alt.letter, missing: missingUnknown.n };
    warnings.push(`${missingUnknown.n} missing assignment${missingUnknown.n > 1 ? 's aren\'t' : ' isn\'t'} counted until it's graded, the way Classroom does it. If ${missingUnknown.n > 1 ? 'they count' : 'it counts'} as zero, the grade would be ${fmtPct(alt.percent)}.`);
  }

  return {
    method: p.method, percent: percent == null ? null : r6(percent), letter: row?.letter ?? null, gpa: row?.gpa ?? null, provisional,
    categories: catResults, items: out, explanation, assumptions: [...notes], warnings, ifMissingCountsAsZero: ifZero,
    hasHypothetical: items.some(i => i.hypothetical),
  };
}

// ---------------------------------------------------------------------------
// What-if
// ---------------------------------------------------------------------------

/** Grade with extra hypothetical scores added. The real items are untouched. */
export function simulate(policy: Policy, items: Item[], hypothetical: Omit<Item, 'hypothetical'>[], opts?: Parameters<typeof calculate>[2]): Result {
  const replaced = new Set(hypothetical.map(h => h.id));
  return calculate(policy, [...items.filter(i => !replaced.has(i.id)), ...hypothetical.map(h => ({ ...h, hypothetical: true }))], opts);
}

export interface Needed {
  status: 'achievable' | 'impossible' | 'already';
  /** Points needed on the new assignment (null when impossible or already secured). */
  earned: number | null;
  percent: number | null;
  atZero: number | null;
  atFull: number | null;
}

/** What score on one more assignment brings the class to `target` percent? */
export function scoreNeeded(policy: Policy, items: Item[], target: number, next: { categoryId: string | null; possible: number; weight?: number; title?: string }): Needed {
  const at = (earned: number) => simulate(policy, items, [{
    id: '__next__', title: next.title ?? 'Next assignment', categoryId: next.categoryId, date: null, state: 'graded',
    earned, possible: next.possible, weight: next.weight ?? 1,
  }]).percent;
  const atZero = at(0), atFull = at(next.possible);
  if (atZero == null || atFull == null) return { status: 'impossible', earned: null, percent: null, atZero, atFull };
  if (atZero + EPS >= target) return { status: 'already', earned: null, percent: null, atZero, atFull };
  if (atFull + EPS < target) return { status: 'impossible', earned: null, percent: null, atZero, atFull };
  // The grade never goes down as the score goes up, so a binary search finds the smallest score that reaches the target.
  let lo = 0, hi = next.possible;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if ((at(mid) ?? 0) + EPS >= target) hi = mid; else lo = mid; }
  const earned = Math.ceil(hi * 100 - 1e-6) / 100;
  return { status: 'achievable', earned, percent: r6((earned / next.possible) * 100), atZero, atFull };
}

/**
 * Roughly what share (0-1) of the final grade one item is worth, once every listed item is graded.
 * Uses every item that will count (graded or not yet), so it doesn't jump around as grades come in.
 * Null when it can't be known: no policy, a manual grade, extra credit, or no point value.
 */
export function itemWorth(policy: Policy, items: Item[], id: string): number | null {
  const it = items.find(i => i.id === id);
  if (!it || it.extraCredit || it.state === 'exempt' || !it.possible || it.possible <= 0) return null;
  const counts = (i: Item) => !i.extraCredit && i.state !== 'exempt' && (i.possible ?? 0) > 0;
  const w = (i: Item) => (i.possible ?? 0) * (i.weight ?? 1);
  if (policy.method === 'points') {
    const total = items.filter(counts).reduce((a, i) => a + w(i), 0);
    return total > 0 ? r6(w(it) / total) : null;
  }
  if (policy.method === 'standards') {
    const mult = (i: Item) => Math.max(0, policy.categories.find(c => c.id === i.categoryId)?.multiplier ?? 1) * (i.weight ?? 1);
    const total = items.filter(counts).reduce((a, i) => a + mult(i), 0);
    return total > 0 ? r6(mult(it) / total) : null;
  }
  if (policy.method !== 'weighted') return null;
  const cat = policy.categories.find(c => c.id === it.categoryId);
  if (!cat || cat.isExtraCredit || !cat.weight) return null;
  const totalWeight = policy.categories.filter(c => !c.isExtraCredit).reduce((a, c) => a + (c.weight ?? 0), 0);
  if (totalWeight <= 0) return null;
  const inCat = items.filter(i => i.categoryId === cat.id && counts(i));
  const within = policy.categoryAverage === 'mean'
    ? (it.weight ?? 1) / inCat.reduce((a, i) => a + (i.weight ?? 1), 0)
    : w(it) / inCat.reduce((a, i) => a + w(i), 0);
  return r6((cat.weight / totalWeight) * within);
}

/** How far the remaining ungraded work (with known point values) can move the grade. */
export function range(policy: Policy, items: Item[], opts?: Parameters<typeof calculate>[2]): { low: number | null; high: number | null; remaining: number } {
  const open = items.filter(i => i.state === 'ungraded' && i.possible && !i.extraCredit);
  if (!open.length) { const c = calculate(policy, items, opts).percent; return { low: c, high: c, remaining: 0 }; }
  const set = (f: number) => simulate(policy, items, open.map(i => ({ ...i, state: 'graded' as const, earned: i.possible! * f })), opts).percent;
  return { low: set(0), high: set(1), remaining: open.length };
}

// ---------------------------------------------------------------------------
// Over time
// ---------------------------------------------------------------------------

export interface TimelinePoint {
  at: string;
  percent: number | null;
  letter: string | null;
  itemId: string;
  title: string;
  change: number | null;
  why: string;
}

/** The grade after each grade appeared, using only grades known at that moment. No smoothing, no invented points. */
export function timeline(policy: Policy, items: Item[], opts?: Parameters<typeof calculate>[2]): TimelinePoint[] {
  const when = (i: Item) => i.gradedAt ?? i.date;
  const graded = items.filter(i => (i.state === 'graded' || (i.state === 'missing' && policy.missingPolicy === 'zero')) && when(i) && !i.hypothetical)
    .sort((a, b) => when(a)!.localeCompare(when(b)!));
  const pts: TimelinePoint[] = [];
  let prev: Result | null = null;
  for (let k = 0; k < graded.length; k++) {
    const known = new Set(graded.slice(0, k + 1).map(i => i.id));
    const snapshot = items.filter(i => known.has(i.id) || (i.state !== 'graded' && i.state !== 'missing'));
    const res = calculate(policy, snapshot, opts);
    const it = graded[k];
    const change = prev?.percent != null && res.percent != null ? r6(res.percent - prev.percent) : null;
    pts.push({ at: when(it)!, percent: res.percent, letter: res.letter, itemId: it.id, title: it.title, change, why: explainChange(policy, prev, res, it) });
    prev = res;
  }
  return pts;
}

function explainChange(policy: Policy, before: Result | null, after: Result, it: Item): string {
  const ir = after.items.find(i => i.id === it.id);
  const mine = ir?.percent;
  if (!before || before.percent == null) return `First grade counted: ${it.title}${mine != null ? ` (${fmtPct(mine)})` : ''}.`;
  if (after.percent == null) return `${it.title} was added.`;
  const d = after.percent - before.percent;
  if (ir?.status === 'dropped') return `${it.title} was dropped as one of the lowest in its category, so it didn't change the grade much.`;
  if (Math.abs(d) < 0.05) return `${it.title}${mine != null ? ` (${fmtPct(mine)})` : ''} was close to your average, so the grade held steady.`;
  const dir = d > 0 ? 'rose' : 'dropped';
  if (policy.method === 'weighted' && it.categoryId) {
    const cb = before.categories.find(c => c.id === it.categoryId), name = cb?.name ?? 'its category';
    if (cb?.average == null) return `Your grade ${dir} ${fmt(Math.abs(d), 1)} points because ${it.title} was the first grade in ${name}${mine != null ? ` (${fmtPct(mine)})` : ''}, and ${name} now counts toward the grade.`;
    if (mine != null) return `Your grade ${dir} ${fmt(Math.abs(d), 1)} points because ${it.title} (${fmtPct(mine)}) was ${mine < cb.average ? 'below' : 'above'} your previous ${name} average (${fmtPct(cb.average)}).`;
  }
  if (mine != null) return `Your grade ${dir} ${fmt(Math.abs(d), 1)} points because ${it.title} (${fmtPct(mine)}) was ${d < 0 ? 'below' : 'above'} your previous average (${fmtPct(before.percent)}).`;
  return `Your grade ${dir} ${fmt(Math.abs(d), 1)} points after ${it.title}.`;
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

export const DEFAULT_SCALE: ScaleRow[] = [
  { letter: 'A', min: 93, gpa: 4.0 }, { letter: 'A-', min: 90, gpa: 3.67 },
  { letter: 'B+', min: 87, gpa: 3.33 }, { letter: 'B', min: 83, gpa: 3.0 }, { letter: 'B-', min: 80, gpa: 2.67 },
  { letter: 'C+', min: 77, gpa: 2.33 }, { letter: 'C', min: 73, gpa: 2.0 }, { letter: 'C-', min: 70, gpa: 1.67 },
  { letter: 'D+', min: 67, gpa: 1.33 }, { letter: 'D', min: 63, gpa: 1.0 }, { letter: 'D-', min: 60, gpa: 0.67 },
  { letter: 'F', min: 0, gpa: 0 },
];

export const TEN_POINT_SCALE: ScaleRow[] = [
  { letter: 'A', min: 90, gpa: 4 }, { letter: 'B', min: 80, gpa: 3 }, { letter: 'C', min: 70, gpa: 2 }, { letter: 'D', min: 60, gpa: 1 }, { letter: 'F', min: 0, gpa: 0 },
];

export interface Template { id: string; name: string; method: Method; categories: { name: string; weight: number | null; multiplier?: number; dropLowest?: number; terms: string[] }[] }

export const TEMPLATES: Template[] = [
  { id: 'tests-quizzes-hw', name: 'Tests, quizzes, homework', method: 'weighted', categories: [
    { name: 'Tests', weight: 50, terms: ['test', 'exam', 'assessment', 'midterm', 'final'] },
    { name: 'Quizzes', weight: 30, terms: ['quiz'] },
    { name: 'Homework', weight: 20, terms: ['homework', 'hw', 'worksheet', 'problem set', 'practice'] }] },
  { id: 'major-minor', name: 'Major and minor assessments', method: 'weighted', categories: [
    { name: 'Major assessments', weight: 60, terms: ['test', 'exam', 'project', 'essay', 'paper', 'lab report'] },
    { name: 'Minor assessments', weight: 40, terms: ['quiz', 'homework', 'reading', 'check', 'reflection'] }] },
  { id: 'points', name: 'Total points', method: 'points', categories: [] },
  { id: 'standards', name: 'Standards-based (summatives count double)', method: 'standards', categories: [
    { name: 'Summative', weight: null, multiplier: 2, terms: ['test', 'exam', 'assessment', 'summative', 'project', 'essay', 'lab report', 'presentation'] },
    { name: 'Formative', weight: null, multiplier: 1, terms: ['quiz', 'homework', 'hw', 'check', 'formative', 'practice', 'worksheet', 'reading', 'exit ticket'] }] },
];

// ---------------------------------------------------------------------------
// Which category a piece of work belongs to, from its title
// ---------------------------------------------------------------------------

type WorkKind = 'exam' | 'test' | 'quiz' | 'homework' | 'reading' | 'classwork' | 'lab' | 'project' | 'presentation' | 'essay' | 'memo' | 'discussion' | 'journal' | 'practice';

/** What a title says the work is. Word-bounded, so "test" never matches "testimony". */
const WORK_KINDS: [WorkKind, RegExp][] = [
  ['exam', /\b(final exams?|finals?|midterms?|mid terms?|exams?|cumulative)\b/],
  ['test', /\b(tests?|unit tests?|chapter tests?|summative|assessments?|in class essay|dbq test)\b/],
  ['quiz', /\b(quiz|quizzes|quizz|pop quiz|check ins?|checkpoints?|learning checks?|knowledge checks?)\b/],
  ['homework', /\b(homework|hw|hwk|problem sets?|psets?|p sets?|worksheets?|ws|exercises?|assignment \d+|textbook problems?)\b/],
  ['reading', /\b(read|reading|readings|chapters?|ch|pages?|pp|annotat\w*|textbook)\b/],
  ['classwork', /\b(classwork|class work|in class|do nows?|exit tickets?|exit slips?|warm ups?|warmups?|bell ringers?|notebooks?|notes|activit(y|ies)|stations?|group work)\b/],
  ['lab', /\b(labs?|lab reports?|experiments?|practicals?)\b/],
  ['project', /\b(projects?|portfolios?|posters?|models?|research|capstone|creative)\b/],
  ['presentation', /\b(presentations?|present|speech|speeches|orals?)\b/],
  ['essay', /\b(essays?|papers?|dbqs?|thesis|writing|draft|drafts|compositions?|op eds?|analys[ie]s|source papers?|leq|saq)\b/],
  // Short writing done along the way: practice next to a class's papers and essays, not one of them.
  ['memo', /\b(memos?|paragraphs?|outlines?)\b/],
  ['discussion', /\b(participation|discussions?|discussion posts?|seminars?|socratic|harkness|debates?|forums?|engagement)\b/],
  ['journal', /\b(journals?|responses?|reflections?|blogs?|logs?|reading responses?)\b/],
  ['practice', /\b(practice|review|study guides?|flashcards?|vocab(ulary)?|drills?|corrections?)\b/],
];

/** How well each kind of category takes each kind of work (1 = exactly what it holds). */
const FAMILIES: [RegExp, Partial<Record<WorkKind, number>>][] = [
  [/\b(summative|major|unit assessments?|summative assessments?)\b/, { exam: 1, test: 1, essay: .85, project: .85, presentation: .8, memo: .5, lab: .5, quiz: .3 }],
  [/\b(formative|minor|daily|practice|checks? for understanding)\b/, { quiz: .9, homework: .9, classwork: .9, practice: .9, memo: .85, reading: .8, journal: .8, discussion: .6, lab: .4 }],
  [/\b(tests? (and|&) quiz(zes)?|quiz(zes)? (and|&) tests?|assessments?)\b/, { exam: 1, test: 1, quiz: 1 }],
  [/\b(tests?|exams?)\b/, { exam: 1, test: 1, quiz: .45 }],
  [/\bquiz(zes)?\b/, { quiz: 1, test: .3 }],
  [/\b(home ?work|hw|assignments?|problem sets?)\b/, { homework: 1, reading: .85, practice: .8, memo: .6, journal: .5, classwork: .4 }],
  [/\b(class ?work|in class|daily work|activities|notebooks?)\b/, { classwork: 1, practice: .6, homework: .45, discussion: .4 }],
  [/\blabs?\b/, { lab: 1 }],
  [/\bprojects?\b/, { project: 1, presentation: .8 }],
  [/\bpresentations?\b/, { presentation: 1, project: .5 }],
  [/\b(writing|essays?|papers?|compositions?|source papers?)\b/, { essay: 1, memo: .75, journal: .6 }],
  [/\b(participation|engagement|discussions?|seminars?|citizenship|effort)\b/, { discussion: 1, classwork: .45 }],
  [/\breading\b/, { reading: 1, journal: .5 }],
  [/\b(journals?|responses?|reflections?)\b/, { journal: 1, memo: .7, reading: .4 }],
];

const plainText = (x: string) => ' ' + x.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
/** The phrases a category's name is made of: "Source Papers / Final Assessment" → "source paper", "final assessment". */
const singular = (w: string) => w === 'quizzes' ? 'quiz' : /ies$/.test(w) ? w.slice(0, -3) + 'y' : /(ss|x|ch|sh)es$/.test(w) ? w.slice(0, -2) : /[^s]s$/.test(w) && w.length > 3 ? w.slice(0, -1) : w;
const namePhrases = (name: string) => name.split(/[\/,&+;]| and /i).map(s => plainText(s).trim().split(' ').map(singular).join(' ')).filter(p => p.length >= 3 && !/^(level \d|category|other|misc)$/.test(p));
const hasPhrase = (t: string, p: string) => new RegExp(`\\b${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+').replace(/y$/, '(y|ies)')}(e?s|zes)?\\b`).test(t);

/**
 * Pick a category for new work. In order of how sure it is:
 *  1. the title names the category ("Formative: vocab practice", "Source Paper #2" into "Source Papers / Final Assessment");
 *  2. the category's own match words (from the course document);
 *  3. what kind of work the title says it is (quiz, homework, lab, essay…) and which category takes that kind
 *     ("Unit 3 Quiz" into Formative or Minor or Quizzes, whichever the class has);
 *  4. for a title that says nothing, its points (Classroom's max points): big ones into the major/summative category.
 * Extra-credit categories only take work that says so. Null when nothing points anywhere.
 */
export function guessCategory(title: string, categories: { id: string; matchTerms?: string[]; name: string; extraCredit?: boolean }[], hint: { maxPoints?: number | null; workType?: string | null; examples?: CategoryExample[] } = {}): string | null {
  if (!categories.length) return null;
  const sib = siblingCategory(title, hint.examples ?? [], new Set(categories.map(c => c.id)));
  const t = plainText(title);
  const kinds = new Set(WORK_KINDS.filter(([, re]) => re.test(t)).map(([k]) => k));
  const drop = (...ks: WorkKind[]) => ks.forEach(k => kinds.delete(k));
  if (/\b(review|study guides?|corrections?|practice (tests?|quiz(zes)?|exams?)|test prep|quiz prep)\b/.test(t)) { drop('test', 'exam', 'quiz'); kinds.add('practice'); }   // "Test review" is practice
  else if (/\bformative\b/.test(t)) { drop('test', 'exam'); kinds.add('practice'); }
  // "Reading quiz" is a quiz, "Lab test" a test: the assessment word wins over what it's about.
  else if (kinds.has('quiz') || kinds.has('test') || kinds.has('exam')) drop('reading', 'lab', 'practice', 'homework', 'classwork');
  if (kinds.has('exam')) kinds.delete('test');
  if (hint.workType === 'SHORT_ANSWER_QUESTION' || hint.workType === 'MULTIPLE_CHOICE_QUESTION') kinds.add('quiz');
  const bonus = /\b(extra credit|bonus|ec)\b/.test(t);
  let best: { id: string; s: number } | null = null;
  for (const c of categories) {
    const ec = c.extraCredit || /\b(extra credit|bonus)\b/i.test(c.name);
    if (ec && !bonus) continue;
    const n = plainText(c.name);
    // "Formative Assessments" is a formative category, not an assessments one.
    let fams = FAMILIES.filter(([re]) => re.test(n));
    if (fams.some(f => f === FAMILIES[0] || f === FAMILIES[1])) fams = fams.filter(f => f !== FAMILIES[2]);
    const formative = fams.includes(FAMILIES[1]);
    let fit = 0;
    for (const [, f] of fams) for (const k of kinds) fit = Math.max(fit, f[k] ?? 0);
    let s = fit;
    // Named outright, or by the document's words; when two categories are named ("Lab quiz"), the kind decides.
    if (namePhrases(c.name).some(p => hasPhrase(t, p))) s = Math.max(s, 3 + fit / 2);
    for (const m of c.matchTerms ?? []) { const k = plainText(m).trim(); if (k.length < 2 || !hasPhrase(t, k)) continue;
      // "Formative Assessments" used to be given "test" and "exam" as its words: those only count when no other category takes tests.
      s = Math.max(s, formative && /^(test|exam|assessment)$/.test(k) ? .4 : 2 + fit / 2); }
    if (!kinds.size && s === 0 && hint.maxPoints != null) {
      if (hint.maxPoints >= 50 && /\b(summative|major|tests?|exams?|assessments?)\b/.test(n)) s = .4;
      if (hint.maxPoints <= 15 && /\b(formative|minor|home ?work|class ?work|daily|practice)\b/.test(n)) s = .4;
    }
    if (bonus && ec) s = Math.max(s, 3);
    if (s > (best?.s ?? 0)) best = { id: c.id, s };
  }
  // The teacher's (or student's) own sorting of work like this one ("Memo #2" is in Formative, so "Memo #3" is too)
  // beats a guess from the kind of work, but not a title that names a category outright.
  if (sib && sib.s > (best?.s ?? 0)) return sib.id;
  return best && best.s >= .4 ? best.id : null;
}

/** Work already in a category because the teacher (Classroom) or the student put it there. */
export interface CategoryExample { title: string; categoryId: string }
/** Examples from a class's work: only categories someone chose, never Inklein's own guesses. */
export const categoryExamples = (work: { title: string; category_id: string | null; category_source?: string | null; course_id?: string | null }[], courseId?: string | null): CategoryExample[] =>
  work.filter(w => w.category_id && (w.category_source === 'classroom' || w.category_source === 'student') && (courseId === undefined || w.course_id === courseId))
    .map(w => ({ title: w.title, categoryId: w.category_id! }));

const STEM_SKIP = new Set(['due', 'the', 'a', 'an', 'of', 'for', 'to', 'and', 'on', 'in', 'at', 'by', 'with', 'my', 'your', 'no', 'number', 'part', 'pt', 'new', 'final', 'draft', 'rough', 'turn', 'submit', 'here', 'copy',
  'jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec', 'mon', 'tue', 'tues', 'wed', 'thu', 'thur', 'thurs', 'fri', 'sat', 'sun',
  'i', 'ii', 'iii', 'iv', 'v', 'vi', 'a', 'b', 'c']);
/** The words that say what a piece of work is, without its number, date or filler: "HW Due 10/28: Mini-Memo #2" → hw, mini, memo. */
const stemOf = (title: string) => new Set(plainText(title).trim().split(' ').filter(w => w && !/\d/.test(w) && !STEM_SKIP.has(w)).map(singular));
/**
 * The category of the closest work someone already sorted: the same words apart from numbers and dates ("Memo #2" and
 * "Memo #3") count fully, mostly the same words partly. Scored so an exact match outranks a guess from the kind of
 * work and the category's match words, and a looser one outranks the kind alone.
 */
function siblingCategory(title: string, examples: CategoryExample[], allowed: Set<string>): { id: string; s: number } | null {
  const me = stemOf(title);
  if (!me.size || !examples.length) return null;
  const votes = new Map<string, { s: number; n: number }>();
  for (const e of examples) {
    if (!allowed.has(e.categoryId)) continue;
    const them = stemOf(e.title);
    if (!them.size) continue;
    let both = 0; for (const w of me) if (them.has(w)) both++;
    const sim = both / (me.size + them.size - both);
    if (sim < .6) continue;
    const v = votes.get(e.categoryId) ?? { s: 0, n: 0 };
    votes.set(e.categoryId, { s: Math.max(v.s, sim), n: v.n + (sim === 1 ? 1 : 0) });
  }
  const top = [...votes].sort((a, b) => b[1].s - a[1].s || b[1].n - a[1].n)[0];
  if (!top) return null;
  // Work sorted two ways by its teacher (some memos in one category, some in another) says nothing for sure.
  const rivals = [...votes].filter(([id, v]) => id !== top[0] && v.s === top[1].s);
  if (rivals.length) return null;
  return { id: top[0], s: 2.5 * top[1].s };
}
