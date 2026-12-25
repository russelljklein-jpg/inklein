/** Graduation year and past years' GPA: the two things about high school that Classroom can't say for sure. */
import { useState } from 'preact/hooks';
import { updateProfile } from '../data/actions';
import { now, profile } from '../data/store';
import { gradYear, gradYearGuess } from '../lib/derive';
import { gradeIn, gradYears, pastYears, schoolYearEnd } from '../lib/gradyear';
import { Modal } from '../ui/kit';

export function GradYearField({ value, onChange }: { value: number | null; onChange: (y: number | null) => void }) {
  return (
    <label class="field"><span>Graduation year</span>
      <select class="input" value={value ?? ''} onChange={e => onChange(Number((e.target as HTMLSelectElement).value) || null)}>
        {!value && <option value="">Choose</option>}
        {gradYears(schoolYearEnd(now.value), value).map(y => <option key={y.year} value={y.year}>{y.label}</option>)}
      </select>
      {value != null && !profile.value?.grad_year && value === gradYearGuess.value && <span class="small muted">Guessed from your classes and school email. Change it if it's wrong.</span>}
    </label>
  );
}

export function PastGpa({ onClose }: { onClose: () => void }) {
  const [year, setYear] = useState(gradYear.value);
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries((profile.value?.prefs.gpaHistory ?? []).map(h => [h.label, String(h.gpa)])));
  const past = pastYears(year == null ? null : gradeIn(year, schoolYearEnd(now.value)));
  const bad = (v: string | undefined) => !!v?.trim() && !(Number(v) >= 0 && Number(v) <= 5);
  const save = async () => {
    const kept = (profile.value?.prefs.gpaHistory ?? []).filter(h => !past.includes(h.label));
    const typed = past.filter(y => vals[y]?.trim()).map(y => ({ label: y, gpa: Number(vals[y]) }));
    onClose();
    await updateProfile({ ...(year ? { grad_year: year } : {}), prefs: { ...(profile.value?.prefs ?? {}), gpaHistory: [...kept, ...typed] } });
  };
  return (
    <Modal title="Past years' GPA" onClose={onClose} foot={<><button class="btn ghost" onClick={onClose}>Cancel</button><button class="btn primary" disabled={past.some(y => bad(vals[y]))} onClick={save}>Save</button></>}>
      <div class="stack">
        <p class="small muted">Inklein only sees this year's classes. Add each earlier year's GPA from your report card or transcript to get your high school GPA. Leave out any you don't know.</p>
        <GradYearField value={year} onChange={setYear} />
        {past.length ? <div class="gpa-past">{past.map(y => (
          <label class="field" key={y}><span>{y}</span><input class="input num" inputMode="decimal" placeholder="0.00" aria-invalid={bad(vals[y])} value={vals[y] ?? ''} onInput={e => { const v = (e.target as HTMLInputElement).value; setVals(o => ({ ...o, [y]: v })); }} /></label>))}</div>
          : <p class="small muted">No earlier high school years to add.</p>}
        {past.some(y => bad(vals[y])) && <p class="small bad" role="alert">A GPA is a number from 0 to 5, like 3.6.</p>}
      </div>
    </Modal>
  );
}
