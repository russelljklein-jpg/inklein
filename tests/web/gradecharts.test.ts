import { describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>, none = () => undefined;
  g.location ??= { hash: '', href: 'http://localhost/', pathname: '/', search: '', hostname: 'localhost' };
  g.localStorage ??= { getItem: () => null, setItem: none, removeItem: none };
  g.addEventListener ??= none; g.matchMedia ??= () => ({ matches: false, addEventListener: none }); g.requestAnimationFrame ??= none;
  const el = () => ({ dataset: {}, style: { setProperty: none, removeProperty: none }, classList: { toggle: none, add: none, remove: none }, setAttribute: none, append: none, appendChild: none, remove: none });
  g.document ??= { addEventListener: none, documentElement: el(), head: el(), body: el(), createElement: el, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], visibilityState: 'visible' };
});
import { smooth } from '../../web/src/views/gradecharts';

describe('the grade curve', () => {
  it('goes through every grade and never swings past the ones it joins', () => {
    const p: [number, number][] = [[0, 50], [10, 80], [12, 20], [60, 20], [100, 45]];
    const seg = [...smooth(p).matchAll(/C([^C]+)/g)].map(m => m[1].trim().split(/[ ,]+/).map(Number));
    expect(seg.map(s => [s[4], s[5]])).toEqual(p.slice(1));
    // Control points inside each pair's range keep the whole curve inside it.
    seg.forEach((s, i) => { const lo = Math.min(p[i][1], p[i + 1][1]) - 1e-9, hi = Math.max(p[i][1], p[i + 1][1]) + 1e-9; for (const y of [s[1], s[3]]) { expect(y).toBeGreaterThanOrEqual(lo); expect(y).toBeLessThanOrEqual(hi); } });
  });
  it('draws nothing it does not have', () => { expect(smooth([])).toBe(''); expect(smooth([[1, 2]])).toBe('M1,2'); });
});
