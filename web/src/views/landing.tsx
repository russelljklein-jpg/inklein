/**
 * The public home page at inklein.app: what Inklein is, what it reads from Google and why, and the way in.
 * Kept visual and short: a picture of the app, four features in a few words, the film, three steps, and the data notice.
 * Google's verification asks for exactly this: a home page that isn't only a sign-in box, on Inklein's own
 * domain, linking the same Privacy Policy as the consent screen. index.html carries a plain-HTML copy of the
 * essentials for anything that reads the page without running scripts.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { backend } from '../data/store';
import { isDesktop } from '../lib/desktop';
import { Wordmark } from '../ui/brand';
import { Icon } from '../ui/icons';
import { Callout } from '../ui/kit';

const BASE = import.meta.env.BASE_URL;

// Four things Inklein does, each said in a few words with a picture. The detail lives in the app and the film.
const FEATURES: { icon: string; title: string; line: string }[] = [
  { icon: 'list', title: 'Every assignment', line: 'Pulled in from Classroom on its own.' },
  { icon: 'grades', title: 'Grades with the math', line: 'See exactly how each one adds up.' },
  { icon: 'calendar', title: 'One calendar', line: 'Deadlines, events and study time together.' },
  { icon: 'doc', title: 'Syllabus, read for you', line: 'Grading rules and due dates, found.' },
];

// Getting started, in three steps.
const STEPS: { icon: string; label: string }[] = [
  { icon: 'google', label: 'Sign in with Google' },
  { icon: 'drive', label: 'Choose your class files' },
  { icon: 'check', label: 'Your school year, sorted' },
];

// What Inklein reads from Google and why. Google's verification needs this on the home page, so it stays visible:
// a short line each, with the full wording one tap away.
const DATA: { icon: string; name: string; short: string; what: string }[] = [
  { icon: 'user', name: 'Google sign-in', short: 'Your name, email and photo.', what: 'Your name, email address and profile picture, to create your account.' },
  { icon: 'classroom', name: 'Classroom, read-only', short: 'Classes, assignments and your grades.', what: 'Your classes, assignments, class materials and announcements, and your own submissions and grades. Used to build your assignment list and calculate your grades. Inklein never changes anything in Classroom.' },
  { icon: 'calendar', name: 'Calendar', short: 'Reads the calendars you pick. Writes only to its own.', what: 'Reads the calendars you choose so study times don\'t overlap your events. Creates one calendar of its own, "Inklein study plan", and writes only to that one.' },
  { icon: 'drive', name: 'Drive, files you choose', short: 'Only the class files you pick.', what: 'Opens only the class files you pick in Google\'s file picker, such as a syllabus, course expectations or a gradebook sheet, to find grading policies and due dates. It can\'t see anything else in your Drive.' },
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

/** A small picture of the app: today's work, a grade and the week. Decoration only, so screen readers skip it. */
function Preview() {
  const work = [['#3b6fd8', 'Lab report', 'Bio'], ['#d8873b', 'Chapter 6 problems', 'Math'], ['#3ba87a', 'Essay outline', 'English'], ['#8a5bd0', 'Vocab quiz', 'Spanish']];
  const week = [[2, 1], [3], [1, 2], [2], [3, 1]];
  return (
    <div class="lp-preview" aria-hidden="true">
      <div class="lp-card lp-card-today">
        <span class="lp-card-h">Due today</span>
        {work.map(([c, t, k], i) => (
          <div class={'lp-row' + (i === 0 ? ' done' : '')} key={t}>
            <span class="lp-tick">{i === 0 && <Icon name="check" />}</span>
            <span class="lp-row-t">{t}</span>
            <span class="lp-chip" style={{ '--c': c }}>{k}</span>
          </div>
        ))}
      </div>
      <div class="lp-card lp-card-grade">
        <svg viewBox="0 0 36 36" class="lp-ring"><circle cx="18" cy="18" r="15.5" /><circle cx="18" cy="18" r="15.5" class="on" pathLength="100" stroke-dasharray="92 100" /></svg>
        <div><b>A−</b><span>92.4%</span></div>
      </div>
      <div class="lp-card lp-card-week">
        {['M', 'T', 'W', 'T', 'F'].map((d, i) => (
          <div class="lp-day" key={i}><span>{d}</span>{week[i].map((h, j) => <i key={j} style={{ flexGrow: h }} class={'b' + ((i + j) % 3)} />)}</div>
        ))}
      </div>
    </div>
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
            <h1>All of school. One place.</h1>
            <p class="lp-lede">Assignments, grades and your week, set up for you from Google Classroom.</p>
            {cta('hero')}
            {busy && isDesktop && <p class="small muted">Finish signing in in your browser. <button class="link" onClick={() => setBusy(false)}>Start over</button></p>}
            {err && <Callout tone="bad">{err}</Callout>}
          </div>
          <Preview />
        </section>

        <Reveal as="section" class="lp-features" aria-label="What Inklein does">
          {FEATURES.map(f => (
            <div class="lp-feature" key={f.title}>
              <span class="lp-ico"><Icon name={f.icon} /></span>
              <b>{f.title}</b>
              <span>{f.line}</span>
            </div>
          ))}
        </Reveal>

        <section class="lp-film" id="film" aria-label="Inklein in 55 seconds">
          <Film />
        </section>

        <Reveal as="section" class="lp-steps" aria-labelledby="lp-steps-h">
          <h2 id="lp-steps-h">Ready in a minute</h2>
          <ol>
            {STEPS.map((st, i) => (
              <li key={st.label}><span class="lp-ico"><Icon name={st.icon} /></span><span class="lp-step-n">{i + 1}</span>{st.label}</li>
            ))}
          </ol>
          {cta('steps')}
        </Reveal>

        <section class="lp-about" id="about" aria-labelledby="lp-about-h">
          <h2 id="lp-about-h">Your Google data</h2>
          <div class="lp-data">
            {DATA.map(d => (
              <details class="lp-datum" key={d.name}>
                <summary><span class="lp-ico small"><Icon name={d.icon} /></span><span><b>{d.name}</b><span class="muted">{d.short}</span></span><Icon name="down" /></summary>
                <p>{d.what}</p>
              </details>
            ))}
          </div>
          <ul class="lp-promises">
            <li><Icon name="eyeoff" />Only you see it</li>
            <li><Icon name="lock" />Never sold or used for ads</li>
            <li><Icon name="trash" />Disconnect or delete any time</li>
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
