/** First run: about you, connect Classroom, see what was found and what's missing, optionally connect Calendar. Every step can be skipped. */
import { useEffect, useState } from 'preact/hooks';
import { connectGoogle, updateProfile } from '../data/actions';
import { assignments, backend, profile, reload, runs } from '../data/store';
import { courseGrades, courseName, missingInfo, visibleCourses, classroom, calendarConn } from '../lib/derive';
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
  const step = Number(route.value.query.get('step') ?? (route.value.query.get('connected') === 'classroom' ? 2 : 0));
  const set = (n: number) => setQuery({ step: String(n), connected: null, error: null });
  const finish = async () => { await updateProfile({ onboarding: { ...(profile.value?.onboarding ?? {}), done: true } }); backend.track('onboarding.done'); go('/'); };
  return (
    <div class="center">
      <div class="onb">
        <div class="mark"><Icon name="logo" /><span class="word">inklein</span></div>
        <div class="steps" aria-hidden="true">{[0, 1, 2, 3].map(i => <i key={i} class={i <= step ? 'on' : ''} />)}</div>
        {step === 0 && <About next={() => set(1)} />}
        {step === 1 && <Classroom next={() => set(2)} skip={() => set(3)} />}
        {step === 2 && <Found next={() => set(3)} />}
        {step === 3 && <CalendarStep finish={finish} />}
        {route.value.query.get('error') && <Callout tone="bad">{route.value.query.get('error') === 'admin_blocked' ? 'Your school\'s Google admin hasn\'t approved Inklein yet. You can keep going and add work yourself; Settings → Connections explains what to send IT.' : 'That connection didn\'t finish. You can try again or skip for now.'}</Callout>}
      </div>
    </div>
  );
}

function About({ next }: { next: () => void }) {
  const p = profile.value!;
  const [name, setName] = useState(p.display_name ?? ''), [year, setYear] = useState(p.grad_year ? String(p.grad_year) : '');
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <>
      <div class="stack" style={{ gap: 6 }}><h1>Welcome. First, a little about you.</h1><p class="muted">This takes about a minute. You can change anything later.</p></div>
      <div class="card pad stack">
        <label class="field"><span>What should we call you?</span><input class="input" value={name} onInput={e => setName((e.target as HTMLInputElement).value)} /></label>
        <label class="field"><span>Graduation year (optional)</span><input class="input num" type="number" style={{ width: 140 }} value={year} onInput={e => setYear((e.target as HTMLInputElement).value)} /></label>
        <p class="small muted">Time zone: {tz}. Deadlines are shown in this time zone.</p>
      </div>
      <div class="row"><span class="grow" /><button class="btn primary" onClick={async () => { await updateProfile({ display_name: name.trim() || p.display_name, grad_year: Number(year) || null, timezone: tz }); next(); }}>Continue</button></div>
    </>
  );
}

function Classroom({ next, skip }: { next: () => void; skip: () => void }) {
  const c = classroom.value;
  useEffect(() => { if (c?.status === 'connected') next(); }, [c?.status]);
  return (
    <>
      <div class="stack" style={{ gap: 6 }}><h1>Connect Google Classroom</h1><p class="muted">Imports your classes, work and grades, and checks for changes about once an hour.</p></div>
      <div class="card pad stack" style={{ gap: 8 }}>
        <p class="small"><b>It can:</b> read your classes, assignments, materials, and your own submissions and grades.</p>
        <p class="small"><b>It can't:</b> see classmates' work, post, turn anything in, or change anything in Classroom.</p>
      </div>
      <div class="row"><button class="btn ghost" onClick={skip}>Skip for now</button><span class="grow" /><button class="btn primary" onClick={() => connectGoogle('classroom', '/onboarding?step=2')}><Icon name="google" />Connect Classroom</button></div>
    </>
  );
}

function Found({ next }: { next: () => void }) {
  const [tries, setTries] = useState(0);
  const running = !runs.value.length || runs.value[0].status === 'running';
  useEffect(() => {
    if (!running || tries > 25) return;
    const t = setTimeout(async () => { await reload(); setTries(x => x + 1); }, 2500);
    return () => clearTimeout(t);
  }, [tries, running]);
  const list = visibleCourses.value;
  const total = assignments.value.length;
  const err = runs.value[0]?.status === 'error' ? runs.value[0].error : null;
  return (
    <>
      <div class="stack" style={{ gap: 6 }}><h1>{running && tries <= 25 ? 'Importing your classes…' : `Found ${list.length} class${list.length === 1 ? '' : 'es'} and ${total} assignment${total === 1 ? '' : 's'}`}</h1>
        <p class="muted">{running && tries <= 25 ? 'This usually takes under a minute.' : 'Here\'s what was found and what\'s missing. You can fill gaps later from each class.'}</p></div>
      {err && <Callout tone="bad">{err}</Callout>}
      <div class="found">
        {list.map(c => {
          const n = assignments.value.filter(a => a.course_id === c.id).length, miss = missingInfo(c.id), g = courseGrades.value.get(c.id);
          return <div key={c.id}><span class="dot" style={{ '--c': c.color }} /><span class="grow"><b>{courseName(c)}</b><br /><span class="xs muted">{n} assignment{n === 1 ? '' : 's'}{g?.hasGrades ? ', grades found' : ''}</span></span>
            {miss.length > 0 && <span class="badge warn">{miss.length} to set up</span>}</div>;
        })}
        {!list.length && !running && <p class="small muted">No classes found. Check you connected your school account, or add classes yourself.</p>}
      </div>
      {list.some(c => missingInfo(c.id).some(m => m.key === 'policy')) && <p class="small muted">Classes marked “to set up” show an estimate until you add how they're graded.</p>}
      <div class="row"><span class="grow" /><button class="btn primary" onClick={next}>Continue</button></div>
    </>
  );
}

function CalendarStep({ finish }: { finish: () => void }) {
  const c = calendarConn.value;
  return (
    <>
      <div class="stack" style={{ gap: 6 }}><h1>Add Google Calendar? (optional)</h1><p class="muted">So study times fit around practices and appointments.</p></div>
      {c?.status === 'connected' ? <Callout icon="check">Google Calendar is connected.</Callout> : (
        <div class="card pad stack" style={{ gap: 8 }}>
          <p class="small"><b>It reads</b> events from the calendars you pick.</p>
          <p class="small"><b>It writes</b> only to a new “Inklein study plan” calendar, never to your other calendars.</p>
        </div>
      )}
      <div class="row"><button class="btn ghost" onClick={finish}>{c?.status === 'connected' ? 'Go to dashboard' : 'Skip'}</button><span class="grow" />
        {c?.status !== 'connected' && <button class="btn primary" onClick={() => connectGoogle('calendar', '/onboarding?step=3')}><Icon name="google" />Connect Calendar</button>}
        {c?.status === 'connected' && <button class="btn primary" onClick={finish}>Finish</button>}</div>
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
