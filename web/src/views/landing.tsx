/**
 * The public home page at inklein.app: what Inklein is, what it reads from Google and why, and the way in.
 * Kept visual and short: a maroon hero with the phone app, four features shown one stop at a time, the film, three steps, a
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

// Four things Inklein does, told as a scroll story. Each has a real screen from the demo (web/public/media/home,
// screen-* scrolls inside the phone, tabs-* is the tab bar that stays put), a colour, a fact, and two updates that pop
// out around the phone. Decoration apart from the words.
type Feature = { key: string; icon: string; label: string; title: string; line: string; fact: string; tone: string; pops: [string, string][] };
const FEATURES: Feature[] = [
  { key: 'today', icon: 'list', label: 'Today', title: 'Every assignment. Already there.', line: 'Classroom work lands on its own, with what each piece is worth and how long it takes.', fact: '0 things to type in', tone: '#9e1631',
    pops: [['+3 new from Classroom', 'Just now'], ['Reading questions', 'Due tonight · 6.2% of grade']] },
  { key: 'calendar', icon: 'calendar', label: 'Calendar', title: 'Your whole week. One calendar.', line: 'Deadlines, practice and study time side by side, so nothing collides.', fact: '1 calendar instead of 4', tone: '#2f62c8',
    pops: [['Soccer practice', '4 PM · from Google Calendar'], ['Study time added', '6 to 7 PM, before the test']] },
  { key: 'grades', icon: 'grades', label: 'Grades', title: 'Every grade. With the math.', line: 'Worked out the way each teacher actually grades, weights and all.', fact: '3.57 GPA, always current', tone: '#2f7d4f',
    pops: [['Spanish II ▲ 2.2%', 'This week · now an A'], ['Chemistry A−', '91.5% · standards-based']] },
  { key: 'insights', icon: 'insights', label: 'Insights', title: 'Know what matters next.', line: 'See how each grade moved and the one thing that would help most.', fact: '1 missing, 11 points at stake', tone: '#7a4fc4',
    pops: [['US History: 1 missing', 'Worth 11.3 points'], ['Studio Art', 'Right at the A− cutoff']] },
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

/** A phone frame: a dark body with a lit edge, a screen with matching rounded corners, and the island. */
function Device({ children, class: cls }: { children: ComponentChildren; class?: string }) {
  return (
    <div class={'lp-device' + (cls ? ' ' + cls : '')}>
      <div class="lp-device-screen">{children}<i class="lp-device-island" /></div>
    </div>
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
      <Device class="lp-phone"><img src={MEDIA + 'phone-today.webp'} width={390} height={844} alt="" /></Device>
    </div>
  );
}

/**
 * Scroll stops for the features. The section is one screen tall per feature and pins its stage; while it is on screen the page
 * snaps (CSS scroll snapping, one stop per feature, never skipping one), so it always rests on a feature and never halfway
 * between two. Changing feature plays a short timed animation instead of following the scroll. Tapping a tab jumps to its stop.
 */
function useStops(count: number) {
  const [i, setI] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const html = document.documentElement;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const el = root.current; if (!el) return;
      const r = el.getBoundingClientRect(), vh = innerHeight;
      setI(Math.min(count - 1, Math.max(0, Math.round(-r.top / vh))));
      // Snap only while the section is on screen, so the rest of the page scrolls freely.
      html.classList.toggle('lp-snapping', r.top < vh * 0.6 && r.bottom > vh * 0.4);
    };
    const on = () => { if (!raf) raf = requestAnimationFrame(measure); };
    measure();
    addEventListener('scroll', on, { passive: true }); addEventListener('resize', on);
    return () => { removeEventListener('scroll', on); removeEventListener('resize', on); cancelAnimationFrame(raf); html.classList.remove('lp-snapping'); };
  }, [count]);
  const go = (n: number) => { const el = root.current; if (el) scrollTo({ top: el.getBoundingClientRect().top + scrollY + n * innerHeight, behavior: 'smooth' }); };
  return { i, root, go };
}

/** The stop markers the page snaps to, one per feature. */
const Marks = () => <>{FEATURES.map((g, n) => <i key={g.key} class="lp-stop" style={{ top: n * 100 + 'svh' } as any} />)}</>;

/** A feature's tabs: icon and name, the current one filled in its colour. */
function Tabs({ i, go }: { i: number; go: (n: number) => void }) {
  return (
    <div class="lp-tabs" role="tablist" aria-label="Features">
      {FEATURES.map((g, n) => (
        <button key={g.key} role="tab" aria-selected={n === i} class={n === i ? 'on' : ''} style={{ '--c': g.tone } as any} onClick={() => go(n)}>
          <Icon name={g.icon} /><span>{g.label}</span>
        </button>
      ))}
    </div>
  );
}

/** The words for one feature. key={i} restarts the entrance each time the feature changes. */
function Words({ f, n }: { f: Feature; n: number }) {
  return (
    <div class="lp-words" key={f.key} style={{ '--c': f.tone } as any} aria-live="polite">
      <span class="lp-count">{String(n + 1).padStart(2, '0')}<em> / 0{FEATURES.length}</em></span>
      <h3>{f.title.split(' ').flatMap((w, k) => [k ? ' ' : '', <span key={k} style={{ '--k': k } as any}>{w}</span>])}</h3>
      <p>{f.line}</p>
      <b class="lp-fact">{f.fact}</b>
    </div>
  );
}

/** One feature's phone screen: the real screen and its tab bar. */
const Screen = ({ g }: { g: Feature }) => (
  <>
    <img class="lp-scr" src={MEDIA + 'screen-' + g.key + '.webp'} width={390} height={1350} loading="lazy" alt="" />
    <img class="lp-scr-tabs" src={MEDIA + 'tabs-' + g.key + '.webp'} width={390} height={65} loading="lazy" alt="" />
  </>
);

const Pops = ({ g, on }: { g: Feature; on: boolean }) => <>{g.pops.map(([t, sub], k) => (
  <div key={g.key + k} class={'lp-pop p' + k + (on ? ' on' : '')} style={{ '--c': g.tone } as any}><i /><span><b>{t}</b><span>{sub}</span></span></div>
))}</>;

/** Option A, Spotlight: tabs and words on the left, one upright phone on the right. Each stop slides the next screen in. */
function Spotlight() {
  const { i, root, go } = useStops(FEATURES.length);
  const f = FEATURES[i];
  return (
    <div class="lp-stops lp-spot" ref={root} style={{ '--tone': f.tone, '--n': FEATURES.length } as any}>
      <Marks />
      <div class="lp-pin">
        <div class="lp-spot-text"><Tabs i={i} go={go} /><Words f={f} n={i} /></div>
        <div class="lp-spot-stage" aria-hidden="true">
          <div class="lp-glow" />
          <div class="lp-spot-rig" key={f.key}>
            <Device class="lp-spot-phone">
              {FEATURES.map((g, n) => <div key={g.key} class={'lp-sc' + (n === i ? ' on' : n < i ? ' past' : ' next')}><Screen g={g} /></div>)}
            </Device>
          </div>
          {FEATURES.map((g, n) => <Pops key={g.key} g={g} on={n === i} />)}
        </div>
      </div>
    </div>
  );
}

/** Option B, Chapters: each stop is a full colour panel in the feature's colour with a huge number; its phone rises in. */
function Chapters() {
  const { i, root, go } = useStops(FEATURES.length);
  const f = FEATURES[i];
  return (
    <div class="lp-stops lp-chap" ref={root} style={{ '--tone': f.tone, '--n': FEATURES.length } as any}>
      <Marks />
      <div class="lp-pin">
        <span class="lp-chap-num" key={'n' + i} aria-hidden="true">0{i + 1}</span>
        <div class="lp-chap-text"><Tabs i={i} go={go} /><Words f={f} n={i} /></div>
        <div class="lp-chap-stage" aria-hidden="true">
          {FEATURES.map((g, n) => (
            <div key={g.key} class={'lp-chap-ph' + (n === i ? ' on' : n < i ? ' past' : ' next')}>
              <Device class="lp-chap-phone"><Screen g={g} /></Device>
              <Pops g={g} on={n === i} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Option C, Lineup: all four phones in a row; each stop slides the row so the next one comes to the middle and grows. */
function Lineup() {
  const { i, root, go } = useStops(FEATURES.length);
  const f = FEATURES[i];
  return (
    <div class="lp-stops lp-line" ref={root} style={{ '--tone': f.tone, '--n': FEATURES.length, '--i': i } as any}>
      <Marks />
      <div class="lp-pin">
        <div class="lp-glow" />
        <div class="lp-line-text"><Tabs i={i} go={go} /><Words f={f} n={i} /></div>
        <div class="lp-line-track" aria-hidden="true">
          {FEATURES.map((g, n) => (
            <div key={g.key} class={'lp-line-ph' + (n === i ? ' on' : '')} style={{ '--d': n - i } as any}>
              <Device class="lp-line-phone"><Screen g={g} /></Device>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// Which version of the feature section to show. Chapters by default; ?story=a or ?story=c shows the others while one is picked.
const STORIES = { a: Spotlight, b: Chapters, c: Lineup } as const;
function Story() {
  const k = (typeof location !== 'undefined' && new URLSearchParams(location.search).get('story')) || 'b';
  const S = STORIES[k as keyof typeof STORIES] ?? Chapters;
  return <S />;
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
            {err && <Callout tone="bad">{err} Keeps happening? Email <a href="mailto:support@inklein.app">support@inklein.app</a>.</Callout>}
          </div>
          <Phone />
        </section>

        <section class="lp-features" aria-labelledby="lp-features-h">
          <div class="lp-features-head"><h2 id="lp-features-h" class="lp-h2">One app for the whole semester.</h2></div>
          <Story />
        </section>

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
