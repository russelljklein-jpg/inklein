// GET  /account/export   everything stored about the signed-in student, as JSON
// POST /account/alerts        {key, email, emailOn}: what a browser needs to turn on notifications, whether email can be sent, and whether this student gets it
// POST /account/recap-email   {on} turns the Monday email on or off
// POST /account/unsubscribe?t= stops it from the link in the email, with no sign-in (also mail apps' own unsubscribe button)
// POST /account/alerts/on     {endpoint, p256dh, auth} adds this device and sends it a first notification
// POST /account/alerts/off    {endpoint} removes it
// POST /account/delete   {confirm: "DELETE"} revokes Google access and deletes the account and all its data
import { serve, requireUser, json, body, HttpError } from '../_shared/http.ts';
import { env } from '../_shared/env.ts';
import { defaultDeps, revoke } from '../_shared/google.ts';
import { open } from '../_shared/crypto.ts';

import { pushKeys, pushTo, validDevice, type Device } from '../_shared/webpush.ts';
import { canEmail, RECAP_URL, stopMail } from '../_shared/weekly.ts';

const TABLES = ['courses', 'grading_policies', 'grading_categories', 'grading_periods', 'assignments', 'grades', 'grade_history',
  'study_sessions', 'calendars', 'calendar_events', 'integrations', 'sync_runs', 'changes', 'notifications', 'folders', 'doc_reads', 'class_docs', 'notes', 'user_photos', 'feedback'] as const;

serve('account', async (req, sql, path) => {
  if (path === '/unsubscribe' && req.method === 'POST') {
    if (!await stopMail(sql, new URL(req.url).searchParams.get('t') ?? '')) throw new HttpError(404, 'This link is no longer valid.');
    return json({ ok: true });
  }
  const user = await requireUser(req, sql);
  if (path === '/export') {
    const out: Record<string, unknown> = { exported_at: new Date().toISOString() };
    out.profile = (await sql`select * from profiles where id = ${user.id}`)[0];
    for (const t of TABLES) out[t] = await sql`select * from ${sql(t)} where user_id = ${user.id}`;
    out.weekly_email = !(await sql`select off from recap_mail where user_id = ${user.id}`)[0]?.off;
    return json(out);
  }
  if (path === '/alerts' && req.method === 'POST') return json({ key: (await pushKeys(sql)).pub, email: canEmail(), emailOn: !(await sql`select off from recap_mail where user_id = ${user.id}`)[0]?.off });
  if (path === '/recap-email' && req.method === 'POST') {
    const off = (await body<{ on?: boolean }>(req)).on !== true;
    await sql`insert into recap_mail (user_id, off) values (${user.id}, ${off}) on conflict (user_id) do update set off = excluded.off`;
    return json({ ok: true });
  }
  if (path === '/alerts/on' && req.method === 'POST') {
    const d = await body<Partial<Device>>(req);
    if (!validDevice(d)) throw new HttpError(400, "This browser's notifications aren't supported.");
    // The same browser signed in to another account now: the device moves with it.
    await sql`insert into push_devices (user_id, endpoint, p256dh, auth) values (${user.id}, ${d.endpoint}, ${d.p256dh}, ${d.auth})
      on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`;
    await sql`delete from push_devices where user_id = ${user.id} and id not in (select id from push_devices where user_id = ${user.id} order by created_at desc limit 10)`;
    const sent = await pushTo(sql, user.id, { title: 'Notifications are on', body: 'Your week arrives here every Sunday evening.', url: RECAP_URL, tag: 'recap' }, fetch, d.endpoint);
    return json({ ok: true, sent });
  }
  if (path === '/alerts/off' && req.method === 'POST') {
    const d = await body<{ endpoint?: string }>(req);
    await sql`delete from push_devices where user_id = ${user.id} and endpoint = ${String(d.endpoint ?? '')}`;
    return json({ ok: true });
  }
  if (path === '/delete' && req.method === 'POST') {
    const b = await body<{ confirm?: string }>(req);
    if (b.confirm !== 'DELETE') throw new HttpError(400, 'Type DELETE to confirm.');
    const [tok] = await sql`select refresh_token_enc from google_tokens where user_id = ${user.id}`;
    if (tok) await revoke(await open(tok.refresh_token_enc), defaultDeps()).catch(() => {});
    await sql`insert into audit_logs (actor_id, action, target_user_id) values ((select id from profiles where id = ${user.id}), 'account.deleted_by_owner', ${user.id})`;
    const r = await fetch(`${env('SUPABASE_URL')}/auth/v1/admin/users/${user.id}`, {
      method: 'DELETE', headers: { authorization: `Bearer ${env('SUPABASE_SERVICE_ROLE_KEY')}`, apikey: env('SUPABASE_SERVICE_ROLE_KEY') } });
    if (!r.ok) throw new Error(`Deleting the sign-in failed: ${r.status}`);
    return json({ ok: true });
  }
  throw new HttpError(404, 'Not found');
});
