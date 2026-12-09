import { describe, expect, it } from 'vitest';
import { EVAL_TODAY, FIXTURES } from '../../supabase/functions/_shared/eval/fixtures';
import { scoreGrading, scoreItems, total } from '../../supabase/functions/_shared/eval/score';
import { localGrading, normalizeWork as normalizeItems, schoolYearOf } from '@core/coursedocs';

describe('the accuracy check', () => {
  it('scores a perfect read as perfect, and counts misses and extras on their own', () => {
    const f = FIXTURES.find(x => x.id === 'bio-weights-list')!;
    const p = { method: 'weighted' as const, categories: f.expected.categories.map(([name, weight]) => ({ name, weight, multiplier: null, dropLowest: 0, extraCredit: false, terms: [] })), scale: null, missing: 'unknown' as const, periods: null, notes: [], confidence: 1, evidence: [] };
    const raw = { items: f.expected.items.map(i => ({ title: i.title, month: +i.due.slice(5, 7), day: +i.due.slice(8), kind: 'assignment', hour: i.time ? +i.time.slice(0, 2) : null, minute: i.time ? +i.time.slice(3) : null })) };
    const items = normalizeItems(raw, EVAL_TODAY, schoolYearOf(f.title, f.text));
    const s = { ...scoreGrading(p, f.expected), items: scoreItems(items, f.expected, EVAL_TODAY) };
    expect(total([s])).toMatchObject({ method: '100% (1/1)', categories: '100% (3/3)', titles: '100% (4/4)', dates: '100% (4/4)', times: '100% (4/4)', extraItems: 0 });
    const off = scoreItems([...items.slice(1).map(i => ({ ...i, time: null })), { title: 'Field trip', due: '2026-10-01', kind: 'assignment' as const, time: null, note: null, unit: null }], f.expected, EVAL_TODAY);
    expect(off).toEqual({ expected: 4, found: 3, dateRight: 3, timeRight: 2, extra: 1 });
  });

  it("Inklein's own reader (no AI) gets the grade breakdown right on most of the test set", () => {
    const scores = FIXTURES.map(f => ({ ...scoreGrading(localGrading(f.text), f.expected), items: scoreItems([], f.expected, EVAL_TODAY) }));
    const t = total(scores);
    // Recorded so a change that makes the local reader worse shows up here.
    expect(t.categories).toMatch(/^(\d+)%/);
    expect(Number(/^(\d+)%/.exec(t.categories)![1])).toBeGreaterThanOrEqual(70);
    console.log('local reader on the test set:', t.method, t.categories);
  });
});
