/** Which quarter (or other grading period) work counts in: by its date, or the one the student picks. */
import { gradingPeriodsOf } from '../lib/derive';
import { place } from '@core/periods';

export function PeriodSelect({ courseId, title, date, chosen, onPick, small }: { courseId: string; title: string; date: string | null; chosen: string | null | undefined; onPick: (key: string | null) => void; small?: boolean }) {
  const p = gradingPeriodsOf(courseId);
  if (!p) return null;
  const auto = p.options.find(o => o.key === place({ title, date }, null, p.tree, p.school).key)?.name;
  const value = chosen && p.options.some(o => o.key === chosen) ? chosen : '';
  return (
    <select class={'input period-pick' + (small ? ' sm' : '')} aria-label={title ? `Grading period for ${title}` : 'Grading period'} value={value}
      onChange={e => onPick((e.target as HTMLSelectElement).value || null)}>
      <option value="">{small ? (auto ? `${auto} (by date)` : 'Pick a period') : auto ? `By date: ${auto}` : p.dated ? 'By date: none' : 'By date (no dates set yet)'}</option>
      {p.options.map(o => <option key={o.key} value={o.key}>{o.name}</option>)}
    </select>
  );
}
