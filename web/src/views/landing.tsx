/**
 * The public home page at inklein.app: what Inklein is, what it reads from Google and why, and the way in.
 * Google's verification asks for exactly this: a home page that isn't only a sign-in box, on Inklein's own
 * domain, linking the same Privacy Policy as the consent screen. index.html carries a plain-HTML copy of the
 * essentials for anything that reads the page without running scripts.
 */
import { useState } from 'preact/hooks';
import { backend } from '../data/store';
import { isDesktop } from '../lib/desktop';
import { Mark, Wordmark } from '../ui/brand';
import { Icon } from '../ui/icons';
import { Callout } from '../ui/kit';

const BASE = import.meta.env.BASE_URL;

const FEATURES: { icon: string; title: string; body: string }[] = [
  { icon: 'list', title: 'Every assignment, already there', body: 'Work comes in from Google Classroom and your class syllabi on its own. Official deadlines stay exactly as your teacher set them, apart from your own plan.' },
  { icon: 'grades', title: 'Grades you can check', body: 'Weighted categories, quarters and semesters, missing and excused work. Every grade shows the math behind it, and what-if tools never touch your real grades.' },
  { icon: 'calendar', title: 'One calendar', body: 'Google Calendar events, deadlines and study sessions side by side. Inklein only ever writes to its own "Inklein study plan" calendar.' },
  { icon: 'doc', title: 'Course documents, read for you', body: 'Inklein finds each class\'s syllabus and course expectations, pulls out the grading policy and due dates, and lets you check them before they count.' },
  { icon: 'spread', title: 'A week you can plan', body: 'Drag work onto days, get study times that fit around your schedule, and spread out a heavy week in one tap.' },
  { icon: 'insights', title: 'Insights', body: 'See how each grade moved and why, where the workload piles up, and what to work on next.' },
];

const DATA: { name: string; what: string }[] = [
  { name: 'Google sign-in', what: 'Your name, email address and profile picture, to create your account.' },
  { name: 'Google Classroom (read-only)', what: 'Your classes, assignments, class materials and announcements, and your own submissions and grades. Used to build your assignment list and calculate your grades. Inklein never changes anything in Classroom.' },
  { name: 'Google Calendar', what: 'Reads the calendars you choose so study times don\'t overlap your events. Creates one calendar of its own, "Inklein study plan", and writes only to that one.' },
  { name: 'Google Docs, Sheets and Slides (read-only)', what: 'Opens only documents posted in your classes, such as a syllabus, course expectations or a gradebook sheet, or one you pick, to find grading policies and due dates.' },
];

export function Landing() {
  const [busy, setBusy] = useState(false);
  // A sign-in that came back from Google but didn't finish leaves its reason here.
  const [err, setErr] = useState(() => { try { const m = sessionStorage.getItem('inklein.signinError') ?? ''; sessionStorage.removeItem('inklein.signinError'); return m; } catch { return ''; } });
  const signIn = async () => { setBusy(true); setErr(''); try { await backend.signInWithGoogle(); } catch (e) { setErr((e as Error).message); setBusy(false); } };
  const cta = (where: string) => (
    <div class="lp-cta" data-where={where}>
      <button class="gbtn lp-google" disabled={busy} onClick={signIn}>
        <Icon name="google" />{busy ? (isDesktop ? 'Finish in your browser…' : 'Opening Google…') : 'Continue with Google'}
      </button>
      <a class="btn lp-demo" href={BASE + 'demo/'}>Try the demo</a>
    </div>
  );
  return (
    <div class="lp">
      <header class="lp-top">
        <a class="lp-brand" href={BASE} aria-label="Inklein home"><Wordmark /></a>
        <nav class="lp-nav">
          <a href="#features" onClick={jump('features')}>Features</a>
          <a href="#google-data" onClick={jump('google-data')}>Your data</a>
          <a href={BASE + 'privacy.html'}>Privacy</a>
          <button class="btn lp-signin" disabled={busy} onClick={signIn}>Sign in</button>
        </nav>
      </header>

      <main>
        <section class="lp-hero">
          <div class="lp-hero-text">
            <span class="lp-mark"><Mark /></span>
            <h1>Your assignments, grades and week in one place.</h1>
            <p class="lp-lede">Inklein is a planner for students. It connects to Google Classroom, Google Calendar and your class documents, then sets itself up: every deadline, every grade worked out the way your teacher grades, and a week you can actually plan.</p>
            {cta('hero')}
            {busy && isDesktop && <p class="small muted">Google opened in your browser. Sign in there and Inklein opens again by itself. <button class="link" onClick={() => setBusy(false)}>Start over</button></p>}
            {err && <Callout tone="bad">{err}</Callout>}
            <p class="xs faint">Free for students. Read-only access to Classroom. Disconnect any time.</p>
          </div>
          <Preview />
        </section>

        <section class="lp-section" id="features" aria-labelledby="lp-features-h">
          <h2 id="lp-features-h" class="lp-h2">What Inklein does</h2>
          <div class="lp-grid">
            {FEATURES.map(f => <article key={f.title} class="lp-card"><span class="lp-ic"><Icon name={f.icon} /></span><h3>{f.title}</h3><p>{f.body}</p></article>)}
          </div>
        </section>

        <section class="lp-section lp-data" id="google-data" aria-labelledby="lp-data-h">
          <h2 id="lp-data-h" class="lp-h2">How Inklein uses your Google data</h2>
          <p class="lp-sub">You connect each Google service yourself, and you can disconnect it any time in Inklein's settings or at <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.</p>
          <dl class="lp-dl">
            {DATA.map(d => <div key={d.name}><dt>{d.name}</dt><dd>{d.what}</dd></div>)}
          </dl>
          <ul class="lp-promises">
            <li><Icon name="lock" />Your data is shown only to you. It is never sold, never used for ads and never shared for anyone else's use.</li>
            <li><Icon name="lock" />Google access is stored encrypted on Inklein's server and never reaches the browser.</li>
            <li><Icon name="trash" />Download everything or delete your account and all of its data from Settings, at any time.</li>
          </ul>
          <p class="lp-limited">Inklein's use and transfer to any other app of information received from Google APIs will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements. Details are in the <a href={BASE + 'privacy.html'}>Privacy Policy</a>.</p>
        </section>

        <section class="lp-section lp-end">
          <h2 class="lp-h2">Set up once. Then it just stays current.</h2>
          <p class="lp-sub">Sign in, connect Google, and Inklein builds your workspace in about a minute. After that it keeps itself in sync.</p>
          {cta('end')}
        </section>
      </main>

      <footer class="lp-foot">
        <span>© {new Date().getFullYear()} Inklein</span>
        <a href={BASE + 'privacy.html'}>Privacy Policy</a>
        <a href={BASE + 'terms.html'}>Terms of Service</a>
        <a href="mailto:support@inklein.app">support@inklein.app</a>
      </footer>
    </div>
  );
}

/** In-page links scroll without touching the hash, which the app uses for its own routes. */
const jump = (id: string) => (e: Event) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

/** A small, static picture of the app: a few rows and a grade, drawn with the same tokens as the real thing. */
function Preview() {
  const rows = [
    { c: '#9e1631', t: 'Lab report: enzyme rates', k: 'Biology', d: 'Thu 8:15 AM' },
    { c: '#2b4f9e', t: 'Problem set 9', k: 'Precalculus', d: 'Fri 11:59 PM' },
    { c: '#2f7d4f', t: 'Read Act III, scenes 1 to 3', k: 'English', d: 'Mon' },
  ];
  return (
    <div class="lp-preview" aria-hidden="true">
      <div class="lp-pv-card">
        <div class="lp-pv-head"><b>This week</b><span>3 due</span></div>
        {rows.map(r => <div class="lp-pv-row" key={r.t}><i style={{ background: r.c }} /><span class="lp-pv-t">{r.t}<small>{r.k}</small></span><span class="lp-pv-d">{r.d}</span></div>)}
      </div>
      <div class="lp-pv-card lp-pv-grade">
        <div class="lp-pv-head"><b>Spanish</b><span>Q2</span></div>
        <div class="lp-pv-num">93.4<small>%</small></div>
        <div class="lp-pv-bars"><span style={{ width: '60%' }}>Summative 60%</span><span style={{ width: '40%' }}>Formative 40%</span></div>
      </div>
    </div>
  );
}
