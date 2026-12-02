/** First run: about you, connect Classroom, see what was found and what's missing, optionally connect Calendar. Every step can be skipped. */
import { useEffect, useState } from 'preact/hooks';
import { connectGoogle, updateProfile } from '../data/actions';
import { assignments, backend, meetings, profile, reload, runs } from '../data/store';
import { startTour } from './tour';
import { courseGrades, courseName, missingInfo, visibleCourses, classroom } from '../lib/derive';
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
        <div class="mark"><Icon name="logo" /><span class="word">inklein</span></div>
        <div class="stack" style={{ gap: 10 }}>
          <h1>Your assignments, grades and week in one place.</h1>
          <p class="muted">Your Classroom work and grades, planned out.</p>
        </div>
        <button class="gbtn" disabled={busy} onClick={async () => { setBusy(true); setErr(''); try { await backend.signInWithGoogle(); } catch (e) { setErr((e as Error).message); setBusy(false); } }}>
          <Icon name="google" />{busy ? 'Opening Google…' : 'Continue with Google'}
        </button>
        {err && <Callout tone="bad">{err}</Callout>}
        <p class="xs faint">Signing in shares only your name and email. You connect Classroom, Calendar or Drive separately.</p>
        <a class="link small" href={import.meta.env.BASE_URL + 'demo/'}>Try the demo with sample data</a>
        <p class="xs faint"><a href={import.meta.env.BASE_URL + 'privacy.html'}>Privacy</a>, <a href={import.meta.env.BASE_URL + 'terms.html'}>Terms</a></p>
      </div>
    </div>
  );
}

export function Onboarding() {
  const q = route.value.query;
  const step = Number(q.get('step') ?? (q.get('connected') ? 2 : 0));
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
        <div class="mark"><Icon name="logo" /><span class="word">inklein</span></div>
        <div class="steps" role="progressbar" aria-valuemin={1} aria-valuemax={4} aria-valuenow={step + 1} aria-label={`Step ${step + 1} of 4`}>{[0, 1, 2, 3].map(i => <i key={i} class={i <= step ? 'on' : ''} />)}</div>
        {step === 0 && <About next={() => set(1)} />}
        {step === 1 && <Connect next={() => set(2)} skip={() => set(3)} />}
        {step === 2 && <Found next={() => set(3)} />}
        {step === 3 && <Ready finish={finish} />}
        {err && <Callout tone={err === 'partial' ? 'warn' : 'bad'}>{err === 'admin_blocked' ? 'Your school\'s Google admin hasn\'t approved Inklein yet. You can keep going and add work yourself; Settings, Connections explains what to send IT.'
          : err === 'partial' ? <>Some boxes were left unchecked, so {missed.map(m => NAMES[m] ?? m).join(' and ') || 'part of it'} isn't connected. <button class="link" onClick={() => connectGoogle('all', '/onboarding?step=2')}>Try again</button> and check every box, or carry on without it.</>
          : 'That connection didn\'t finish. You can try again or skip for now.'}</Callout>}
      </div>
    </div>
  );
}
const NAMES: Record<string, string> = { classroom: 'Classroom', calendar: 'Calendar', drive: 'Drive' };

function About({ next }: { next: () => void }) {
  const p = profile.value!;
  const [name, setName] = useState(p.display_name ?? ''), [year, setYear] = useState(p.grad_year ? String(p.grad_year) : '');
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <>
      <div class="stack" style={{ gap: 6 }}><h1>Welcome to Inklein</h1><p class="muted">Your classes, work and grades in one place, kept up to date for you. Setup takes about a minute.</p></div>
      <div class="card pad stack">
        <label class="field"><span>What should we call you?</span><input class="input" value={name} onInput={e => setName((e.target as HTMLInputElement).value)} /></label>
        <label class="field"><span>Graduation year (optional)</span><input class="input num" type="number" style={{ width: 140 }} value={year} onInput={e => setYear((e.target as HTMLInputElement).value)} /></label>
        <p class="small muted">Time zone: {tz}. Deadlines show in this time zone.</p>
      </div>
      <div class="row"><span class="grow" /><button class="btn primary" onClick={async () => { await updateProfile({ display_name: name.trim() || p.display_name, grad_year: Number(year) || null, timezone: tz }); next(); }}>Continue</button></div>
    </>
  );
}

/** One Google screen for everything, with what each part can and can't do spelled out first. */
function Connect({ next, skip }: { next: () => void; skip: () => void }) {
  const c = classroom.value;
  const [pick, setPick] = useState(false);
  useEffect(() => { if (c?.status === 'connected') next(); }, [c?.status]);
  return (
    <>
      <div class="stack" style={{ gap: 6 }}><h1>Connect your Google account</h1><p class="muted">One step brings in your classes, deadlines, calendar and syllabi. Everything is read-only except Inklein's own study calendar.</p></div>
      <div class="card pad perms">
        <div><Icon name="classroom" /><span><b>Classroom</b><small>Reads your classes, assignments, materials and your own grades. Can't see classmates' work, post, or turn anything in.</small></span></div>
        <div><Icon name="calendar" /><span><b>Calendar</b><small>Reads your events so study time fits around them, and finds when each class meets. Writes only to a new “Inklein study plan” calendar.</small></span></div>
        <div><Icon name="drive" /><span><b>Drive</b><small>Opens the syllabus and course expectations your teachers share, to set up grading and add due dates. Nothing else is read.</small></span></div>
        <p class="xs faint">Only the course document itself is sent to Google's Gemini to read it, never your grades or name. Disconnect any part in Settings.</p>
      </div>
      {pick && <div class="card pad stack" style={{ gap: 8 }}>
        <p class="small muted">Rather connect one at a time? Start with Classroom; add the others later in Settings, Connections.</p>
        <button class="btn" onClick={() => connectGoogle('classroom', '/onboarding?step=2')}><Icon name="classroom" />Connect Classroom only</button>
      </div>}
      <div class="row"><button class="btn ghost" onClick={skip}>Skip for now</button>{!pick && <button class="btn ghost" onClick={() => setPick(true)}>Choose what to connect</button>}<span class="grow" />
        <button class="btn primary" onClick={() => connectGoogle('all', '/onboarding?step=2')}><Icon name="google" />Connect Google</button></div>
    </>
  );
}

function Found({ next }: { next: () => void }) {
  const [tries, setTries] = useState(0);
  const running = !runs.value.length || runs.value[0].status === 'running';
  useEffect(() => {
    if ((!running && tries > 6) || tries > 30) return;
    const t = setTimeout(async () => { await reload(); setTries(x => x + 1); }, 2500);
    return () => clearTimeout(t);
  }, [tries, running]);
  const list = visibleCourses.value;
  const total = assignments.value.length;
  const fromDocs = assignments.value.filter(a => a.source === 'syllabus').length;
  const setUp = list.filter(c => !missingInfo(c.id).some(m => m.key === 'policy')).length;
  const times = new Set(meetings.value.map(m => m.course_id)).size;
  const err = runs.value[0]?.status === 'error' ? runs.value[0].error : null;
  const busy = running && tries <= 30;
  return (
    <>
      <div class="stack" style={{ gap: 6 }}><h1>{busy ? 'Bringing in your classes…' : `Found ${list.length} class${list.length === 1 ? '' : 'es'} and ${total} assignment${total === 1 ? '' : 's'}`}</h1>
        <p class="muted">{busy ? 'This usually takes under a minute. Syllabi keep being read in the background after this.' : 'Here\'s what Inklein set up. Anything marked can be finished from the class later.'}</p></div>
      {err && <Callout tone="bad">{err}</Callout>}
      {!busy && list.length > 0 && <div class="onb-facts">
        <span><b>{setUp}</b> of {list.length} with grading set up</span>
        <span><b>{fromDocs}</b> due dates from syllabi</span>
        <span><b>{times}</b> with class times</span>
      </div>}
      <div class="found">
        {list.map(c => {
          const n = assignments.value.filter(a => a.course_id === c.id).length, miss = missingInfo(c.id), g = courseGrades.value.get(c.id);
          return <div key={c.id}><span class="dot" style={{ '--c': c.color }} /><span class="grow"><b>{courseName(c)}</b><br /><span class="xs muted">{n} assignment{n === 1 ? '' : 's'}{g?.hasGrades ? ', grades found' : ''}</span></span>
            {miss.length > 0 && <span class="badge warn">{miss.length} to set up</span>}</div>;
        })}
        {!list.length && !busy && <p class="small muted">No classes found. Check you connected your school account, or add classes yourself.</p>}
      </div>
      <div class="row"><span class="grow" /><button class="btn primary" onClick={next}>{busy ? 'Continue in the background' : 'Continue'}</button></div>
    </>
  );
}

function Ready({ finish }: { finish: (tour: boolean) => void }) {
  return (
    <>
      <div class="stack" style={{ gap: 6 }}><h1>You're set</h1><p class="muted">Inklein keeps checking Classroom, your calendar and your syllabi, so new work and changed deadlines show up by themselves.</p></div>
      <div class="card pad stack" style={{ gap: 6 }}>
        <p class="small"><b>Today</b> is your list, sorted by day. Check things off, drag them to another day.</p>
        <p class="small"><b>Grades</b> shows each class's grade and how it's worked out.</p>
        <p class="small"><b>Notes</b> holds quick notes and your folders.</p>
      </div>
      <div class="row"><button class="btn ghost" onClick={() => finish(false)}>Start using Inklein</button><span class="grow" /><button class="btn primary" onClick={() => finish(true)}>Show me around</button></div>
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
        <div class="mark"><Icon name="logo" /><span class="word">inklein</span></div>
        <h1>Before you start</h1>
        <TermsText />
        <label class="agree"><input type="checkbox" checked={ok} onChange={e => setOk((e.target as HTMLInputElement).checked)} /><span>I understand, and I agree to these terms.</span></label>
        <div class="row"><button class="btn primary" disabled={!ok} onClick={agree}>Continue</button><button class="btn ghost" onClick={() => backend.signOut()}>Sign out</button></div>
      </div>
    </div>
  );
}
