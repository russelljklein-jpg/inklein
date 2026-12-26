/**
 * The week as a story, over a fire that burns as high as the week was heavy. It plays by itself, a screen at a time:
 * tap the right side to go on, the left to go back, hold to stop it. Opened from Sunday's notification, Today and the recap.
 */
import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { HEAT } from '@core/recap';
import { pctText } from '@core/priority';
import { profile } from '../data/store';
import { courseById, courseColor, courseShort, today } from '../lib/derive';
import { alerts, alertsBusy, checkAlerts, turnOnAlerts } from '../lib/alerts';
import { lightFire, type Fire } from '../lib/fire';
import { mins, monthDay, weekdayLong } from '../lib/format';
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
const FLAME = [.18, .55, 1];
const MUTE = 'inklein.recapMuted';

interface Slide { key: string; heat: number; ms: number; hit: Cue[]; body: ComponentChildren }

/** One huge word that lands. */
const Slam = ({ children, at = 0, tone }: { children: ComponentChildren; at?: number; tone?: string }) => <b class={'wf-slam' + (tone ? ' ' + tone : '')} style={{ '--at': at + 's' }}>{children}</b>;
const Up = ({ children, at, class: cls }: { children: ComponentChildren; at: number; class?: string }) => <div class={'wf-up' + (cls ? ' ' + cls : '')} style={{ '--at': at + 's' }}>{children}</div>;

function slidesOf(s: Story): Slide[] {
  const out: Slide[] = [], r = s.recap, thud: Cue = ['impact-heavy-firm', .12, .7], drum = (at: number): Cue => ['cinematic-drum-big', at, .6];
  out.push({ key: 'open', heat: .75, ms: 3000, hit: [thud, ['impact-heavy-firm', .46, .7], drum(.8)], body: <><Slam>Your</Slam><Slam at={.34}>week,</Slam><Slam at={.68} tone="ember">burned.</Slam><Up at={1.3} class="wf-note">{s.over.label}</Up></> });
  if (s.due) {
    const v = s.vsUsual, usual = v == null ? null : v > 1.25 ? 'Heavier than your usual week.' : v < .75 ? 'Lighter than your usual week.' : 'About your usual week.';
    out.push({ key: 'heat', heat: FLAME[s.heat], ms: 6000, hit: [drum(.35)], body: <><Up at={0} class="wf-kick">How heavy it was</Up><Slam at={.23} tone={'h' + s.heat}>{HEAT[s.heat]}</Slam>
      <Up at={.8} class="wf-line"><b>{plural(s.due, 'thing')} due</b>, about {mins(s.minutes)} of work.</Up>
      <Up at={1.05} class="wf-note">{[usual, s.fullest && `${weekdayLong(s.fullest.day)} was the fullest day, with ${s.fullest.n} due.`].filter(Boolean).join(' ')}</Up></> });
  }
  const moves = [...r.moves].sort((a, b) => Math.abs(b.change) - Math.abs(a.change)), top = moves[0];
  if (top) out.push({ key: 'moved', heat: top.change > 0 ? .8 : .35, ms: 7000, hit: [drum(.6)], body: <><Up at={0} class="wf-kick">What mattered most</Up>
    <Up at={.2} class="wf-title">{top.title}</Up><Up at={.3} class="wf-note">{courseShort(courseById.value.get(top.courseId))}, {monthDay(top.day)}</Up>
    <Slam at={.48} tone={top.change > 0 ? 'ember' : 'cold'}>{signed(top.change)}</Slam><Up at={.95} class="wf-line">{top.change > 0 ? 'It lifted' : 'It lowered'} your grade more than anything else graded.</Up>
    {moves.length > 1 && <Up at={1.2} class="wf-list">{moves.slice(1, 3).map(m => <span key={m.courseId + m.itemId} style={{ '--c': courseColor(m.courseId) }}><i /><em>{m.title}</em><b>{signed(m.change)}</b></span>)}</Up>}</> });
  if (r.finished || r.graded) out.push({ key: 'did', heat: Math.min(1, .3 + s.streak * .12), ms: 6000, hit: [drum(.35)], body: <><Up at={0} class="wf-kick">You finished</Up><Slam at={.23}>{r.finished}</Slam>
    <Up at={.8} class="wf-line">{r.finished === 1 ? 'thing' : 'things'}{r.graded ? <>, and got <b>{plural(r.graded, 'grade')}</b></> : null}.</Up>
    {s.streak > 1 ? <Up at={1.05} class="wf-streak"><Flame /><b>{s.streak}</b><span>weeks in a row with nothing missing</span></Up>
      : r.missing.length > 0 && <Up at={1.05} class="wf-note">{r.missing.length === 1 ? `${r.missing[0].title} is` : `${r.missing.length} things are`} still not done.</Up>}</> });
  const ahead = rows.value.filter(x => x.a.status !== 'done' && !x.missing && !x.overdue && x.due && x.due >= s.next.from && x.due <= s.next.to).sort((x, y) => weight(y) - weight(x) || (x.dueMs ?? 0) - (y.dueMs ?? 0)).slice(0, 3);
  out.push({ key: 'next', heat: s.nextDue ? FLAME[s.nextHeat] : .08, ms: 9000, hit: [drum(.35)], body: <><Up at={0} class="wf-kick">{s.next.from <= today.value ? 'This week' : 'Next week'}</Up><Slam at={.23} tone={s.nextDue ? 'h' + s.nextHeat : 'cold'}>{s.nextDue ? HEAT[s.nextHeat] : 'Free'}</Slam>
    <Up at={.8} class="wf-line">{s.nextDue ? <><b>{plural(s.nextDue, 'thing')} due</b>, about {mins(s.nextMinutes)} of work.</> : 'Nothing due so far, as far as Inklein knows.'}</Up>
    {ahead.length > 0 && <><Up at={1.05} class="wf-kick sub">Counts the most</Up><Up at={1.15} class="wf-list big">{ahead.map(x => <span key={x.a.id} style={{ '--c': courseColor(x.a.course_id) }}><i /><em>{x.a.title}<small>{[`${weekdayLong(x.due!)}.`, needLine(x)].filter(Boolean).join(' ')}</small></em>{x.worth != null && x.worth >= .01 && <b>{pctText(x.worth)}<small>of grade</small></b>}</span>)}</Up></>}</> });
  out.push({ key: 'end', heat: .9, ms: 0, hit: [['sting-bold-short', .5, .8]], body: <End /> });
  return out;
}

export const Flame = () => <svg class="wf-flame" viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2c.6 3.6-1.2 5.3-2.9 7.2C8.3 11.2 6 13 6 16.2 6 19.6 8.8 22 12 22s6-2.4 6-5.8c0-2.7-1.5-4.7-2.5-6.2-.3 1.5-1 2.5-2 3C14.5 9 15.5 5 13 2z" /></svg>;

function End() {
  const a = alerts.value;
  return <>
    <Up at={0} class="wf-word"><Wordmark /></Up><Slam at={.2}>Go again.</Slam>
    <Up at={.7} class="wf-acts"><button class="btn primary big" onClick={() => go('/recap')}>See the full recap</button>
      {(a === 'off' || a === 'install') && <button class="btn big wf-ghost" disabled={alertsBusy.value} onClick={turnOnAlerts}><Icon name="bell" />Get this every Sunday</button>}
      {a === 'on' && <span class="wf-note">You'll get this every Sunday evening.</span>}</Up>
  </>;
}

const muted = () => { try { return localStorage.getItem(MUTE) === '1'; } catch { return false; } };

/**
 * On the body, so the page it opens over can't hold it under the tab bar. Not createPortal: preact/compat changes how
 * every text box in the app reports edits (onChange becomes onInput), which loses names typed quickly.
 */
export function WeekFire() {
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
  const [i, setI] = useState(0), [hold, setHold] = useState(false), [quiet, setQuiet] = useState(muted);
  const cv = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null), fire = useRef<Fire | null>(null), down = useRef(0);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const sound = useMemo(() => createSound(['impact-heavy-firm', 'cinematic-drum-big', 'sting-bold-short'], { loud: false }), []);
  const s = slides[i], last = i === slides.length - 1;
  const to = (n: number) => { setHold(false); setI(Math.max(0, Math.min(slides.length - 1, n))); };

  useEffect(() => {
    fire.current = lightFire(cv.current!, { heat: slides[0].heat, still });
    checkAlerts(); box.current?.focus();
    const was = document.documentElement.style.overflow; document.documentElement.style.overflow = 'hidden';
    return () => { fire.current?.stop(); sound.close(); document.documentElement.style.overflow = was; };
  }, []);
  useEffect(() => { fire.current?.heat(s.heat); }, [i]);
  // Sound only where the browser already allows it: after the tap that opened this, not from a notification.
  useEffect(() => { if (quiet || still) return; let on = true; const began = performance.now();
    sound.unlock();
    // The words are already landing while the sounds load: play each hit when its word does, and skip any that's past.
    sound.ready(900).then(() => { const late = (performance.now() - began) / 1000; if (on) sound.play(s.hit.filter(h => h[1] > late - .06).map(([f, at, g]) => [f, at - late, g])); });
    return () => { on = false; }; }, [i]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') go('/recap');
      else if (e.key === 'ArrowRight') to(i + 1);
      else if (e.key === 'ArrowLeft') to(i - 1);
    };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, [i]);

  const press = (e: PointerEvent) => { if ((e.target as Element).closest('button, a')) return; down.current = Date.now(); setHold(true); };
  const lift = (e: PointerEvent) => {
    if (!down.current) return;
    const quick = Date.now() - down.current < 350; down.current = 0; setHold(false);
    sound.unlock();
    if (quick) to(e.clientX < innerWidth * .3 ? i - 1 : i + 1);
  };
  const mute = () => { const q = !quiet; setQuiet(q); try { localStorage.setItem(MUTE, q ? '1' : '0'); } catch { /* fine */ } if (q) sound.hush(); else sound.unlock(); };
  return (
    <div class={'wf' + (hold ? ' hold' : '') + (still ? ' still' : '')} ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Your week" onPointerDown={press} onPointerUp={lift} onPointerCancel={() => { down.current = 0; setHold(false); }} onContextMenu={e => e.preventDefault()}>
      <canvas class="wf-fire" ref={cv} aria-hidden="true" />
      <div class="wf-top">
        <div class="wf-bars" aria-hidden="true">{slides.map((x, k) => <i key={x.key} class={k < i ? 'done' : k === i ? 'on' : ''}><u key={i} style={{ animationDuration: x.ms + 'ms' }} onAnimationEnd={() => { if (k === i && !last) to(i + 1); }} /></i>)}</div>
        <div class="wf-tools"><Wordmark /><span class="grow" />
          <button class="iconbtn" aria-label={quiet ? 'Turn sound on' : 'Turn sound off'} aria-pressed={quiet} onClick={mute}><Speaker off={quiet} /></button>
          <button class="iconbtn" aria-label="Close" onClick={() => go('/recap')}><Icon name="close" /></button></div>
      </div>
      <div class={'wf-body s-' + s.key} key={s.key} aria-live="polite">{s.body}</div>
      <div class="wf-nav">{i > 0 && <button class="iconbtn" aria-label="Back" onClick={() => to(i - 1)}><Icon name="chevron" class="flip-x" /></button>}<span class="grow" />{!last && <button class="iconbtn" aria-label="Next" onClick={() => to(i + 1)}><Icon name="chevron" /></button>}</div>
    </div>
  );
}
const Speaker = ({ off }: { off: boolean }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />{off ? <path d="m16 9.5 5 5m0-5-5 5" /> : <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" />}</svg>;
