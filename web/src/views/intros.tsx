/**
 * Opening animations for the home page (views/landing.tsx). `bands` is what visitors see; the others are options being
 * tried, shown with /?intro=<name> (which always plays, even on a second visit). Each one covers the page, plays, then
 * gets out of the way while the hero arrives; `shift` delays the hero's entrance to match, `ms` is when it's removed.
 */
import { Mark, Wordmark } from '../ui/brand';

const Logo = ({ cls }: { cls: string }) => <div class={cls}><Mark /><span class="lp-intro-word"><Wordmark /></span></div>;

function Bands() {
  return (
    <div class="lp-intro" aria-hidden="true">
      <i class="b b0" /><i class="b b1" /><i class="b b2" />
      <Logo cls="lp-intro-logo" />
    </div>
  );
}

/* Paper storm: worksheets, sticky notes, calendar pages, grade slips and to-dos whirl in a spiral, get pulled into the
   middle, snap together into the mark, and the mark bursts open onto the page. */
const KINDS = ['sheet', 'sticky', 'cal', 'grade', 'todo', 'sticky', 'sheet', 'syl'] as const;
const STICKY = ['#ffd75e', '#ff9db5', '#9fe3b4', '#9cc6ff'];
const PAPERS = Array.from({ length: 30 }, (_, n) => {
  const kind = KINDS[n % KINDS.length];
  return { kind, a0: (n * 137.5) % 360, r0: 34 + ((n * 53) % 30), sp: ((n * 71) % 120) - 60, dl: (n % 10) * 28, s: .8 + ((n * 37) % 40) / 100, c: STICKY[(n >> 2) % STICKY.length] };
});
const Lines = ({ n }: { n: number }) => <>{Array.from({ length: n }, (_, k) => <i key={k} class="pl" style={{ width: 92 - ((k * 23) % 40) + '%' }} />)}</>;
function Paper({ kind, c }: { kind: string; c: string }) {
  if (kind === 'sticky') return <div class="pp sticky" style={{ background: c }}><Lines n={3} /></div>;
  if (kind === 'cal') return <div class="pp cal"><b /><div>{Array.from({ length: 15 }, (_, k) => <i key={k} class={k === 8 ? 'on' : ''} />)}</div></div>;
  if (kind === 'grade') return <div class="pp grade"><b>A−</b><Lines n={1} /></div>;
  if (kind === 'todo') return <div class="pp todo"><i class="bx" /><Lines n={1} /></div>;
  if (kind === 'syl') return <div class="pp sheet syl"><b /><Lines n={5} /></div>;
  return <div class="pp sheet"><Lines n={6} /></div>;
}
function PaperStorm() {
  return (
    <div class="lp-intro ps" aria-hidden="true">
      <div class="ps-field">
        {PAPERS.map((p, n) => (
          <div key={n} class="ps-orbit" style={{ '--a0': p.a0 + 'deg', '--dl': p.dl + 'ms' } as any}>
            <div class="ps-item" style={{ '--r0': p.r0 + 'vmax', '--sp': p.sp + 'deg', '--s': p.s } as any}><Paper kind={p.kind} c={p.c} /></div>
          </div>
        ))}
      </div>
      <i class="ps-ring" />
      <Logo cls="lp-intro-logo ps-logo" />
    </div>
  );
}

/* Bell rings: a giant school clock ticks up to the hour; the bell hits, the screen shakes, the face cracks, and the
   maroon behind it breaks into tiles that flip away from the middle outwards to show the page. */
const COLS = 8, ROWS = 6;
const TILES = Array.from({ length: COLS * ROWS }, (_, n) => {
  const x = n % COLS, y = Math.floor(n / COLS), dx = x - (COLS - 1) / 2, dy = (y - (ROWS - 1) / 2) * 1.3;
  return { d: Math.round(Math.hypot(dx, dy) * 70), shade: (x + y) % 2 };
});
function BellRings() {
  return (
    <div class="lp-intro br" aria-hidden="true">
      <div class="br-tiles">{TILES.map((t, n) => <i key={n} class={'t' + t.shade} style={{ '--d': t.d + 'ms' } as any} />)}</div>
      <div class="br-shake">
        <div class="br-clock">
          <i class="br-ring r1" /><i class="br-ring r2" /><i class="br-ring r3" />
          <div class="br-face">
            {Array.from({ length: 60 }, (_, k) => <i key={k} class={'tk' + (k % 5 ? '' : ' big')} style={{ '--k': k } as any} />)}
            {[12, 3, 6, 9].map((h, k) => <b key={h} class={'nm n' + k}>{h}</b>)}
            <span class="br-mark"><Mark /></span>
            <i class="hand hr" /><i class="hand mn" /><i class="hand sc" /><i class="pin" />
            <svg class="br-crack" viewBox="0 0 100 100"><path d="M50 50 L38 30 L41 18 L33 2 M50 50 L66 38 L80 41 L98 30 M50 50 L58 66 L52 80 L60 99 M50 50 L32 58 L18 54 L2 66 M41 18 L50 12 M66 38 L70 24 M32 58 L28 72" pathLength={1} /></svg>
          </div>
        </div>
      </div>
    </div>
  );
}

export const INTROS = {
  bands: { C: Bands, ms: 2600, shift: 0 },
  paper: { C: PaperStorm, ms: 3500, shift: 1.25 },
  bell: { C: BellRings, ms: 3300, shift: .85 },
} as const;
export type IntroName = keyof typeof INTROS;
