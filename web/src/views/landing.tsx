/**
 * The public home page at inklein.app: what Inklein is, what it reads from Google and why, and the way in.
 * Google's verification asks for exactly this: a home page that isn't only a sign-in box, on Inklein's own
 * domain, linking the same Privacy Policy as the consent screen. index.html carries a plain-HTML copy of the
 * essentials for anything that reads the page without running scripts.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { backend } from '../data/store';
import { isDesktop } from '../lib/desktop';
import { Mark, Wordmark } from '../ui/brand';
import { Icon } from '../ui/icons';
import { Callout } from '../ui/kit';

const BASE = import.meta.env.BASE_URL;

// The problem, stated plainly, then the specific way Inklein answers each one. Order matches: PROBLEMS[i] <-> SOLUTIONS[i].
const PROBLEMS: { title: string; body: string }[] = [
  { title: 'Your work is scattered', body: 'Classroom has some of it. A syllabus PDF has the rest. A teacher’s own site has whatever didn’t make it into either.' },
  { title: 'Grades are a black box', body: 'A percentage shows up with no explanation of the categories, weights or math that produced it.' },
  { title: 'Your calendar and your workload don’t talk', body: 'Deadlines pile up without any sense of what else is already on your schedule that week.' },
  { title: 'Nobody reads the syllabus twice', body: 'The grading policy and late-work rules get skimmed once in September and then forgotten.' },
];

const SOLUTIONS: { title: string; body: string }[] = [
  { title: 'Every assignment, already there', body: 'Work comes in from Google Classroom and your class syllabi on its own. Official deadlines stay exactly as your teacher set them, apart from your own plan.' },
  { title: 'Grades you can check', body: 'Weighted categories, quarters and semesters, missing and excused work. Every grade shows the math behind it, and what-if tools never touch your real grades.' },
  { title: 'One calendar', body: 'Google Calendar events, deadlines and study sessions side by side, plus study times that fit around what’s already on your schedule.' },
  { title: 'Course documents, read for you', body: 'Inklein finds each class’s syllabus and course expectations, pulls out the grading policy and due dates, and lets you check them before they count.' },
];

const MORE: { title: string; body: string }[] = [
  { title: 'A week you can plan', body: 'Drag work onto days, get study times that fit around your schedule, and spread out a heavy week in one tap.' },
  { title: 'Insights', body: 'See how each grade moved and why, where the workload piles up, and what to work on next.' },
];

const DATA: { name: string; what: string }[] = [
  { name: 'Google sign-in', what: 'Your name, email address and profile picture, to create your account.' },
  { name: 'Google Classroom (read-only)', what: 'Your classes, assignments, class materials and announcements, and your own submissions and grades. Used to build your assignment list and calculate your grades. Inklein never changes anything in Classroom.' },
  { name: 'Google Calendar', what: 'Reads the calendars you choose so study times don\'t overlap your events. Creates one calendar of its own, "Inklein study plan", and writes only to that one.' },
  { name: 'Google Drive, files you choose (read-only)', what: 'Opens only the class files you pick in Google\'s file picker, such as a syllabus, course expectations or a gradebook sheet, to find grading policies and due dates. It can\'t see anything else in your Drive.' },
];


// The 55-second film: wide on computers, tall on phones. Nothing downloads until someone presses play.
const FILM = {
  wide: { src: BASE + 'media/inklein-film-16x9.mp4', poster: BASE + 'media/inklein-film-16x9.jpg' },
  tall: { src: BASE + 'media/inklein-film-9x16.mp4', poster: BASE + 'media/inklein-film-9x16.jpg' },
};
const TALL = '(max-width: 700px) and (orientation: portrait)';

/** Fades a section in once it enters view. No-ops (stays visible) if IntersectionObserver is unavailable. */
function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver !== 'function') { setShown(true); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setShown(true); io.disconnect(); } }, { threshold: 0.15, rootMargin: '0px 0px -40px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return { ref, class: 'lp-reveal' + (shown ? ' in' : '') };
}

function Reveal({ as: As = 'div', children, ...rest }: { as?: any; children: ComponentChildren; [k: string]: any }) {
  const r = useReveal<HTMLElement>();
  return <As ref={r.ref} class={(rest.class ? rest.class + ' ' : '') + r.class} {...rest}>{children}</As>;
}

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
            <h1>School runs on five tabs. Inklein is the one that matters.</h1>
            <p class="lp-lede">Classroom has some of your work. A syllabus PDF has the rest. Your grade is a percentage with no math behind it. Inklein connects to Google Classroom, Calendar and your class documents, then quietly puts all three in one place, worked out the way your teachers actually grade.</p>
            {cta('hero')}
            {busy && isDesktop && <p class="small muted">Google opened in your browser. Sign in there and Inklein opens again by itself. <button class="link" onClick={() => setBusy(false)}>Start over</button></p>}
            {err && <Callout tone="bad">{err}</Callout>}
          </div>
        </section>

        <Reveal as="section" class="lp-problem" aria-labelledby="lp-problem-h">
          <h2 id="lp-problem-h">The part of school nobody designed</h2>
          <div class="lp-pair-grid">
            {PROBLEMS.map((p, i) => (
              <div class="lp-pair" key={p.title}>
                <p class="lp-pair-problem"><span class="lp-pair-tag">The problem</span>{p.title}. <span class="muted">{p.body}</span></p>
                <p class="lp-pair-solution"><span class="lp-pair-tag accent">How Inklein helps</span>{SOLUTIONS[i].title}. <span class="muted">{SOLUTIONS[i].body}</span></p>
              </div>
            ))}
          </div>
        </Reveal>

        <section class="lp-film" id="film" aria-label="Inklein in 55 seconds">
          <Film />
        </section>

        <Reveal as="section" class="lp-more" aria-labelledby="lp-more-h">
          <h2 id="lp-more-h">Built past the basics</h2>
          <ul class="lp-list lp-more-list">
            {MORE.map(f => <li key={f.title}><b>{f.title}.</b> {f.body}</li>)}
          </ul>
        </Reveal>

        <section class="lp-about" id="about" aria-labelledby="lp-about-h">
          <h2 id="lp-about-h">How Inklein uses your Google data</h2>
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
