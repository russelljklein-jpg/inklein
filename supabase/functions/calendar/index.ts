// POST /calendar/push     copy planned study sessions to the "Inklein study plan" Google calendar
// POST /calendar/invites  email guests about events that are new, changed or cancelled (Google sends the emails)
// POST /calendar/refresh  {from?, to?} re-read the chosen calendars for a range
import { serve, requireUser, json, body, HttpError } from '../_shared/http.ts';
import { defaultDeps, GoogleError } from '../_shared/google.ts';
import { pushSessions, refreshCalendar, syncInvites } from '../_shared/calendar.ts';

/** Google's own reason, in place of "something went wrong". The failure is already logged by then. */
const explain = (e: unknown): never => {
  if (!(e instanceof GoogleError)) throw e;
  throw new HttpError(502, e.kind === 'permission' ? 'Google didn\'t let Inklein change your calendar. Reconnect Google Calendar in Settings, and leave every box checked.' : e.message);
};

serve('calendar', async (req, sql, path) => {
  const user = await requireUser(req, sql);
  const [i] = await sql`select status from integrations where user_id = ${user.id} and service = 'calendar'`;
  if (!i || i.status === 'disconnected') throw new HttpError(409, 'Connect Google Calendar first.');
  const d = defaultDeps();
  if (path === '/push') { const r = await pushSessions(sql, user.id, d).catch(explain); await sql`insert into app_events (user_id, name) values (${user.id}, 'calendar.push')`; return json(r); }
  if (path === '/invites') return json(await syncInvites(sql, user.id, d).catch(explain));
  if (path === '/refresh') {
    const b = await body<{ from?: string; to?: string }>(req);
    const from = b.from ? new Date(b.from) : new Date(Date.now() - 7 * 864e5), to = b.to ? new Date(b.to) : new Date(Date.now() + 35 * 864e5);
    if (!(+to > +from) || +to - +from > 120 * 864e5) throw new HttpError(400, 'Pick a range of up to 120 days.');
    return json(await refreshCalendar(sql, user.id, d, from, to));
  }
  throw new HttpError(404, 'Not found');
});
