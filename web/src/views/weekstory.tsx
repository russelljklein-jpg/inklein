/**
 * The week as a story. Seven bars cut like the i in the wordmark stay on screen the whole way through and reshape for
 * each fact: the days of the week, the classes, the grades that moved, then next week. It plays by itself: tap the
 * right side to go on, the left to go back, hold to stop. Opened from Sunday's notification, Today and the recap.
 */
import { render, type ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { HEAT } from '@core/recap';
import { pctText } from '@core/priority';
import { profile } from '../data/store';
import { courseById, courseColor, courseGrades, courseShort, today } from '../lib/derive';
import { alerts, alertsBusy, checkAlerts, turnOnAlerts } from '../lib/alerts';
import { addDays, mins, weekdayLong } from '../lib/format';
import { createSound, type Cue } from '../lib/introSound';
import { storyOf, type Story } from '../lib/recap';
import { rows } from '../lib/work';
import { Wordmark } from '../ui/brand';
import { Icon } from '../ui/icons';
import { go } from '../ui/router';
import { weight } from './recap';
import { needLine } from './today';

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const signed = (v: number) => `${v > 0 ? '+' : '−'}${Number(Math.abs(v).toFixed(1))}`;
const MUTE = 'inklein.recapMuted', DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** v: 0 to 1 of the tallest. dim: not the one being talked about. */
interface Bar { v: number; name: string; value?: string; small?: string; color?: string; dim?: boolean }
interface Slide { key: string; ms: number; hit: Cue[]; /** The maroon behind it: all of the screen, or none. */ full?: boolean; bars: Bar[]; /** Names are written up the bars. */ inside?: boolean; body: ComponentChildren }

/** One huge word that lands. */
const Slam = ({ children, at = .2, class: cls }: { children: ComponentChildren; at?: number; class?: string }) => <b class={'ws-slam' + (cls ? ' ' + cls : '')} style={{ '--at': at + 's' }}>{children}</b>;
const Up = ({ children, at, class: cls }: { children: ComponentChildren; at: number; class?: string }) => <div class={'ws-up' + (cls ? ' ' + cls : '')} style={{ '--at': at + 's' }}>{children}</div>;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Counts up to its number as it lands. */
function Count({ to, suffix = '' }: { to: number; suffix?: string }) {
  const [n, setN] = useState(calm() ? to : 0);
  useEffect(() => {
    if (calm()) return;
    let raf = 0; const t0 = performance.now() + 200;
    const step = (t: number) => { const k = Math.max(0, Math.min(1, (t - t0) / 900)); setN(Math.round(to * (1 - (1 - k) ** 3))); if (k < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf);
  }, [to]);
  return <><span aria-hidden="true">{n}{suffix}</span><span class="sr-only">{to}{suffix}</span></>;
}

const share = (list: number[]) => { const top = Math.max(...list, 1); return list.map(x => x / top); };
/** A week's days as bars; `label` writes each one's number. The fullest stands out. */
function week(list: number[], label: (n: number) => string): Bar[] {
  const top = Math.max(...list);
  return share(list).map((v, i) => ({ v, name: DAYS[i], value: list[i] ? label(list[i]) : '', dim: list[i] < top }));
}
/** Short enough to sit over a narrow bar: 40m, 1.3h. */
const hrs = (m: number) => m < 60 ? `${m}m` : `${Number((m / 60).toFixed(1))}h`;
const best = (list: number[]) => list.indexOf(Math.max(...list));

function slidesOf(s: Story): Slide[] {
  const out: Slide[] = [], r = s.recap, thud: Cue = ['impact-heavy-firm', .3, .7], drum: Cue = ['cinematic-drum-big', .34, .55];
  const day = (from: string, i: number) => weekdayLong(addDays(from, i));
  const shape = Math.max(...s.days) ? s.days : s.nextDays;
  out.push({ key: 'open', full: true, ms: 3400, hit: [['impact-heavy-firm', .3, .7], ['cinematic-drum-big', .62, .6]], bars: share(shape).map((v, i) => ({ v, name: DAYS[i] })),
    body: <><Slam at={.2}>Your</Slam><Slam at={.5}>week.</Slam><Up at={1} class="ws-line">{s.over.label}</Up></> });

  if (s.due) {
    const v = s.vsUsual, off = v == null ? 0 : Math.round(Math.abs(v - 1) * 100);
    out.push({ key: 'heat', ms: 6500, hit: [thud, drum], bars: week(s.days, hrs), body: <><Up at={0} class="ws-kick">Your workload was</Up><Slam>{HEAT[s.heat]}</Slam>
      <Up at={.7} class="ws-line"><b>{plural(s.due, 'thing')} due</b>, about {mins(s.minutes)} of work.</Up>
      <Up at={.95} class="ws-note">{v == null ? `${day(s.over.from, best(s.days))} was the fullest day.` : off < 10 ? 'About the same as your usual week.' : v > 1.95 ? `${Number(v.toFixed(1))} times your usual week.` : `${off}% ${v > 1 ? 'more' : 'less'} than your usual week.`}</Up></> });
  }
  if (s.classes.length > 1) {
    const c = s.classes[0], pct = Math.round(c.minutes / s.minutes * 100), name = courseShort(courseById.value.get(c.id)), vs = share(s.classes.map(x => x.minutes));
    out.push({ key: 'time', ms: 6500, hit: [drum], bars: s.classes.slice(0, 5).map((x, i) => ({ v: vs[i], name: courseShort(courseById.value.get(x.id)), value: hrs(x.minutes), color: courseColor(x.id), dim: i > 0 })),
      body: <><Up at={0} class="ws-kick">{name} asked the most</Up><Slam><Count to={pct} suffix="%" /></Slam><Up at={.7} class="ws-line">of the week's work, about <b>{mins(c.minutes)}</b>.</Up></> });
  }
  if (r.finished) {
    const top = best(s.doneDays);
    out.push({ key: 'did', ms: 6500, hit: [thud, drum], bars: week(s.doneDays, String), body: <><Up at={0} class="ws-kick">You finished</Up><Slam><Count to={r.finished} /></Slam>
      <Up at={.7} class="ws-line">{s.onTime ? <><b>{s.onTime} of {s.due}</b> due this week {s.onTime === 1 ? 'was' : 'were'} on time.</> : <>{r.finished === 1 ? 'thing' : 'things'} this week.</>}</Up>
      <Up at={.95} class="ws-note">{s.streak > 1 ? `${s.streak} weeks in a row with nothing missing.` : s.doneDays[top] > 1 ? `${day(s.over.from, top)} was your best day.` : ''}{r.missing.length > 0 ? ` ${r.missing.length === 1 ? r.missing[0].title + ' is' : r.missing.length + ' things are'} still not done.` : ''}</Up></> });
  }
  const moves = [...r.moves].sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 4), top = moves[0];
  if (top) {
    const vs = share(moves.map(m => Math.abs(m.change)));
    out.push({ key: 'moved', ms: 7500, hit: [thud, drum], bars: moves.map((m, i) => ({ v: vs[i], name: m.title, value: signed(m.change), color: courseColor(m.courseId), dim: i > 0 })),
      body: <><Up at={0} class="ws-kick">What mattered most</Up><Slam>{signed(top.change)}</Slam><Up at={.7} class="ws-line"><b>{top.title}</b> {top.change > 0 ? 'lifted' : 'lowered'} {courseShort(courseById.value.get(top.courseId))} by {plural(Number(Math.abs(top.change).toFixed(1)), 'point')}.</Up></> });
  }
  const graded = r.classes.filter(c => c.change != null), ups = graded.filter(c => c.change! >= .05).length, downs = graded.filter(c => c.change! <= -.05).length;
  const now = [...courseGrades.value.values()].filter(g => g.shown.percent != null && courseById.value.has(g.course.id) && !g.course.hidden).sort((a, b) => b.shown.percent! - a.shown.percent!).slice(0, 7);
  if (now.length > 1 && ups + downs) {
    const ch = new Map(graded.map(c => [c.id, c.change!]));
    out.push({ key: 'grades', ms: 7500, hit: [drum], inside: true, bars: now.map(g => { const c = ch.get(g.course.id) ?? 0, moved = Math.abs(c) >= .05; return { v: Math.min(1, g.shown.percent! / 100), name: courseShort(g.course), value: g.shown.letter ?? `${Math.round(g.shown.percent!)}%`, small: moved ? signed(c) : '', color: courseColor(g.course.id), dim: !moved }; }),
      body: <><Up at={0} class="ws-kick">Your grades</Up><Slam class="mid">{ups >= downs ? `${ups} up` : `${downs} down`}</Slam>
        <Up at={.7} class="ws-line">{[ups >= downs ? downs && `${downs} down` : ups && `${ups} up`, now.length - ups - downs > 0 && `${now.length - ups - downs} steady`].filter(Boolean).join(', ') || 'Every class moved.'}{r.graded ? <>, from <b>{plural(r.graded, 'new grade')}</b></> : null}</Up></> });
  }
  const isNow = s.next.from <= today.value, more = s.nextMinutes - s.minutes;
  out.push({ key: 'next', ms: 7000, hit: [thud, drum], bars: week(s.nextDays, hrs), body: <><Up at={0} class="ws-kick">{isNow ? 'This week is' : 'Next week is'}</Up><Slam>{s.nextDue ? HEAT[s.nextHeat] : 'Clear'}</Slam>
    <Up at={.7} class="ws-line">{s.nextDue ? <><b>{plural(s.nextDue, 'thing')} due</b>, about {mins(s.nextMinutes)} of work.</> : 'Nothing due so far, as far as Inklein knows.'}</Up>
    {s.nextDue > 0 && <Up at={.95} class="ws-note">{s.due && Math.abs(more) >= 30 ? `That's ${mins(Math.abs(more))} ${more > 0 ? 'more' : 'less'} than ${isNow ? 'last' : 'this'} week. ` : ''}{day(s.next.from, best(s.nextDays))} is the fullest day.</Up>}</> });
  const ahead = rows.value.filter(x => x.a.status !== 'done' && !x.missing && !x.overdue && x.due && x.due >= s.next.from && x.due <= s.next.to && (x.worth ?? 0) >= .01).sort((x, y) => weight(y) - weight(x) || (x.dueMs ?? 0) - (y.dueMs ?? 0)).slice(0, 4), key = ahead[0];
  if (key) {
    const vs = share(ahead.map(x => x.worth!));
    out.push({ key: 'key', ms: 8500, hit: [thud, drum], bars: ahead.map((x, i) => ({ v: vs[i], name: x.a.title, value: pctText(x.worth!), color: courseColor(x.a.course_id), dim: i > 0 })),
      body: <><Up at={0} class="ws-kick">Counts the most {isNow ? 'this' : 'next'} week</Up><Slam class="words" at={.15}>{key.a.title}</Slam>
        <Up at={.7} class="ws-line"><b>{pctText(key.worth!)}</b> of your {courseShort(courseById.value.get(key.a.course_id!))} grade, due {weekdayLong(key.due!)}.</Up><Up at={.95} class="ws-note">{needLine(key)}</Up></> });
  }
  out.push({ key: 'end', full: true, ms: 0, hit: [['sting-bold-short', .3, .8]], bars: [], body: <End next={isNow ? 'this' : 'next'} /> });
  return out;
}

function End({ next }: { next: string }) {
  const a = alerts.value;
  return <>
    <Up at={.25} class="ws-word"><Wordmark /></Up>
    <Up at={.55} class="ws-acts"><button class="btn big ws-main" onClick={() => go('/recap')}>Plan {next} week</button>
      {(a === 'off' || a === 'install') && <button class="btn big ws-ghost" disabled={alertsBusy.value} onClick={turnOnAlerts}><Icon name="bell" />Get this every Sunday</button>}</Up>
    {a === 'on' && <Up at={.7} class="ws-note">You'll get this every Sunday evening.</Up>}
  </>;
}

/** A small still of a week's shape, for the ways in. */
export const MiniBars = ({ days }: { days: number[] }) => <span class="mini-bars" aria-hidden="true">{share(days).map((v, i) => <i key={i} style={{ '--v': Math.max(.04, v), '--i': i }}><u /></i>)}</span>;

const muted = () => { try { return localStorage.getItem(MUTE) === '1'; } catch { return false; } };

/**
 * On the body, so the page it opens over can't hold it under the tab bar. Not createPortal: preact/compat changes how
 * every text box in the app reports edits (onChange becomes onInput), which loses names typed quickly.
 */
export function WeekStory() {
  useEffect(() => {
    const host = document.body.appendChild(document.createElement('div'));
    render(<Show />, host);
    return () => { render(null, host); host.remove(); };
  }, []);
  return null;
}

function Show() {
  const t = today.value;
  // Fixed when it opens, so a sync in the middle can't change the screens under someone.
  const slides = useMemo(() => slidesOf(storyOf(t, profile.value?.prefs?.planning?.dailyBudget)), []);
  const [i, setI] = useState(0), [hold, setHold] = useState(false), [quiet, setQuiet] = useState(muted), [up, setUp] = useState(false);
  const box = useRef<HTMLDivElement>(null), down = useRef(0), still = calm();
  const sound = useMemo(() => createSound(['impact-heavy-firm', 'cinematic-drum-big', 'sting-bold-short'], { loud: false }), []);
  const s = slides[i], last = i === slides.length - 1;
  // By steps from wherever it is by then, so quick taps all count.
  const move = (by: number) => { setHold(false); setI(n => Math.max(0, Math.min(slides.length - 1, n + by))); };

  useEffect(() => {
    checkAlerts(); box.current?.focus();
    const was = document.documentElement.style.overflow; document.documentElement.style.overflow = 'hidden';
    const id = setTimeout(() => setUp(true), 60);   // the bars start flat, then rise
    return () => { clearTimeout(id); sound.close(); document.documentElement.style.overflow = was; };
  }, []);
  // Sound only where the browser already allows it: after the tap that opened this, not from a notification.
  useEffect(() => {
    if (quiet || still) return;
    let on = true; const began = performance.now();
    sound.unlock();
    // The words are already landing while the sounds load: play each hit when its word does, and skip any that's past.
    sound.ready(900).then(() => { const late = (performance.now() - began) / 1000; if (on) sound.play(s.hit.filter(h => h[1] > late - .06).map(([f, at, g]) => [f, at - late, g])); });
    return () => { on = false; };
  }, [i]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') go('/recap');
      else if (e.key === 'ArrowRight') move(1);
      else if (e.key === 'ArrowLeft') move(-1);
    };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, []);

  const press = (e: PointerEvent) => { if ((e.target as Element).closest('button, a')) return; down.current = Date.now(); setHold(true); };
  const lift = (e: PointerEvent) => {
    if (!down.current) return;
    const quick = Date.now() - down.current < 350; down.current = 0; setHold(false);
    sound.unlock();
    if (quick) move(e.clientX < innerWidth * .3 ? -1 : 1);
  };
  const mute = () => { const q = !quiet; setQuiet(q); try { localStorage.setItem(MUTE, q ? '1' : '0'); } catch { /* fine */ } if (q) sound.hush(); else sound.unlock(); };
  return (
    <div class={`ws s-${s.key}` + (s.full ? ' full' : '') + (hold ? ' hold' : '')} ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Your week" onPointerDown={press} onPointerUp={lift} onPointerCancel={() => { down.current = 0; setHold(false); }} onContextMenu={e => e.preventDefault()}>
      <div class="ws-field" aria-hidden="true" />
      <div class="ws-top">
        <div class="ws-steps" aria-hidden="true">{slides.map((x, k) => <i key={x.key} class={k < i ? 'done' : k === i ? 'on' : ''}><u key={i} style={{ animationDuration: x.ms + 'ms' }} onAnimationEnd={() => { if (k === i && !last) move(1); }} /></i>)}</div>
        <div class="ws-tools"><Wordmark /><span class="grow" />
          <button class="iconbtn" aria-label={quiet ? 'Turn sound on' : 'Turn sound off'} aria-pressed={quiet} onClick={mute}><Speaker off={quiet} /></button>
          <button class="iconbtn" aria-label="Close" onClick={() => go('/recap')}><Icon name="close" /></button></div>
      </div>
      <div class="ws-body" key={s.key} aria-live="polite">{s.body}</div>
      <div class={'ws-chart' + (s.inside ? ' inside' : '')}>
        {DAYS.map((_, k) => { const b = up ? s.bars[k] : s.bars[k] && { ...s.bars[k], v: 0, value: '', small: '' }; return (
          <div key={k} class={'ws-col' + (b ? '' : ' gone') + (b?.dim ? ' dim' : '') + (b && !b.v ? ' zero' : '')} style={{ '--v': b?.v ?? 0, '--i': k, ...(b?.color ? { '--c': b.color } : {}) }}>
            <div class="ws-shaft"><div class="ws-bar"><span class="ws-val" key={s.key}>{b?.value}{b?.small && <small>{b.small}</small>}</span><i class="cap" /><i class="stem" /></div></div>
            <span class="ws-name" key={s.key}>{b?.name}</span>
          </div>); })}
      </div>
      <div class="ws-nav">{i > 0 && <button class="iconbtn" aria-label="Back" onClick={() => move(-1)}><Icon name="chevron" class="flip-x" /></button>}<span class="grow" />{!last && <button class="iconbtn" aria-label="Next" onClick={() => move(1)}><Icon name="chevron" /></button>}</div>
    </div>
  );
}
const Speaker = ({ off }: { off: boolean }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />{off ? <path d="m16 9.5 5 5m0-5-5 5" /> : <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" />}</svg>;
