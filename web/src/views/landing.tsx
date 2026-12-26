/**
 * The public home page at inklein.app: what Inklein is, what it reads from Google and why, and the way in.
 * Kept visual and short: a maroon hero with the phone app, four features shown one stop at a time, the film, three steps, a
 * closing sign-in band, and the data notice.
 * Google's verification asks for exactly this: a home page that isn't only a sign-in box, on Inklein's own
 * domain, linking the same Privacy Policy as the consent screen. index.html carries a plain-HTML copy of the
 * essentials for anything that reads the page without running scripts.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { backend } from '../data/store';
import { isDesktop } from '../lib/desktop';
import { Wordmark } from '../ui/brand';
import { INTROS, type IntroName } from './intros';
import { createIntroSound, type IntroSound } from '../lib/introSound';
import { Icon } from '../ui/icons';
import { Callout } from '../ui/kit';

const BASE = import.meta.env.BASE_URL;
const MEDIA = BASE + 'media/home/';

// Four things Inklein does, one chapter each: a colour, the words, a fact, and a drawn scene (Scene, keyed by `key`).
type Feature = { key: string; icon: string; label: string; title: string; line: string; fact: string; tone: string };
const FEATURES: Feature[] = [
  { key: 'today', icon: 'list', label: 'Today', title: 'Everything due, in one list.', line: 'Classroom work lands on its own, with what each piece is worth and how long it takes.', fact: '0 things to type in', tone: '#9e1631' },
  { key: 'calendar', icon: 'calendar', label: 'Calendar', title: 'Your whole week. One calendar.', line: 'Deadlines, practice and study time side by side, so nothing collides.', fact: '1 calendar instead of 4', tone: '#2f62c8' },
  { key: 'grades', icon: 'grades', label: 'Grades', title: 'See your real grades, calculated like your teacher does.', line: 'Weights, categories and dropped scores, all counted.', fact: '3.57 GPA, always current', tone: '#2f7d4f' },
  { key: 'insights', icon: 'insights', label: 'Insights', title: 'Know what’s worth your effort. And what’s not.', line: 'See how each grade moved and the one thing that would help most.', fact: '1 missing, 11 points at stake', tone: '#7a4fc4' },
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
  { title: 'Class files read for you', line: 'Syllabi and gradebooks your teachers post.' },
  { title: 'That’s it', line: 'Your classes, work and grades fill in.' },
];

// What Inklein reads from Google and why. Google's verification needs this on the home page, so it stays visible:
// a short line each, with the full wording one tap away.
const DATA: { icon: string; name: string; short: string; what: string }[] = [
  { icon: 'user', name: 'Google sign-in', short: 'Your name, email and photo.', what: 'Your name, email address and profile picture, to create your account.' },
  { icon: 'classroom', name: 'Classroom, read-only', short: 'Classes, assignments and your grades.', what: 'Your classes, assignments, class materials and announcements, and your own submissions and grades. Used to build your assignment list and calculate your grades. Inklein never changes anything in Classroom.' },
  { icon: 'calendar', name: 'Calendar', short: 'Reads the calendars you pick. Writes only to its own.', what: 'Reads the calendars you choose so study times don\'t overlap your events. Creates one calendar of its own, "Inklein study plan", and writes only to that one.' },
  { icon: 'drive', name: 'Class files (read-only)', short: 'Only files posted in your classes.', what: 'Reads the Google Docs, Sheets and Slides your teachers attach in Classroom, such as a syllabus, course expectations or a gradebook sheet, to find grading policies and due dates. PDF and Word files only if you choose them in Google\'s file picker. It never edits them and never browses your Drive.' },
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

/** Where a feature stands against the current one: on screen, already passed, or still to come. */
const at = (n: number, i: number) => (n === i ? ' on' : n < i ? ' past' : ' next');

/** The words for one feature. All four are stacked in one place; the current one glides in as the last glides out. */
function Words({ f, n, i }: { f: Feature; n: number; i: number }) {
  return (
    <div class={'lp-words' + at(n, i)} style={{ '--c': f.tone } as any} aria-hidden={n !== i}>
      <h3 class={f.title.length > 32 ? 'long' : undefined}>{f.title.split(' ').flatMap((w, k) => [k ? ' ' : '', <span key={k} style={{ '--k': k } as any}>{w}</span>])}</h3>
      <p>{f.line}</p>
      <b class="lp-fact">{f.fact}</b>
    </div>
  );
}

/**
 * The features as chapters: one full panel per feature in its colour (the hero's photo over it), with a huge number,
 * the words, and the real app screen floating beside them. Changing feature crossfades and glides everything together.
 */
function Chapters() {
  const { i, root, go } = useStops(FEATURES.length);
  const f = FEATURES[i];
  return (
    <div class="lp-stops lp-chap" ref={root} style={{ '--tone': f.tone, '--n': FEATURES.length } as any}>
      <Marks />
      <div class="lp-pin">
        <div class="lp-chap-nums" aria-hidden="true">{FEATURES.map((g, n) => <span key={g.key} class={at(n, i)}>0{n + 1}</span>)}</div>
        <div class="lp-chap-text">
          <p class="lp-eyebrow">One app for the whole semester</p>
          <Tabs i={i} go={go} />
          <div class="lp-chap-words" aria-live="polite">{FEATURES.map((g, n) => <Words key={g.key} f={g} n={n} i={i} />)}</div>
        </div>
        <div class="lp-chap-stage" aria-hidden="true">
          {FEATURES.map((g, n) => <div key={g.key} class={'lp-art' + at(n, i)}><Scene k={g.key} /></div>)}
        </div>
      </div>
    </div>
  );
}


/* What sits beside the words in each chapter: a small moment drawn from shapes in white on the chapter's colour
   (cards landing, a week filling in, a grade ring, a chart drawing). It plays when its chapter arrives (.on) and resets
   when it leaves. */
const Line = ({ w }: { w: number }) => <span class="ln" style={{ width: w + '%' }} />;
function Scene({ k }: { k: string }) {
  if (k === 'today') return (
    <div class="sc sc-today">
      <span class="sc-badge">+3 from Classroom</span>
      {[86, 64, 74].map((w, n) => (
        <div key={n} class="sc-card" style={{ '--k': n } as any}><b class="sc-box">{n === 0 && <svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" pathLength={1} /></svg>}</b><div><Line w={w} /><Line w={38} /></div><span class="sc-pill">{['30m', '45m', '20m'][n]}</span></div>
      ))}
    </div>
  );
  if (k === 'calendar') return (
    <div class="sc sc-cal">
      <div class="sc-days">{['M', 'T', 'W', 'T', 'F'].map((d, n) => <span key={n}>{d}</span>)}</div>
      <div class="sc-grid">
        {[[1, 1, 2], [2, 3, 1], [3, 2, 2], [4, 1, 1], [5, 4, 2], [1, 4, 1], [3, 5, 1], [2, 6, 1], [4, 5, 2]].map(([c, r, h], n) => (
          <i key={n} class={n % 3 === 1 ? 'b alt' : 'b'} style={{ gridColumn: c, gridRow: r + ' / span ' + h, '--k': n } as any} />
        ))}
      </div>
    </div>
  );
  if (k === 'grades') return (
    <div class="sc sc-grade">
      <div class="sc-ring">
        <svg viewBox="0 0 200 200"><circle class="bg" cx="100" cy="100" r="84" /><circle class="fg" cx="100" cy="100" r="84" pathLength={1} /></svg>
        <div class="sc-mark"><b>A−</b><span>91.5%</span></div>
      </div>
      <div class="sc-bars">{[92, 86, 95, 78].map((w, n) => <i key={n} style={{ '--w': w + '%', '--k': n } as any} />)}</div>
    </div>
  );
  return (
    <div class="sc sc-chart">
      <svg viewBox="0 0 320 200" preserveAspectRatio="none">
        <defs><linearGradient id="lp-area" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".35" /><stop offset="1" stop-color="#fff" stop-opacity="0" /></linearGradient></defs>
        <path class="area" d="M0 160 L50 140 L100 150 L150 110 L200 120 L250 70 L300 40 L300 200 L0 200 Z" fill="url(#lp-area)" />
        <path class="ln2" d="M0 160 L50 140 L100 150 L150 110 L200 120 L250 70 L300 40" pathLength={1} />
      </svg>
      <i class="sc-dot" />
      <span class="sc-badge up">▲ 11 points within reach</span>
    </div>
  );
}

const Story = Chapters;

/**
 * The opening (views/intros.tsx): once per visit, then the hero arrives piece by piece. /?intro=<name> plays one of the
 * options being tried, every time. Any tap, click or key skips it; with reduced motion it never plays.
 */
function useIntro() {
  const [kind] = useState<IntroName | null>(() => {
    try {
      if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
      const asked = new URLSearchParams(location.search).get('intro');
      if (asked && asked in INTROS) return asked as IntroName;
      return 'slam';   // every time the signed-out home page opens (Russell, 2026-12-25)
    } catch { return null; }
  });
  // gate: waiting for a tap so the sound can play · load: a moment for the sound files · play · done
  const [stage, setStage] = useState<'gate' | 'load' | 'play' | 'done'>(kind ? 'load' : 'done');
  const snd = useRef<IntroSound | null>(null);
  // After a tap the opening plays whatever happens; without one, paused audio means asking for a tap first.
  const start = (tapped: boolean) => { setStage('load'); snd.current!.ready().then(ok => setStage(ok || tapped ? 'play' : 'gate')); };
  useEffect(() => {
    if (!kind) return;
    let sound = ''; try { sound = new URLSearchParams(location.search).get('sound') || ''; } catch { /* none */ }
    snd.current = createIntroSound(sound ? kind + ':' + sound : kind);
    if (snd.current.canAutoplay()) start(false); else setStage('gate');
  }, []);
  const enter = () => { if (stage !== 'gate') return; snd.current!.unlock(); start(true); };
  // Start the sound once the opening is on the page, then move the opening's animations (and the hero's entrance)
  // so their time 0 is the moment the sound's time 0 is heard. Both then run on their own clocks, so a slow first
  // frame or the delay of Bluetooth headphones can't pull them apart.
  const zero = useRef(0);
  useLayoutEffect(() => {
    if (stage !== 'play' || !kind) return;
    const at = snd.current!.play();
    zero.current = at ?? performance.now();
    if (at == null) return;
    const lp = document.querySelector('.lp');
    for (const a of document.getAnimations()) {
      const t = (a.effect as KeyframeEffect | null)?.target;
      if (a instanceof CSSAnimation && t && lp?.contains(t)) a.startTime = at;
    }
  }, [stage]);
  useEffect(() => {
    if (stage !== 'play' || !kind) return;
    const end = () => setStage('done');
    const t = setTimeout(end, INTROS[kind].ms + Math.max(0, zero.current - performance.now()));
    addEventListener('pointerdown', end, true); addEventListener('keydown', end, true);
    return () => { clearTimeout(t); removeEventListener('pointerdown', end, true); removeEventListener('keydown', end, true); };
  }, [stage]);
  const played = useRef(false); if (stage === 'play') played.current = true;
  return { kind, stage, enter, playing: stage === 'play', entered: played.current };
}

/** Before the opening, when the browser needs a tap before it will play sound: the opening's black with the wordmark. */
function Gate({ stage, onEnter }: { stage: string; onEnter: () => void }) {
  if (stage !== 'gate' && stage !== 'load') return null;
  return (
    <div class={'lp-gate' + (stage === 'gate' ? ' on' : '')} role={stage === 'gate' ? 'button' : undefined} tabIndex={stage === 'gate' ? 0 : -1}
      aria-label="Enter Inklein" onClick={onEnter} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onEnter(); } }}>
      {stage === 'gate' && <><Wordmark class="lp-gate-word" /><span class="lp-gate-cta">Tap to enter</span></>}
    </div>
  );
}

export function Landing() {
  const intro = useIntro();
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
    <div class={'lp' + (intro.kind && intro.entered ? ' entering land-' + INTROS[intro.kind].land + ' intro-' + intro.kind : '')} style={intro.kind && intro.entered ? { '--ish': INTROS[intro.kind].shift + 's', '--hand': INTROS[intro.kind].hand + 's' } as any : undefined}>
      <Gate stage={intro.stage} onEnter={intro.enter} />
      {intro.playing && intro.kind && (() => { const C = INTROS[intro.kind].C; return <C />; })()}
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
            <h1>{'All of school. One place.'.split(' ').flatMap((w, k) => [k ? ' ' : '', <span class="lp-w" key={k} style={{ '--k': k } as any}><span>{w}</span></span>])}</h1>
            <p class="lp-lede">Inklein pulls your assignments, grades and week together for you automatically.</p>
            {cta('hero')}
            {busy && isDesktop && <p class="small">Finish signing in in your browser. <button class="link" onClick={() => setBusy(false)}>Start over</button></p>}
            {err && <Callout tone="bad">{err} Keeps happening? Email <a href="mailto:support@inklein.app">support@inklein.app</a>.</Callout>}
          </div>
          <Phone />
        </section>

        <section class="lp-features" aria-labelledby="lp-features-h">
          <h2 id="lp-features-h" class="sr">One app for the whole semester</h2>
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
        <a href="/help/">Help</a>
        <a href="/about">About Inklein</a>
        <a href="/grade-calculator">Grade calculator</a>
        <a href="/gpa-calculator">GPA calculator</a>
        <a href="/rotating-schedule">Rotating schedule maker</a>
        <a href="/google-classroom-calendar">Classroom calendar help</a>
        <a href="/google-classroom-missing-assignments">Missing assignments help</a>
        <a href="/organize-google-classroom">Organize Google Classroom</a>
        <a href={BASE + 'privacy.html'}>Privacy Policy</a>
        <a href={BASE + 'terms.html'}>Terms of Service</a>
        <a href="mailto:support@inklein.app">support@inklein.app</a>
      </footer>
    </div>
  );
}
