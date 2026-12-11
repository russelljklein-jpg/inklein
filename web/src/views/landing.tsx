/**
 * The public home page at inklein.app: what Inklein is, what it reads from Google and why, and the way in.
 * Google's verification asks for exactly this: a home page that isn't only a sign-in box, on Inklein's own
 * domain, linking the same Privacy Policy as the consent screen. index.html carries a plain-HTML copy of the
 * essentials for anything that reads the page without running scripts.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { backend } from '../data/store';
import { isDesktop } from '../lib/desktop';
import { Mark, Wordmark } from '../ui/brand';
import { Icon } from '../ui/icons';
import { Callout } from '../ui/kit';

const BASE = import.meta.env.BASE_URL;

const FEATURES: { title: string; body: string }[] = [
  { title: 'Every assignment, already there', body: 'Work comes in from Google Classroom and your class syllabi on its own. Official deadlines stay exactly as your teacher set them, apart from your own plan.' },
  { title: 'Grades you can check', body: 'Weighted categories, quarters and semesters, missing and excused work. Every grade shows the math behind it, and what-if tools never touch your real grades.' },
  { title: 'One calendar', body: 'Google Calendar events, deadlines and study sessions side by side. Inklein only ever writes to its own "Inklein study plan" calendar.' },
  { title: 'Course documents, read for you', body: 'Inklein finds each class\'s syllabus and course expectations, pulls out the grading policy and due dates, and lets you check them before they count.' },
  { title: 'A week you can plan', body: 'Drag work onto days, get study times that fit around your schedule, and spread out a heavy week in one tap.' },
  { title: 'Insights', body: 'See how each grade moved and why, where the workload piles up, and what to work on next.' },
];

const DATA: { name: string; what: string }[] = [
  { name: 'Google sign-in', what: 'Your name, email address and profile picture, to create your account.' },
  { name: 'Google Classroom (read-only)', what: 'Your classes, assignments, class materials and announcements, and your own submissions and grades. Used to build your assignment list and calculate your grades. Inklein never changes anything in Classroom.' },
  { name: 'Google Calendar', what: 'Reads the calendars you choose so study times don\'t overlap your events. Creates one calendar of its own, "Inklein study plan", and writes only to that one.' },
  { name: 'Google Docs, Sheets and Slides (read-only)', what: 'Opens only documents posted in your classes, such as a syllabus, course expectations or a gradebook sheet, or one you pick, to find grading policies and due dates.' },
];


// The 55-second film: wide on computers, tall on phones. Nothing downloads until someone presses play.
const FILM = {
  wide: { src: BASE + 'media/inklein-film-16x9.mp4', poster: BASE + 'media/inklein-film-16x9.jpg' },
  tall: { src: BASE + 'media/inklein-film-9x16.mp4', poster: BASE + 'media/inklein-film-9x16.jpg' },
};
const TALL = '(max-width: 700px) and (orientation: portrait)';

function Film() {
  const [tall, setTall] = useState(() => typeof matchMedia === 'function' && matchMedia(TALL).matches);
  const [playing, setPlaying] = useState(false);
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia(TALL), on = () => { if (!ref.current || ref.current.paused) setTall(mq.matches); };
    mq.addEventListener('change', on); return () => mq.removeEventListener('change', on);
  }, []);
  const f = tall ? FILM.tall : FILM.wide;
  const play = () => { const v = ref.current; if (!v) return; setPlaying(true); v.play().catch(() => setPlaying(false)); };
  return (
    <figure class={'lp-film-frame' + (tall ? ' tall' : '')}>
      <video key={f.src} ref={ref} src={f.src} poster={f.poster} preload="none" playsInline controls={playing}
        onPlay={() => setPlaying(true)} onEnded={() => setPlaying(false)} aria-label="Inklein in 55 seconds" />
      {!playing && (
        <button class="lp-play" onClick={play} aria-label="Play the Inklein film, 55 seconds, with sound">
          <span class="lp-play-dot" aria-hidden="true"><svg viewBox="0 0 24 24" width="30" height="30"><path d="M7.5 4.5v15l13-7.5z" fill="currentColor" /></svg></span>
          <span class="lp-play-label">Watch the film <span>0:55</span></span>
        </button>
      )}
    </figure>
  );
}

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
          </div>
        </section>

        <section class="lp-film" id="film" aria-label="Inklein in 55 seconds">
          <Film />
        </section>

        <section class="lp-about" id="about" aria-labelledby="lp-about-h">
          <h2 id="lp-about-h">About Inklein</h2>
          <ul class="lp-list">
            {FEATURES.map(f => <li key={f.title}><b>{f.title}.</b> {f.body}</li>)}
          </ul>
          <h3 id="google-data">How Inklein uses your Google data</h3>
          <ul class="lp-list">
            {DATA.map(d => <li key={d.name}><b>{d.name}:</b> {d.what}</li>)}
            <li>Your data is shown only to you. It's never sold, never used for ads, and you can disconnect Google or delete your account at any time.</li>
          </ul>
          <p class="lp-limited">Inklein's use and transfer to any other app of information received from Google APIs will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements. See the <a href={BASE + 'privacy.html'}>Privacy Policy</a>.</p>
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
