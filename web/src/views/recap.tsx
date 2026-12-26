/**
 * The weekly recap: what's known to be coming up and what to do about it, beside a look back at a past week, month
 * or school year. A line on Today plays it as a story (views/weekstory) as each week turns; Insights links here any time.
 */
import { useEffect, useState } from 'preact/hooks';
import { dayLabelOf } from '@core/schooldays';
import { daysBetween, weekdayIndex } from '@core/dates';
import { HEAT } from '@core/recap';
import { pctText } from '@core/priority';
import { updatePrefs } from '../data/actions';
import { assignments, events, periods, profile, sessions } from '../data/store';
import { courseById, courseColor, courseShort, liveAssignments, today } from '../lib/derive';
import { addDays, dayLabel, mins, monthDay, weekdayLong } from '../lib/format';
import { aheadSpan, firstDay, recapOf, seenKey, spanOf, storyOf, type Kind, type Move } from '../lib/recap';
import { dayLoad, rows, type Row } from '../lib/work';
import { Hero } from '../ui/bits';
import { Icon } from '../ui/icons';
import { Panel, Seg } from '../ui/kit';
import { href } from '../ui/router';
import { openAssignment } from './assignment';
import { Spread } from './planning';
import { needLine } from './today';
import { MiniBars, WeekStory } from './weekstory';

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
/** Kinds of work that matter even when the class doesn't say how much each one counts. */
const BIG: Record<string, number> = { test: .12, project: .1, essay: .1, quiz: .05 };
export const weight = (r: Row) => Math.max(r.worth ?? 0, BIG[r.a.kind] ?? 0);
const isTest = (r: Row) => r.a.kind === 'test' || r.a.kind === 'quiz';
const byDue = (x: Row, y: Row) => (x.dueMs ?? 0) - (y.dueMs ?? 0);
const dueIn = (from: string, to: string) => rows.value.filter(r => r.a.status !== 'done' && !r.missing && !r.overdue && r.due && r.due >= from && r.due <= to).sort(byDue);
const onDay = (d: string, t: string) => d === t ? 'today' : d === addDays(t, 1) ? 'tomorrow' : daysBetween(t, d) < 7 ? `on ${weekdayLong(d)}` : `on ${weekdayLong(d)}, ${monthDay(d)}`;

/** Whether Today has the line below: Sunday to Wednesday, until that week's is opened or closed. */
export const recapShowing = () => {
  const wd = weekdayIndex(today.value);
  return (wd <= 2 || wd === 6) && profile.value?.prefs?.recapSeen !== seenKey(today.value) && liveAssignments.value.length > 0;
};
/** On Today: one line that plays the week. */
export function RecapLine() {
  const t = today.value, wd = weekdayIndex(t), key = seenKey(t);
  if (!recapShowing()) return null;
  const s = storyOf(t, profile.value?.prefs?.planning?.dailyBudget);
  const next = wd === 6 ? 'Next week' : 'This week';
  return (
    <div class="recap-line week-line">
      <a href={href('/recap/play')}><MiniBars days={s.nextDays} /><span class="grow"><b>Your week</b><small>{s.due ? `${wd === 6 ? 'This' : 'Last'} week: ${HEAT[s.heat].toLowerCase()}. ` : ''}{next}: {s.nextDue ? `${HEAT[s.nextHeat].toLowerCase()}, ${s.nextDue} due` : 'nothing due yet'}</small></span><Icon name="chevron" /></a>
      <button class="iconbtn" aria-label="Hide until next week" onClick={() => updatePrefs({ recapSeen: key })}><Icon name="close" /></button>
    </div>
  );
}

export function RecapPage({ play }: { play: boolean }) {
  const key = seenKey(today.value), days = storyOf(today.value, null).nextDays;
  useEffect(() => { if (profile.value?.prefs?.recapSeen !== key) updatePrefs({ recapSeen: key }); }, [key]);
  return (
    <div class="recap-page">
      <Hero page="insights" title="Weekly recap"><a class="btn recap-watch" href={href('/recap/play')}><MiniBars days={days} />Watch your week</a></Hero>
      <div class="page stagger recap">
        <Ahead />
        <Back />
      </div>
      {play && <WeekStory />}
    </div>
  );
}

// ---------- coming up ----------

const SHOWN = 4;
function Ahead() {
  const t = today.value, s = aheadSpan(t), due = dueIn(s.from, s.to);
  const [all, setAll] = useState(false);
  // The ones that count most, in the order they're due.
  const first = [...due].sort((x, y) => weight(y) - weight(x) || byDue(x, y)).slice(0, SHOWN).sort(byDue), list = all ? due : first;
  // With nothing due, the next things known after it.
  const next = due.length ? [] : dueIn(addDays(s.to, 1), '9999').slice(0, 3);
  const minutes = due.reduce((m, r) => m + r.minutes, 0);
  return (
    <section class="section recap-ahead">
      <div class="section-head"><h2>Coming up</h2><span class="small muted">{monthDay(s.from)} to {monthDay(s.to)}</span></div>
      <p class="recap-lead">{due.length ? <><b>{plural(due.length, 'thing')} due</b>, about {mins(minutes)} of work.</> : <><b>Nothing due</b> through {weekdayLong(s.to)}, {monthDay(s.to)}, as far as Inklein knows.</>}</p>
      {next.length > 0 && <p class="label recap-sub">Next after that</p>}
      <div class="helps">{(due.length ? list : next).map(r => <Due key={r.a.id} r={r} t={t} />)}</div>
      {due.length > first.length && <button class="more-row" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${due.length}`}<Icon name="down" class={all ? 'flip' : undefined} /></button>}
      <Pointers t={t} to={s.to} due={due} />
    </section>
  );
}

function Due({ r, t }: { r: Row; t: string }) {
  const c = r.a.course_id ? courseById.value.get(r.a.course_id) : null;
  return (
    <button class="card help" onClick={() => (openAssignment.value = r.a.id)}>
      <span class="recap-day" style={{ '--c': courseColor(r.a.course_id) }}><small>{weekdayLong(r.due!).slice(0, 3)}</small><b>{+r.due!.slice(8, 10)}</b></span>
      <span class="grow"><b>{r.a.title}</b><small>{[`${c ? courseShort(c) + ', due' : 'Due'} ${dayLabel(r.due!, t)}.`, needLine(r)].filter(Boolean).join(' ')}</small></span>
      {r.worth != null && r.worth >= 0.01 && <span class="stat"><b>{pctText(r.worth)}</b><small>of grade</small></span>}
      <Icon name="chevron" />
    </button>
  );
}

interface Pointer { key: string; icon: string; text: string; act?: { label: string; run?: () => void; to?: string } }
const DAY_OFF = /\b(no (school|classes)|school closed|break|recess|vacation|holiday|half[ -]day|early dismissal)\b/i;

/** At most four things worth knowing, each from something real: two tests on one day, a quarter ending, no study time set… */
function Pointers({ t, to, due }: { t: string; to: string; due: Row[] }) {
  const [spread, setSpread] = useState(false);
  const days = Array.from({ length: daysBetween(t, to) + 1 }, (_, i) => addDays(t, i));
  const out: Pointer[] = [];
  const tests = due.filter(isTest);
  for (const d of days) {
    const same = tests.filter(r => r.due === d);
    if (same.length > 1) out.push({ key: 'c' + d, icon: 'alert', text: `${same.length} tests or quizzes ${onDay(d, t)}: ${same.slice(0, 3).map(r => r.a.title).join(', ')}.` });
  }
  // A test first thing next week is studied for this week.
  const early = dueIn(addDays(to, 1), addDays(to, 2)).find(isTest);
  if (early) out.push({ key: 'e', icon: 'flag', text: `Just after that: ${early.a.title}, ${weekdayLong(early.due!)}.`, act: { label: 'Open it', run: () => (openAssignment.value = early.a.id) } });
  for (const p of periods.value) if (p.ends_on >= t && p.ends_on <= addDays(to, 7)) out.push({ key: 'p' + p.id, icon: 'flag', text: `${p.name} ends ${onDay(p.ends_on, t)}.` });
  const bare = tests.find(r => r.due! > t && !sessions.value.some(s => s.assignment_id === r.a.id));
  if (bare) out.push({ key: 's', icon: 'clock', text: `No study time set for ${bare.a.title}.`, act: { label: 'Open it', run: () => (openAssignment.value = bare.a.id) } });
  const miss = rows.value.filter(r => r.a.status !== 'done' && (r.missing || r.overdue)).length;
  if (miss) out.push({ key: 'm', icon: 'alert', text: `${plural(miss, 'thing')} from before ${miss === 1 ? 'is' : 'are'} still missing.`, act: { label: 'See the list', to: '/' } });
  const loads = days.map(d => ({ d, l: dayLoad(rows.value.filter(r => r.a.status !== 'done' && r.day === d), d) })), full = [...loads].sort((a, b) => b.l.minutes - a.l.minutes)[0];
  if (full.l.level >= 3) out.push({ key: 'f', icon: 'spread', text: `Your fullest day is ${dayLabel(full.d, t, { long: true }).replace(/^To/, 'to')}, about ${mins(full.l.minutes)}.`, act: { label: 'Spread it out', run: () => setSpread(true) } });
  const off = new Map(events.value.filter(e => e.all_day && e.starts_on && e.title && !dayLabelOf(e.title) && DAY_OFF.test(e.title) && e.starts_on <= to && (e.ends_on ?? e.starts_on) >= t).map(e => [e.title!, e]));
  for (const e of [...off.values()].slice(0, 1)) out.push({ key: 'o', icon: 'calendar', text: `On your calendar: ${e.title}${e.starts_on! >= t ? `, ${dayLabel(e.starts_on!, t)}` : ''}.` });
  if (!out.length) return null;
  return (
    <>
      <p class="label recap-sub">Good to know</p>
      <ul class="card recap-tips">
        {out.slice(0, 4).map(p => <li key={p.key}><Icon name={p.icon} /><span class="grow">{p.text}</span>{p.act && (p.act.to ? <a class="link" href={href(p.act.to)}>{p.act.label}</a> : <button class="link" onClick={p.act.run}>{p.act.label}</button>)}</li>)}
      </ul>
      {spread && <Panel title="Spread out my work" sub="Moves which day you'll work on things. Deadlines stay put." onClose={() => setSpread(false)}><Spread days={days} /></Panel>}
    </>
  );
}

// ---------- looking back ----------

function Back() {
  const t = today.value;
  const [kind, setKind] = useState<Kind>('week');
  const [back, setBack] = useState(1);
  const s = spanOf(kind, back, t), r = recapOf(s), start = firstDay();
  // A school year is worth reading while it's still going; a week or month once it's over.
  const pick = (k: Kind) => { setKind(k); setBack(k === 'year' ? 0 : 1); };
  const nothing = !r.finished && !r.graded && !r.missing.length;
  const did = [r.finished && `finished ${plural(r.finished, 'thing')}`, r.graded && `got ${plural(r.graded, 'grade')}`].filter(Boolean).join(' and ');
  return (
    <section class="section recap-back">
      <div class="section-head"><h2>Looking back</h2><Seg label="How far back" value={kind} onChange={pick} options={[['week', 'Week'], ['month', 'Month'], ['year', 'Year']]} /></div>
      <div class="recap-when">
        <button class="iconbtn" aria-label={`The ${kind} before`} disabled={!start || start >= s.from} onClick={() => setBack(back + 1)}><Icon name="chevron" class="flip-x" /></button>
        <span aria-live="polite"><b>{s.label}</b><small>{monthDay(s.from)} to {monthDay(back === 0 ? t : s.to)}</small></span>
        <button class="iconbtn" aria-label={`The ${kind} after`} disabled={back === 0} onClick={() => setBack(back - 1)}><Icon name="chevron" /></button>
      </div>
      {nothing ? <p class="recap-lead">Nothing was due or graded.</p> : <>
        <p class="recap-lead">{did && <>You <b>{did}</b>.</>}{r.missing.length > 0 && <> {r.missing.length === 1 ? <button class="link" onClick={() => (openAssignment.value = r.missing[0].id)}>{r.missing[0].title}</button> : plural(r.missing.length, 'thing')} from then {r.missing.length === 1 ? 'is' : 'are'} still not done.</>}</p>
        {r.graded > 0 && <>
          <p class="label recap-sub">What moved your grades</p>
          {r.moves.length ? <Moves list={r.moves} /> : <p class="small muted">No grade moved by half a point or more.</p>}
          <p class="label recap-sub">By class</p>
          <div class="card recap-classes">
            {r.classes.map(c => <a key={c.id} class="w-row" href={href(`/grades/${c.id}`)} style={{ '--c': courseColor(c.id) }}><b class="grow">{courseShort(courseById.value.get(c.id))}</b><span class="small muted">{plural(c.graded, 'grade')}</span><Change v={c.change} /></a>)}
          </div>
        </>}
      </>}
    </section>
  );
}

const signed = (v: number) => `${v > 0 ? '+' : '−'}${Number(Math.abs(v).toFixed(1))}`;
function Change({ v }: { v: number | null }) {
  if (v == null) return <span class="recap-ch">First grade</span>;
  return Math.abs(v) < 0.05 ? <span class="recap-ch">No change</span> : <span class={'recap-ch ' + (v > 0 ? 'up' : 'down')}>{v > 0 ? 'Up' : 'Down'} {Math.max(0.1, Number(Math.abs(v).toFixed(1)))}</span>;
}

/** Each assignment that really moved a grade: a bar up or down, in its class's color. Sideways on a narrow screen. */
function Moves({ list }: { list: Move[] }) {
  const most = Math.max(...list.map(m => Math.abs(m.change)));
  return (
    <ul class="card recap-moves">
      {list.map(m => {
        const real = assignments.value.some(a => a.id === m.itemId);
        return (
          <li key={m.courseId + m.itemId}>
            <button class={'rm ' + (m.change > 0 ? 'up' : 'down')} disabled={!real} style={{ '--c': courseColor(m.courseId), '--v': Math.max(0.06, Math.abs(m.change) / most) }}
              aria-label={`${m.title}, ${courseShort(courseById.value.get(m.courseId))}, ${monthDay(m.day)}: ${signed(m.change)} points`} onClick={() => (openAssignment.value = m.itemId)}>
              <span class="rm-name"><b>{m.title}</b><small>{courseShort(courseById.value.get(m.courseId))}, {monthDay(m.day)}</small></span>
              <span class="rm-bar"><i /><em>{signed(m.change)}</em></span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
