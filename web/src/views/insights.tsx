/** Insights: what would help most, how grades moved, and where the workload bunches up. Real grades only. */
import { useState } from 'preact/hooks';
import { now } from '../data/store';
import { courseColor, courseGrades, courseShort, courseTimeline, skillInfo, today, visibleCourses } from '../lib/derive';
import { dayLoad, daysLoad, rows, type Row } from '../lib/work';
import { Hero, Meter } from '../ui/bits';
import { addDays, dayLabel, mins, monthDay, pct, weekdayShort } from '../lib/format';
import { weekStart } from '@core/dates';
import { pctText } from '@core/priority';
import { Icon } from '../ui/icons';
import { Empty, Panel, Seg } from '../ui/kit';
import { href } from '../ui/router';
import { openAssignment } from './assignment';
import { GradesOverTime } from './gradecharts';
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

interface Help { key: string; score: number; icon: string; tone: string; title: string; sub: string; to: string; open?: string; worth?: number | null }
/** At most four things that would move a grade the most, from real numbers only: missing work first, then the upcoming
 *  work that counts most. The hints about cutoffs and weak categories only fill in when nothing big is coming up. */
function Helps() {
  const out: Help[] = [];
  const t = today.value;
  for (const c of visibleCourses.value) {
    const g = courseGrades.value.get(c.id); if (!g) continue;
    const r = g.result, name = courseShort(c), to = href(`/grades/${c.id}`);
    const miss = g.items.filter(i => i.state === 'missing');
    if (miss.length) {
      const drop = r.ifMissingCountsAsZero?.percent != null && r.percent != null ? r.percent - r.ifMissingCountsAsZero.percent : null;
      out.push({ key: 'm' + c.id, score: 100 + (drop ?? 0), icon: 'alert', tone: 'var(--bad)', to,
        title: `${name}: ${miss.length} missing`,
        sub: drop != null && drop > 0.05 ? `As zeros, your grade drops ${drop.toFixed(1)} points to ${pct(r.ifMissingCountsAsZero!.percent)}.` : miss.map(i => i.title).slice(0, 2).join(', ') });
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
    return { key: 'b' + x.a.id, score: 0, icon: 'flag', tone: courseColor(x.a.course_id), to: href('/'), open: x.a.id, worth: x.worth, title: x.a.title,
      sub: [`${c ? `${courseShort(c)}, due` : 'Due'} ${dayLabel(x.due!, t)}.`, sk?.standards.length ? `Scores ${sk.standards.join(' and ')}.` : needLine(x)].filter(Boolean).join(' ') };
  });
  const top = ahead.length ? [...missing, ...big] : out.sort((a, b) => b.score - a.score).slice(0, 4);
  if (!top.length) return null;
  return (
    <section class="section ins-help">
      <div class="section-head"><h2>What would help most</h2></div>
      <div class="helps">
        {top.map(h => (
          <a key={h.key} class="card help" href={h.to} onClick={h.open ? (e => { e.preventDefault(); openAssignment.value = h.open!; }) : undefined}>
            <span class="ii" style={{ color: h.tone }}><Icon name={h.icon} /></span>
            <span class="grow"><b>{h.title}</b><small>{h.sub}</small></span>
            {h.worth != null && <span class="stat"><b>{pctText(h.worth)}</b><small>of grade</small></span>}
            <Icon name="chevron" />
          </a>
        ))}
      </div>
    </section>
  );
}

function Workload() {
  const t = today.value, start = weekStart(t);
  const open = rows.value.filter(r => r.a.status !== 'done');
  const weeks = [0, 1, 2].map(w => {
    const s = addDays(start, w * 7), days = Array.from({ length: 7 }, (_, i) => addDays(s, i)).filter(d => d >= t);
    const list = open.filter(r => r.day && days.includes(r.day));
    return { s, list, l: daysLoad(list, days.length ? days : [s]), big: list.filter(r => r.a.kind === 'test' || r.a.kind === 'project' || r.a.importance === 'critical').length };
  });
  const days = Array.from({ length: 14 }, (_, i) => addDays(t, i)).map(d => { const list = open.filter(r => r.day === d); return { d, list, l: dayLoad(list, d) }; });
  const busiest = [...days].sort((a, b) => b.l.minutes - a.l.minutes)[0];
  const maxM = Math.max(60, ...days.map(d => Math.max(d.l.minutes, d.l.budget)));
  const [balance, setBalance] = useState<'this' | 'next' | null>(null);
  const from = (s: string) => Array.from({ length: 7 }, (_, i) => addDays(s, i)).filter(d => d >= t);
  const thisDays = from(start), canThis = thisDays.length > 1;   // on the week's last day there's nowhere left to move things
  return (
    <section class="section ins-work">
      <div class="section-head"><h2>Workload</h2><a class="link plain" href={href('/')}>Open your list</a><button class="spread-btn" onClick={() => setBalance(canThis ? 'this' : 'next')}><Icon name="spread" />Balance my week</button></div>
      {balance && <Panel title="Balance my week" sub="Moves which day you'll work on things. Deadlines stay put." onClose={() => setBalance(null)}>
        <div class="stack" style={{ gap: 14 }}>
          {canThis && <Seg label="Week" value={balance} onChange={setBalance} options={[['this', 'This week'], ['next', 'Next week']]} />}
          <Spread key={balance} days={balance === 'this' ? thisDays : from(addDays(start, 7))} />
        </div>
      </Panel>}
      <div class="impact" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}>
        {weeks.map((w, i) => (
          <div key={w.s} style={{ display: 'grid', gap: 6, padding: 16, alignContent: 'start' }}>
            <span class="label">{i === 0 ? 'Rest of this week' : i === 1 ? 'Next week' : `Week of ${monthDay(w.s)}`}</span>
            <b>{w.l.label}</b>
            <span class="row small muted" style={{ gap: 8 }}><Meter level={w.l.level} large />{w.list.length ? <>{w.list.length} to do, about {mins(w.l.minutes)}{w.big ? `, ${w.big} big` : ''}</> : 'Nothing planned yet'}</span>
          </div>
        ))}
      </div>
      <div class="card pad ins-days" style={{ marginTop: 12 }}>
        <div class="label" style={{ marginBottom: 10 }}>Next two weeks</div>
        <div style={{ position: 'relative', display: 'grid', gridTemplateColumns: 'repeat(14, 1fr)', gap: 4, alignItems: 'end', height: 110 }}>
          {days.map((x, i) => <div key={x.d} title={`${dayLabel(x.d, t)}: ${x.l.label}, ${mins(x.l.minutes)}`} style={{ height: `${Math.max(3, (x.l.minutes / maxM) * 100)}%`, borderRadius: 'min(4px, var(--radius))', background: x.l.level === 4 ? 'var(--bad)' : x.l.level === 3 ? 'var(--warn)' : 'var(--ink-2)', opacity: x.l.minutes ? 1 : .25, transformOrigin: 'bottom', animation: `grow .6s ${i * 30}ms var(--spring) both` }} />)}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(14, 1fr)', gap: 4, marginTop: 4 }}>{days.map(x => <span key={x.d} class="xs faint" style={{ textAlign: 'center', fontWeight: x.d === t ? 800 : 500, color: x.d === t ? 'var(--ink)' : undefined }}>{weekdayShort(x.d)[0]}</span>)}</div>
        {busiest.l.minutes > 0 && <p class="small" style={{ marginTop: 12 }}><b>{dayLabel(busiest.d, t, { long: true })}</b> is the fullest day ({busiest.l.label.toLowerCase()}, {mins(busiest.l.minutes)}): {busiest.list.map(r => r.a.title).slice(0, 3).join(', ')}{busiest.list.length > 3 ? ` and ${busiest.list.length - 3} more` : ''}.</p>}
      </div>
    </section>
  );
}
