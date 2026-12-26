import { describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>, none = () => undefined;
  g.location ??= { hash: '', href: 'http://localhost/', pathname: '/', search: '', hostname: 'localhost' };
  g.localStorage ??= { getItem: () => null, setItem: none, removeItem: none };
  g.addEventListener ??= none; g.matchMedia ??= () => ({ matches: false, addEventListener: none }); g.requestAnimationFrame ??= none;
  const el = () => ({ dataset: {}, style: { setProperty: none, removeProperty: none }, classList: { toggle: none, add: none, remove: none }, setAttribute: none, append: none, appendChild: none, remove: none });
  g.document ??= { addEventListener: none, documentElement: el(), head: el(), body: el(), createElement: el, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], visibilityState: 'visible' };
});
import { bigOnes, curveAt, letterBands, smooth } from '../../web/src/views/gradecharts';

describe('the grade curve', () => {
  it('goes through every grade and never swings past the ones it joins', () => {
    const p: [number, number][] = [[0, 50], [10, 80], [12, 20], [60, 20], [100, 45]];
    const seg = [...smooth(p).matchAll(/C([^C]+)/g)].map(m => m[1].trim().split(/[ ,]+/).map(Number));
    expect(seg.map(s => [s[4], s[5]])).toEqual(p.slice(1));
    // Control points inside each pair's range keep the whole curve inside it.
    seg.forEach((s, i) => { const lo = Math.min(p[i][1], p[i + 1][1]) - 1e-9, hi = Math.max(p[i][1], p[i + 1][1]) + 1e-9; for (const y of [s[1], s[3]]) { expect(y).toBeGreaterThanOrEqual(lo); expect(y).toBeLessThanOrEqual(hi); } });
  });
  it('reads the same place on the curve that it draws', () => {
    const p: [number, number][] = [[0, 50], [10, 80], [30, 20]];
    expect(p.map(([x]) => curveAt(p, x))).toEqual([50, 80, 20]);
    expect(curveAt(p, -5)).toBe(null); expect(curveAt(p, 99)).toBe(20);
    // Flat at the peak, so halfway down is close to the middle but on the high side: 80 and 20, slopes 0 and -3 over 20.
    expect(curveAt(p, 20)).toBeCloseTo(57.5, 6);
  });
  it('draws nothing it does not have', () => { expect(smooth([])).toBe(''); expect(smooth([[1, 2]])).toBe('M1,2'); });
});

describe('which assignments count for a lot', () => {
  const pick = (w: Record<string, number>) => [...bigOnes(new Map(Object.entries(w)))];
  it('keeps the tests and leaves out the homework', () => {
    const hw = Object.fromEntries(Array.from({ length: 30 }, (_, i) => ['hw' + i, 0.01]));
    expect(pick({ ...hw, quiz: 0.1, test1: 0.3, test2: 0.3 })).toEqual(['test1', 'test2', 'quiz']);
  });
  it('picks none when everything counts the same, or when nothing is known', () => { expect(pick({ a: 1, b: 1, c: 1 })).toEqual([]); expect(pick({})).toEqual([]); });
  it('ignores work that is bigger than usual but still small', () => { expect(pick(Object.fromEntries(Array.from({ length: 60 }, (_, i) => ['w' + i, i % 3 ? 10 : 20])))).toEqual([]); });
});

describe('the letter ranges behind a hill', () => {
  const scale = [['A', 93], ['A-', 90], ['B+', 87], ['B', 83], ['B-', 80], ['C', 70], ['F', 0]].map(([letter, min]) => ({ letter: letter as string, min: min as number }));
  const of = (lo: number, hi: number, tight: number) => letterBands(scale, lo, hi, tight).map(b => [b.letter, b.from, b.to]);
  it('covers the row with no gaps', () => { expect(of(85, 96, 1)).toEqual([['A', 93, 96], ['A-', 90, 93], ['B+', 87, 90], ['B', 85, 87]]); });
  it('uses whole letters when plus and minus would not fit', () => { expect(of(40, 101, 5)).toEqual([['A', 90, 101], ['B', 80, 90], ['C', 70, 80], ['F', 40, 70]]); });
  it('leaves the scale it was given alone', () => { of(40, 101, 5); expect(scale[0]).toEqual({ letter: 'A', min: 93 }); });
});
