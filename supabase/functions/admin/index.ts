// Admin dashboard API. Only for profiles with role = 'admin'. Shows accounts, connection and sync health,
// errors and app settings. It never returns anyone's grades, assignments or documents.
// POST /admin/overview
// POST /admin/settings {key, value}          key: sync | features | maintenance
// POST /admin/user     {userId, status?, role?}
// POST /admin/resolve  {errorId}
// POST /admin/report   {reportId}             mark a student's report resolved
// POST /admin/sync     {userId}               run a Classroom sync for that student now
// POST /admin/ai                              AI calls, failures, speed and estimated cost by provider and model
// POST /admin/eval                            read the built-in test set of syllabi and score the results
import { serve, requireUser, json, body, HttpError } from '../_shared/http.ts';
import { defaultDeps } from '../_shared/google.ts';
import { syncClassroom } from '../_shared/classroom.ts';
import type { Sql } from '../_shared/db.ts';
import { usageSummary, providers } from '../_shared/ai.ts';
import { runEval } from '../_shared/eval/run.ts';

const audit = (sql: Sql, actor: string, action: string, target: string | null, detail: Record<string, unknown> = {}) =>
  sql`insert into audit_logs (actor_id, action, target_user_id, detail) values (${actor}, ${action}, ${target}, ${sql.json(detail as never)})`;

function checkSetting(key: string, v: unknown): Record<string, unknown> {
  const o = (v ?? {}) as Record<string, unknown>;
  if (key === 'sync') {
    const m = Number(o.interval_minutes);
    if (!(m >= 15 && m <= 1440)) throw new HttpError(400, 'Sync interval must be 15 to 1440 minutes.');
    return { interval_minutes: Math.round(m), paused: o.paused === true };
  }
  if (key === 'features') return { syllabus_ai: o.syllabus_ai === true, insights: o.insights !== false, calendar_push: o.calendar_push !== false };
  if (key === 'maintenance') return { on: o.on === true, message: String(o.message ?? '').slice(0, 300) };
  throw new HttpError(400, 'Unknown setting.');
}

serve('admin', async (req, sql, path) => {
  const me = await requireUser(req, sql);
  if (me.role !== 'admin') throw new HttpError(403, 'Admins only.');
  const b = await body<{ key?: string; value?: unknown; userId?: string; status?: string; role?: string; errorId?: number; reportId?: string }>(req);

  if (path === '/ai') return json({ providers: providers(), usage: await usageSummary(sql) });
  if (path === '/eval') { await audit(sql, me.id, 'eval', null); return json(await runEval(sql, me.id, defaultDeps(), Date.now() + 140_000)); }
  if (path === '/overview') {
    const [counts] = await sql`select
      (select count(*) from profiles)::int as users,
      (select count(*) from profiles where last_active_at > now() - interval '7 days')::int as active7d,
      (select count(*) from profiles where created_at > now() - interval '7 days')::int as new7d,
      (select count(*) from integrations where service = 'classroom' and status = 'connected')::int as classroom,
      (select count(*) from integrations where service = 'calendar' and status = 'connected')::int as calendar,
      (select count(*) from integrations where service = 'drive' and status = 'connected')::int as drive,
      (select count(*) from integrations where status in ('expired', 'restricted', 'failing'))::int as broken,
      (select count(*) from error_logs where resolved_at is null and at > now() - interval '7 days')::int as errors7d`;
    const sync = await sql`select status, count(*)::int as n from sync_runs where started_at > now() - interval '24 hours' group by status`;
    const users = await sql`select p.id, p.email, p.display_name, p.role, p.status, p.created_at, p.last_active_at,
        (select count(*) from courses c where c.user_id = p.id and not c.archived)::int as classes,
        coalesce((select jsonb_object_agg(i.service, jsonb_build_object('status', i.status, 'last_success_at', i.last_success_at, 'last_error', left(i.last_error, 200)))
          from integrations i where i.user_id = p.id), '{}'::jsonb) as services
      from profiles p order by p.last_active_at desc nulls last limit 200`;
    const runs = await sql`select r.id, r.user_id, p.email, r.service, r.trigger, r.status, r.started_at, r.finished_at, left(r.error, 300) as error
      from sync_runs r left join profiles p on p.id = r.user_id order by r.started_at desc limit 40`;
    const errors = await sql`select e.id, e.at, e.severity, e.category, e.service, p.email, left(e.message, 500) as message
      from error_logs e left join profiles p on p.id = e.user_id where e.resolved_at is null order by e.at desc limit 60`;
    const settings = Object.fromEntries((await sql`select key, value from app_settings`).map(r => [r.key, r.value]));
    const log = await sql`select a.at, a.action, a.detail, pa.email as actor, pt.email as target from audit_logs a
      left join profiles pa on pa.id = a.actor_id left join profiles pt on pt.id = a.target_user_id order by a.at desc limit 30`;
    const ai = await sql`select coalesce(sum(calls), 0)::int as calls from ai_usage where day > current_date - 7`;
    const reports = await sql`select f.id, f.created_at as at, f.kind, f.message, f.page, f.context, p.email, p.display_name as name
      from feedback f join profiles p on p.id = f.user_id where f.resolved_at is null order by f.created_at desc limit 100`;
    return json({ counts, sync: Object.fromEntries(sync.map(s => [s.status, s.n])), users, runs, errors, reports, settings, audit: log, aiCalls7d: ai[0]?.calls ?? 0 });
  }

  if (path === '/settings') {
    if (!b.key) throw new HttpError(400, 'Which setting?');
    const value = checkSetting(b.key, b.value);
    await sql`insert into app_settings (key, value, updated_by) values (${b.key}, ${sql.json(value as never)}, ${me.id})
      on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by`;
    await audit(sql, me.id, 'settings.' + b.key, null, value);
    return json({ key: b.key, value });
  }

  if (path === '/user') {
    if (!b.userId) throw new HttpError(400, 'Which account?');
    if (b.userId === me.id) throw new HttpError(400, 'You can\'t change your own account here.');
    if (b.status && !['active', 'disabled'].includes(b.status)) throw new HttpError(400, 'Status must be active or disabled.');
    if (b.role && !['student', 'admin'].includes(b.role)) throw new HttpError(400, 'Role must be student or admin.');
    const [p] = await sql`update profiles set status = coalesce(${b.status ?? null}, status), role = coalesce(${b.role ?? null}, role)
      where id = ${b.userId} returning id, status, role`;
    if (!p) throw new HttpError(404, 'Account not found.');
    await audit(sql, me.id, 'user.update', b.userId, { status: b.status, role: b.role });
    return json(p);
  }

  if (path === '/resolve') {
    if (!b.errorId) throw new HttpError(400, 'Which error?');
    await sql`update error_logs set resolved_at = now(), resolved_by = ${me.id} where id = ${b.errorId}`;
    return json({ ok: true });
  }

  if (path === '/report') {
    if (!b.reportId) throw new HttpError(400, 'Which report?');
    await sql`update feedback set resolved_at = now(), resolved_by = ${me.id} where id = ${b.reportId}`;
    return json({ ok: true });
  }

  if (path === '/sync') {
    if (!b.userId) throw new HttpError(400, 'Which account?');
    await audit(sql, me.id, 'user.sync', b.userId);
    return json(await syncClassroom(sql, b.userId, 'manual', defaultDeps()));
  }

  throw new HttpError(404, 'Not found');
});
