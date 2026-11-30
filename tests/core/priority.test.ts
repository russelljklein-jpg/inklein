import { describe, expect, it } from 'vitest';
import { load, priority, pctText } from '../../supabase/functions/_shared/core/priority';
import { itemWorth, DEFAULT_SCALE, type Item, type Policy } from '../../supabase/functions/_shared/core/grades';

const TZ = 'America/New_York';
const NOW = Date.parse('2026-12-01T15:00:00-05:00');   // Tuesday afternoon
const at = (s: string) => Date.parse(s);
const base = { overdue: false, missing: false, kind: 'assignment' as const, importance: null, worth: null, minutes: 30 };

describe('priority', () => {
  it('ranks missing above due today above due tomorrow above later', () => {
    const missing = priority({ ...base, dueMs: at('2026-11-27T23:59:00-05:00'), overdue: true, missing: true }, NOW, TZ);
    const today = priority({ ...base, dueMs: at('2026-12-01T23:59:00-05:00') }, NOW, TZ);
    const tmrw = priority({ ...base, dueMs: at('2026-12-02T08:00:00-05:00') }, NOW, TZ);
    const fri = priority({ ...base, dueMs: at('2026-12-04T23:59:00-05:00') }, NOW, TZ);
    expect([missing.score > today.score, today.score > tmrw.score, tmrw.score > fri.score]).toEqual([true, true, true]);
    expect(missing.tier).toBe('high');
    expect(fri.why[0]).toBe('due Friday');
  });
  it('counts grade weight and tests, and says why', () => {
    // Due Friday: 40 - 3*4 = 28. Test +12. 15% of grade: min(25, .15*250=37.5) = 25. Total 65 -> medium.
    const p = priority({ ...base, kind: 'test', worth: 0.15, dueMs: at('2026-12-04T09:00:00-05:00') }, NOW, TZ);
    expect(p.score).toBe(65);
    expect(p.label).toBe('Medium');
    expect(p.why).toEqual(['due Friday', '15% of your grade', 'a test']);
  });
  it('treats no due date as low', () => {
    expect(priority({ ...base, dueMs: null }, NOW, TZ)).toMatchObject({ tier: 'low', why: ['no due date'] });
  });
  it('formats shares', () => { expect([pctText(0.153), pctText(0.042)]).toEqual(['15%', '4.2%']); });
});

describe('load', () => {
  it('uses words a person would use; 7 means right at your limit', () => {
    expect(load(0, 180)).toMatchObject({ label: 'Free', level: 0 });
    expect(load(40, 180)).toMatchObject({ label: 'Light', score: 1.6 });       // 40/180*7 = 1.56
    expect(load(100, 180)).toMatchObject({ label: 'Moderate', score: 3.9 });   // 3.89
    expect(load(170, 180)).toMatchObject({ label: 'Busy', score: 6.6 });       // 6.61
    expect(load(180, 180)).toMatchObject({ label: 'Busy', score: 7 });
    expect(load(200, 180)).toMatchObject({ label: 'Heavy' });                  // over the limit
  });
  it('scales a week by the number of days', () => {
    expect(load(600, 180, 5).score).toBe(4.7);   // 600/900*7 = 4.67
  });
});

describe('itemWorth', () => {
  const it_ = (id: string, cat: string | null, possible: number | null, more: Partial<Item> = {}): Item =>
    ({ id, title: id, categoryId: cat, date: null, state: 'ungraded', earned: null, possible, ...more });
  const weighted: Policy = { method: 'weighted', categoryAverage: 'points', missingPolicy: 'exclude', scale: DEFAULT_SCALE, roundTo: null,
    categories: [{ id: 'T', name: 'Tests', weight: 60, dropLowest: 0, isExtraCredit: false }, { id: 'H', name: 'Homework', weight: 40, dropLowest: 0, isExtraCredit: false }] };
  const items = [it_('t1', 'T', 100), it_('t2', 'T', 50), it_('h1', 'H', 10), it_('h2', 'H', 10), it_('ec', 'H', 5, { extraCredit: true })];
  it('weighted, by points within the category', () => {
    expect(itemWorth(weighted, items, 't1')).toBeCloseTo(0.6 * 100 / 150, 9);   // 0.4
    expect(itemWorth(weighted, items, 'h1')).toBeCloseTo(0.4 * 10 / 20, 9);     // 0.2
    expect(itemWorth(weighted, items, 'ec')).toBeNull();
  });
  it('weighted, mean of percentages: every item counts the same', () => {
    expect(itemWorth({ ...weighted, categoryAverage: 'mean' }, items, 't2')).toBeCloseTo(0.3, 9);
  });
  it('total points', () => {
    // 100 + 50 + 10 + 10 = 170 (extra credit left out)
    expect(itemWorth({ ...weighted, method: 'points' }, items, 'h2')).toBeCloseTo(10 / 170, 9);
  });
  it('unknown when there is no policy', () => {
    expect(itemWorth({ ...weighted, method: 'unset' }, items, 't1')).toBeNull();
  });
});
