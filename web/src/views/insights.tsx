/** Insights: what would help most, how grades moved, and where the workload bunches up. Real grades only. */
import { useState } from 'preact/hooks';
import { assignments, now } from '../data/store';
import type { Assignment } from '../data/types';
import { courseColor, courseGrades, courseShort, courseTimeline, skillInfo, today, visibleCourses } from '../lib/derive';
import { dayLoad, daysLoad, rows, workRows, type Row } from '../lib/work';
import { Hero, Meter } from '../ui/bits';
import { addDays, dayLabel, mins, monthDay, pct } from '../lib/format';
import { weekStart } from '@core/dates';
import { pctText } from '@core/priority';
import { Icon } from '../ui/icons';
import { Empty, Panel, Seg } from '../ui/kit';
import { href } from '../ui/router';
import { DayChart } from './daychart';
import { GradesOverTime } from './gradecharts';
import { MissingHelp, UpcomingHelp } from './helpnow';
import { Spread } from './planning';
import { needLine } from './today';

export function Insights() {
  const courses = visibleCourses.value.filter(c => courseTimeline(c.id).length > 0);
  const [span, setSpan] = useState<'term' | '30'>('term');
  return (
    <div class="ins-page">
      <Hero page="insights" title="Insights"><a class="recap-link" href={href('/recap')}>Weekly recap<Icon name="chevron" /></a></Hero>
      <div class="page stagger ins">
      <section class="section ins-chart">
        <div class="section-head"><h2>Grades over time</h2><Seg label="Range" value={span} onChange={setSpan} options={[['term', 'All'], ['30', '30 days']]} /></div>
        {!courses.length ? <Empty title="No grades yet">Each class's grade shows up here after every graded assignment.</Empty> : <GradesOverTime ids={courses.map(c => c.id)} since={span === '30' ? now.value - 30 * 864e5 : null} />}
      </section>
      <Helps />
      <Workload />
      </div>
    </div>
  );
}

/** Kinds of work that carry a grade even when the class doesn't say how much each one counts. */
const BIG: Record<string, number> = { test: .12, project: .1, essay: .1, quiz: .05 };
/** The upcoming work that moves grades the most in the next two weeks, heaviest first. */
function bigAhead(t: string): Row[] {
  const weight = (r: Row) => r.worth ?? (r.a.course_id && r.a.counts_for_grade ? BIG[r.a.kind ?? ''] ?? 0 : 0);
  return rows.value.filter(r => r.a.status !== 'done' && !r.missing && !r.overdue && r.due && r.due >= t && r.due <= addDays(t, 14) && weight(r) >= 0.05)
    .sort((x, y) => weight(y) - weight(x) || (x.dueMs ?? 0) - (y.dueMs ?? 0));
}

interface Help { key: string; score: number; icon: string; tone: string; title: string; sub: string; to: string; work?: Assignment; missing?: Assignment[]; courseId?: string; worth?: number | null }
/** At most four things that would move a grade the most, from real numbers only: missing work first, then the upcoming
 *  work that counts most. The hints about cutoffs and weak categories only fill in when nothing big is coming up.
 *  Work opens in place, one at a time, to what you can do about it; the first one starts open. */
function Helps() {
  const [on, setOn] = useState<string | null | undefined>(undefined);
  const out: Help[] = [];
  const t = today.value;
  for (const c of visibleCourses.value) {
    const g = courseGrades.value.get(c.id); if (!g) continue;
    const r = g.result, name = courseShort(c), to = href(`/grades/${c.id}`);
    const miss = g.items.filter(i => i.state === 'missing'), left = miss.map(i => assignments.value.find(a => a.id === i.id)).filter((a): a is Assignment => !!a && a.status !== 'done');
    if (left.length) {
      const drop = r.ifMissingCountsAsZero?.percent != null && r.percent != null ? r.percent - r.ifMissingCountsAsZero.percent : null;
      out.push({ key: 'm' + c.id, score: 100 + (drop ?? 0), icon: 'alert', tone: 'var(--bad)', to, missing: left, courseId: c.id,
        title: `${name}: ${left.length} missing`,
        sub: drop != null && drop > 0.05 && left.length === miss.length ? `As zeros, your grade drops ${drop.toFixed(1)} points to ${pct(r.ifMissingCountsAsZero!.percent)}.` : left.map(a => a.title).slice(0, 2).join(', ') });
    }
    if (r.percent != null && g.engine.scale.length) {
      const sc = [...g.engine.scale].sort((a, b) => b.min - a.min), i = sc.findIndex(x => r.percent! >= x.min);
      const above = i >= 0 ? r.percent - sc[i].min : null, to2 = i > 0 ? sc[i - 1].min - r.percent : null;
      if (above != null && above < 1) out.push({ key: 'e' + c.id, score: 60 + (1 - above) * 20, icon: 'down', tone: 'var(--warn)', to, title: above < 0.01 ? `${name}: right at the ${sc[i].letter} cutoff` : `${name}: ${above.toFixed(2)} above the ${sc[i].letter} cutoff`, sub: `One low score could drop it to ${sc[i + 1]?.letter ?? 'the next letter'}.` });
      else if (to2 != null && to2 < 1.5) out.push({ key: 'u' + c.id, score: 55 + (1.5 - to2) * 10, icon: 'up', tone: 'var(--good)', to, title: `${name}: ${to2.toFixed(2)} from ${sc[i - 1].letter}`, sub: 'A strong next grade gets you there.' });
    }
    if (r.method === 'weighted' || r.method === 'standards') {
      const cats = r.categories.filter(x => x.average != null && x.share && !x.isExtraCredit);
      const weak = cats.sort((x, y) => (y.share! * (100 - y.average!)) - (x.share! * (100 - x.average!)))[0];
      if (weak && weak.average! < 88 && cats.length > 1) out.push({ key: 'w' + c.id, score: weak.share! * (100 - weak.average!), icon: 'scale', tone: 'var(--ink-2)', to,
        title: `${name} ${weak.name.toLowerCase()}: ${pct(weak.average)}`,
        sub: `${Math.round(weak.share! * 100)}% of the grade. Every 5 points here adds ${(weak.share! * 5).toFixed(1)} to the class.` });
    }
  }
  const ahead = bigAhead(t);
  const missing = out.filter(h => h.icon === 'alert').sort((a, b) => b.score - a.score).slice(0, ahead.length ? 1 : 4);
  const big = ahead.slice(0, 4 - missing.length).map((x): Help => {
    const c = visibleCourses.value.find(k => k.id === x.a.course_id), sk = skillInfo(x.a);
    return { key: 'b' + x.a.id, score: 0, icon: 'flag', tone: courseColor(x.a.course_id), to: href('/'), work: x.a, worth: x.worth, title: x.a.title,
      sub: [`${c ? `${courseShort(c)}, due` : 'Due'} ${dayLabel(x.due!, t)}.`, sk?.standards.length ? `Scores ${sk.standards.join(' and ')}.` : needLine(x)].filter(Boolean).join(' ') };
  });
  const top = ahead.length ? [...missing, ...big] : out.sort((a, b) => b.score - a.score).slice(0, 4);
  if (!top.length) return null;
  const open = on === undefined ? top.find(h => h.work || h.missing)?.key : on;
  return (
    <section class="section ins-help">
      <div class="section-head"><h2>What would help most</h2></div>
      <div class="helps">
        {top.map(h => {
          const face = <>
            <span class="ii" style={{ color: h.tone }}><Icon name={h.icon} /></span>
            <span class="grow"><b>{h.title}</b><small>{h.sub}</small></span>
            {h.worth != null && <span class="stat"><b>{pctText(h.worth)}</b><small>of grade</small></span>}
          </>;
          if (!h.work && !h.missing) return <a key={h.key} class="card help" href={h.to}>{face}<Icon name="chevron" /></a>;
          const isOpen = h.key === open;
          return (
            <div key={h.key} class={'card help-open' + (isOpen ? ' on' : '')}>
              <button class="help" aria-expanded={isOpen} onClick={() => setOn(isOpen ? null : h.key)}>{face}<Icon name="down" /></button>
              {isOpen && (h.work ? <UpcomingHelp a={h.work} /> : <MissingHelp list={h.missing!} courseId={h.courseId!} />)}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Workload() {
  const t = today.value, start = weekStart(t);
  const open = workRows.value.filter(r => !r.done);
  const weeks = [0, 1, 2].map(w => {
    const s = addDays(start, w * 7), days = Array.from({ length: 7 }, (_, i) => addDays(s, i)).filter(d => d >= t);
    const list = open.filter(r => r.day && days.includes(r.day));
    return { s, n: new Set(list.map(r => r.a.id)).size, list, l: daysLoad(list, days.length ? days : [s]), big: new Set(list.filter(r => r.a.kind === 'test' || r.a.kind === 'project' || r.a.importance === 'critical').map(r => r.a.id)).size };
  });
  const days = Array.from({ length: 14 }, (_, i) => addDays(t, i)).map(d => { const list = open.filter(r => r.day === d); return { d, list, l: dayLoad(list, d) }; });
  const [balance, setBalance] = useState<0 | 1 | 2 | null>(null);
  // The third week can also use the days of the week before it, so work due early that week has somewhere to go.
  const span = (w: number) => Array.from({ length: w === 2 ? 14 : 7 }, (_, i) => addDays(start, (w === 2 ? 7 : w * 7) + i)).filter(d => d >= t);
  const names = ['Rest of this week', 'Next week', `Week of ${monthDay(addDays(start, 14))}`];
  // On the week's last day there's nowhere left to move things.
  const can = ([0, 1, 2] as const).filter(w => w > 0 || span(0).length > 1);
  const fullest = can.reduce((a, b) => (weeks[b].l.level > weeks[a].l.level ? b : a));
  return (
    <section class="section ins-work">
      <div class="section-head"><h2>Workload</h2><a class="link plain" href={href('/')}>Open your list</a><button class="spread-btn" onClick={() => setBalance(fullest)}><Icon name="spread" />Balance my week</button></div>
      {balance != null && <Panel title="Balance my week" sub="Moves which day you'll work on things. Deadlines stay put." onClose={() => setBalance(null)}>
        <div class="stack" style={{ gap: 14 }}>
          <Seg label="Week" value={String(balance)} onChange={v => setBalance(Number(v) as 0 | 1 | 2)} options={can.map(w => [String(w), w === 0 ? 'This week' : w === 1 ? 'Next week' : monthDay(weeks[2].s)])} />
          <Spread key={balance} days={span(balance)} />
        </div>
      </Panel>}
      <div class="impact" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}>
        {weeks.map((w, i) => (
          <button key={w.s} class="week-tile" disabled={!w.list.length || !can.includes(i as 0)} title={w.list.length ? 'Balance this week' : undefined} onClick={() => setBalance(i as 0 | 1 | 2)}>
            <span class="label">{names[i]}</span>
            <b>{w.l.label}</b>
            <span class="row small muted" style={{ gap: 8 }}><Meter level={w.l.level} large />{w.list.length ? <>{w.n} to do, about {mins(w.l.minutes)}{w.big ? `, ${w.big} big` : ''}</> : 'Nothing planned yet'}</span>
          </button>
        ))}
      </div>
      <DayChart days={days} />
    </section>
  );
}
