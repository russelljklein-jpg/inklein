/**
 * The public home page at inklein.app: what Inklein is, what it reads from Google and why, and the way in.
 * Kept visual and short: a maroon hero with the phone app, a phone that steps through four features, the film, three steps, a
 * closing sign-in band, and the data notice.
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
const MEDIA = BASE + 'media/home/';

// Four things Inklein does, each shown on a real phone screen from the demo (web/public/media/home).
const FEATURES: { title: string; line: string; img: string }[] = [
  { title: 'Every assignment, already there', line: 'Pulled in from Classroom on its own, with what each one is worth.', img: 'phone-today.webp' },
  { title: 'Your week, planned', line: 'Deadlines, events and study time in one calendar.', img: 'phone-calendar.webp' },
  { title: 'Grades with the math', line: 'Every class worked out the way your teacher grades.', img: 'phone-grades.webp' },
  { title: 'See what’s moving', line: 'How each grade changed, and what would help most.', img: 'phone-insights.webp' },
];

// The little updates that float around the phone in the hero. Decoration only.
const CHIPS: { tone: string; mark: string; title: string; sub: string }[] = [
  { tone: '#2f7d4f', mark: '✓', title: 'Lab report turned in', sub: 'Biology · 2 days early' },
  { tone: '#9e1631', mark: 'A−', title: 'Chemistry went up', sub: '91.5% after Friday’s quiz' },
  { tone: '#3b6fd8', mark: '4P', title: 'Study time added', sub: 'Between practice and dinner' },
  { tone: '#b8860b', mark: '!', title: 'Test Tuesday', sub: 'Found in your syllabus' },
];

// Getting started, in three steps.
const STEPS: { title: string; line: string }[] = [
  { title: 'Sign in with Google', line: 'Use your school account.' },
  { title: 'Pick your class files', line: 'One tap in Google’s file picker.' },
  { title: 'That’s it', line: 'Your classes, work and grades fill in.' },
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

/** The phone in the hero: the real Today screen with a few updates floating around it. Decoration only. */
function Phone() {
  return (
    <div class="lp-scene" aria-hidden="true">
      {CHIPS.map((c, i) => (
        <div class={'lp-chip c' + i} key={c.title}>
          <span class="lp-chip-mark" style={{ background: c.tone }}>{c.mark}</span>
          <span><b>{c.title}</b><span>{c.sub}</span></span>
        </div>
      ))}
      <div class="lp-phone"><img src={MEDIA + 'phone-today.webp'} width={390} height={844} alt="" /></div>
    </div>
  );
}

/**
 * The features as a scroll story: the phone stays put while the text scrolls past it, and its screen changes to match
 * the feature in the middle of the window. On phones each feature carries its own screen instead.
 */
function Story() {
  const [i, setI] = useState(0);
  const refs = useRef<(HTMLElement | null)[]>([]);
  useEffect(() => {
    if (typeof IntersectionObserver !== 'function') return;
    const io = new IntersectionObserver(es => {
      for (const e of es) if (e.isIntersecting) setI(Number((e.target as HTMLElement).dataset.n));
    }, { rootMargin: '-45% 0px -45% 0px' });
    refs.current.forEach(el => el && io.observe(el));
    return () => io.disconnect();
  }, []);
  return (
    <div class="lp-story">
      <div class="lp-story-text">
        {FEATURES.map((f, n) => (
          <article key={f.title} data-n={n} ref={el => { refs.current[n] = el; }} class={'lp-story-step' + (n === i ? ' on' : '')}>
            <span class="lp-story-n">{String(n + 1).padStart(2, '0')}</span>
            <h3>{f.title}</h3>
            <p>{f.line}</p>
            <div class="lp-story-inline" aria-hidden="true"><img src={MEDIA + f.img} width={390} height={844} loading="lazy" alt="" /></div>
          </article>
        ))}
      </div>
      <div class="lp-story-stage" aria-hidden="true">
        <div class="lp-story-phone">
          {FEATURES.map((f, n) => <img key={f.img} src={MEDIA + f.img} width={390} height={844} loading="lazy" alt="" class={n === i ? 'on' : n < i ? 'past' : ''} />)}
        </div>
        <div class="lp-story-dots">{FEATURES.map((f, n) => <i key={f.img} class={n === i ? 'on' : ''} />)}</div>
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
      <header class="lp-top on-hero">
        <a class="lp-brand" href={BASE} aria-label="Inklein home"><Wordmark /></a>
        <nav class="lp-nav">
          <a href={BASE + 'privacy.html'}>Privacy</a>
          <button class="btn lp-signin" disabled={busy} onClick={signIn}>Sign in</button>
        </nav>
      </header>

      <main>
        <section class="lp-hero">
          <div class="lp-hero-text">
            <p class="lp-kicker"><span><Icon name="classroom" />Classroom</span><span><Icon name="grades" />Grades</span><span><Icon name="calendar" />Calendar</span></p>
            <h1>All of school. One place.</h1>
            <p class="lp-lede">Your assignments, grades and week, pulled together for you automatically.</p>
            {cta('hero')}
            {busy && isDesktop && <p class="small">Finish signing in in your browser. <button class="link" onClick={() => setBusy(false)}>Start over</button></p>}
            {err && <Callout tone="bad">{err}</Callout>}
          </div>
          <Phone />
        </section>

        <Reveal as="section" class="lp-features" aria-labelledby="lp-features-h">
          <h2 id="lp-features-h" class="lp-h2">One app for the whole semester.</h2>
          <Story />
        </Reveal>

        <section class="lp-film" id="film" aria-labelledby="lp-film-h">
          <h2 id="lp-film-h" class="lp-h2">See it in 55 seconds.</h2>
          <Film />
        </section>

        <Reveal as="section" class="lp-steps" aria-labelledby="lp-steps-h">
          <h2 id="lp-steps-h" class="lp-h2">Set up in a minute.</h2>
          <ol>
            {STEPS.map((st, n) => (
              <li key={st.title}><span class="lp-step-n">{String(n + 1).padStart(2, '0')}</span><b>{st.title}</b><span>{st.line}</span></li>
            ))}
          </ol>
        </Reveal>

        <section class="lp-close" aria-label="Get started">
          <h2>Ready when you are.</h2>
          {cta('close')}
        </section>

        <section class="lp-about" id="about" aria-labelledby="lp-about-h">
          <div class="lp-about-head">
            <h2 id="lp-about-h">Your Google data</h2>
            <p>Inklein reads only what it needs, and only you see it.</p>
            <ul class="lp-promises">
              <li><Icon name="eyeoff" />Only you see it</li>
              <li><Icon name="lock" />Never sold or used for ads</li>
              <li><Icon name="trash" />Disconnect or delete any time</li>
            </ul>
          </div>
          <div class="lp-data">
            {DATA.map(d => (
              <details class="lp-datum" key={d.name}>
                <summary><Icon name={d.icon} /><span><b>{d.name}</b><span>{d.short}</span></span><Icon name="down" /></summary>
                <p>{d.what}</p>
              </details>
            ))}
          </div>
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
