/**
 * The end-of-week recap: Sunday from 5 PM where the student lives, one update in the app, a notification on the
 * devices they turned on, and an email if they asked for one. A week with nothing in it, before or after, sends nothing.
 */
import { addDays, dueDay, localDate, localMinutes, weekdayIndex } from './core/dates.ts';
import { finishedDay, heatOf, recapWeeks, recapWords, type WeekFacts } from './core/recap.ts';
import { logError, type Sql } from './db.ts';
import { optEnv } from './env.ts';
import { recapMail } from './recapmail.ts';
import { pushTo } from './webpush.ts';

export const RECAP_URL = '/recap/play';
const HOUR = 17;
/** Emails can only go out once the sending service's key is set. */
export const canEmail = () => !!optEnv('RESEND_API_KEY');

/** Whether it's Sunday evening there. A time zone nobody knows counts as not. */
export function dueNow(now: number, tz: string): boolean {
  try { return weekdayIndex(localDate(now, tz)) === 6 && localMinutes(now, tz) >= HOUR * 60; } catch { return false; }
}

export async function weekFacts(sql: Sql, userId: string, now: number, tz: string, budget: number[] | null): Promise<WeekFacts> {
  const { over, next } = recapWeeks(localDate(now, tz));
  const list = await sql`select a.status, a.completed_at, a.source, a.late, a.due_at, a.due_date::text as due_date, a.est_minutes from assignments a left join courses c on c.id = a.course_id
    where a.user_id = ${userId} and not a.hidden and not a.source_removed and not coalesce(c.hidden, false)`;
  const rows = list.map(r => {
    const x = { ...r, due_at: r.due_at ? new Date(r.due_at).toISOString() : null, completed_at: r.completed_at ? new Date(r.completed_at).toISOString() : null } as { status: string; source: string; late: boolean | null; due_at: string | null; due_date: string | null; completed_at: string | null; est_minutes: number | null };
    const due = dueDay(x, tz);
    return { due, done: finishedDay(x, due, tz), minutes: x.est_minutes ?? 30 };
  });
  const inWeek = (d: string | null, monday: string) => !!d && d >= monday && d <= addDays(monday, 6);
  const a = rows.filter(r => inWeek(r.due, over)), b = rows.filter(r => inWeek(r.due, next)), sum = (l: typeof rows) => l.reduce((m, r) => m + r.minutes, 0);
  const days = (l: typeof rows, monday: string) => [0, 1, 2, 3, 4, 5, 6].map(i => sum(l.filter(r => r.due === addDays(monday, i))));
  return { days: days(a, over), nextDays: days(b, next), finished: rows.filter(r => inWeek(r.done, over)).length, due: a.length, heat: heatOf(sum(a), budget), nextDue: b.length, nextHeat: heatOf(sum(b), budget) };
}

export async function sendRecaps(sql: Sql, opts: { now?: number; fetch?: typeof fetch; until?: number } = {}): Promise<number> {
  const now = opts.now ?? Date.now(), f = opts.fetch ?? fetch;
  // Sunday evening somewhere on Earth runs from 03:00 UTC Sunday to 12:00 UTC Monday.
  const d = new Date(now), day = d.getUTCDay();
  if (!(day === 0 && d.getUTCHours() >= 3) && !(day === 1 && d.getUTCHours() < 12)) return 0;
  const people = await sql`select p.id, p.email, p.timezone, p.prefs from profiles p where p.status = 'active' and p.last_active_at > now() - interval '60 days'
    and coalesce(p.prefs->'notifications'->>'recap', 'true') <> 'false'
    and not exists (select 1 from notifications n where n.user_id = p.id and n.kind = 'recap' and n.created_at > to_timestamp(${now / 1000}) - interval '3 days')`;
  let sent = 0;
  for (const p of people) {
    if (opts.until && Date.now() > opts.until) break;   // the next tick, two minutes later, carries on
    if (!dueNow(now, p.timezone)) continue;
    try {
      const w = await weekFacts(sql, p.id, now, p.timezone, p.prefs?.planning?.dailyBudget ?? null);
      if (!w.finished && !w.due && !w.nextDue) continue;
      const { over } = recapWeeks(localDate(now, p.timezone)), words = recapWords(w);
      // Whoever adds the row sends the rest, so two ticks at once can't send it twice.
      const [mine] = await sql`insert into notifications (user_id, kind, title, body, url, dedupe_key, created_at) values (${p.id}, 'recap', ${words.title}, ${words.body}, ${RECAP_URL}, ${'recap:' + over}, to_timestamp(${now / 1000}))
        on conflict (user_id, dedupe_key) do nothing returning id`;
      if (!mine) continue;
      sent++;
      await pushTo(sql, p.id, { ...words, url: RECAP_URL, tag: 'recap' }, f);
      if (p.prefs?.recapEmail === true && p.email && canEmail()) await mail(p.email, recapMail(w), `recap:${p.id}:${over}`, f);
    } catch (e) { await logError(sql, { category: 'job', service: 'recap', userId: p.id, message: (e as Error).message }); }
  }
  return sent;
}

async function mail(to: string, m: { subject: string; html: string; text: string }, once: string, f: typeof fetch) {
  const r = await f('https://api.resend.com/emails', { method: 'POST', signal: AbortSignal.timeout(10_000),
    headers: { authorization: `Bearer ${optEnv('RESEND_API_KEY')}`, 'content-type': 'application/json', 'idempotency-key': once },
    body: JSON.stringify({ from: 'Inklein <recap@inklein.app>', reply_to: 'support@inklein.app', to: [to], ...m, headers: { 'List-Unsubscribe': '<mailto:support@inklein.app?subject=Stop%20the%20weekly%20recap>' } }) });
  if (!r.ok) throw new Error(`Recap email: ${r.status}`);
  await r.body?.cancel().catch(() => {});
}
