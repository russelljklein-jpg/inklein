// POST /sync        {services?: ['classroom','calendar']}  sync now for the signed-in student
// POST /sync/tick   scheduled background sync (called by pg_cron). Safe to call by anyone:
//                   it only syncs accounts that are due, so extra calls do no harm.
import { serve, requireUser, json, body } from '../_shared/http.ts';
import { defaultDeps } from '../_shared/google.ts';
import { syncClassroom } from '../_shared/classroom.ts';
import { refreshCalendar } from '../_shared/calendar.ts';
import { logError } from '../_shared/db.ts';
import { checkGradebooks } from '../_shared/docs.ts';

const windowOf = () => [new Date(Date.now() - 7 * 864e5), new Date(Date.now() + 35 * 864e5)] as const;

serve('sync', async (req, sql, path) => {
  const d = defaultDeps();
  if (path === '/tick') {
    const started = Date.now();
    const [cfg] = await sql`select value from app_settings where key = 'sync'`;
    if (cfg?.value?.paused) return json({ paused: true });
    const minutes = Number(cfg?.value?.interval_minutes ?? 60);
    await sql`delete from oauth_states where expires_at < now()`;
    const due = await sql`select i.user_id, i.service from integrations i join profiles p on p.id = i.user_id
      where i.status = 'connected' and p.status = 'active' and i.service in ('classroom', 'calendar')
        and (i.last_success_at is null or i.last_success_at < now() - make_interval(mins => ${minutes}))
      order by i.last_success_at nulls first limit 12`;
    const done: unknown[] = [];
    for (const r of due) {
      if (Date.now() - started > 100_000) break;   // stay well inside the function time limit; the next tick continues
      try {
        if (r.service === 'classroom') done.push({ user: r.user_id, ...(await syncClassroom(sql, r.user_id, 'scheduled', d)), stats: undefined });
        else { const [a, b] = windowOf(); await refreshCalendar(sql, r.user_id, d, a, b); done.push({ user: r.user_id, service: 'calendar', status: 'ok' }); }
      } catch (e) {
        await logError(sql, { category: 'job', service: r.service, userId: r.user_id, message: (e as Error).message });
      }
    }
    // Teachers' linked Google Sheets: at most every 6 hours per class, with whatever time is left.
    let sheets = 0;
    if (Date.now() - started < 80_000) {
      const owners = await sql`select distinct c.user_id from courses c join integrations i on i.user_id = c.user_id and i.service = 'drive' and i.status = 'connected'
        join profiles p on p.id = c.user_id and p.status = 'active'
        where c.gradebook_url ~* 'docs\\.google\\.com/(spreadsheets|document)/d/' and not c.archived
          and (c.gradebook_checked_at is null or c.gradebook_checked_at < now() - interval '6 hours') limit 10`;
      for (const o of owners) {
        if (Date.now() - started > 100_000) break;
        try { sheets += await checkGradebooks(sql, o.user_id, d); } catch (e) { await logError(sql, { category: 'job', service: 'drive', userId: o.user_id, message: (e as Error).message }); }
      }
    }
    return json({ ran: done.length, due: due.length, sheets });
  }
  const user = await requireUser(req, sql);
  const b = await body<{ services?: string[] }>(req);
  const want = b.services?.length ? b.services : ['classroom', 'calendar'];
  const conns = await sql`select service from integrations where user_id = ${user.id} and status in ('connected', 'failing')`;
  const has = new Set(conns.map(c => c.service));
  const out: Record<string, unknown> = {};
  if (want.includes('classroom') && has.has('classroom')) out.classroom = await syncClassroom(sql, user.id, 'manual', d);
  if (want.includes('calendar') && has.has('calendar')) {
    const [a, z] = windowOf();
    out.calendar = await refreshCalendar(sql, user.id, d, a, z).then(r => ({ status: 'ok', ...r }), e => ({ status: 'error', error: (e as Error).message }));
  }
  await sql`insert into app_events (user_id, name) values (${user.id}, 'sync.manual')`;
  return json(out);
});
