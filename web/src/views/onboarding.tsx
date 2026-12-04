/** First run: about you, connect Google (required: Inklein sets itself up from it), watch the import land, then a short tour. */
import { isDesktop } from '../lib/desktop';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { connectGoogle, syncNow, updateProfile } from '../data/actions';
import { assignments, backend, docs, grades, integrations, meetings, profile, reload, runs, toast } from '../data/store';
import { jobs, resultText, uploadSyllabus } from './jobs';
import { startTour } from './tour';
import { courseName, setupOf, visibleCourses, classroom } from '../lib/derive';
import { Mark, Wordmark } from '../ui/brand';
import { Icon } from '../ui/icons';
import { Callout } from '../ui/kit';
import { go, route, setQuery } from '../ui/router';

export function SignIn() {
  const [busy, setBusy] = useState(false);
  // A sign-in that came back from Google but didn't finish leaves its reason here.
  const [err, setErr] = useState(() => { try { const m = sessionStorage.getItem('inklein.signinError') ?? ''; sessionStorage.removeItem('inklein.signinError'); return m; } catch { return ''; } });
  return (
    <div class="center">
      <div class="signin">
        <div class="mark"><Mark /></div>
        <div class="stack" style={{ gap: 10 }}>
          <h1>Your assignments, grades and week in one place.</h1>
          <p class="muted">Inklein brings your Google Classroom work, grades and calendar together, works out each class's grade the way your teacher grades, and plans your week.</p>
        </div>
        <button class="gbtn" disabled={busy} onClick={async () => { setBusy(true); setErr(''); try { await backend.signInWithGoogle(); } catch (e) { setErr((e as Error).message); setBusy(false); } }}>
          <Icon name="google" />{busy ? (isDesktop ? 'Finish in your browser…' : 'Opening Google…') : 'Continue with Google'}
        </button>
        {busy && isDesktop && <p class="small muted">Google opened in your browser. Sign in there and Inklein opens again by itself. <button class="link" onClick={() => setBusy(false)}>Start over</button></p>}
        {err && <Callout tone="bad">{err}</Callout>}
        <p class="xs faint">Signing in shares only your name and email. Next, you connect Classroom, Calendar and Docs so Inklein can set everything up.</p>
        <a class="link small" href={import.meta.env.BASE_URL + 'demo/'}>Try the demo with sample data</a>
        <p class="xs faint"><a href={import.meta.env.BASE_URL + 'privacy.html'}>Privacy Policy</a>, <a href={import.meta.env.BASE_URL + 'terms.html'}>Terms of Service</a></p>
      </div>
    </div>
  );
}

export function Onboarding() {
  const q = route.value.query;
  const connected = classroom.value?.status === 'connected';
  const asked = Number(q.get('step') ?? (q.get('connected') ? 2 : 0));
  // Importing needs Classroom; without it the step is Connect, whatever the address says.
  const step = asked === 2 && !connected ? 1 : asked;
  const set = (n: number) => setQuery({ step: String(n), connected: null, error: null, service: null });
  const finish = async (tour: boolean) => {
    await updateProfile({ onboarding: { ...(profile.value?.onboarding ?? {}), done: true } });
    backend.track('onboarding.done', { tour });
    go('/');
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
      </div>
    </div>
  );
}
const NAMES: Record<string, string> = { classroom: 'Classroom', calendar: 'Calendar', drive: 'Docs and Sheets' };
const list = (xs: string[]) => xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

function About({ next }: { next: () => void }) {
  const p = profile.value!;
  const [name, setName] = useState(p.display_name ?? ''), [year, setYear] = useState(p.grad_year ? String(p.grad_year) : '');
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <>
      <div class="stack" style={{ gap: 6 }}><h1>Welcome to Inklein</h1><p class="muted">Your classes, work and grades in one place, set up and kept current for you. This takes about a minute.</p></div>
      <div class="card pad stack">
        <label class="field"><span>What should we call you?</span><input class="input" value={name} onInput={e => setName((e.target as HTMLInputElement).value)} /></label>
        <label class="field"><span>Graduation year (optional)</span><input class="input num" type="number" style={{ width: 140 }} value={year} onInput={e => setYear((e.target as HTMLInputElement).value)} /></label>
        <p class="small muted">Time zone: {tz}. Deadlines show in this time zone.</p>
      </div>
      <div class="row"><span class="grow" /><button class="btn primary" onClick={async () => { await updateProfile({ display_name: name.trim() || p.display_name, grad_year: Number(year) || null, timezone: tz }); next(); }}>Continue</button></div>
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
        <div><Icon name="drive" /><span><b>Docs and Sheets</b><small>Opens the syllabi, course expectations and gradebooks your teachers post, when they're Google Docs, Sheets or Slides. Read-only, and Inklein opens only what's in your classes.</small></span></div>
        <div><Icon name="calendar" /><span><b>Calendar</b><small>Reads your events so study time fits around them, and finds when each class meets. Writes only to a new “Inklein study plan” calendar.</small></span></div>
        <p class="xs faint">Course documents are read only to set up grading and due dates. Your grades and name are never sent anywhere. Disconnect any part in Settings.</p>
      </div>
      {blocked && <Callout tone="bad">Your school's Google admin hasn't approved Inklein yet. You, Google explains what to send IT. Until then you can add classes and work yourself.</Callout>}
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
  const [sending, setSending] = useState<string | null>(null);
  const pick = useRef<HTMLInputElement>(null), target = useRef('');
  const since = cls?.connected_at ? +new Date(cls.connected_at) - 15_000 : 0;
  const run = runs.value.find(r => r.service === 'classroom' && +new Date(r.started_at) >= since);
  const waited = Date.now() - t0.current;
  const importing = (!run && waited < 25_000) || run?.status === 'running';
  const failed = run?.status === 'error' ? (run.error || 'Classroom didn\'t answer.') : null;
  const drive = integrations.value.some(i => i.service === 'drive' && i.status === 'connected');
  const cal = integrations.value.some(i => i.service === 'calendar' && i.status === 'connected');
  const courses = visibleCourses.value, nCls = courses.length;
  const work = assignments.value.filter(a => !a.hidden).length;
  const graded = grades.value.filter(g => g.state === 'graded').length;
  const kinds = courses.map(c => setupOf(c.id).kind);
  const setUp = kinds.filter(k => k !== 'estimate' && k !== 'reading' && k !== 'upload').length;
  const reading = docs.value.filter(d => d.status === 'pending' || d.status === 'reading').length;
  const docsRead = docs.value.filter(d => d.status === 'read').length;
  const toUpload = kinds.filter(k => k === 'upload').length;
  const times = new Set(meetings.value.map(m => m.course_id)).size;
  // After the classes arrive, give documents and calendars a moment to turn up before calling them done.
  const doneAt = useRef(0);
  if (!importing && !doneAt.current) doneAt.current = Date.now();
  const settled = (ms: number) => !importing && Date.now() - doneAt.current > ms;
  const docsNow = drive && (importing ? false : reading > 0 || (!docs.value.length && !settled(backend.kind === 'mock' ? 2500 : 12_000)));
  const calNow = cal && !importing && !times && !settled(backend.kind === 'mock' ? 2500 : 15_000);
  const stages: Stage[] = [
    { key: 'cls', label: 'Classes', state: nCls ? (importing && !work ? 'now' : 'done') : importing ? 'now' : 'done', value: <Count n={nCls} /> },
    { key: 'work', label: 'Assignments', state: !nCls ? 'wait' : importing ? 'now' : 'done', value: <Count n={work} /> },
    { key: 'grades', label: 'Grades so far', state: !work ? (importing ? 'wait' : 'done') : importing ? 'now' : 'done', value: <Count n={graded} /> },
    { key: 'setup', label: 'How each class is graded', state: !nCls ? 'wait' : importing || reading ? 'now' : 'done', value: nCls ? <><Count n={setUp} /> of {nCls}</> : null },
    ...(drive ? [{ key: 'docs', label: 'Syllabi and course expectations', state: (importing ? 'wait' : docsNow ? 'now' : 'done') as StageState, value: docs.value.length ? <><Count n={docsRead} /> read{toUpload ? `, ${toUpload} to upload` : ''}</> : importing ? null : docsNow ? null : 'None found' }] : []),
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
      {courses.length > 0 && <div class="imp-classes">
        {courses.map((c, i) => { const su = setupOf(c.id); return (
          <div key={c.id} style={{ '--c': c.color, '--i': Math.min(i, 10) }}><span class="dot" /><b class="grow">{courseName(c)}</b>
            {sending === c.id ? <span class="imp-how reading"><i class="imp-spin" />Reading the syllabus</span>
              : su.kind === 'upload' ? <span class="imp-how upload">{su.url && <a class="link" href={su.url} target="_blank" rel="noopener">Open</a>}
                <button class="link" disabled={!!sending} onClick={() => { target.current = c.id; pick.current?.click(); }}>Upload syllabus</button></span>
              : <span class={'imp-how ' + su.kind}>{su.kind === 'reading' ? <><i class="imp-spin" />Reading the syllabus</> : su.kind === 'estimate' ? (importing ? '' : 'Total points') : su.label}</span>}</div>); })}
      </div>}
      {toUpload > 0 && !importing && <p class="small muted">{toUpload === 1 ? 'One syllabus is' : `${toUpload} syllabi are`} a PDF or Word file, which Inklein can't open straight from Drive. Open it, download it, then upload it here. You can also do this later in Grades.</p>}
      <input ref={pick} type="file" hidden accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
        onChange={async e => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; const id = target.current; if (!f || !id) return;
          setSending(id); let jid = 0; const r = await uploadSyllabus(id, f, x => { jid = x; }); setSending(null);
          if (r) toast(resultText(r, f.name)); else toast(jobs.value.find(j => j.id === jid)?.error ?? 'That file didn\'t upload. Try again.', { tone: 'error' }); }} />
      {!importing && !failed && !nCls && <Callout tone="warn">No classes turned up. Check that you connected your school Google account, or add classes yourself in Grades.</Callout>}
      <div class="row">{(failed || slow) && <button class="btn ghost" onClick={next}>Continue anyway</button>}<span class="grow" />
        <button class="btn primary big" disabled={!core} onClick={next}>{core ? 'Continue' : 'Bringing in your classes…'}</button></div>
      {core && !all && <p class="xs faint" style={{ textAlign: 'right' }}>Grading fills in by itself as documents are read.</p>}
    </>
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
  const nCls = visibleCourses.value.length, work = assignments.value.filter(a => a.status !== 'done' && !a.hidden).length;
  return (
    <>
      <div class="stack" style={{ gap: 6 }}><h1>You're set</h1><p class="muted">Inklein keeps checking Classroom, your syllabi and your calendar, so new work, grades and changed deadlines show up by themselves.</p></div>
      {nCls > 0 && <div class="onb-facts"><span><b>{nCls}</b> classes</span><span><b>{work}</b> things to do</span></div>}
      <div class="card pad stack onb-tabs" style={{ gap: 8 }}>
        <p class="small"><b>Today</b> Your list, by day. Check things off or drag them to another day.</p>
        <p class="small"><b>Grades</b> Every class's grade, worked out the way your teacher grades.</p>
        <p class="small"><b>Notes</b> The note button by search: quick notes and folders.</p>
      </div>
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
