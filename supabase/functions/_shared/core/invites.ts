/**
 * Events with guests, as Google Calendar events. A series goes out as one repeating event, so guests get one email
 * and not one per date. Pure functions (no database), shared by the server and the web app.
 */
import { localDate, localMinutes, weekdayIndex } from './dates.ts';
import { datesOnWeekdays } from './schooldays.ts';

export const MAX_GUESTS = 20;
/** The emails in what someone typed or pasted ("Sam <sam@x.edu>, lee@x.edu"), and what's left that isn't one. */
export function readEmails(text: string): { emails: string[]; rest: string } {
  const re = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
  const emails = [...new Set((text.match(re) ?? []).map(e => e.toLowerCase()))];
  return { emails, rest: emails.length ? '' : text.trim() };
}

export interface InviteRow {
  id: string; title: string; starts_at: string; ends_at: string; guests: string[]; recurrence_id: string | null;
  recurrence_rule: { weekdays: number[]; interval_weeks: number; cycle_days?: number[]; tz?: string } | null;
}
/** One Google event. `key` names it for good, so a change updates the same event. `last` is when its last date ends. */
export interface Invite { key: string; title: string; guests: string[]; start: string; end: string; tz: string; recurrence: string[]; last: string }

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const utc = (at: string | number) => new Date(at).toISOString().replace(/[-:]|\.\d+/g, '');

export function invitesFrom(rows: InviteRow[], profileTz: string): Invite[] {
  const out: Invite[] = [], series = new Map<string, InviteRow[]>();
  const single = (r: InviteRow) => out.push({ key: r.id, title: r.title, guests: r.guests, start: iso(r.starts_at), end: iso(r.ends_at), tz: r.recurrence_rule?.tz ?? profileTz, recurrence: [], last: iso(r.ends_at) });
  for (const r of rows) if (r.recurrence_id) series.set(r.recurrence_id, [...(series.get(r.recurrence_id) ?? []), r]); else single(r);
  for (const [key, list] of series) {
    list.sort((a, b) => +new Date(a.starts_at) - +new Date(b.starts_at));
    const rule = list[0].recurrence_rule, tz = rule?.tz ?? profileTz;
    const shape = (r: InviteRow) => `${localMinutes(r.starts_at, tz)}/${+new Date(r.ends_at) - +new Date(r.starts_at)}`;
    const counts = new Map<string, number>();
    for (const r of list) counts.set(shape(r), (counts.get(shape(r)) ?? 0) + 1);
    const usual = [...counts].sort((a, b) => b[1] - a[1])[0][0];
    const weekly = !rule?.cycle_days?.length && !!rule?.weekdays?.length;
    // One the student dragged to another time, length or weekday gets its own event.
    const fits = (r: InviteRow) => shape(r) === usual && (!weekly || rule!.weekdays.includes((weekdayIndex(localDate(r.starts_at, tz)) + 1) % 7));
    const main = list.filter(fits);
    if (!main.length) { list.forEach(single); continue; }
    const day = (r: InviteRow) => localDate(r.starts_at, tz), first = main[0], end = main[main.length - 1];
    let recurrence: string[] = [];
    if (weekly) {
      const want = datesOnWeekdays(rule!.weekdays, rule!.interval_weeks, day(first), day(end)), has = new Set(main.map(day)), wanted = new Set(want);
      list.filter(r => !fits(r) || !wanted.has(day(r))).forEach(single);
      if (want.length > 1) {
        recurrence = [`RRULE:FREQ=WEEKLY;INTERVAL=${rule!.interval_weeks};WKST=SU;BYDAY=${[...rule!.weekdays].sort().map(d => DAYS[d]).join(',')};UNTIL=${utc(end.starts_at)}`];
        const m = localMinutes(first.starts_at, tz), time = `T${String(Math.floor(m / 60)).padStart(2, '0')}${String(m % 60).padStart(2, '0')}00`;
        const gone = want.filter(d => !has.has(d));
        if (gone.length) recurrence.push(`EXDATE;TZID=${tz}:${gone.map(d => d.replaceAll('-', '') + time).join(',')}`);
      }
    } else {
      list.filter(r => !fits(r)).forEach(single);
      if (main.length > 1) recurrence = [`RDATE:${main.slice(1).map(r => utc(r.starts_at)).join(',')}`];
    }
    out.push({ key, title: first.title, guests: first.guests, start: iso(first.starts_at), end: iso(first.ends_at), tz, recurrence, last: iso(end.ends_at) });
  }
  return out;
}
const iso = (at: string) => new Date(at).toISOString();
