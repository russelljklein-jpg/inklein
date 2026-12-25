// Every expected number here is worked out by hand in the comment beside it, not taken from the engine.
import { describe, expect, it } from 'vitest';
import { calculate, scoreNeeded, simulate, range, timeline, letterFor, letterMidpoint, guessCategory, DEFAULT_SCALE, type Item, type Policy } from '../../supabase/functions/_shared/core/grades';

const base: Omit<Policy, 'method' | 'categories'> = { categoryAverage: 'points', missingPolicy: 'exclude', scale: DEFAULT_SCALE, roundTo: null };
const weighted = (cats: [string, number, number?, boolean?][], over: Partial<Policy> = {}): Policy => ({
  ...base, method: 'weighted', ...over,
  categories: cats.map(([name, weight, drop = 0, ec = false]) => ({ id: name, name, weight, dropLowest: drop, isExtraCredit: ec })),
});
let n = 0;
const g = (cat: string | null, earned: number | null, possible: number | null, more: Partial<Item> = {}): Item =>
  ({ id: 'i' + ++n, title: more.title ?? `Item ${n}`, categoryId: cat, date: more.date ?? null, state: 'graded', earned, possible, ...more });

describe('weighted categories', () => {
  const p = weighted([['Tests', 40], ['Quizzes', 25], ['Homework', 20], ['Participation', 15]]);
  const items = [
    g('Tests', 46, 50), g('Tests', 92, 100),          // 138/150 = 92%
    g('Quizzes', 8, 10), g('Quizzes', 9, 10),          // 17/20 = 85%
    g('Homework', 10, 10), g('Homework', 9, 10),       // 19/20 = 95%
    g('Participation', 100, 100),                      // 100%
  ];
  const r = calculate(p, items);
  it('matches the hand calculation', () => {
    // .40*92 + .25*85 + .20*95 + .15*100 = 36.8 + 21.25 + 19 + 15 = 92.05
    expect(r.percent).toBeCloseTo(92.05, 6);
    expect(r.letter).toBe('A-');
    expect(r.categories.map(c => [c.name, c.average, c.contribution])).toEqual([
      ['Tests', 92, 36.8], ['Quizzes', 85, 21.25], ['Homework', 95, 19], ['Participation', 100, 15]]);
  });
  it('explains each category in words', () => {
    expect(r.explanation[0]).toBe('The Tests category has an average of 92%. It counts for 40% of the overall grade, so it contributes 36.8 percentage points.');
    expect(r.explanation.at(-1)).toBe('Adding the categories: 36.8 + 21.25 + 19 + 15 = 92.05%.');
  });
  it('scales up when a category has no grades yet, and says so', () => {
    // Only Tests (40) and Quizzes (25) have grades: (40*92 + 25*85)/65 = (3680+2125)/65 = 89.3077
    const r2 = calculate(p, items.slice(0, 4));
    expect(r2.percent).toBeCloseTo(5805 / 65, 6);
    expect(r2.assumptions.join(' ')).toMatch(/Homework \(20%\), Participation \(15%\) have no grades yet/);
  });
  it('warns when weights do not add to 100', () => {
    const r3 = calculate(weighted([['A', 50], ['B', 40]]), [g('A', 9, 10), g('B', 8, 10)]);
    // (50*90 + 40*80)/90 = (4500+3200)/90 = 85.5556
    expect(r3.percent).toBeCloseTo(7700 / 90, 6);
    expect(r3.warnings[0]).toMatch(/add up to 90%/);
  });
  it('mean averaging counts each assignment equally', () => {
    // Tests by mean: (46/50=92% + 50/100=50%)/2 = 71; by points: 96/150 = 64
    const two = [g('T', 46, 50), g('T', 50, 100)];
    expect(calculate(weighted([['T', 100]], { categoryAverage: 'mean' }), two).percent).toBeCloseTo(71, 6);
    expect(calculate(weighted([['T', 100]]), two).percent).toBeCloseTo(64, 6);
  });
  it('leaves uncategorized work out and says so', () => {
    const r4 = calculate(weighted([['T', 100]]), [g('T', 9, 10), g(null, 0, 10)]);
    expect(r4.percent).toBeCloseTo(90, 6);
    expect(r4.warnings.join(' ')).toMatch(/1 grade has no category/);
  });
});

describe('points', () => {
  const p: Policy = { ...base, method: 'points', categories: [] };
  it('is earned over possible', () => {
    // (18+45+7)/(20+50+10) = 70/80 = 87.5
    const r = calculate(p, [g(null, 18, 20), g(null, 45, 50), g(null, 7, 10)]);
    expect(r.percent).toBeCloseTo(87.5, 6);
    expect(r.letter).toBe('B+');
    expect(r.explanation[0]).toBe("You've earned 70 of 80 possible points. 70 ÷ 80 = 87.5%.");
  });
  it('assignment weights multiply points', () => {
    // 8/10 counted twice + 10/10: (16+10)/(20+10) = 26/30 = 86.667
    expect(calculate(p, [g(null, 8, 10, { weight: 2 }), g(null, 10, 10)]).percent).toBeCloseTo(260 / 3, 6);
  });
  it('extra credit adds to earned, not to possible', () => {
    // (45 + 5) / 50 = 100
    expect(calculate(p, [g(null, 45, 50), g(null, 5, 5, { extraCredit: true })]).percent).toBeCloseTo(100, 6);
    // a 0-point item with points earned is extra credit too: (45+3)/50 = 96
    expect(calculate(p, [g(null, 45, 50), g(null, 3, 0)]).percent).toBeCloseTo(96, 6);
  });
});

describe('missing, exempt, ungraded and zero are different', () => {
  const items = () => [g(null, 9, 10), g(null, null, 10, { state: 'missing' }), g(null, null, 10, { state: 'exempt' }), g(null, null, 10, { state: 'ungraded' })];
  it('exempt and ungraded never count', () => {
    const r = calculate({ ...base, method: 'points', categories: [], missingPolicy: 'exclude' }, items());
    expect(r.percent).toBeCloseTo(90, 6);
    expect(r.items.map(i => i.status)).toEqual(['counted', 'excluded', 'excluded', 'excluded']);
  });
  it('missing counts as zero only when the policy says so', () => {
    // (9+0)/20 = 45
    expect(calculate({ ...base, method: 'points', categories: [], missingPolicy: 'zero' }, items()).percent).toBeCloseTo(45, 6);
  });
  it('an unknown policy does not assume zero, but shows what zero would do', () => {
    const r = calculate({ ...base, method: 'points', categories: [], missingPolicy: 'unknown' }, items());
    expect(r.percent).toBeCloseTo(90, 6);
    expect(r.ifMissingCountsAsZero).toEqual({ percent: 45, letter: 'F', missing: 1 });
    expect(r.warnings.join(' ')).toMatch(/1 missing assignment isn't counted/);
  });
  it('a real zero counts', () => {
    // (9 + 0)/20 = 45
    expect(calculate({ ...base, method: 'points', categories: [] }, [g(null, 9, 10), g(null, 0, 10)]).percent).toBeCloseTo(45, 6);
  });
});

describe('dropped assignments', () => {
  it('drops the lowest percentage, not the lowest points', () => {
    // Quizzes: 4/5 (80%), 15/20 (75%), 9/10 (90%). Drop 1 → 75% one goes: (4+9)/(5+10) = 13/15 = 86.667
    const p = weighted([['Q', 100, 1]]);
    const r = calculate(p, [g('Q', 4, 5), g('Q', 15, 20), g('Q', 9, 10)]);
    expect(r.percent).toBeCloseTo(1300 / 15, 6);
    expect(r.items.map(i => i.status)).toEqual(['counted', 'dropped', 'counted']);
  });
  it("doesn't drop when that would leave nothing", () => {
    const r = calculate(weighted([['Q', 100, 1]]), [g('Q', 4, 5)]);
    expect(r.percent).toBeCloseTo(80, 6);
  });
  it('never drops extra credit', () => {
    const r = calculate(weighted([['Q', 100, 1]]), [g('Q', 1, 5, { extraCredit: true }), g('Q', 4, 5), g('Q', 5, 5)]);
    // drop 4/5; (1 + 5)/5 = 120
    expect(r.percent).toBeCloseTo(120, 6);
  });
});

describe('extra credit categories', () => {
  it('add on top of 100%', () => {
    // Work 100% weight at 90%; bonus category worth 5% at 60% → +3 → 93
    const p = weighted([['Work', 100], ['Bonus', 5, 0, true]]);
    const r = calculate(p, [g('Work', 9, 10), g('Bonus', 3, 5)]);
    expect(r.percent).toBeCloseTo(93, 6);
    expect(r.warnings).toEqual([]);
  });
});

describe('letters and scales', () => {
  it('picks letters at the boundaries exactly', () => {
    expect(letterFor(93, DEFAULT_SCALE)?.letter).toBe('A');
    expect(letterFor(92.999, DEFAULT_SCALE)?.letter).toBe('A-');
    expect(letterFor(89.5, DEFAULT_SCALE)?.letter).toBe('B+');
    expect(letterFor(89.5, DEFAULT_SCALE, 0)?.letter).toBe('A-');
  });
  it('letter-only grades count as the middle of their range', () => {
    expect(letterMidpoint('A-', DEFAULT_SCALE)).toBe(91.5);
    expect(letterMidpoint('A', DEFAULT_SCALE)).toBe(96.5);
    const r = calculate({ ...base, method: 'points', categories: [] }, [g(null, null, null, { letter: 'B' })]);
    expect(r.percent).toBe(85);   // (83 + 87)/2
    expect(r.assumptions.join(' ')).toMatch(/middle of their range/);
  });
  it('a manual letter is the letter', () => {
    const r = calculate({ ...base, method: 'manual', manualLetter: 'A-', categories: [] }, []);
    expect([r.letter, r.percent, r.gpa]).toEqual(['A-', 91.5, 3.67]);
    expect(DEFAULT_SCALE[1].letter).toBe('A-');   // the shared scale isn't modified
  });
  it('no policy gives a provisional points total, flagged', () => {
    const r = calculate({ ...base, method: 'unset', categories: [] }, [g(null, 9, 10)]);
    expect([r.percent, r.provisional]).toEqual([90, true]);
  });
});

describe('grading periods', () => {
  it('only counts work dated inside the period', () => {
    const items = [g(null, 10, 10, { date: '2026-10-01' }), g(null, 5, 10, { date: '2027-02-01' })];
    const r = calculate({ ...base, method: 'points', categories: [] }, items, { period: { start: '2026-09-01', end: '2027-01-24' } });
    expect(r.percent).toBe(100);
    expect(r.items[1].reason).toBe('Outside this grading period');
  });
});

describe('what-if never touches the real grades', () => {
  const p = weighted([['Tests', 60], ['HW', 40]]);
  const items = [g('Tests', 85, 100), g('HW', 18, 20)];  // .6*85 + .4*90 = 51 + 36 = 87
  it('simulates a score', () => {
    const before = JSON.stringify(items);
    // Tests become (85+90)/200 = 87.5 → .6*87.5 + 36 = 88.5
    const r = simulate(p, items, [{ id: 'x', title: 'Next test', categoryId: 'Tests', date: null, state: 'graded', earned: 90, possible: 100 }]);
    expect(r.percent).toBeCloseTo(88.5, 6);
    expect(r.hasHypothetical).toBe(true);
    expect(JSON.stringify(items)).toBe(before);
    expect(calculate(p, items).percent).toBeCloseTo(87, 6);
  });
  it('finds the score needed for a target', () => {
    // target 90: .6*(85+x)/200 + 36 = 90 → (85+x) = 180 → x = 95
    const need = scoreNeeded(p, items, 90, { categoryId: 'Tests', possible: 100 });
    expect(need.status).toBe('achievable');
    expect(need.earned).toBeCloseTo(95, 2);
    // target 95 needs x = 101.67 > 100
    expect(scoreNeeded(p, items, 95, { categoryId: 'Tests', possible: 100 }).status).toBe('impossible');
    // target 80: even a 0 gives .6*42.5 + 36 = 61.5 < 80, so achievable; target 60 is already secured
    expect(scoreNeeded(p, items, 60, { categoryId: 'Tests', possible: 100 }).status).toBe('already');
  });
  it('gives the range remaining work can move it', () => {
    // An open 100-point test: low .6*42.5+36 = 61.5, high .6*92.5+36 = 91.5
    const r = range(p, [...items, g('Tests', null, 100, { state: 'ungraded' })]);
    expect([r.low, r.high, r.remaining]).toEqual([61.5, 91.5, 1]);
  });
});

describe('timeline', () => {
  it('rebuilds the grade after each grade, with a reason', () => {
    const p = weighted([['Tests', 50], ['HW', 50]]);
    const items = [
      g('HW', 10, 10, { title: 'HW 1', date: '2026-09-05' }),
      g('Tests', 90, 100, { title: 'Test 1', date: '2026-09-12' }),
      g('Tests', 70, 100, { title: 'Test 2', date: '2026-10-01' }),
    ];
    const t = timeline(p, items);
    // HW only: 100. Then .5*90 + .5*100 = 95. Then Tests 160/200 = 80 → .5*80 + 50 = 90
    expect(t.map(x => x.percent)).toEqual([100, 95, 90]);
    expect(t[2].change).toBe(-5);
    expect(t[2].why).toBe('Your grade dropped 5 points because Test 2 (70%) was below your previous Tests average (90%).');
    expect(t[1].why).toMatch(/first grade in Tests/);
  });
});

describe('sorting new work into categories', () => {
  const cats = [{ id: 't', name: 'Tests', matchTerms: ['test', 'exam'] }, { id: 'q', name: 'Quizzes', matchTerms: ['quiz'] }, { id: 'h', name: 'Homework', matchTerms: ['hw', 'worksheet'] }];
  it('matches whole words', () => {
    expect(guessCategory('Unit 3 Test', cats)).toBe('t');
    expect(guessCategory('Quiz: cells', cats)).toBe('q');
    expect(guessCategory('Contest essay', cats)).toBe(null);
    expect(guessCategory('Worksheet 4', cats)).toBe('h');
  });
});

describe('standards-based: summatives count double', () => {
  const p: Policy = { ...base, method: 'standards', categoryAverage: 'mean', categories: [
    { id: 'S', name: 'Summative', weight: null, dropLowest: 0, isExtraCredit: false, multiplier: 2 },
    { id: 'F', name: 'Formative', weight: null, dropLowest: 0, isExtraCredit: false, multiplier: 1 }] };
  const items = [
    g('S', 80, 100), g('S', 18, 20),           // 80%, 90%
    g('F', 7, 10), g('F', 10, 10), g('F', 4, 5), // 70%, 100%, 80%
  ];
  const r = calculate(p, items);
  it('matches the hand calculation', () => {
    // (2*80 + 2*90 + 70 + 100 + 80) / (2+2+1+1+1) = (160+180+250)/7 = 590/7 = 84.2857...
    expect(r.percent).toBeCloseTo(590 / 7, 6);
    expect(r.letter).toBe('B');
    expect(r.categories[0]).toMatchObject({ name: 'Summative', average: 85 });   // (80+90)/2
    expect(r.categories[1].average).toBeCloseTo(250 / 3, 6);                   // (70+100+80)/3
  });
  it('shows the arithmetic', () => {
    expect(r.explanation.at(-1)).toBe("Every assessment's percentage is averaged, each counted by its multiplier: (2 × 170 + 1 × 250) ÷ (2 × 2 + 1 × 3) = 84.29%.");
  });
  it('an ungraded summative is worth twice a formative', async () => {
    const { itemWorth } = await import('../../supabase/functions/_shared/core/grades');
    const withNext = [...items, { ...g('S', null, 100), state: 'ungraded' as const, id: 'next' }];
    // 2 / (2*3 + 3) = 2/9
    expect(itemWorth(p, withNext, 'next')).toBeCloseTo(2 / 9, 9);
  });
  it('what score keeps a B (83%) on the next summative', () => {
    // (590 + 2x) / 9 >= 83  =>  x >= (747 - 590) / 2 = 78.5
    const n = scoreNeeded(p, items, 83, { categoryId: 'S', possible: 100 });
    expect(n.earned).toBe(78.5);
  });
});

describe('guessCategory with punctuated category names', () => {
  it('matches "Level 2: Formative Assessments" in a title', async () => {
    const { guessCategory } = await import('../../supabase/functions/_shared/core/grades');
    const cats = [{ id: 'e', name: 'Level 1: Engagement' }, { id: 'f', name: 'Level 2: Formative Assessments' }, { id: 's', name: 'Level 3: Source Papers / Final Assessment' }];
    expect(guessCategory('Memo #0 Due Level 2: Formative Assessments', cats)).toBe('f');
    expect(guessCategory('Source Paper #1 Level 3: Source Papers / Final Assessment', cats)).toBe('s');
    expect(guessCategory('Engagement Q1 Level 1: Engagement', cats)).toBe('e');
  });
});
