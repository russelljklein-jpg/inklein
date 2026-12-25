import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
/**
 * Opening animations for the home page (views/landing.tsx). `bands` is what visitors see; the others are options being
 * tried, shown with /?intro=<name> (which always plays, even on a second visit). Each one covers the page, plays, then
 * gets out of the way while the hero arrives; `shift` delays the hero's entrance to match, `ms` is when it's removed.
 */
import { Wordmark } from '../ui/brand';

const Logo = ({ cls }: { cls: string }) => <div class={cls}><span class="lp-intro-word"><Wordmark /></span></div>;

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
  return { kind, a0: (n * 137.5) % 360, r0: 34 + ((n * 53) % 30), sp: ((n * 71) % 120) - 60, dl: (n % 10) * 18, s: .8 + ((n * 37) % 40) / 100, c: STICKY[(n >> 2) % STICKY.length] };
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
          <div class="br-face">
            {Array.from({ length: 60 }, (_, k) => <i key={k} class={'tk' + (k % 5 ? '' : ' big')} style={{ '--k': k } as any} />)}
            {[12, 3, 6, 9].map((h, k) => <b key={h} class={'nm n' + k}>{h}</b>)}
            <span class="br-mark"><Wordmark /></span>
            <i class="hand hr" /><i class="hand mn" /><i class="hand sc" /><i class="pin" />
            <svg class="br-crack" viewBox="0 0 100 100"><path d="M50 50 L38 30 L41 18 L33 2 M50 50 L66 38 L80 41 L98 30 M50 50 L58 66 L52 80 L60 99 M50 50 L32 58 L18 54 L2 66 M41 18 L50 12 M66 38 L70 24 M32 58 L28 72" pathLength={1} /></svg>
          </div>
        </div>
      </div>
    </div>
  );
}

/* Ink drop: one drop of maroon ink falls onto paper and splashes. The ink races outwards, drawing a checkbox, a week,
   a grade and a line as it goes, then floods the page maroon and settles into the wordmark; the hero is behind it. */
const SPATTER = Array.from({ length: 12 }, (_, n) => {
  const a = n * 30 + ((n * 17) % 20), d = 90 + ((n * 41) % 120);
  return { x: Math.cos(a * Math.PI / 180) * d, y: Math.sin(a * Math.PI / 180) * d * .8, r: 6 + ((n * 7) % 12) };
});
const INK_LINES = [
  'M300 420 h70 v70 h-70 z M312 455 l20 22 l34 -44',                        // a checkbox, ticked
  'M610 300 h150 v120 h-150 z M610 340 h150 M660 300 v120 M710 300 v120',     // a week
  'M440 300 l35 -95 l35 95 M452 268 h46',                                     // an A
  'M330 690 q60 -40 120 0 t120 0 t120 0',                                     // a line underneath
  'M620 560 l40 -40 l35 30 l60 -70',                                          // a chart going up
];
function InkDrop() {
  return (
    <div class="lp-intro ink" aria-hidden="true">
      <svg class="ink-svg" viewBox="0 0 1000 1000" preserveAspectRatio="xMidYMid meet">
        <defs><filter id="ink-goo"><feGaussianBlur stdDeviation="9" /><feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -10" /></filter></defs>
        <g class="ink-lines">{INK_LINES.map((d, n) => <path key={n} d={d} pathLength={1} style={{ '--k': n } as any} />)}</g>
        <g filter="url(#ink-goo)" class="ink-goo">
          <ellipse class="ink-drop" cx="500" cy="500" rx="20" ry="26" />
          <circle class="ink-pool" cx="500" cy="500" r="70" />
          {SPATTER.map((p, n) => <circle key={n} class="ink-sp" cx="500" cy="500" r={p.r} style={{ '--x': p.x + 'px', '--y': p.y + 'px', '--k': n } as any} />)}
          <circle class="ink-flood" cx="500" cy="500" r="60" />
        </g>
      </svg>
      <Logo cls="lp-intro-logo ink-logo" />
    </div>
  );
}

/* Fly-through: the camera flies down a tunnel of school stuff (sheets, sticky notes, calendars, grades, to-dos)
   that rushes past on all sides, and comes out at the wordmark. Pure CSS 3D. */
const FLY = Array.from({ length: 36 }, (_, n) => {
  const a = n * 137.5 * Math.PI / 180, r = 230 + ((n * 61) % 200);
  return { kind: KINDS[n % KINDS.length], x: Math.cos(a) * r * 1.35, y: Math.sin(a) * r * .8, z: -350 - n * 150, r: ((n * 47) % 50) - 25, c: STICKY[(n >> 1) % STICKY.length] };
});
function FlyThrough() {
  return (
    <div class="lp-intro fly" aria-hidden="true">
      <div class="fly-world">
        {FLY.map((p, n) => (
          <div key={n} class="fly-item" style={{ transform: `translate3d(${p.x}px, ${p.y}px, ${p.z}px) rotate(${p.r}deg)` }}><Paper kind={p.kind} c={p.c} /></div>
        ))}
      </div>
      <Logo cls="lp-intro-logo fly-logo" />
    </div>
  );
}

/* Locker: a maroon school locker door fills the screen. The latch clicks up, the door swings open on its hinge,
   and inside everything is neatly in its place, with the wordmark in the middle. Then we lean in to the page. */
const SHELF = ['sheet', 'syl', 'sheet', 'cal', 'grade', 'sticky', 'todo'] as const;
function Locker() {
  return (
    <div class="lp-intro lk" aria-hidden="true">
      <div class="lk-inside">
        <div class="lk-shelf top">{SHELF.slice(0, 4).map((k, n) => <div key={n} class="lk-slot" style={{ '--i': n } as any}><Paper kind={k} c={STICKY[n]} /></div>)}</div>
        <Logo cls="lp-intro-logo lk-logo" />
        <div class="lk-shelf bottom">{SHELF.slice(4).map((k, n) => <div key={n} class="lk-slot" style={{ '--i': n + 4 } as any}><Paper kind={k} c={STICKY[n]} /></div>)}</div>
      </div>
      <div class="lk-door">
        <div class="lk-vents">{Array.from({ length: 6 }, (_, k) => <i key={k} />)}</div>
        <div class="lk-tag">Room 214</div>
        <div class="lk-handle"><i /></div>
        <div class="lk-vents low">{Array.from({ length: 6 }, (_, k) => <i key={k} />)}</div>
        <span class="lk-sticker">A+</span>
      </div>
    </div>
  );
}

/* Sort: a messy spread of real school things (textbooks, a lab report, a quiz sticky, a grade, a calendar page)
   lands on the screen, then each one glides into a tidy row of one list, sorted by day, with its class colour.
   The list folds up into the wordmark. Each item has two faces: the object, and its row. */
type SortItem = { obj: 'book' | 'card' | 'sticky' | 'grade' | 'cal' | 'sheet' | 'slip'; label: string; sub?: string; col: string; cls: string; task: string; due: string; x: number; y: number; r: number };
const SORT: SortItem[] = [
  { obj: 'book', label: 'Biology', col: '#2f7d4f', cls: 'Biology', task: 'Read chapter 6', due: 'Mon', x: -30, y: -24, r: -14 },
  { obj: 'cal', label: '14', sub: 'MON', col: '#c2410c', cls: 'History', task: 'Essay outline', due: 'Mon', x: 27, y: 22, r: 9 },
  { obj: 'sheet', label: 'Ch. 4 questions', col: '#6d28d9', cls: 'Physics', task: 'Ch. 4 questions', due: 'Tue', x: -8, y: 28, r: -6 },
  { obj: 'book', label: 'US History', col: '#c2410c', cls: 'History', task: 'Read pages 40–52', due: 'Wed', x: 33, y: -22, r: 12 },
  { obj: 'slip', label: 'Field trip form', col: '#2f7d4f', cls: 'Biology', task: 'Field trip form', due: 'Thu', x: -36, y: 16, r: 8 },
  { obj: 'card', label: 'Lab report', sub: 'Due Fri', col: '#2f62c8', cls: 'Chemistry', task: 'Lab report', due: 'Fri', x: 10, y: -30, r: -5 },
  { obj: 'sticky', label: 'Quiz Fri!', col: '#d97706', cls: 'Spanish', task: 'Vocab quiz', due: 'Fri', x: -14, y: -4, r: 10 },
  { obj: 'grade', label: 'A−', sub: 'Algebra test', col: '#be185d', cls: 'Algebra', task: 'Test graded', due: 'A−', x: 16, y: 4, r: -11 },
];
function SortObj({ it }: { it: SortItem }) {
  if (it.obj === 'book') return <div class="so-book" style={{ '--c': it.col } as any}><b>{it.label}</b></div>;
  if (it.obj === 'cal') return <div class="so-cal"><b>{it.sub}</b><span>{it.label}</span></div>;
  if (it.obj === 'sticky') return <div class="so-sticky"><span>{it.label}</span></div>;
  if (it.obj === 'grade') return <div class="so-grade"><b>{it.label}</b><span>{it.sub}</span></div>;
  if (it.obj === 'card') return <div class="so-card" style={{ '--c': it.col } as any}><b>{it.label}</b><span>{it.sub}</span></div>;
  if (it.obj === 'slip') return <div class="so-slip"><b>{it.label}</b><i /><i /><em>Sign here ____</em></div>;
  return <div class="so-sheet"><b>{it.label}</b><i /><i /><i /><i /></div>;
}
function Sort() {
  return (
    <div class="lp-intro so" aria-hidden="true">
      <div class="so-list">
        {SORT.map((it, n) => (
          <div key={n} class="so-item" style={{ '--x': it.x + 'vw', '--y': it.y + 'vh', '--r': it.r + 'deg', '--n': n, '--c': it.col } as any}>
            <div class="so-obj"><SortObj it={it} /></div>
            <div class="so-row"><i /><span><b>{it.cls}</b>{it.task}</span><em>{it.due}</em></div>
          </div>
        ))}
      </div>
      <Logo cls="lp-intro-logo so-logo" />
    </div>
  );
}

/* Merge: four sources pop up in the corners (Classroom, Calendar, Grades, Notes). Each sends a stream of labeled chips
   along a curve into one card in the middle, which fills up row by row; then the sources fold in too and the card
   becomes the wordmark. A curve = outer element moving in x with one easing, inner in y with another. */
const MG_SRC = [
  { name: 'Classroom', icon: 'M4 6h16v10H4z M8 20h8 M12 16v4', col: '#2f7d4f', x: -1, y: -1, chips: ['Lab report', 'Read ch. 6', 'Essay draft', 'Worksheet 4'] },
  { name: 'Calendar', icon: 'M4 6h16v14H4z M4 10h16 M8 3v5 M16 3v5', col: '#2f62c8', x: 1, y: -1, chips: ['Mon 14', 'Field trip', 'Quiz Fri', 'Game Thu'] },
  { name: 'Grades', icon: 'M5 20V12 M10 20V7 M15 20v-6 M20 20V4', col: '#be185d', x: -1, y: 1, chips: ['A−', 'B+ Spanish', '94%', 'A Bio'] },
  { name: 'Notes', icon: 'M6 3h9l4 4v14H6z M9 11h7 M9 15h7', col: '#d97706', x: 1, y: 1, chips: ['Vocab list', 'Ch. 4 notes', 'To-do', 'Formulas'] },
];
function Merge() {
  return (
    <div class="lp-intro mg" aria-hidden="true">
      {MG_SRC.map((s, i) => (
        <div key={s.name} class="mg-src" style={{ '--sx': s.x, '--sy': s.y, '--c': s.col, '--i': i } as any}>
          <div class="mg-tile"><svg viewBox="0 0 24 24"><path d={s.icon} /></svg><b>{s.name}</b></div>
        </div>
      ))}
      {MG_SRC.flatMap((s, i) => s.chips.map((c, k) => (
        <div key={s.name + k} class="mg-fx" style={{ '--sx': s.x, '--sy': s.y, '--d': (.5 + k * .2 + i * .05) + 's' } as any}>
          <div class="mg-fy"><span class="mg-chip" style={{ '--c': s.col } as any}>{c}</span></div>
        </div>
      )))}
      <div class="mg-core">{Array.from({ length: 8 }, (_, k) => { const src = MG_SRC[k % 4]; return <i key={k} style={{ '--k': k, '--c': src.col } as any}><b>{src.name}</b>{src.chips[k >> 2]}</i>; })}</div>
      <Logo cls="lp-intro-logo mg-logo" />
    </div>
  );
}

/* Puzzle: fifteen scattered tiles, each one thing from the week (a lab, a quiz, a grade, practice), spin through the
   air and lock into place one by one, from the middle out, until they form one tidy week. Then the week shrinks into
   the wordmark. */
const PZ_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const PZ_COL: Record<string, string> = { Bio: '#2f7d4f', Chem: '#2f62c8', Hist: '#c2410c', Alg: '#be185d', Span: '#d97706', Club: '#6d28d9' };
const PZ_TILES = [
  ['Bio', 'Read ch. 6'], ['Chem', 'Lab report'], ['Hist', 'Essay outline'], ['Alg', 'Test'], ['Span', 'Vocab quiz'],
  ['Alg', 'Problem set'], ['Club', 'Robotics 4pm'], ['Bio', 'Field trip'], ['Chem', 'A− graded'], ['Hist', 'Read 40–52'],
  ['Span', 'Oral practice'], ['Hist', 'Map quiz'], ['Alg', 'Study group'], ['Club', 'Game 6pm'], ['Bio', 'Lab due'],
].map(([cls, task], n) => {
  const c = n % 5, r = Math.floor(n / 5), d = Math.abs(c - 2) + Math.abs(r - 1);
  const a = (n * 137.5) * Math.PI / 180, rad = 30 + ((n * 37) % 14);
  return { cls, task, c, r, order: d * 3 + (n % 3), mx: Math.cos(a) * rad * 1.2, my: Math.sin(a) * rad, mr: ((n * 97) % 360) - 180 };
});
function Puzzle() {
  return (
    <div class="lp-intro pz" aria-hidden="true">
      <div class="pz-week">
        <div class="pz-frame" />
        {PZ_DAYS.map((d, c) => <b key={d} class="pz-day" style={{ '--c': c } as any}>{d}</b>)}
        {PZ_TILES.map((t, n) => (
          <div key={n} class="pz-tile" style={{ '--c': t.c, '--r': t.r, '--o': t.order, '--mx': t.mx + 'vw', '--my': t.my + 'vh', '--mr': t.mr + 'deg', '--k': PZ_COL[t.cls] } as any}>
            <b>{t.cls}</b><span>{t.task}</span>
          </div>
        ))}
      </div>
      <Logo cls="lp-intro-logo pz-logo" />
    </div>
  );
}

/* Desk: a messy desk seen from above (textbooks, a worksheet, a quiz sticky, a grade, a calendar page, a pencil).
   A maroon folder slides in, everything glides into it, the cover swings shut, and the wordmark is stamped on it. */
const DESK = [
  { it: SORT[0], x: -30, y: -22, r: -18 }, { it: SORT[3], x: 29, y: 20, r: 14 }, { it: SORT[2], x: 24, y: -24, r: 8 },
  { it: SORT[6], x: -26, y: 22, r: -9 }, { it: SORT[7], x: -6, y: -30, r: 12 }, { it: SORT[1], x: 4, y: 30, r: -7 }, { it: SORT[5], x: 36, y: -2, r: 20 },
];
function Desk() {
  return (
    <div class="lp-intro dk" aria-hidden="true">
      <div class="dk-folder"><div class="dk-back" /></div>
      {DESK.map((d, n) => (
        <div key={n} class="dk-item" style={{ '--x': d.x + 'vw', '--y': d.y + 'vh', '--r': d.r + 'deg', '--n': n } as any}><SortObj it={d.it} /></div>
      ))}
      <i class="dk-pencil" />
      <div class="dk-cover"><Logo cls="lp-intro-logo dk-logo" /></div>
    </div>
  );
}

/* Ink bloom: maroon ink blooms through water from the middle of the screen (a WebGL shader: domain-warped noise),
   fills it, and the wordmark surfaces out of it. The shader's clock is the CSS custom property --t, animated on the
   canvas, so it pauses and seeks with the rest of the page's animations. */
const INK_FRAG = `precision highp float;
uniform vec2 R; uniform float T;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float v = 0., a = .5; mat2 m = mat2(1.6, 1.2, -1.2, 1.6); for (int i = 0; i < 5; i++) { v += a * n(p); p = m * p; a *= .5; } return v; }
void main(){
  vec2 p = (gl_FragCoord.xy - .5 * R) / min(R.x, R.y);
  float t = T, grow = smoothstep(0., 2.1, t);
  vec2 sp = p * (2.2 - grow * .7);
  vec2 q = vec2(fbm(sp + vec2(0., t * .35)), fbm(sp + vec2(5.2, 1.3) - t * .3));
  vec2 r = vec2(fbm(sp + 3.5 * q + vec2(1.7, 9.2) + t * .45), fbm(sp + 3.5 * q + vec2(8.3, 2.8) - t * .4));
  float f = fbm(sp + 3.2 * r);
  float rad = pow(grow, .8) * (.75 + .45 * max(R.x, R.y) / min(R.x, R.y));
  float d = length(p * vec2(1., 1.1)) + (f - .5) * (.55 + grow * .3) + (length(r) - .6) * .35;
  float ink = smoothstep(rad, rad - .2, d);
  float veil = smoothstep(rad + .35, rad - .05, d);
  vec3 paper = vec3(.957, .937, .91), maroon = vec3(.62, .086, .19), deep = vec3(.27, .02, .07), rose = vec3(.86, .32, .40);
  vec3 c = mix(maroon, deep, smoothstep(.35, .85, f + q.x * .3));
  c = mix(c, rose, smoothstep(.55, .95, r.y) * .35 * (1. - smoothstep(1.6, 2.4, t)));
  vec3 col = mix(paper, mix(paper, rose, .25 + f * .2), veil * (1. - ink));
  col = mix(col, c, ink);
  col = mix(col, maroon * (.82 + .35 * f), smoothstep(1.9, 2.7, t) * .55);
  col *= 1. - .25 * smoothstep(.4, 1.4, length(p)) * ink;
  gl_FragColor = vec4(col, 1.);
}`;
function InkBloom() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!; const gl = cv.getContext('webgl', { preserveDrawingBuffer: true, antialias: false });
    if (!gl) { cv.classList.add('ib-none'); return; }
    const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const pr = gl.createProgram()!;
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, 'attribute vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }'));
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, INK_FRAG)); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { cv.classList.add('ib-none'); return; }
    gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(pr, 'a'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    const uR = gl.getUniformLocation(pr, 'R'), uT = gl.getUniformLocation(pr, 'T');
    const scale = Math.min(devicePixelRatio || 1, 2) * .6;
    let raf = 0;
    const draw = () => {
      const w = Math.round(cv.clientWidth * scale), hh = Math.round(cv.clientHeight * scale);
      if (cv.width !== w || cv.height !== hh) { cv.width = w; cv.height = hh; gl.viewport(0, 0, w, hh); }
      gl.uniform2f(uR, w, hh); gl.uniform1f(uT, parseFloat(getComputedStyle(cv).getPropertyValue('--t')) || 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3); raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div class="lp-intro ib" aria-hidden="true">
      <canvas ref={ref} class="ib-cv" />
      <Logo cls="lp-intro-logo ib-logo" />
    </div>
  );
}

/* Headline slam: the headline hits one huge word at a time on black, the school photo showing through the letters,
   with hard cuts between words. Then the whole headline appears at full size and shrinks exactly onto the real
   headline on the page (the copy is laid out at the h1's own box and scaled up from there), and the black lifts. */
const HS_WORDS = ['All', 'of', 'school.', 'One', 'place.'];
function HeadlineSlam() {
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
  return (
    <div class="lp-intro hs" aria-hidden="true">
      {HS_WORDS.map((w, k) => <b key={w} class="hs-word" style={{ '--k': k, '--len': w.length } as any}>{w}</b>)}
      <div ref={ref} class="hs-final">{HS_WORDS.join(' ')}</div>
    </div>
  );
}

export const INTROS = {
  bands: { C: Bands, ms: 2600, shift: 0 },
  paper: { C: PaperStorm, ms: 3500, shift: 1.25 },
  bell: { C: BellRings, ms: 3300, shift: .85 },
  ink: { C: InkDrop, ms: 3300, shift: 1.05 },
  fly: { C: FlyThrough, ms: 3200, shift: .95 },
  locker: { C: Locker, ms: 3400, shift: 1.1 },
  sort: { C: Sort, ms: 3700, shift: 1.4 },
  merge: { C: Merge, ms: 3500, shift: 1.3 },
  puzzle: { C: Puzzle, ms: 3600, shift: 1.35 },
  desk: { C: Desk, ms: 3600, shift: 1.35 },
  bloom: { C: InkBloom, ms: 3500, shift: 1.3 },
  slam: { C: HeadlineSlam, ms: 3100, shift: .55 },
} as const;
export type IntroName = keyof typeof INTROS;
