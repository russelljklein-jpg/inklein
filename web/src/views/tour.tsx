/**
 * Page tutorials. Each page has its own short one, shown the first time that page is opened and has something on it.
 * It points at the real things on that page, never moves to another page, and leaves out anything not on screen.
 * Skip ends that page's; "Skip the tour" at the end of setup, or the ? menu, turns them all off. The ? menu replays
 * the open page's any time.
 */
import { signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import { updatePrefs } from '../data/actions';
import { profile, toast } from '../data/store';
import type { Prefs } from '../data/types';
import { page, type Page } from '../lib/look';
import { route } from '../ui/router';
import { guideFor } from './guides';

/** sel: where to point (a CSS list; the first one on screen wins). */
interface Step { sel: string; title: string; text: string }
export type TourKey = Page | 'class' | 'dashboard' | 'recap';

/** Five steps at most, and the first one is the page's main thing: a tutorial waits to open until that is on screen. */
const TOURS: Record<TourKey, Step[]> = {
  dashboard: [
    { sel: '.dash-w', title: 'Everything at a glance', text: 'Your day, your week and your grades together. Tap anything to open it. Pick the panels and their order in Settings, under General.' },
  ],
  today: [
    { sel: '.task:not(.done):not(.folder) .t-body', title: 'Your work, by day', text: 'Everything from Classroom, plus homework found in your course documents. Tap one for its instructions, or to enter a grade.' },
    { sel: '.task:not(.done) .check', title: 'Check it off', text: 'Turning it in on Classroom checks it off here too.' },
    { sel: '.task:not(.done) .handle', title: 'Drag to plan', text: 'Move work to the day you\'ll do it. The due date never changes.' },
    { sel: '.fab', title: 'Add your own', text: 'A task, a note, or a folder for the parts of a big assignment.' },
    { sel: 'button[aria-label="Help and tips"]', title: 'Stuck? Start here', text: 'Short guides for everything in Inklein, and quick answers. It also shows this tutorial again.' },
  ],
  calendar: [
    { sel: '.cal-views', title: 'Day, week or month', text: 'Pick how much you see at once.' },
    { sel: '.cal-allday', title: 'Everything in one place', text: 'What\'s due is up here. Your Google Calendar, classes and study time are below: tap an empty time to add something, or drag a block to move it.' },
    { sel: '.cal-todo', title: 'To-do list', text: 'Show what\'s due beside the calendar, and check it off there.' },
    { sel: '.cal-plan', title: 'Let Inklein plan it', text: 'Spread work out over the week, or find study times in the gaps.' },
  ],
  grades: [
    { sel: '.class-row', title: 'Every class\'s grade', text: 'Worked out the way your teacher grades. Tap a class to see what\'s behind it.' },
    { sel: '.gpa', title: 'Your GPA', text: 'This year\'s comes from these grades. Add past years to see all of high school.' },
    { sel: '.hero a[href$="/settings/classes"]', title: 'Choose your classes', text: 'Hide a class you don\'t need, or rename one.' },
  ],
  class: [
    { sel: '.grade-hero', title: 'Your grade right now', text: 'For the current quarter or semester, when the class has them.' },
    { sel: '.cats, .stds', title: 'What counts', text: 'Each part of the grade, how much it\'s worth and how you\'re doing in it.' },
    { sel: '.whatif', title: 'What if', text: 'Try a score on work that isn\'t graded yet and see what your grade would be. Nothing is saved.' },
    { sel: '.fix-grade', title: 'Something looks off?', text: 'Start here to fix a wrong grade, a missing one, or how the class is graded.' },
  ],
  notes: [
    { sel: '.folder-tasks', title: 'A folder', text: 'The parts of a big assignment, with its notes underneath.' },
    { sel: '.page-grid', title: 'Notes', text: 'Type right into any note. It saves as you go.' },
  ],
  insights: [
    { sel: '.gchart', title: 'Grades over time', text: 'Every class on one chart, over the letter it falls in. Tap a class, then drag the end of its line to see what score gets you there.' },
    { sel: '.helps', title: 'What would help most', text: 'Open one to try a score on it, add study time, or deal with missing work.' },
    { sel: '.dc-bars', title: 'Your workload', text: 'Tap a day to see its work. Drag work onto a lighter day; the due date never changes.' },
  ],
  recap: [
    { sel: '.recap-ahead', title: 'Coming up', text: 'What\'s due next and what\'s worth knowing about it. Tap anything to open it.' },
    { sel: '.recap-back', title: 'Looking back', text: 'How a past week, month or school year went. The arrows go further back.' },
  ],
  settings: [
    { sel: '.settings nav a[href$="/settings/look"]', title: 'Make it yours', text: 'Themes, colors and photos.' },
    { sel: '.settings nav a[href$="/settings/connections"]', title: 'Google', text: 'What Inklein is connected to. If something stops syncing, reconnect it here.' },
    { sel: '.settings nav a[href$="/settings/classes"]', title: 'Classes', text: 'Rename or hide classes, and set class times, quarters and semesters.' },
    { sel: '.settings nav a[href$="/settings/planning"]', title: 'Study hours', text: 'How long you want to work each day. Your plan is built around it.' },
  ],
};

export const tour = signal<{ key: TourKey; list: Step[]; i: number } | null>(null);
const tips = () => profile.value?.prefs?.tips ?? {};
/** No page shows its tutorial by itself. `tutorial` is from when one long tutorial covered every page: done or skipped. */
export const toursOff = () => !!tips().off || !!tips().tutorial;
/** The tutorial for the page that's open, if it has one. */
export const tourKey = (): TourKey | null => {
  const [top, sub] = route.value.parts;
  if (top === 'admin' || (top === 'recap' && sub)) return null;
  if (top === 'dashboard' || top === 'recap') return top;
  return top === 'grades' && sub ? 'class' : page.value;
};
const findSel = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].find(n => (n.offsetParent !== null && !n.closest('.shut > .collapse')) || getComputedStyle(n).position === 'fixed') ?? null;

/** Show a page's tutorial: only the steps whose thing is on screen (a class with no grades yet has fewer). */
export function startTour(key: TourKey | null = tourKey()) {
  if (!key) return;
  const list = TOURS[key].filter(s => findSel(s.sel));
  if (list.length) tour.value = { key, list, i: 0 };
  else toast('Nothing to show on this page yet. Try again once your classes are in.');
}
/** The preferences of someone who skipped the tour in setup: no page shows its tutorial by itself (the ? menu still has it). */
export const skippedPrefs = (): Prefs => ({ ...(profile.value?.prefs ?? {}), tips: { ...tips(), off: true } });
export const turnToursOff = () => updatePrefs({ tips: { ...tips(), off: true } });
/** Every page shows its tutorial again the next time it's opened. */
export function replayAll() {
  updatePrefs({ tips: Object.fromEntries(Object.entries(tips()).filter(([k]) => k !== 'off' && k !== 'tutorial' && !k.startsWith('tour:'))) });
  toast('Each page will show its tutorial the next time you open it');
}

/** A page's tutorial the first time it's opened, once its main thing has loaded and nothing else is open on top. */
export function useAutoTour() {
  const key = tourKey();
  useEffect(() => {
    if (tour.value && tour.value.key !== key) tour.value = null;   // Back, or a link: the other page's things are gone
    if (!key) return;
    const wanted = () => !toursOff() && !tips()['tour:' + key];
    if (!wanted()) return;
    let tries = 0;
    const id = setInterval(() => {
      if (tour.value || !wanted() || ++tries > 30) { clearInterval(id); return; }
      if (document.querySelector('.modal-wrap, .panel, .scrim') || !findSel(TOURS[key][0].sel)) return;
      clearInterval(id); startTour(key);
    }, 1300);
    return () => clearInterval(id);
  }, [key]);
}

export function TourHost() {
  const t = tour.value;
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [ready, setReady] = useState(false);
  const step = t ? t.list[t.i] : null;
  const find = () => step ? findSel(step.sel) : null;
  useLayoutEffect(() => {
    if (!t) return;
    setReady(false); setRect(null);
    let alive = true, waited = 0, id: ReturnType<typeof setInterval> | null = null;
    // If the thing went away since the tutorial opened, give it a moment, then show the tip in the middle.
    const look = () => {
      if (!alive) return;
      const el = find();
      if (el || waited >= 1200) {
        if (el) {
          const r0 = el.getBoundingClientRect();
          if (r0.top < 80 || r0.bottom > innerHeight - 160) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
        setRect(el?.getBoundingClientRect() ?? null); setReady(true);
        id = setInterval(() => setRect(find()?.getBoundingClientRect() ?? null), 120);
        return;
      }
      waited += 100; setTimeout(look, 100);
    };
    look();
    const upd = () => setRect(find()?.getBoundingClientRect() ?? null);
    addEventListener('resize', upd);
    return () => { alive = false; if (id) clearInterval(id); removeEventListener('resize', upd); };
  }, [t?.i, t?.list]);
  // Escape ends it, like Skip.
  useEffect(() => {
    if (!t) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') skip(); };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, [!!t]);
  if (!t || !step || !ready) return null;
  const n = t.list.length, guide = guideFor(t.key);
  function next() { if (!t) return; if (t.i + 1 < n) tour.value = { ...t, i: t.i + 1 }; else finish(); }
  function back() { if (t && t.i > 0) tour.value = { ...t, i: t.i - 1 }; }
  /** Finished or skipped: this page's doesn't show by itself again. Other pages keep theirs. */
  function finish() { if (!t) return; updatePrefs({ tips: { ...tips(), ['tour:' + t.key]: true } }); tour.value = null; setRect(null); }
  function skip() {
    const more = !toursOff();
    finish();
    if (more) toast('Skipped. Stuck later? The guides are under ? at the top.', { action: { label: 'Turn all off', run: turnToursOff } });
  }
  // Keep the whole tip on screen: below the thing if it fits, else above, else in the middle (or pinned to the bottom).
  const pad = 6, tipH = 210, bottomBar = 80;
  const tipW = Math.min(360, innerWidth - 24);
  const below = !!rect && rect.bottom + pad + 12 + tipH < innerHeight - bottomBar, above = !!rect && rect.top - pad - 12 - tipH > 8;
  const middle = !rect, pinned = !middle && !below && !above;
  const left = middle || pinned ? (innerWidth - tipW) / 2 : Math.min(Math.max(12, rect!.left + rect!.width / 2 - tipW / 2), innerWidth - tipW - 12);
  const arrow = rect ? Math.min(Math.max(18, rect.left + rect.width / 2 - left), tipW - 18) : 0;
  const place = middle ? { top: Math.max(80, innerHeight / 2 - tipH / 2) } : pinned ? { bottom: bottomBar + 12 } : below ? { top: rect!.bottom + pad + 12 } : { bottom: innerHeight - rect!.top + pad + 12 };
  return (
    <div class={'tour' + (middle ? ' dim' : '')} role="dialog" aria-label={step.title} aria-live="polite">
      {rect && <div class="tour-spot" style={{ top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} />}
      <div class={'tour-tip ' + (middle || pinned ? 'pinned' : below ? 'below' : 'above')} key={t.i} style={{ left, width: tipW, ...place, '--ax': arrow + 'px' }}>
        <div class="tour-prog" aria-label={`Step ${t.i + 1} of ${n}`}>
          {t.list.map((_, k) => <i key={k} class={k <= t.i ? 'on' : ''} />)}
          <button class="tour-skip" onClick={skip}>Skip</button>
        </div>
        <b>{step.title}</b>
        <p>{step.text}</p>
        <div class="row">
          {t.i > 0 ? <button class="btn small" onClick={back}>Back</button> : <span />}
          <span class="grow" />
          {t.i + 1 === n && guide && <a class="link small" href={guide.path} target="_blank" rel="noopener">Read the guide</a>}
          <button class="btn small primary" onClick={next} autoFocus>{t.i + 1 < n ? 'Next' : 'Done'}</button>
        </div>
      </div>
    </div>
  );
}
