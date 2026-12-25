/** Which quarter (or other grading period) work counts in: by its date, or the one the student picks. */
import { gradingPeriodsOf } from '../lib/derive';
import { leafFor, leaves, place, refKey } from '@core/periods';

/** A period's name in a letter or two, for a row with little room: "Semester 1" is S1, "Winter exam" is WE. */
export function shortPeriod(name: string): string {
  const k = refKey(name);
  if (/^[qst]\d$/.test(k)) return k.toUpperCase();
  return name.length <= 4 ? name : name.split(/\s+/).map(w => (/^\d+$/.test(w) ? w : w[0])).join('').slice(0, 4).toUpperCase();
}

export function PeriodSelect({ courseId, title, date, chosen, onPick, small }: { courseId: string; title: string; date: string | null; chosen: string | null | undefined; onPick: (key: string | null) => void; small?: boolean }) {
  const p = gradingPeriodsOf(courseId);
  if (!p) return null;
  const auto = p.options.find(o => o.key === place({ title, date }, null, p.tree, p.school).key)?.name;
  const value = (chosen && leafFor(leaves(p.tree), chosen)?.key) || '';
  const select = (
    <select class={small ? 'period-pick' : 'input period-pick'} aria-label={title ? `Grading period for ${title}` : 'Grading period'} value={value}
      onChange={e => onPick((e.target as HTMLSelectElement).value || null)}>
      <option value="">{small ? (auto ? `${auto} (by date)` : 'Pick a period') : auto ? `By date: ${auto}` : p.dated ? 'By date: none' : 'By date (no dates set yet)'}</option>
      {p.options.map(o => <option key={o.key} value={o.key}>{o.name}</option>)}
    </select>
  );
  if (!small) return select;
  // A small tag with the phone's own menu behind it: the row's room goes to the work's name.
  const shown = value ? p.options.find(o => o.key === value)!.name : auto;
  return <span class={'period-tag' + (value ? ' picked' : '')} title={shown ? `Counts in ${shown}${value ? ', picked by you' : ', by its date'}` : 'Pick a grading period'}>{shown ? shortPeriod(shown) : '–'}{select}</span>;
}
