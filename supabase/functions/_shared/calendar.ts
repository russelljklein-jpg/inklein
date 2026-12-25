/**
 * Google Calendar: read the student's chosen calendars, and keep study sessions in one calendar
 * that Inklein creates and owns (so it can never touch anything else). Each event carries the
 * session id, so pushing twice never makes duplicates.
 */
import { logError, type Sql } from './db.ts';
import { accessToken, allPages, gfetch, GoogleError, type Deps } from './google.ts';
import { env } from './env.ts';
import { invitesFrom, readEmails, type InviteRow } from './core/invites.ts';
import { dayLabelOf, schoolDaysFrom } from './core/schooldays.ts';

const API = 'https://www.googleapis.com/calendar/v3';
export const APP_CALENDAR = 'Inklein study plan';
const CAL_ABOUT = 'Work sessions planned in Inklein. Edit them in Inklein; changes here are replaced on the next sync.';

interface GCal { id: string; summary?: string; summaryOverride?: string; primary?: boolean; backgroundColor?: string; accessRole?: string }
interface GEvent { id: string; summary?: string; status?: string; htmlLink?: string; location?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }; extendedProperties?: { private?: Record<string, string> } }

async function markFailure(sql: Sql, userId: string, e: GoogleError) {
  await sql`update integrations set status = ${e.kind === 'admin_blocked' ? 'restricted' : e.kind === 'auth' ? 'expired' : 'failing'},
    last_error = ${e.message}, last_error_at = now(), error_kind = ${e.kind}, updated_at = now() where user_id = ${userId} and service = 'calendar'`;
  await logError(sql, { severity: 'warning', category: 'sync', service: 'calendar', userId, message: e.message, context: { kind: e.kind, status: e.status } });
}

/** Pull the calendar list and events between `from` and `to` into the cache. */
export async function refreshCalendar(sql: Sql, userId: string, d: Deps, from: Date, to: Date): Promise<{ calendars: number; events: number }> {
  try {
    const token = await accessToken(sql, userId, d);
    const cals = await allPages<GCal>(`${API}/users/me/calendarList?maxResults=250`, 'items', token, d);
    const courseNames = new Set((await sql`select lower(name) as n from courses where user_id = ${userId}`).map(r => r.n as string));
    for (const c of cals) {
      const name = c.summaryOverride ?? c.summary ?? c.id;
      // Classroom makes a calendar per class that repeats the deadlines already shown here: off by default.
      const isClassCal = courseNames.has(name.toLowerCase()) || /classroom/i.test(c.id);
      const isApp = name === APP_CALENDAR;
      await sql`insert into calendars (user_id, calendar_id, summary, color, is_primary, is_app, included, kind)
        values (${userId}, ${c.id}, ${name}, ${c.backgroundColor ?? null}, ${!!c.primary}, ${isApp}, ${!isClassCal && !isApp}, ${isClassCal ? 'school' : 'personal'})
        on conflict (user_id, calendar_id) do update set summary = excluded.summary, color = excluded.color, is_primary = excluded.is_primary, is_app = excluded.is_app, updated_at = now()`;
    }
    await sql`delete from calendars where user_id = ${userId} and not (calendar_id = any(${cals.map(c => c.id)}))`;
    await sql`delete from calendar_events where user_id = ${userId} and not (calendar_id = any(${cals.map(c => c.id)}))`;

    const chosen = await sql`select calendar_id from calendars where user_id = ${userId} and included and not is_app`;
    let events = 0;
    for (const { calendar_id } of chosen) {
      const u = new URL(`${API}/calendars/${encodeURIComponent(calendar_id)}/events`);
      u.searchParams.set('timeMin', from.toISOString()); u.searchParams.set('timeMax', to.toISOString());
      u.searchParams.set('singleEvents', 'true'); u.searchParams.set('orderBy', 'startTime'); u.searchParams.set('maxResults', '250');
      const list = (await allPages<GEvent>(u.toString(), 'items', token, d)).filter(e => e.status !== 'cancelled');
      await sql.begin(async t => {
        await t`delete from calendar_events where user_id = ${userId} and calendar_id = ${calendar_id}
          and coalesce(starts_at, starts_on::timestamptz) < ${to} and coalesce(ends_at, ends_on::timestamptz) > ${from}`;
        for (const e of list) {
          const allDay = !!e.start?.date;
          await t`insert into calendar_events (user_id, calendar_id, event_id, title, starts_at, ends_at, all_day, starts_on, ends_on, location, html_link)
            values (${userId}, ${calendar_id}, ${e.id}, ${e.summary ?? '(no title)'}, ${allDay ? null : e.start?.dateTime ?? null}, ${allDay ? null : e.end?.dateTime ?? null},
              ${allDay}, ${allDay ? e.start!.date! : null}, ${allDay ? e.end?.date ?? null : null}, ${e.location ?? null}, ${e.htmlLink ?? null})
            on conflict (user_id, calendar_id, event_id) do update set title = excluded.title, starts_at = excluded.starts_at, ends_at = excluded.ends_at,
              all_day = excluded.all_day, starts_on = excluded.starts_on, ends_on = excluded.ends_on, location = excluded.location, html_link = excluded.html_link, updated_at = now()`;
        }
      });
      events += list.length;
      // Not worth failing the whole refresh over: the next one tries again.
      await refreshDayLabels(sql, userId, calendar_id, token, d, to).catch(e => logError(sql, { category: 'sync', service: 'calendar', userId, message: 'school days: ' + (e as Error).message }));
    }
    await sql`update integrations set last_success_at = now(), status = 'connected', last_error = null, updated_at = now() where user_id = ${userId} and service = 'calendar'`;
    return { calendars: cals.length, events };
  } catch (e) {
    if (e instanceof GoogleError) await markFailure(sql, userId, e);
    throw e;
  }
}

/**
 * A school calendar that labels its days ("Day 3" of a rotating schedule) is read through the whole school year, labels
 * only, so events can repeat on those days past the usual range. At most every 6 hours: the labels rarely change.
 */
async function refreshDayLabels(sql: Sql, userId: string, calendarId: string, token: string, d: Deps, to: Date) {
  const near = await sql`select calendar_id, title, all_day, starts_on::text, updated_at from calendar_events
    where user_id = ${userId} and calendar_id = ${calendarId} and all_day and title ~* '^\\s*day\\s*[0-9]'`;
  if (!schoolDaysFrom(near as never)) return;
  const edge = to.toISOString().slice(0, 10);
  if (near.some(e => e.starts_on > edge && d.now() - +new Date(e.updated_at) < 6 * 36e5)) return;
  const u = new URL(`${API}/calendars/${encodeURIComponent(calendarId)}/events`);
  u.searchParams.set('q', 'Day'); u.searchParams.set('timeMin', to.toISOString()); u.searchParams.set('timeMax', new Date(+to + 300 * 864e5).toISOString());
  u.searchParams.set('singleEvents', 'true'); u.searchParams.set('orderBy', 'startTime'); u.searchParams.set('maxResults', '250');
  const labels = (await allPages<GEvent>(u.toString(), 'items', token, d)).filter(e => e.status !== 'cancelled' && (e.start?.date ?? '') > edge && dayLabelOf(e.summary));
  const rows = labels.map(e => ({ user_id: userId, calendar_id: calendarId, event_id: e.id, title: e.summary!, all_day: true, starts_on: e.start!.date!, ends_on: e.end?.date ?? null, html_link: e.htmlLink ?? null, updated_at: new Date(d.now()) }));
  await sql.begin(async t => {
    await t`delete from calendar_events where user_id = ${userId} and calendar_id = ${calendarId} and all_day and starts_on > ${edge}::date and title ~* '^\\s*day\\s*[0-9]'`;
    if (rows.length) await t`insert into calendar_events ${t(rows)} on conflict (user_id, calendar_id, event_id) do update set title = excluded.title, starts_on = excluded.starts_on, ends_on = excluded.ends_on, updated_at = excluded.updated_at`;
  });
}

async function appCalendarId(sql: Sql, userId: string, token: string, d: Deps, tz: string): Promise<string> {
  // There can be one from an earlier connection that this one can't touch (Google answers 403), so take the first that works.
  for (const row of await sql`select calendar_id from calendars where user_id = ${userId} and is_app order by calendar_id`) {
    try {
      const cur = await gfetch<{ summary?: string }>(`${API}/calendars/${encodeURIComponent(row.calendar_id)}`, token, d);
      if (cur.summary && cur.summary !== APP_CALENDAR) {   // made before the rename to Inklein
        await gfetch(`${API}/calendars/${encodeURIComponent(row.calendar_id)}`, token, d, { method: 'PATCH', body: JSON.stringify({ summary: APP_CALENDAR, description: CAL_ABOUT }) }).catch(() => null);
        await sql`update calendars set summary = ${APP_CALENDAR} where user_id = ${userId} and calendar_id = ${row.calendar_id}`;
      }
      return row.calendar_id;
    }
    catch (e) {
      if (e instanceof GoogleError && e.kind === 'permission') continue;
      if (!(e instanceof GoogleError && e.status === 404)) throw e;
      await sql`delete from calendars where user_id = ${userId} and calendar_id = ${row.calendar_id}`;
    }
  }
  const cal = await gfetch<{ id: string }>(`${API}/calendars`, token, d, { method: 'POST', body: JSON.stringify({ summary: APP_CALENDAR, timeZone: tz, description: CAL_ABOUT }) });
  await sql`insert into calendars (user_id, calendar_id, summary, is_app, included) values (${userId}, ${cal.id}, ${APP_CALENDAR}, true, false)
    on conflict (user_id, calendar_id) do update set is_app = true`;
  return cal.id;
}

/** Make the study-plan calendar match the planned sessions: add new ones, update changed ones, remove deleted ones. */
export async function pushSessions(sql: Sql, userId: string, d: Deps): Promise<{ created: number; updated: number; deleted: number }> {
  try {
    const token = await accessToken(sql, userId, d);
    const [{ tz }] = await sql`select timezone as tz from profiles where id = ${userId}`;
    const calId = await appCalendarId(sql, userId, token, d, tz);
    const from = new Date(d.now() - 2 * 864e5), to = new Date(d.now() + 90 * 864e5);
    const sessions = await sql`select s.id, s.starts_at, s.ends_at, coalesce(s.title, a.title, 'Study') as title, a.link, c.name as course
      from study_sessions s left join assignments a on a.id = s.assignment_id left join courses c on c.id = a.course_id
      where s.user_id = ${userId} and s.guests is null and s.ends_at > ${from} and s.starts_at < ${to}`;
    const u = new URL(`${API}/calendars/${encodeURIComponent(calId)}/events`);
    u.searchParams.set('timeMin', from.toISOString()); u.searchParams.set('timeMax', to.toISOString()); u.searchParams.set('singleEvents', 'true'); u.searchParams.set('maxResults', '250');
    const events = await allPages<GEvent>(u.toString(), 'items', token, d);
    const bySession = new Map(events.filter(e => e.extendedProperties?.private?.kestrelSession).map(e => [e.extendedProperties!.private!.kestrelSession, e]));
    const appUrl = env('APP_URL', '');
    const counts = { created: 0, updated: 0, deleted: 0 };
    for (const s of sessions) {
      const body = {
        summary: s.course ? `${s.title} (${s.course})` : s.title,
        description: [s.link ? `Classroom: ${s.link}` : '', appUrl ? `Plan: ${appUrl}` : ''].filter(Boolean).join('\n'),
        start: { dateTime: new Date(s.starts_at).toISOString() }, end: { dateTime: new Date(s.ends_at).toISOString() },
        extendedProperties: { private: { kestrelSession: s.id } },   // key kept from the original name: existing events carry it
      };
      const ev = bySession.get(s.id);
      let eventId: string;
      if (!ev) { eventId = (await gfetch<{ id: string }>(`${API}/calendars/${encodeURIComponent(calId)}/events`, token, d, { method: 'POST', body: JSON.stringify(body) })).id; counts.created++; }
      else {
        eventId = ev.id;
        const same = ev.summary === body.summary && sameTime(ev.start?.dateTime, body.start.dateTime) && sameTime(ev.end?.dateTime, body.end.dateTime);
        if (!same) { await gfetch(`${API}/calendars/${encodeURIComponent(calId)}/events/${ev.id}`, token, d, { method: 'PATCH', body: JSON.stringify(body) }); counts.updated++; }
        bySession.delete(s.id);
      }
      await sql`update study_sessions set gcal_event_id = ${eventId}, gcal_synced_at = now() where id = ${s.id}`;
    }
    // Anything left in Inklein's own calendar with no session behind it was deleted in Inklein.
    for (const ev of bySession.values()) {
      await gfetch(`${API}/calendars/${encodeURIComponent(calId)}/events/${ev.id}`, token, d, { method: 'DELETE' }).catch(e => { if (!(e instanceof GoogleError && e.status === 404)) throw e; });
      counts.deleted++;
    }
    await sql`update integrations set last_success_at = now(), updated_at = now() where user_id = ${userId} and service = 'calendar'`;
    return counts;
  } catch (e) {
    if (e instanceof GoogleError) await markFailure(sql, userId, e);
    throw e;
  }
}

/**
 * Make the invitations match: Google Calendar emails guests about new, changed and cancelled events. They live in
 * Inklein's own calendar, apart from the study plan (pushSessions never touches them). Safe to call at any time and
 * twice at once: each event's id is fixed, and one that hasn't changed is left alone, so nobody is emailed twice.
 */
export async function syncInvites(sql: Sql, userId: string, d: Deps): Promise<{ sent: number; updated: number; cancelled: number; failed: number }> {
  const counts = { sent: 0, updated: 0, cancelled: 0, failed: 0 };
  const [{ tz }] = await sql`select timezone as tz from profiles where id = ${userId}`;
  const rows = await sql`select s.id, s.starts_at, s.ends_at, coalesce(s.title, a.title, 'Study') as title, s.guests, s.recurrence_id, s.recurrence_rule
    from study_sessions s left join assignments a on a.id = s.assignment_id where s.user_id = ${userId} and s.guests is not null` as unknown as InviteRow[];
  const [had] = await sql`select 1 from calendars where user_id = ${userId} and is_app`;
  if (!rows.length && !had) return counts;
  try {
    const token = await accessToken(sql, userId, d);
    const base = `${API}/calendars/${encodeURIComponent(await appCalendarId(sql, userId, token, d, tz))}/events`;
    const have = new Map((await allPages<GInvite>(`${base}?privateExtendedProperty=${encodeURIComponent('inklein=invite')}&maxResults=250`, 'items', token, d))
      .filter(e => e.status !== 'cancelled').map(e => [e.id, e]));
    for (const i of invitesFrom(rows, tz)) {
      const id = i.key.replaceAll('-', ''), ev = have.get(id);
      have.delete(id);
      if (!ev && +new Date(i.last) < d.now()) continue;   // over: nothing to invite anyone to
      const guests = readEmails(i.guests.join(' ')).emails.sort();
      const sig = await sha(JSON.stringify([i.title, i.start, i.end, i.tz, i.recurrence, guests]));
      if (ev?.extendedProperties?.private?.inkleinSig === sig) continue;
      const body = {
        summary: i.title, start: { dateTime: i.start, timeZone: i.tz }, end: { dateTime: i.end, timeZone: i.tz }, recurrence: i.recurrence, status: 'confirmed',
        // Keep what each guest already answered.
        attendees: guests.map(email => ev?.attendees?.find(a => a.email.toLowerCase() === email) ?? { email }),
        extendedProperties: { private: { inklein: 'invite', inkleinSig: sig, inkleinLast: i.last } },
      };
      const patch = () => gfetch(`${base}/${id}?sendUpdates=all`, token, d, { method: 'PATCH', body: JSON.stringify(body) });
      try {
        if (ev) { await patch(); counts.updated++; continue; }
        try { await gfetch(`${base}?sendUpdates=all`, token, d, { method: 'POST', body: JSON.stringify({ ...body, id }) }); }
        catch (e) {
          if (!(e instanceof GoogleError && e.status === 409)) throw e;
          // The id is taken: by another sync a moment ago (fine as it is), or by this same event, deleted before.
          if ((await gfetch<GInvite>(`${base}/${id}`, token, d)).status !== 'cancelled') continue;
          await patch();
        }
        counts.sent++;
      } catch (e) {
        if (!(e instanceof GoogleError) || e.kind === 'auth') throw e;
        counts.failed++;
        await logError(sql, { severity: 'warning', category: 'sync', service: 'calendar', userId, message: 'invitation: ' + e.message, context: { status: e.status } });
      }
    }
    // Deleted in Inklein. Nobody needs an email about one that's already over.
    for (const ev of have.values()) {
      const over = +new Date(ev.extendedProperties?.private?.inkleinLast ?? 0) < d.now();
      await gfetch(`${base}/${ev.id}?sendUpdates=${over ? 'none' : 'all'}`, token, d, { method: 'DELETE' }).catch(e => { if (!(e instanceof GoogleError && (e.status === 404 || e.status === 410))) throw e; });
      if (!over) counts.cancelled++;
    }
    return counts;
  } catch (e) {
    if (e instanceof GoogleError) await markFailure(sql, userId, e);
    throw e;
  }
}
type GInvite = GEvent & { attendees?: { email: string; responseStatus?: string }[] };
const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
const sameTime = (a?: string, b?: string) => !!a && !!b && +new Date(a) === +new Date(b);
