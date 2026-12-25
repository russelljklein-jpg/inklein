/** Graduation year, past years' GPA and what each letter counts as: what Classroom can't say for sure. */
import { useState } from 'preact/hooks';
import { updatePrefs, updateProfile } from '../data/actions';
import { now, profile } from '../data/store';
import { gradYear, gradYearGuess } from '../lib/derive';
import { gradeIn, gradYears, pastYears, schoolYearEnd } from '../lib/gradyear';
import { DEFAULT_POINTS, LETTERS, pointsInUse, samePoints, TENTHS, THIRDS, type Points } from '../lib/gpapoints';
import { Modal, Seg } from '../ui/kit';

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

export function PastGpa({ onClose, onPoints }: { onClose: () => void; onPoints: () => void }) {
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
        <p class="small muted">This year's GPA counts an A- as {pointsInUse(profile.value?.prefs.gpaPoints)['A-']}. <button class="link" onClick={onPoints}>Change points</button></p>
      </div>
    </Modal>
  );
}

/** What each letter counts as: one of the two usual sets in a tap, or any number typed in. */
export function GpaPoints({ onClose }: { onClose: () => void }) {
  const text = (p: Points) => Object.fromEntries(LETTERS.map(l => [l, String(p[l])]));
  const [vals, setVals] = useState<Record<string, string>>(() => text(pointsInUse(profile.value?.prefs.gpaPoints)));
  const bad = LETTERS.filter(l => !vals[l].trim() || !(Number(vals[l]) >= 0 && Number(vals[l]) <= 5));
  const typed: Points = Object.fromEntries(LETTERS.map(l => [l, Number(vals[l])]));
  const save = async () => { onClose(); await updatePrefs({ gpaPoints: samePoints(typed, DEFAULT_POINTS) ? undefined : typed }); };
  return (
    <Modal title="GPA points" onClose={onClose} foot={<><button class="btn ghost" onClick={onClose}>Cancel</button><button class="btn primary" disabled={bad.length > 0} onClick={save}>Save</button></>}>
      <div class="stack">
        <p class="small muted">What each letter counts as in this year's GPA, for every class. Schools differ, so match yours.</p>
        <Seg label="Usual points" value={samePoints(typed, TENTHS) ? 'tenths' : samePoints(typed, THIRDS) ? 'thirds' : 'own'} options={[['thirds', 'A- is 3.67'], ['tenths', 'A- is 3.7'], ['own', 'My own']]}
          onChange={v => { if (v !== 'own') setVals(text(v === 'tenths' ? TENTHS : THIRDS)); }} />
        <div class="gpa-points">{LETTERS.map(l => (
          <label key={l}><b>{l}</b><input class="input num" inputMode="decimal" aria-label={`${l} points`} aria-invalid={bad.includes(l)} value={vals[l]} onInput={e => { const v = (e.target as HTMLInputElement).value; setVals(o => ({ ...o, [l]: v })); }} /></label>))}</div>
        {bad.length > 0 && <p class="small bad" role="alert">Points are a number from 0 to 5, like 3.67.</p>}
      </div>
    </Modal>
  );
}
