import type { Row } from './work';

/** Everything finished: the latest due date first, then what was finished last. Work with no due date goes at the end. */
export const completed = (all: Row[]): Row[] => all.filter(r => r.a.status === 'done')
  .sort((x, y) => (y.due ?? '').localeCompare(x.due ?? '') || (y.dueMs ?? 0) - (x.dueMs ?? 0) || (y.a.completed_at ?? '').localeCompare(x.a.completed_at ?? ''));
