/**
 * The home page opening (views/landing.tsx), played every time the signed-out home page opens. It covers the page,
 * plays, then gets out of the way while the hero arrives; `shift` delays the hero's entrance to match and `ms` is
 * when it's removed. Earlier options (paper storm, ink bloom and others) are in git history (PRs 29–60).
 */
import { useLayoutEffect, useRef } from 'preact/hooks';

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
  slam: { C: HeadlineSlam, ms: 3100, shift: .55 },
};
export type IntroName = keyof typeof INTROS;
