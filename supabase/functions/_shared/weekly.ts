/**
 * The weekly recap, by the clock where the student lives. Sunday from 5 PM: one update in the app and a notification on
 * the devices they turned on. Monday at 7 AM: an email to everyone who hasn't stopped it. A week with nothing in it,
 * before or after, sends nothing.
 */
import { addDays, dueDay, localDate, localMinutes, weekdayIndex, weekStart } from './core/dates.ts';
import { finishedDay, heatOf, recapWeeks, recapWords, type WeekFacts } from './core/recap.ts';
import { logError, type Sql } from './db.ts';
import { env, optEnv } from './env.ts';
import { recapMail } from './recapmail.ts';
import { pushTo } from './webpush.ts';

export const RECAP_URL = '/recap/play';
/**
 * On hold: nothing is emailed, and Settings doesn't offer it, unless RECAP_EMAIL is "on" as well as the sending service's
 * key being set. The deploy doesn't pass RECAP_EMAIL, so adding the key alone changes nothing. Turning it on also means
 * telling students: Resend in web/public/privacy.html, and the Monday email in web/public/help/plan-your-work.html.
 */
export const canEmail = () => optEnv('RECAP_EMAIL') === 'on' && !!optEnv('RESEND_API_KEY');

/** Whether it's that weekday (0 is Monday), from one hour up to another, there. A time zone nobody knows counts as not. */
function during(now: number, tz: string, day: number, from: number, to: number): boolean {
  try { const m = localMinutes(now, tz); return weekdayIndex(localDate(now, tz)) === day && m >= from * 60 && m < to * 60; } catch { return false; }
}
export const dueNow = (now: number, tz: string) => during(now, tz, 6, 17, 24);
/** Late is fine until noon (a slow morning, the day's limit); after that the week has started without it. */
export const mailDue = (now: number, tz: string) => during(now, tz, 0, 7, 12);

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
  const people = await sql`select p.id, p.timezone, p.prefs from profiles p where p.status = 'active' and p.last_active_at > now() - interval '60 days'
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
    } catch (e) { await logError(sql, { category: 'job', service: 'recap', userId: p.id, message: (e as Error).message }); }
  }
  return sent;
}

const SITE = 'https://inklein.app';
/** The sending service takes a few a second. */
const GAP = 550;
export async function mailRecaps(sql: Sql, opts: { now?: number; fetch?: typeof fetch; until?: number; gap?: number } = {}): Promise<number> {
  const now = opts.now ?? Date.now(), f = opts.fetch ?? fetch, d = new Date(now), day = d.getUTCDay();
  // Monday 7 AM to noon somewhere on Earth runs from 17:00 UTC Sunday to midnight UTC Monday.
  if (!canEmail() || !(day === 1 || (day === 0 && d.getUTCHours() >= 17))) return 0;
  const monday = weekStart(localDate(now + 864e5 / 2, 'UTC'));
  const people = await sql`select p.id, p.email, p.timezone, p.prefs from profiles p left join recap_mail m on m.user_id = p.id
    where p.status = 'active' and p.email is not null and p.last_active_at > now() - interval '60 days' and not coalesce(m.off, false) and m.last_week is distinct from ${monday}::date`;
  let sent = 0;
  for (const p of people) {
    if (opts.until && Date.now() > opts.until) break;   // the next tick, two minutes later, carries on
    if (!mailDue(now, p.timezone)) continue;
    try {
      const w = await weekFacts(sql, p.id, now, p.timezone, p.prefs?.planning?.dailyBudget ?? null);
      if (!w.finished && !w.due && !w.nextDue) continue;
      // Whoever claims the week sends it, so two ticks at once can't send it twice.
      const [mine] = await sql`insert into recap_mail (user_id, last_week) values (${p.id}, ${monday}) on conflict (user_id) do update set last_week = excluded.last_week
        where not recap_mail.off and recap_mail.last_week is distinct from excluded.last_week returning token`;
      if (!mine) continue;
      const again = () => sql`update recap_mail set last_week = null where user_id = ${p.id}`;
      const r = await send(p.email, recapMail(w, `${SITE}/unsubscribe.html#${mine.token}`), `${env('SUPABASE_URL')}/functions/v1/account/unsubscribe?t=${mine.token}`, `recap:${p.id}:${monday}`, f).catch(async e => { await again(); throw e; });
      if (r.ok) { sent++; await new Promise(ok => setTimeout(ok, opts.gap ?? GAP)); continue; }
      await logError(sql, { category: 'job', service: 'recap', userId: p.id, message: `Recap email: ${r.status} ${r.why}` });
      if (r.status === 422) continue;   // an address it won't take: trying again won't help
      await again();
      break;   // the day's limit, a bad key or the service being down: the same for everyone, so try later
    } catch (e) { await logError(sql, { category: 'job', service: 'recap', userId: p.id, message: (e as Error).message }); }
  }
  return sent;
}

async function send(to: string, m: { subject: string; html: string; text: string }, stop: string, once: string, f: typeof fetch): Promise<{ ok: boolean; status: number; why: string }> {
  const r = await f('https://api.resend.com/emails', { method: 'POST', signal: AbortSignal.timeout(10_000),
    headers: { authorization: `Bearer ${optEnv('RESEND_API_KEY')}`, 'content-type': 'application/json', 'idempotency-key': once },
    body: JSON.stringify({ from: 'Inklein <recap@inklein.app>', reply_to: 'support@inklein.app', to: [to], ...m, headers: { 'List-Unsubscribe': `<${stop}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }) });
  // Only the error's name: its message can repeat the address.
  const j = await r.json().catch(() => ({})) as { name?: string };
  return { ok: r.ok, status: r.status, why: j.name ?? '' };
}

/** Stops the email from the private link in it, with no sign-in. False when the link isn't one of ours. */
export async function stopMail(sql: Sql, token: string): Promise<boolean> {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(token)) return false;
  return (await sql`update recap_mail set off = true where token = ${token} returning 1`).length > 0;
}
