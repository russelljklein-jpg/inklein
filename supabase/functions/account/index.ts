// GET  /account/export   everything stored about the signed-in student, as JSON
// POST /account/delete   {confirm: "DELETE"} revokes Google access and deletes the account and all its data
import { serve, requireUser, json, body, HttpError } from '../_shared/http.ts';
import { env } from '../_shared/env.ts';
import { defaultDeps, revoke } from '../_shared/google.ts';
import { open } from '../_shared/crypto.ts';

const TABLES = ['courses', 'grading_policies', 'grading_categories', 'grading_periods', 'assignments', 'grades', 'grade_history',
  'study_sessions', 'calendars', 'calendar_events', 'integrations', 'sync_runs', 'changes', 'notifications', 'folders', 'doc_reads', 'course_docs', 'course_uploads', 'notes', 'user_photos'] as const;

serve('account', async (req, sql, path) => {
  const user = await requireUser(req, sql);
  if (path === '/export') {
    const out: Record<string, unknown> = { exported_at: new Date().toISOString() };
    out.profile = (await sql`select * from profiles where id = ${user.id}`)[0];
    for (const t of TABLES) out[t] = await sql`select * from ${sql(t)} where user_id = ${user.id}`;
    return json(out);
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
