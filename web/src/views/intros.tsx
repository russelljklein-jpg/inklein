/**
 * The home page opening (views/landing.tsx), played every time the signed-out home page opens. It covers the page,
 * plays, then gets out of the way while the hero arrives.
 * - Headline slam (the live one) ends with the whole headline shrinking exactly onto the page's own.
 * - The scenes (options to compare at /?intro=<name>) end on the wordmark, which flies up into the page's top-left
 *   corner as the scene lifts away.
 * Sound cues are in lib/introSound.ts. Earlier options are in git history (PRs 29–60, branch intro-options-2).
 */
import type { ComponentChildren, ComponentType } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { Wordmark } from '../ui/brand';
import { FINAL, HALL_DOORS, HALL_GLIDE, LAND, LOCKER_LATCH, LOCKER_OPEN, NB_COVER, NB_PAGES, STICKY_COLS, STICKY_ROWS, peelAt } from '../lib/introTimes';

const WORDS = ['All', 'of', 'school.', 'One', 'place.'];

/** Lays `el` out at the box of `target` on the page, and sets how to move and scale it so it sits centred. */
function fitTo(el: HTMLElement, target: Element | null, fill: number) {
  const vw = innerWidth, vh = innerHeight;
  const r = target ? target.getBoundingClientRect() : { left: vw * .1, top: vh * .3, width: vw * .8, height: vh * .4 };
  const s = Math.min(vw * fill / r.width, vh * .82 / r.height);
  Object.assign(el.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height ? r.height + 'px' : '' });
  el.style.setProperty('--dx', (vw / 2 - (r.left + r.width / 2)) + 'px');
  el.style.setProperty('--dy', (vh / 2 - (r.top + r.height / 2)) + 'px');
  el.style.setProperty('--s', String(s));
}

/* Headline slam: the headline hits one huge word at a time on black, the school photo showing through the letters,
   with hard cuts between words. Then the whole headline appears and shrinks onto the real one. */
function HeadlineSlam() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const el = ref.current!; fitTo(el, document.querySelector('.lp-hero h1'), .9); el.style.height = ''; }, []);
  return (
    <div class="lp-intro hs" aria-hidden="true" style={{ '--F': FINAL.slam + 's' } as any}>
      {WORDS.map((w, k) => <b key={w} class="hs-word" style={{ '--k': k, '--len': w.length } as any}>{w}</b>)}
      <div ref={ref} class="hs-final">{WORDS.join(' ')}</div>
    </div>
  );
}

/** A scene and its ending: the wordmark, shown centred in the scene at `--L`, then flown into the page's corner. */
function Scene({ name, L, children }: { name: string; L: number; children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => fitTo(ref.current!, document.querySelector('.lp-brand .ik-word'), .5), []);
  return (
    <div class={'lp-intro sc sc-' + name} style={{ '--L': L + 's' } as any} aria-hidden="true">
      <div class="sc-scene">{children}</div>
      <div ref={ref} class="sc-word"><Wordmark /></div>
    </div>
  );
}

/* Locker: a school locker fills the screen. The latch clicks, the door swings open, and inside everything has its
   labelled place: books on the shelf, folders for what's due, grades and the week. */
const BOOKS: [string, string, number][] = [['Math', '#e0566f', 1], ['Biology', '#3fa877', .92], ['Spanish', '#e9a23b', .97], ['History', '#4f86e8', .88], ['English', '#a46be0', .95]];
const FOLDERS: [string, string][] = [['Due', '#ffd75e'], ['Grades', '#9fe3b4'], ['This week', '#9cc6ff']];
const Vents = () => <div class="lk-vents">{Array.from({ length: 7 }, (_, k) => <i key={k} />)}</div>;
function Locker() {
  return (
    <Scene name="locker" L={LAND.locker}>
      <div class="lk" style={{ '--latch': LOCKER_LATCH + 's', '--open': LOCKER_OPEN + 's' } as any}>
        <div class="lk-frame">
          <div class="lk-inside">
            <div class="lk-shelf">
              {BOOKS.map(([t, c, h], k) => <span key={t} class="lk-book" style={{ '--c': c, '--h': h, '--i': k } as any}><b>{t}</b></span>)}
            </div>
            <div class="lk-back" />
            <div class="lk-folders">
              {FOLDERS.map(([t, c], k) => <span key={t} class="lk-folder" style={{ '--c': c, '--i': k } as any}><b>{t}</b></span>)}
            </div>
          </div>
          <div class="lk-door">
            <Vents />
            <span class="lk-num">214</span>
            <span class="lk-handle"><i /></span>
            <Vents />
            <span class="lk-sticker">A+</span>
          </div>
        </div>
      </div>
    </Scene>
  );
}

/* Hallway: we glide down a school hallway between two rows of lockers, under the ceiling lights, and the double
   doors at the end swing open onto the school's colour and the wordmark. */
function Hallway() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => ref.current!.style.setProperty('--k', String(Math.max(innerWidth / 1200, innerHeight / 800))), []);
  return (
    <Scene name="hallway" L={LAND.hallway}>
      <div ref={ref} class="hw" style={{ '--glide': HALL_GLIDE + 's', '--doors': HALL_DOORS + 's' } as any}>
        <div class="hw-world">
          <div class="hw-wall left" /><div class="hw-wall right" />
          <div class="hw-floor" /><div class="hw-ceil" />
          <div class="hw-end"><div class="hw-light" /><span class="hw-door l"><i /></span><span class="hw-door r"><i /></span></div>
        </div>
      </div>
    </Scene>
  );
}

/* Notebook: a spiral notebook opens and riffles through a week of school (homework, a quiz back with an A−, the
   calendar, a to-do list, lab notes) and lands on a clean page with the wordmark. */
const PAGES: { title: string; lines: string[]; mark?: string }[] = [
  { title: 'Math HW', lines: ['p. 214, #1–20', 'show work!', 'due Fri'] },
  { title: 'Quiz 4', lines: ['Cell structure', 'Bio, period 3'], mark: 'A−' },
  { title: 'December', lines: [] },
  { title: 'To do', lines: ['Essay draft', 'Spanish vocab', 'Lab report'] },
  { title: 'Lab notes', lines: ['Trial 1: 4.2 g', 'Trial 2: 4.5 g', 'avg 4.35 g'] },
];
function Page({ p }: { p: (typeof PAGES)[number] }) {
  return (
    <div class="nb-face">
      <b class="nb-title">{p.title}</b>
      {p.title === 'December'
        ? <div class="nb-cal">{Array.from({ length: 35 }, (_, k) => <i key={k} class={k === 18 ? 'on' : ''}>{k > 1 && k < 33 ? k - 1 : ''}</i>)}</div>
        : p.lines.map((l, k) => <span key={k} class={p.title === 'To do' ? 'nb-todo' + (k === 0 ? ' done' : '') : 'nb-line'}>{l}</span>)}
      {p.mark && <span class="nb-mark">{p.mark}</span>}
    </div>
  );
}
function Notebook() {
  return (
    <Scene name="notebook" L={LAND.notebook}>
      <div class="nb">
        <div class="nb-book">
          <div class="nb-base"><div class="nb-face nb-last" /></div>
          {PAGES.map((p, k) => (
            <div key={k} class="nb-page" style={{ '--t': NB_PAGES[k] + 's', '--z': PAGES.length - k } as any}>
              <Page p={p} /><div class="nb-back" />
            </div>
          )).reverse()}
          <div class="nb-cover" style={{ '--t': NB_COVER + 's' } as any}><span class="nb-label">Notes</span><div class="nb-back nb-coverback" /></div>
          <div class="nb-rings">{Array.from({ length: 11 }, (_, k) => <i key={k} />)}</div>
        </div>
      </div>
    </Scene>
  );
}

/* Sticky wall: the whole screen is buried in reminder notes. They peel off and fall away, from the middle out,
   leaving one clean space with the wordmark. */
const NOTES = ['Bio quiz Fri', 'Essay draft!', 'Math p. 214', 'Spanish vocab', 'Lab report', 'Practice 4pm', 'Read ch. 7', 'Study hall',
  'Permission slip', 'History test', 'Email Ms. K', 'Club 3:15', 'Return book', 'Poster due', 'Retake?', 'Grades??'];
const NOTE_COLORS = ['#ffd75e', '#ff9db5', '#9fe3b4', '#9cc6ff', '#ffb77a', '#d3b5ff'];
function StickyWall() {
  return (
    <Scene name="sticky" L={LAND.sticky}>
      <div class="sw" style={{ '--cols': STICKY_COLS, '--rows': STICKY_ROWS } as any}>
        {Array.from({ length: STICKY_COLS * STICKY_ROWS }, (_, k) => (
          <span key={k} class="sw-note" style={{
            '--c': NOTE_COLORS[(k * 5 + (k >> 3)) % NOTE_COLORS.length], '--r': (((k * 47) % 11) - 5) * 1.1 + 'deg', '--t': peelAt(k) + 's',
            '--fx': (((k * 29) % 9) - 4) * 4 + 'vw', '--fr': (((k * 53) % 13) - 6) * 9 + 'deg',
          } as any}><b>{NOTES[(k * 7) % NOTES.length]}</b></span>
        ))}
      </div>
    </Scene>
  );
}

type Def = { C: ComponentType; label: string } & ({ F: number } | { L: number });
const defs = {
  slam: { C: HeadlineSlam, label: 'Headline slam', F: FINAL.slam },
  locker: { C: Locker, label: 'Locker', L: LAND.locker },
  hallway: { C: Hallway, label: 'Hallway', L: LAND.hallway },
  notebook: { C: Notebook, label: 'Notebook', L: LAND.notebook },
  sticky: { C: StickyWall, label: 'Sticky wall', L: LAND.sticky },
} satisfies Record<string, Def>;
export type IntroName = keyof typeof defs;
/** ms: when the opening is removed. shift: how late the hero's entrance starts. hand: when the page's own headline
    (land: 'h1') or wordmark (land: 'brand') takes over from the opening's copy. */
export const INTROS = Object.fromEntries(Object.entries(defs).map(([k, d]: [string, Def]) => {
  const t = 'F' in d ? d.F : d.L;
  return [k, { ...d, land: 'F' in d ? 'h1' : 'brand', ms: Math.round((t + 1.25) * 1000), shift: +(t - 1.3).toFixed(2), hand: +(t + .77).toFixed(2) }];
})) as unknown as Record<IntroName, Def & { land: 'h1' | 'brand'; ms: number; shift: number; hand: number }>;
