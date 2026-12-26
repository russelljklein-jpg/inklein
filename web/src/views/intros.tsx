/**
 * The home page opening (views/landing.tsx), played every time the signed-out home page opens. It covers the page,
 * plays, then gets out of the way while the hero arrives. Every opening ends the same way: at `F` seconds the whole
 * headline appears full size and shrinks exactly onto the real headline on the page, and the black lifts.
 * Headline slam is the live one; the others are options to compare at /?intro=<name>. Their sound cues are in
 * lib/introSound.ts. Earlier options (paper storm, ink bloom and others) are in git history (PRs 29–60).
 */
import type { ComponentType } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { BOARD, COLS, COUNTS, FINAL, REEL_STOPS, WEEK_DROP, WEEK_FOLD, WEEK_STEP, countSteps, flapsFor } from '../lib/introTimes';

const LINE1 = ['All', 'of', 'school.'], LINE2 = ['One', 'place.'], WORDS = [...LINE1, ...LINE2];
const HEADLINE = WORDS.join(' ');

/** The headline copy laid out at the real h1's own box, scaled up to fill the screen, that shrinks onto it at F. */
function Final() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!, h1 = document.querySelector('.lp-hero h1');
    const vw = innerWidth, vh = innerHeight;
    const r = h1 ? h1.getBoundingClientRect() : { left: vw * .1, top: vh * .3, width: vw * .8, height: vh * .4 };
    const s = Math.min(vw * .9 / r.width, vh * .82 / r.height);
    Object.assign(el.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px' });
    el.style.setProperty('--dx', (vw / 2 - (r.left + r.width / 2)) + 'px');
    el.style.setProperty('--dy', (vh / 2 - (r.top + r.height / 2)) + 'px');
    el.style.setProperty('--s', String(s));
  }, []);
  return <div ref={ref} class="hs-final">{HEADLINE}</div>;
}

/** The black cover, the opening's own scene, and the shared ending. */
function Frame({ name, F, children }: { name: string; F: number; children: preact.ComponentChildren }) {
  return (
    <div class={'lp-intro ix ix-' + name} style={{ '--F': F + 's' } as any} aria-hidden="true">
      <div class="ix-scene">{children}</div>
      <Final />
    </div>
  );
}

/* Headline slam: the headline hits one huge word at a time on black, the school photo showing through the letters,
   with hard cuts between words. */
function HeadlineSlam() {
  return (
    <div class="lp-intro hs" aria-hidden="true" style={{ '--F': FINAL.slam + 's' } as any}>
      {WORDS.map((w, k) => <b key={w} class="hs-word" style={{ '--k': k, '--len': w.length } as any}>{w}</b>)}
      <Final />
    </div>
  );
}

/* Departure board: a split-flap board clatters through real school things (homework due, a quiz grade, a lab)
   and settles on the headline, one flap at a time. */
function Board() {
  return (
    <Frame name="board" F={FINAL.board}>
      <div class="bd" style={{ '--cols': COLS } as any}>
        {BOARD.map((_, r) => (
          <div class="bd-row" key={r}>
            {Array.from({ length: COLS }, (_, c) => {
              const flaps = flapsFor(r, c);
              return (
                <span class="bd-cell" key={c}>
                  {flaps.map((f, i) => {
                    const next = flaps[i + 1]?.at;
                    return (
                      <span class="bd-flap" key={i} style={{ '--ti': f.at + 's', '--tn': (next ?? 99) + 's', '--z': i } as any}>
                        <span class="bd-top"><span>{f.ch}</span></span>
                        <span class="bd-bot"><span>{f.ch}</span></span>
                      </span>
                    );
                  })}
                </span>
              );
            })}
          </div>
        ))}
      </div>
    </Frame>
  );
}

/* Count down to one: the real numbers of a semester count up and land one after another, 12 classes, 86
   assignments, 4 apps, then everything drops to a single, huge 1: one place. */
function CountDown() {
  return (
    <Frame name="count" F={FINAL.count}>
      {COUNTS.map((c, k) => {
        const end = COUNTS[k + 1]?.at ?? FINAL.count;
        const steps = countSteps(c.n, c.at);
        return (
          <div class={'ct' + (c.n === 1 ? ' ct-one' : '')} key={k} style={{ '--ti': c.at + 's', '--tn': end + 's' } as any}>
            <b class="ct-num">
              <span class="ct-sizer">{c.n}</span>
              {steps.map((s, i) => <span key={i} class="ct-v" style={{ '--ti': s.at + 's', '--tn': (steps[i + 1]?.at ?? end) + 's' } as any}>{s.v}</span>)}
            </b>
            <span class="ct-label">{c.label}</span>
          </div>
        );
      })}
    </Frame>
  );
}

/* The week: a school week drops onto a calendar block by block (classes, homework, practice, a test), then the whole
   week folds into one point and opens as the headline. */
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const BLOCKS: [day: number, top: number, h: number, label: string, tone: number][] = [
  [0, 8, 14, 'Math', 0], [1, 8, 14, 'Bio', 1], [2, 8, 14, 'Math', 0], [3, 8, 14, 'Bio', 1], [4, 8, 14, 'Math', 0],
  [0, 26, 12, 'Spanish', 2], [1, 26, 12, 'History', 3], [2, 26, 12, 'Spanish', 2], [3, 26, 12, 'History', 3], [4, 26, 12, 'English', 4],
  [1, 42, 10, 'Quiz', 5], [3, 42, 10, 'Lab due', 1], [0, 56, 14, 'Essay', 4], [2, 54, 10, 'Problem set', 0], [4, 46, 12, 'Test', 5],
  [0, 74, 16, 'Practice', 6], [1, 70, 16, 'Study', 7], [2, 72, 16, 'Practice', 6], [3, 66, 12, 'Reading', 3], [4, 66, 18, 'Game', 6],
];
const TONES = ['#e0566f', '#4f86e8', '#e9a23b', '#3fa877', '#a46be0', '#ef6a4a', '#2fb5b1', '#d8628f'];
function Week() {
  return (
    <Frame name="week" F={FINAL.week}>
      <div class="wk" style={{ '--fold': WEEK_FOLD + 's' } as any}>
        {DAYS.map((d, i) => <span class="wk-day" key={d} style={{ '--x': i } as any}>{d}</span>)}
        {BLOCKS.map(([day, top, h, label, tone], k) => {
          const cx = 10 + day * 18 + 8, cy = 16 + (top + h / 2) * .78;
          return (
            <span key={k} class="wk-b" style={{ '--x': day, '--top': top, '--h': h, '--c': TONES[tone], '--ti': (WEEK_DROP + k * WEEK_STEP) + 's', '--mx': (50 - cx) + 'vw', '--my': (50 - cy) + 'vh' } as any}>{label}</span>
          );
        })}
      </div>
    </Frame>
  );
}

/* Reels: each word of the headline is a slot reel spinning through everything school throws at you, and they lock
   in left to right with a heavy clunk. */
const REEL_WORDS = ['Essay', 'Quiz', 'Lab', 'Math', 'Exam', 'Bio', 'Notes', 'Grade', 'Due', 'Spanish', 'Test', 'Reading'];
function Reels() {
  return (
    <Frame name="reels" F={FINAL.reels}>
      <div class="rl">
        {[LINE1, LINE2].map((line, li) => (
          <div class="rl-line" key={li}>
            {line.map((w, j) => {
              const k = li ? LINE1.length + j : j;
              const spin = Array.from({ length: 9 }, (_, i) => REEL_WORDS[(k * 5 + i * 7) % REEL_WORDS.length]);
              return (
                <span class="rl-reel" key={w} style={{ '--stop': REEL_STOPS[k] + 's' } as any}>
                  <span class="rl-sizer">{w}</span>
                  <span class="rl-strip">{[...spin, w].map((x, i) => <span key={i}>{x}</span>)}</span>
                </span>
              );
            })}
          </div>
        ))}
      </div>
    </Frame>
  );
}

/* Pull back: it starts inside a letter, the school photo filling the screen, and the camera pulls back fast until
   the photo is only inside the words ONE PLACE; then ALL OF SCHOOL lands above it. */
function PullBack() {
  const svg = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const s = svg.current!, vw = innerWidth, vh = innerHeight;
    s.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
    const size = Math.min(vw * .19, vh * .4);
    s.parentElement!.style.setProperty('--fs', size + 'px');
    // aim the zoom at the middle of the O's left stroke, so the screen starts filled with the photo
    const text = s.querySelector('text')!;
    let ox = vw / 2 - size * 2.3, oy = vh / 2;
    try { const b = text.getExtentOfChar(0); ox = b.x + b.width * .11; oy = b.y + b.height * .55; } catch { /* estimate */ }
    s.parentElement!.style.setProperty('--ox', ox + 'px'); s.parentElement!.style.setProperty('--oy', oy + 'px');
  }, []);
  return (
    <Frame name="pull" F={FINAL.pull}>
      <div class="pb-photo" />
      <svg ref={svg} class="pb" preserveAspectRatio="none">
        <defs>
          <mask id="pb-mask" maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000">
            <rect x="-100000" y="-100000" width="200000" height="200000" fill="#fff" />
            <g class="pb-zoom"><text x="50%" y="50%" text-anchor="middle" dominant-baseline="central" fill="#000">ONE PLACE.</text></g>
          </mask>
        </defs>
        <rect width="100%" height="100%" fill="#0e0306" mask="url(#pb-mask)" />
      </svg>
      <b class="pb-top">All of school.</b>
    </Frame>
  );
}

type Intro = { C: ComponentType; F: number; label: string };
const defs = {
  slam: { C: HeadlineSlam, F: FINAL.slam, label: 'Headline slam' },
  board: { C: Board, F: FINAL.board, label: 'Departure board' },
  count: { C: CountDown, F: FINAL.count, label: 'Count down to one' },
  week: { C: Week, F: FINAL.week, label: 'The week folds' },
  reels: { C: Reels, F: FINAL.reels, label: 'Reels' },
  pull: { C: PullBack, F: FINAL.pull, label: 'Pull back' },
} satisfies Record<string, Intro>;
export type IntroName = keyof typeof defs;
/** ms: when the opening is removed. shift: how late the hero's entrance starts. hand: when the real h1 takes over. */
export const INTROS = Object.fromEntries(Object.entries(defs).map(([k, d]) => [k, { ...d, ms: Math.round((d.F + 1.25) * 1000), shift: +(d.F - 1.3).toFixed(2), hand: +(d.F + .77).toFixed(2) }])) as unknown as
  Record<IntroName, Intro & { ms: number; shift: number; hand: number }>;
