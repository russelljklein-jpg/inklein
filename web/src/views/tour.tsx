/**
 * The guided tour: short pop-ups that point at the real thing, the first time you open each page.
 * Skip any time. The ? button replays the tour for the page you're on; Settings replays all of them.
 */
import { signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import { updatePrefs } from '../data/actions';
import { profile } from '../data/store';
import { page, type Page } from '../lib/look';
import { route } from '../ui/router';

interface Step { sel: string; title: string; text: string }
type TourKey = Page | 'class';

const TOURS: Partial<Record<TourKey, Step[]>> = {
  today: [
    { sel: '.task:not(.done):not(.folder) .t-body', title: 'Tap a task to edit it', text: 'Change the day you\'ll do it, how long it takes, or open it in Classroom. Hold it (or right-click) for quick actions.' },
    { sel: '.task:not(.done) .check', title: 'Check it off', text: 'Done? Tap the box. It slides into Completed.' },
    { sel: '.task:not(.done) .handle', title: 'Drag to move', text: 'Drag ≡ to another day or up and down the list. The due date never changes.' },
    { sel: '.task:not(.done) .t-stats', title: 'Time and grade', text: 'How long it takes (and how hard), and how much of the class grade it\'s worth.' },
    { sel: '.day-load', title: 'How busy each day is', text: 'The bars fill as a day fills up. Red means a heavy day.' },
    { sel: '.fab', title: 'Add things', text: 'Add your own task, a note, or a folder for the parts of a big assignment.' },
  ],
  calendar: [
    { sel: '.cal-allday', title: 'Due dates', text: 'Everything due that day. Check them off here and Today updates too.' },
    { sel: '.tools', title: 'Two planning tools', text: 'Spread out my work changes which day you do things. Find study times puts blocks on your calendar.' },
    { sel: '.cal-col', title: 'Add time', text: 'Tap an empty time to add study time or an event. Drag a block to move it; drag its bottom edge to make it longer.' },
  ],
  grades: [
    { sel: '.class-row', title: 'Your classes', text: 'Tap one to see how the grade is worked out and try scores on work that isn\'t graded yet.' },
  ],
  class: [
    { sel: '.standing', title: 'Where you stand', text: 'Your grade between the cutoff below and the one above.' },
    { sel: '.cats', title: 'Each category', text: 'What each part of the grade is, and how much it counts.' },
    { sel: '.whatif', title: 'What if', text: 'Slide or type a score on work that isn\'t graded yet. Your real grade doesn\'t change.' },
    { sel: '.docs-line', title: 'How it\'s graded', text: 'Inklein sets this up by itself from the class\'s course documents, and adds homework it finds in them. You don\'t need to do anything.' },
    { sel: '.class-hero .btn', title: 'Something wrong?', text: 'If a grade looks off, fix it from here: weights, the syllabus, a missing grade.' },
  ],
  notes: [
    { sel: '.folder-tasks', title: 'A folder', text: 'The parts of a big job (its tasks) and its notes, together.' },
    { sel: '.page-grid', title: 'Notes', text: 'Type right into any note. It saves as you go.' },
  ],
  insights: [
    { sel: '.gchart', title: 'Grades over time', text: 'Drag along the chart to see each class on that day.' },
    { sel: '.helps', title: 'What would help most', text: 'The few things that would move your grades the most right now.' },
  ],
};

export const tour = signal<{ key: TourKey; i: number } | null>(null);
const tips = () => profile.value?.prefs?.tips ?? {};
export const tipsOff = () => !!tips().off;
const markSeen = (key: TourKey) => updatePrefs({ tips: { ...tips(), ['tour:' + key]: true } });
export const tourKey = (): TourKey => (route.value.parts[0] === 'grades' && route.value.parts[1] ? 'class' : page.value);
export const hasTour = () => !!TOURS[tourKey()];
export function startTour(key: TourKey = tourKey()) { if (TOURS[key]) tour.value = { key, i: 0 }; }
export function replayAll() { const t = { ...tips() }; for (const k of Object.keys(t)) if (k.startsWith('tour:')) delete t[k]; delete t.off; updatePrefs({ tips: t }); }
export function setTipsOff(off: boolean) { updatePrefs({ tips: { ...tips(), off } }); }

/** Start a page's tour the first time it's opened (after the page has settled). */
export function useAutoTour() {
  const key = tourKey();
  useEffect(() => {
    if (tipsOff() || tips()['tour:' + key] || !TOURS[key]) return;
    const id = setTimeout(() => { if (!tour.value && TOURS[key]!.some(s => document.querySelector(s.sel))) startTour(key); }, 1300);
    return () => clearTimeout(id);
  }, [key]);
}

export function TourHost() {
  const t = tour.value;
  const [rect, setRect] = useState<DOMRect | null>(null);
  const steps = t ? TOURS[t.key] ?? [] : [];
  const step = t ? steps[t.i] : null;
  const find = () => step ? [...document.querySelectorAll<HTMLElement>(step.sel)].find(n => n.offsetParent !== null) ?? null : null;
  useLayoutEffect(() => {
    if (!step) return;
    const el = find();
    if (!el) { next(); return; }
    const r0 = el.getBoundingClientRect();
    if (r0.top < 80 || r0.bottom > innerHeight - 160) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const upd = () => setRect(find()?.getBoundingClientRect() ?? null);
    upd();
    const id = setInterval(upd, 120);
    addEventListener('resize', upd);
    return () => { clearInterval(id); removeEventListener('resize', upd); };
  }, [t?.key, t?.i]);
  if (!t || !step || !rect) return null;
  function next() { if (!t) return; if (t.i + 1 < steps.length) tour.value = { ...t, i: t.i + 1 }; else finish(); }
  function back() { if (t && t.i > 0) tour.value = { ...t, i: t.i - 1 }; }
  function finish() { if (t) markSeen(t.key); tour.value = null; setRect(null); }
  // Keep the whole tip on screen: below the thing if it fits, else above, else pinned to the bottom.
  const pad = 6, tipH = 200, bottomBar = 80;
  const below = rect.bottom + pad + 12 + tipH < innerHeight - bottomBar, above = rect.top - pad - 12 - tipH > 8;
  const pinned = !below && !above;
  const tipW = Math.min(340, innerWidth - 24);
  const left = pinned ? (innerWidth - tipW) / 2 : Math.min(Math.max(12, rect.left + rect.width / 2 - tipW / 2), innerWidth - tipW - 12);
  const arrow = Math.min(Math.max(18, rect.left + rect.width / 2 - left), tipW - 18);
  const place = pinned ? { bottom: bottomBar + 12 } : below ? { top: rect.bottom + pad + 12 } : { bottom: innerHeight - rect.top + pad + 12 };
  return (
    <div class="tour" role="dialog" aria-label={step.title} aria-live="polite">
      <div class="tour-spot" style={{ top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} />
      <div class={'tour-tip ' + (pinned ? 'pinned' : below ? 'below' : 'above')} key={t.key + t.i} style={{ left, width: tipW, ...place, '--ax': arrow + 'px' }}>
        <div class="tour-prog" aria-label={`Step ${t.i + 1} of ${steps.length}`}>{steps.map((_, k) => <i key={k} class={k <= t.i ? 'on' : ''} />)}<button class="tour-skip" onClick={finish}>Skip</button></div>
        <b>{step.title}</b>
        <p>{step.text}</p>
        <div class="row">
          {t.i > 0 ? <button class="btn small" onClick={back}>Back</button> : <span />}
          <span class="grow" />
          <button class="btn small primary" onClick={next} autoFocus>{t.i + 1 < steps.length ? 'Continue' : 'Finish'}</button>
        </div>
      </div>
    </div>
  );
}
