/** First run: about you, connect Google (required: Inklein sets itself up from it), watch the import land, then Today's tutorial (every page has its own). */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { connectGoogle, syncNow, updateCourse, updateProfile } from '../data/actions';
import { backend, courses, docs, grades, integrations, meetings, profile, reload, runs, toast } from '../data/store';
import { skippedPrefs, startTour } from './tour';
import { courseColor, courseName, gradYear, liveAssignments, setupOf, visibleCourses, classroom } from '../lib/derive';
import { Wordmark } from '../ui/brand';
import { Icon } from '../ui/icons';
import { zoneName } from '../lib/format';
import { Callout, Switch } from '../ui/kit';
import { go, route, setQuery } from '../ui/router';
import { GradYearField } from './gpa';
import { GUIDES, HELP } from './guides';
import { ListDayAsk } from './listday';
import { openReport } from './report';

export function Onboarding() {
  const q = route.value.query;
  const connected = classroom.value?.status === 'connected';
  const asked = Number(q.get('step') ?? (q.get('connected') ? 2 : 0));
  // Importing needs Classroom; without it the step is Connect, whatever the address says.
  const step = asked === 2 && !connected ? 1 : asked;
  const set = (n: number) => setQuery({ step: String(n), connected: null, error: null, service: null });
  const finish = async (tour: boolean) => {
    // Leave the setup address before the app draws, and save "skipped" in the same step: waiting for the server in
    // between showed "Page not found" and started the tour someone had just skipped.
    const saved = updateProfile({
      onboarding: { ...(profile.value?.onboarding ?? {}), done: true },
      // The year shown on this last step, guessed or picked: going on with it is the student's OK.
      ...(gradYear.value ? { grad_year: gradYear.value } : {}),
      ...(tour ? {} : { prefs: skippedPrefs() }),
    });
    go('/');
    await saved;
    backend.track('onboarding.done', { tour });
    if (tour) setTimeout(() => startTour('today'), 900);
  };
  const err = q.get('error'), missed = (q.get('service') ?? '').split(',').filter(Boolean);
  return (
    <div class="center">
      <div class="onb">
        <div class="mark"><Wordmark /></div>
        <div class="steps" role="progressbar" aria-valuemin={1} aria-valuemax={4} aria-valuenow={step + 1} aria-label={`Step ${step + 1} of 4`}>{[0, 1, 2, 3].map(i => <i key={i} class={i < step ? 'on' : i === step ? 'now' : ''} />)}</div>
        <div class="onb-step" key={step}>
          {step === 0 && <About next={() => set(1)} />}
          {step === 1 && <Connect err={err} missed={missed} next={() => set(2)} skip={() => set(3)} />}
          {step === 2 && <Import next={() => set(3)} partial={err === 'partial' ? missed : []} />}
          {step === 3 && <Ready finish={finish} />}
        </div>
        <p class="xs faint" style={{ textAlign: 'center' }}>Stuck? <a class="link" style={{ fontSize: 'inherit' }} href={GUIDES.start.path + (err === 'admin_blocked' ? '#blocked' : step === 2 ? '#pick' : '')} target="_blank" rel="noopener">Read the setup guide</a> or <button class="link" style={{ fontSize: 'inherit' }} onClick={() => openReport(err ? 'problem' : 'question')}>ask us</button></p>
      </div>
    </div>
  );
}
const NAMES: Record<string, string> = { classroom: 'Classroom', calendar: 'Calendar', drive: 'Docs and Sheets' };
const list = (xs: string[]) => xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

function About({ next }: { next: () => void }) {
  const p = profile.value!;
  const [name, setName] = useState(p.display_name ?? '');
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <>
      <div class="stack" style={{ gap: 6 }}><h1>Welcome to Inklein</h1><p class="muted">Your classes, work and grades in one place, set up and kept current for you. This takes about a minute.</p></div>
      <div class="card pad stack">
        <label class="field"><span>What should we call you?</span><input class="input" value={name} onInput={e => setName((e.target as HTMLInputElement).value)} /></label>
        <p class="small muted">Time zone: {zoneName(tz)}. Deadlines show in this time zone.</p>
      </div>
      <div class="row"><span class="grow" /><button class="btn primary" onClick={async () => { await updateProfile({ display_name: name.trim() || p.display_name, timezone: tz }); next(); }}>Continue</button></div>
    </>
  );
}

/** One Google screen for everything. Inklein sets itself up from it, so it isn't optional; a school that blocks it is the only way past. */
function Connect({ err, missed, next, skip }: { err: string | null; missed: string[]; next: () => void; skip: () => void }) {
  const c = classroom.value;
  useEffect(() => { if (c?.status === 'connected' && err !== 'partial') next(); }, [c?.status]);
  const blocked = err === 'admin_blocked';
  return (
    <>
      <div class="stack" style={{ gap: 6 }}><h1>Connect Google</h1><p class="muted">Inklein builds everything from your school Google account: classes, assignments, grades, syllabi and your calendar. There's nothing to type in.</p></div>
      <div class="card pad perms">
        <div><Icon name="classroom" /><span><b>Classroom</b><small>Reads your classes, assignments, materials and your own grades. Can't see classmates' work, post, or turn anything in.</small></span></div>
        <div><Icon name="drive" /><span><b>Class files in Drive</b><small>Reads the Docs, Sheets and Slides your teachers attach in Classroom, like syllabi, course expectations and gradebooks, and keeps checking for new ones. PDF and Word files only if you choose them. Read-only, and it never browses your Drive.</small></span></div>
        <div><Icon name="calendar" /><span><b>Calendar</b><small>Reads your events so study time fits around them, and finds when each class meets. Writes only to a new “Inklein study plan” calendar.</small></span></div>
        <p class="xs faint">Course documents are read only to set up grading and due dates. Your grades and name are never sent anywhere. Disconnect any part in Settings. Details are in the <a href={import.meta.env.BASE_URL + 'privacy.html'} target="_blank" rel="noopener">Privacy Policy</a>.</p>
      </div>
      {blocked && <Callout tone="bad">Your school's Google admin hasn't approved Inklein yet. Ask your school's IT to allow it. Until then you can add classes and work yourself.</Callout>}
      {err && !blocked && err !== 'partial' && <Callout tone="bad">Google didn't finish connecting. Try again.</Callout>}
      {err === 'partial' && <Callout tone="warn">{list(missed.map(m => NAMES[m] ?? m)) || 'Part of it'} wasn't allowed. Inklein needs every box checked to set up your classes.</Callout>}
      <div class="row">{blocked && <button class="btn ghost" onClick={skip}>Continue without Google</button>}<span class="grow" />
        <button class="btn primary big" onClick={() => connectGoogle('all', '/onboarding?step=2')}><Icon name="google" />{err ? 'Try again' : 'Connect Google'}</button></div>
      {!err && <p class="xs faint" style={{ textAlign: 'right' }}>Google asks about each part. Leave every box checked.</p>}
    </>
  );
}

type StageState = 'wait' | 'now' | 'done';
interface Stage { key: string; label: string; state: StageState; value?: ComponentChildren; note?: string }

/** The first import, live: each part lights up as it lands, with real counts. Classes appear as they're found. */
function Import({ next, partial }: { next: () => void; partial: string[] }) {
  const t0 = useRef(Date.now());
  const [tick, setTick] = useState(0);
  const [retrying, setRetrying] = useState(false);
  useEffect(() => {
    const t = setTimeout(async () => { await reload(); setTick(x => x + 1); }, backend.kind === 'mock' ? 600 : 2000);
    return () => clearTimeout(t);
  }, [tick]);
  const cls = classroom.value;
  const since = cls?.connected_at ? +new Date(cls.connected_at) - 15_000 : 0;
  const run = runs.value.find(r => r.service === 'classroom' && +new Date(r.started_at) >= since);
  const waited = Date.now() - t0.current;
  const importing = (!run && waited < 25_000) || run?.status === 'running';
  const failed = run?.status === 'error' ? (run.error || 'Classroom didn\'t answer.') : null;
  const drive = integrations.value.some(i => i.service === 'drive' && i.status === 'connected');
  const cal = integrations.value.some(i => i.service === 'calendar' && i.status === 'connected');
  // Every count is for the classes being shown; ones switched off in the list below stay in it, to switch back on.
  const shown = visibleCourses.value, nCls = shown.length, ids = new Set(shown.map(c => c.id));
  const found = courses.value.filter(c => !c.archived).length;
  const work = liveAssignments.value.length;
  const graded = grades.value.filter(g => g.state === 'graded' && ids.has(g.course_id)).length;
  const kinds = shown.map(c => setupOf(c.id).kind);
  const setUp = kinds.filter(k => k !== 'estimate' && k !== 'reading' && k !== 'copy').length;
  const files = docs.value.filter(d => ids.has(d.course_id));
  const reading = files.filter(d => d.status === 'new' || d.status === 'reading').length;
  const docsRead = files.filter(d => d.read_at).length;
  const docWork = files.reduce((a, d) => a + d.work_added, 0);
  const times = new Set(meetings.value.map(m => m.course_id).filter(id => ids.has(id))).size;
  // After the classes arrive, give documents and calendars a moment to turn up before calling them done.
  const doneAt = useRef(0);
  if (!importing && !doneAt.current) doneAt.current = Date.now();
  const settled = (ms: number) => !importing && Date.now() - doneAt.current > ms;
  const docsNow = drive && (importing ? false : reading > 0 || (!docs.value.length && !settled(backend.kind === 'mock' ? 2500 : 12_000)));
  const calNow = cal && !importing && !times && !settled(backend.kind === 'mock' ? 2500 : 15_000);
  const stages: Stage[] = [
    { key: 'cls', label: 'Classes', state: found ? (importing && !work ? 'now' : 'done') : importing ? 'now' : 'done', value: <Count n={nCls} /> },
    { key: 'work', label: 'Assignments', state: !found ? 'wait' : importing ? 'now' : 'done', value: <Count n={work} /> },
    { key: 'grades', label: 'Grades so far', state: !work ? (importing ? 'wait' : 'done') : importing ? 'now' : 'done', value: <Count n={graded} /> },
    { key: 'setup', label: 'How each class is graded', state: !found ? 'wait' : importing || reading ? 'now' : 'done', value: nCls ? <><Count n={setUp} /> of {nCls}</> : null },
    ...(drive ? [{ key: 'docs', label: 'Course documents', state: (importing ? 'wait' : docsNow ? 'now' : 'done') as StageState, value: files.length ? <><Count n={docsRead} /> read{docWork ? <>, <Count n={docWork} /> assignments</> : ''}</> : importing ? null : docsNow ? null : 'None found' }] : []),
    ...(cal ? [{ key: 'cal', label: 'Class times from your calendar', state: (importing ? 'wait' : calNow ? 'now' : 'done') as StageState, value: importing ? null : <Count n={times} /> }] : []),
  ];
  const core = !importing && !failed;
  const all = core && stages.every(s => s.state === 'done');
  const slow = importing && waited > 180_000;
  const frac = stages.reduce((n, s) => n + (s.state === 'done' ? 1 : s.state === 'now' ? .45 : 0), 0) / stages.length;
  return (
    <>
      <div class="stack" style={{ gap: 6 }}>
        <h1>{all ? 'Everything\'s in' : core ? 'Almost there' : 'Setting up Inklein'}</h1>
        <p class="muted">{all ? `${nCls} class${nCls === 1 ? '' : 'es'} and ${work} assignment${work === 1 ? '' : 's'}, ready to go.` : core ? 'Your classes are in. Inklein is reading course documents to finish the grading; this keeps going if you continue.' : 'Bringing in everything from your Google account. Keep this open, it usually takes under a minute.'}</p>
      </div>
      <div class="imp-bar" aria-hidden="true"><i style={{ transform: `scaleX(${Math.max(.04, frac)})` }} /></div>
      {partial.length > 0 && <Callout tone="warn">{list(partial.map(m => NAMES[m] ?? m))} wasn't allowed, so that part is skipped. <button class="link" onClick={() => connectGoogle('all', '/onboarding?step=2')}>Allow it</button></Callout>}
      {failed && <Callout tone="bad">{failed} <button class="link" disabled={retrying} onClick={async () => { setRetrying(true); await syncNow(); setRetrying(false); setTick(x => x + 1); }}>{retrying ? 'Trying…' : 'Try again'}</button></Callout>}
      <ol class="imp" aria-live="polite">
        {stages.map(s => <li key={s.key} class={s.state}><StageIcon state={s.state} /><span class="grow">{s.label}</span><span class="imp-v">{s.value}</span></li>)}
      </ol>
      {found > 0 && <ClassPick importing={importing} />}
      {!importing && !failed && !found && <Callout tone="warn">No classes turned up. Check that you connected your school Google account, or add classes yourself in Grades.</Callout>}
      <div class="row">{(failed || slow) && <button class="btn ghost" onClick={next}>Continue anyway</button>}<span class="grow" />
        <button class="btn primary big" disabled={!core} onClick={next}>{core ? 'Continue' : 'Bringing in your classes…'}</button></div>
      {core && !all && <p class="xs faint" style={{ textAlign: 'right' }}>Grading fills in by itself as documents are read.</p>}
    </>
  );
}

/** The classes found, each with a switch: turning one off here is the same as hiding it in Settings > Classes. */
function ClassPick({ importing }: { importing: boolean }) {
  // The import reloads every couple of seconds, and a reload already on its way still has the old answer. The student's
  // choice is held here until it's saved and loaded again, so a switch never flips back by itself.
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const seq = useRef<Record<string, number>>({});
  const show = async (id: string, on: boolean) => {
    const n = seq.current[id] = (seq.current[id] ?? 0) + 1;
    setPicked(p => ({ ...p, [id]: on }));
    await updateCourse(id, { hidden: !on });
    await reload();
    if (seq.current[id] === n) setPicked(({ [id]: _, ...rest }) => rest);
  };
  const list = courses.value.filter(c => !c.archived).sort((a, b) => courseName(a).localeCompare(courseName(b)));
  return (
    <div class="stack" style={{ gap: 8 }}>
      <div><h2 class="imp-h">Your classes</h2><p class="small muted">Turn off any you don't want. Inklein hides them and doesn't read their documents. Turn them back on any time in Settings.</p></div>
      <div class="imp-classes">
        {list.map((c, i) => { const su = setupOf(c.id), on = picked[c.id] ?? !c.hidden; return (
          <div key={c.id} class={on ? '' : 'off'} style={{ '--c': courseColor(c.id), '--i': Math.min(i, 10) }}>
            <span class="imp-c"><b>{courseName(c)}</b>
              <span class={'imp-how ' + (on ? su.kind : '')}>{!on ? 'Not shown' : su.kind === 'reading' ? <><i class="imp-spin" />Reading course documents</> : su.kind === 'estimate' ? (importing ? '' : 'Total points') : su.label}</span></span>
            <Switch label={`Show ${courseName(c)}`} on={on} onChange={v => show(c.id, v)} /></div>); })}
      </div>
    </div>
  );
}

function StageIcon({ state }: { state: StageState }) {
  return <span class={'st-ico ' + state} aria-label={state === 'done' ? 'Done' : state === 'now' ? 'Working' : 'Waiting'}>
    {state === 'done' ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg> : state === 'now' ? <i /> : null}</span>;
}

/** A number that counts up to its new value instead of jumping. */
function Count({ n }: { n: number }) {
  const [v, setV] = useState(n);
  const cur = useRef(n);
  useEffect(() => {
    if (n === cur.current) return;
    // No animation frames run in a hidden tab, so a count started there would sit on its old number.
    if (document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) { cur.current = n; setV(n); return; }
    const a = cur.current, start = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / 700), e = 1 - Math.pow(1 - k, 3), x = Math.round(a + (n - a) * e);
      cur.current = x; setV(x);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [n]);
  return <span class="count">{v}</span>;
}

function Ready({ finish }: { finish: (tour: boolean) => void }) {
  const nCls = visibleCourses.value.length, work = liveAssignments.value.filter(a => a.status !== 'done').length;
  return (
    <>
      <div class="stack" style={{ gap: 6 }}><h1>You're set</h1><p class="muted">Inklein keeps checking Classroom, your syllabi and your calendar, so new work, grades and changed deadlines show up by themselves.</p></div>
      {nCls > 0 && <div class="onb-facts"><span><b>{nCls}</b> classes</span><span><b>{work}</b> things to do</span></div>}
      <ListDayAsk />
      <div class="card pad"><GradYearField value={gradYear.value} onChange={y => updateProfile({ grad_year: y })} /></div>
      <div class="card pad stack onb-tabs" style={{ gap: 8 }}>
        <p class="small"><b>Today</b> Your list, by day. Check things off or drag them to another day.</p>
        <p class="small"><b>Grades</b> Every class's grade, worked out the way your teacher grades.</p>
        <p class="small"><b>Notes</b> The note button by search: quick notes and folders.</p>
      </div>
      <a class="card pad onb-guides" href={HELP} target="_blank" rel="noopener"><Icon name="help" /><span class="grow"><b>Not sure how something works?</b><small>There's a short guide for it, with pictures. They're under ? at the top of every page.</small></span><Icon name="chevron" /></a>
      <div class="row"><button class="btn ghost" onClick={() => finish(false)}>Skip the tour</button><span class="grow" /><button class="btn primary big" onClick={() => finish(true)}>Show me around</button></div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Terms: plain words, agreed once before using the app
// ---------------------------------------------------------------------------
export const TERMS_VERSION = 1;
export const needsTerms = () => (profile.value?.prefs?.agreed?.version ?? 0) < TERMS_VERSION;

export function TermsText() {
  return (
    <ul class="terms">
      <li><b>Grades here are estimates.</b> Inklein works them out from Google Classroom and what you type in. Your teacher's gradebook and your school's records are the official grades. If they differ, theirs is right.</li>
      <li><b>Check your deadlines.</b> Due dates come from Classroom and from you. If something is missing or wrong there, it's wrong here too. Your work and deadlines are your responsibility.</li>
      <li><b>Time, workload and suggestions are guesses</b> to help you plan, not advice you have to follow.</li>
      <li><b>No guarantees.</b> Inklein is a student-made tool, not from your school or Google, provided as it is. Its makers aren't responsible for grades, missed work, or decisions made using it.</li>
      <li><b>Your data is yours.</b> Only you can see it. Download or delete it any time in Settings.</li>
      <li><b>Follow your school's rules</b> about using outside apps with your school account.</li>
    </ul>
  );
}

export function Terms() {
  const [ok, setOk] = useState(false);
  const agree = () => updateProfile({ prefs: { ...(profile.value?.prefs ?? {}), agreed: { version: TERMS_VERSION, at: new Date().toISOString() } } });
  return (
    <div class="center">
      <div class="onb">
        <div class="mark"><Wordmark /></div>
        <h1>Before you start</h1>
        <TermsText />
        <label class="agree"><input type="checkbox" checked={ok} onChange={e => setOk((e.target as HTMLInputElement).checked)} /><span>I understand, and I agree to these terms.</span></label>
        <div class="row"><button class="btn primary" disabled={!ok} onClick={agree}>Continue</button><button class="btn ghost" onClick={() => backend.signOut()}>Sign out</button></div>
      </div>
    </div>
  );
}
