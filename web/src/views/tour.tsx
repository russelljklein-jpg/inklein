/**
 * The tutorial. "Show me around" (end of setup, or the ? menu) walks through the whole app, page by page: what each
 * thing is and how it helps, pointing at the real thing. A tip whose thing isn't on screen yet (no tasks, no grades)
 * still shows, in the middle, so nothing gets skipped. Each page also has its own short set of tips, shown the first
 * time the page is opened by someone who hasn't seen the tutorial. Skip ends all of it; the ? button replays it.
 */
import { signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import { updatePrefs, updateProfile } from '../data/actions';
import { profile } from '../data/store';
import type { Prefs } from '../data/types';
import { page, type Page } from '../lib/look';
import { visibleCourses } from '../lib/derive';
import { go, route } from '../ui/router';

/** sel: where to point (a CSS list; the first one on screen wins). at: the page it's on, when not the tour's own page. */
interface Step { sel?: string; at?: string; title: string; text: string }
type TourKey = Page | 'class';

const TOURS: Partial<Record<TourKey, Step[]>> = {
  today: [
    { title: 'Welcome to Inklein', text: 'A quick look at everything it does, about two minutes. Skip any time. The ? button at the top shows it again.' },
    { sel: '.updated', title: 'It keeps itself up to date', text: 'Inklein syncs Google Classroom, your calendar, your course documents and your teachers\' gradebooks by itself: when you open it, every couple of minutes while it\'s open, and in the background when it isn\'t. You never need to press sync. This line says when it last did.' },
    { sel: '.task:not(.done):not(.folder) .t-body', title: 'Your work, by day', text: 'Every assignment from Classroom, plus homework Inklein finds in your syllabi. Tap one to see the instructions, plan it, open it in Classroom, or enter a grade.' },
    { sel: '.task:not(.done) .check', title: 'Check it off', text: 'Done? Tap the box. Turning it in on Classroom checks it off here too.' },
    { sel: '.task:not(.done) .handle', title: 'Drag to plan', text: 'Drag ≡ to another day, or up and down the list. That changes when you\'ll do it; the due date never moves. Hold a task (or right-click) for quick actions.' },
    { sel: '.task:not(.done) .t-stats', title: 'Time and what it\'s worth', text: 'About how long it takes, and how much of the class grade it\'s worth. In a standards class like Bio, it shows which standards it scores instead.' },
    { sel: '.day-load, .week-load', title: 'How busy each day is', text: 'The bars fill as a day fills up, against the study hours you set. Red means a heavy day.' },
    { sel: '.week-tools, .spread-btn', title: 'Even out a heavy week', text: 'When some days are much busier than others, Spread out this week moves work to lighter days, always before it\'s due.' },
    { sel: '.fab', title: 'Add anything', text: 'Your own task, a note, or a folder for the parts of a big assignment. Inklein guesses the class, category and time from the name.' },
    { sel: 'button[aria-label="Notes"]', title: 'Notes', text: 'Quick notes and folders, one tap away on every page. Press N on a keyboard.' },
    { sel: 'button[aria-label="Search"]', title: 'Search', text: 'Find any assignment, note or class. Press / on a keyboard.' },
    { sel: 'button[aria-label^="Updates"]', title: 'Updates', text: 'New work, new grades, changed deadlines, and what Inklein set up by itself, like a class\'s grading or a gradebook it found.' },
    { sel: '.tabbar', title: 'Four sections', text: 'Today, Calendar, Grades and Insights. Each tab shows one live fact, like how many tasks are left today.' },
  ],
  calendar: [
    { sel: '.cal-allday', title: 'Due dates', text: 'Everything due that day. The To-do button lists the whole week to check off, and Today updates too.' },
    { sel: '.cal-col', title: 'Your calendar and study time', text: 'Your Google Calendar and class times, with your study plan on top. Tap an empty time to add study time or an event. Drag a block to move it, or drag its bottom edge to make it longer.' },
    { sel: '.cal-plan', title: 'Plan', text: 'Spread out my work changes which day you do things. Find study times puts study blocks in the gaps in your calendar, and can add them to Google Calendar.' },
  ],
  grades: [
    { sel: '.class-row', title: 'Every class\'s grade', text: 'Worked out the way your teacher grades it: weighted categories, points, or a department\'s standards. Inklein sets each class up by itself from Classroom and the course expectations.' },
    { sel: '.gpa', title: 'Your GPA', text: "This year's, from these grades. Add your past years to see all of high school." },
  ],
  class: [
    { sel: '.grade-hero', title: 'The grade', text: 'Your grade in this class right now, for the current quarter or semester when the class has them.' },
    { sel: 'section:has(.pb-name)', title: 'Quarters and semesters', text: 'Each grading period and how much it counts. Tap one to see just that part of the year.' },
    { sel: '.cats, .stds', title: 'What counts', text: 'Each category and its weight. In a standards class like Bio, each standard with the work that scores it, found from numbers like 2.1 in the assignment names.' },
    { sel: '.class-row, .tbl, .std-list', title: 'Every grade', text: 'Tap any row to open the assignment and see or change its grade.' },
    { sel: '.whatif', title: 'What if', text: 'Try a score on work that isn\'t graded yet and see the grade it would give. Nothing is saved.' },
    { sel: '.docs-line', title: 'Set up from the course documents', text: 'Inklein reads the course expectations and syllabus to set up the grading, and adds homework it finds in them. It checks them again on every sync, so changes show up by themselves.' },
    { sel: '.class-hero .btn', title: 'Something wrong?', text: 'If a grade looks off, fix it from here: the weights, a missing grade, the teacher\'s gradebook link, or grades pasted from another site.' },
  ],
  notes: [
    { sel: '.folder-tasks', title: 'A folder', text: 'The parts of a big job (its tasks) and its notes, together.' },
    { sel: '.page-grid', title: 'Notes', text: 'Type right into any note. It saves as you go.' },
  ],
  insights: [
    { sel: '.gchart', title: 'Grades over time', text: 'Every class on one chart, over the letter it falls in. Tap a class to see every assignment that moved it.' },
    { sel: '.helps', title: 'What would help most', text: 'The few things that would move your grades the most right now.' },
    { sel: '.impact', title: 'What\'s worth the most', text: 'Coming work ranked by how much it can change your grades.' },
  ],
  settings: [
    { at: '/settings/connections', sel: '.page .card, .page section', title: 'Google', text: 'Classroom, Calendar and Drive (for course documents and gradebooks). If something stops syncing, reconnect here.' },
    { at: '/settings/classes', sel: '.page .card, .page section', title: 'Classes', text: 'Rename or hide classes, set class times, and set your school\'s quarters and semesters once for every class.' },
    { at: '/settings/planning', sel: '.page .card, .page section', title: 'Study hours', text: 'How long you want to work each day. Inklein plans your days around it.' },
    { at: '/settings/look', sel: '.page .card, .page section', title: 'Look', text: 'Themes, colors and photos. Make it yours.' },
    { title: 'That\'s everything', text: 'Inklein keeps your work, grades and course documents up to date on its own. Tips for any page are under the ? button.' },
  ],
};

/** The whole tutorial, in order. The class step opens the first class. */
const ORDER: TourKey[] = ['today', 'calendar', 'grades', 'class', 'insights', 'settings'];
const HOME: Record<TourKey, () => string | null> = {
  today: () => '/', calendar: () => '/calendar', grades: () => '/grades', insights: () => '/insights', notes: () => null,
  class: () => { const c = visibleCourses.value[0]; return c ? `/grades/${c.id}` : null; },
  settings: () => '/settings/look',
};

interface Item { key: TourKey; step: Step }
export const tour = signal<{ list: Item[]; i: number; full: boolean } | null>(null);
const tips = () => profile.value?.prefs?.tips ?? {};
export const tipsOff = () => !!tips().off;
/** Everything seen (the tutorial finished or skipped): no page shows its tips by itself again. */
const allSeen = () => Object.fromEntries((Object.keys(TOURS) as TourKey[]).map(k => ['tour:' + k, true]));
const markSeen = (keys: TourKey[]) => updatePrefs({ tips: { ...tips(), ...Object.fromEntries(keys.map(k => ['tour:' + k, true])) } });
export const tourKey = (): TourKey => (route.value.parts[0] === 'grades' && route.value.parts[1] ? 'class' : page.value);
export const hasTour = () => !!TOURS[tourKey()];
/** One page's tips. */
export function startTour(key: TourKey = tourKey()) { const s = TOURS[key]; if (s) tour.value = { list: s.map(step => ({ key, step })), i: 0, full: false }; }
/** The whole tutorial, page by page. */
export function startTutorial() {
  const list = ORDER.filter(k => HOME[k]()).flatMap(key => (TOURS[key] ?? []).map(step => ({ key, step })));
  if (list.length) tour.value = { list, i: 0, full: true };
}
/** The preferences of someone who skipped the tutorial: nothing shows by itself again (the ? button still has it). */
export const skippedPrefs = (): Prefs => ({ ...(profile.value?.prefs ?? {}), tips: { ...tips(), ...allSeen(), tutorial: true } });
function skipTutorial() { tour.value = null; updateProfile({ prefs: skippedPrefs() }); }
export function replayAll() { const t = { ...tips() }; for (const k of Object.keys(t)) if (k.startsWith('tour:')) delete t[k]; delete t.off; delete t.tutorial; updatePrefs({ tips: t }); }
export function setTipsOff(off: boolean) { updatePrefs({ tips: { ...tips(), off } }); }

/** A page's tips the first time it's opened, for someone who hasn't done or skipped the tutorial. */
export function useAutoTour() {
  const key = tourKey();
  useEffect(() => {
    if (tipsOff() || tips().tutorial || tips()['tour:' + key] || !TOURS[key]) return;
    const id = setTimeout(() => { if (!tour.value && !tips().tutorial && TOURS[key]!.some(s => s.sel && document.querySelector(s.sel))) startTour(key); }, 1300);
    return () => clearTimeout(id);
  }, [key]);
}

const whereOf = (it: Item) => it.step.at ?? HOME[it.key]();
const here = () => location.hash.slice(1).split('?')[0] || '/';

export function TourHost() {
  const t = tour.value;
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [ready, setReady] = useState(false);
  const it = t ? t.list[t.i] : null;
  const step = it?.step ?? null;
  const find = () => step?.sel ? [...document.querySelectorAll<HTMLElement>(step.sel)].find(n => n.offsetParent !== null || getComputedStyle(n).position === 'fixed') ?? null : null;
  useLayoutEffect(() => {
    if (!t || !it) return;
    setReady(false); setRect(null);
    // The whole tutorial moves between pages; a page's own tips stay where they are.
    const to = t.full ? whereOf(it) : it.step.at ?? null;
    if (to && here() !== to) go(to);
    let alive = true, waited = 0, id: ReturnType<typeof setInterval> | null = null;
    // Wait for the thing to appear (a page that just opened draws in a moment). If it never does, the tip shows in the middle.
    const look = () => {
      if (!alive) return;
      const el = find();
      if (el || !step?.sel || waited >= 1200) {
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
    setTimeout(look, to && here() !== to ? 250 : 0);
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
  const n = t.list.length;
  function next() { if (!t) return; if (t.i + 1 < n) tour.value = { ...t, i: t.i + 1 }; else finish(); }
  function back() { if (t && t.i > 0) tour.value = { ...t, i: t.i - 1 }; }
  function finish() { if (!t) return; if (t.full) updatePrefs({ tips: { ...tips(), ...allSeen(), tutorial: true } }); else markSeen([...new Set(t.list.map(x => x.key))]); tour.value = null; setRect(null); }
  // Skip always ends everything: the rest of this page and every other page's tips.
  function skip() { skipTutorial(); setRect(null); }
  // Keep the whole tip on screen: below the thing if it fits, else above, else in the middle (or pinned to the bottom).
  const pad = 6, tipH = 210, bottomBar = 80;
  const tipW = Math.min(360, innerWidth - 24);
  const below = !!rect && rect.bottom + pad + 12 + tipH < innerHeight - bottomBar, above = !!rect && rect.top - pad - 12 - tipH > 8;
  const middle = !rect, pinned = !middle && !below && !above;
  const left = middle || pinned ? (innerWidth - tipW) / 2 : Math.min(Math.max(12, rect!.left + rect!.width / 2 - tipW / 2), innerWidth - tipW - 12);
  const arrow = rect ? Math.min(Math.max(18, rect.left + rect.width / 2 - left), tipW - 18) : 0;
  const place = middle ? { top: Math.max(80, innerHeight / 2 - tipH / 2) } : pinned ? { bottom: bottomBar + 12 } : below ? { top: rect!.bottom + pad + 12 } : { bottom: innerHeight - rect!.top + pad + 12 };
  const many = n > 8;
  return (
    <div class={'tour' + (middle ? ' dim' : '')} role="dialog" aria-label={step.title} aria-live="polite">
      {rect && <div class="tour-spot" style={{ top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} />}
      <div class={'tour-tip ' + (middle || pinned ? 'pinned' : below ? 'below' : 'above')} key={t.i} style={{ left, width: tipW, ...place, '--ax': arrow + 'px' }}>
        <div class="tour-prog" aria-label={`Step ${t.i + 1} of ${n}`}>
          {many ? <><span class="tour-bar"><i style={{ width: `${((t.i + 1) / n) * 100}%` }} /></span><small class="tour-n">{t.i + 1} of {n}</small></>
            : t.list.map((_, k) => <i key={k} class={k <= t.i ? 'on' : ''} />)}
          <button class="tour-skip" onClick={skip}>{t.full ? 'Skip tutorial' : 'Skip'}</button>
        </div>
        <b>{step.title}</b>
        <p>{step.text}</p>
        <div class="row">
          {t.i > 0 ? <button class="btn small" onClick={back}>Back</button> : <span />}
          <span class="grow" />
          <button class="btn small primary" onClick={next} autoFocus>{t.i + 1 < n ? 'Continue' : 'Finish'}</button>
        </div>
      </div>
    </div>
  );
}
