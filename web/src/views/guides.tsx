/**
 * Ways into the guides (web/public/help) from inside the app: the one for the page that's open, a line on Today that
 * introduces them once, and search. They're pages of the site, so the demo and the desktop app open them too.
 */
import { updatePrefs } from '../data/actions';
import { profile } from '../data/store';
import { Icon } from '../ui/icons';
import { recapShowing } from './recap';
import { tourKey, toursOff, type TourKey } from './tour';

/** The front page: every guide, and quick answers. */
export const HELP = '/help/';

/** words: what someone might search for that isn't in the title. */
interface Guide { title: string; path: string; words: string }
export const GUIDES: Record<'start' | 'plan' | 'calendar' | 'grades' | 'fix' | 'look', Guide> = {
  start: { title: 'Get set up', path: '/help/get-started', words: 'connect google classroom school blocks blocked install app iphone' },
  plan: { title: 'Plan your work', path: '/help/plan-your-work', words: 'today list move missing hide spread heavy week task folder recap' },
  calendar: { title: 'Use the calendar', path: '/help/calendar', words: 'event repeat invite study time google calendar 7-day' },
  grades: { title: 'Understand your grades', path: '/help/grades', words: 'gpa what if quarters semesters weights total points past years insights' },
  fix: { title: 'Fix a grade', path: '/help/fix-a-grade', words: 'wrong missing score category gradebook weights' },
  look: { title: 'Make it yours', path: '/help/make-it-yours', words: 'theme dark mode color photo rename hide class dashboard tutorial settings' },
};
const FOR: Partial<Record<TourKey, Guide>> = {
  dashboard: GUIDES.look, today: GUIDES.plan, notes: GUIDES.plan, recap: GUIDES.plan, calendar: GUIDES.calendar,
  grades: GUIDES.grades, insights: GUIDES.grades, class: GUIDES.fix, settings: GUIDES.look,
};
export const guideFor = (key: TourKey | null): Guide | null => (key && FOR[key]) || null;

/** A link to a guide, in a new tab so the page someone is stuck on stays open. */
export const GuideLink = ({ to = HELP, children }: { to?: string; children: string }) =>
  <a class="link" href={to} target="_blank" rel="noopener">{children}</a>;

/**
 * On Today, until it's opened or closed once: the guides exist. It waits for Today's tutorial to be over, and for the
 * weekly recap's line, so there's never more than one of these at a time.
 */
export function GuideLine() {
  const tips = profile.value?.prefs?.tips ?? {};
  if (tips.guides || !(tips['tour:today'] || toursOff()) || tourKey() !== 'today' || recapShowing()) return null;
  const seen = () => updatePrefs({ tips: { ...tips, guides: true } });
  return (
    <div class="recap-line fade-in">
      <a href={HELP} target="_blank" rel="noopener" onClick={seen}><Icon name="help" /><span class="grow"><b>Not sure how something works?</b><small>There's a short guide for it. Find them any time under ? at the top.</small></span><Icon name="chevron" /></a>
      <button class="iconbtn" aria-label="Hide this" onClick={seen}><Icon name="close" /></button>
    </div>
  );
}
