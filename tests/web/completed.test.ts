import { describe, expect, it } from 'vitest';
import { byDueDay, completed } from '../../web/src/lib/completed';
import type { Row } from '../../web/src/lib/work';

const row = (id: string, due: string | null, completed_at: string, status = 'done') =>
  ({ a: { id, status, completed_at }, due, dueMs: due ? Date.parse(due) : null, day: completed_at.slice(0, 10) }) as unknown as Row;

describe('Completed on Today', () => {
  it('lists the latest due date first, whenever it was finished, with no due date last', () => {
    const p = completed([row('old', '2026-10-01', '2026-12-28'), row('none', null, '2026-12-28'), row('new', '2026-12-17', '2026-11-01'), row('mid', '2026-11-20', '2026-11-20'), row('open', '2026-12-20', '2026-12-01', 'todo')]);
    expect(p.map(r => r.a.id)).toEqual(['new', 'mid', 'old', 'none']);
  });
  it('leaves nothing out', () => {
    expect(completed(Array.from({ length: 200 }, (_, i) => row('a' + i, '2026-11-01', '2026-11-01')))).toHaveLength(200);
  });
  it('puts work due the same day under one heading, latest day first', () => {
    const g = byDueDay(completed([row('a', '2026-12-15', '2026-12-15'), row('n', null, '2026-12-28'), row('b', '2026-12-17', '2026-12-01'), row('c', '2026-12-17', '2026-12-20')]));
    expect(g.map(x => [x.day, x.rows.map(r => r.a.id)])).toEqual([['2026-12-17', ['c', 'b']], ['2026-12-15', ['a']], [null, ['n']]]);
  });
});
