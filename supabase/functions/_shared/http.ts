/** Request plumbing shared by the edge functions: CORS, JSON, the signed-in user, and error capture. */
import { connect, logError, type Sql } from './db.ts';
import { env, optEnv } from './env.ts';

export const CORS = {
  // Requests carry a bearer token, never cookies, so any origin is safe; the token decides access.
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json' } });

export class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }

export interface User { id: string; email: string | null; role: 'student' | 'admin' }

/** The signed-in user behind the request's Supabase access token, or a 401. Disabled accounts get a 403. */
export async function requireUser(req: Request, sql: Sql, fetchImpl: typeof fetch = fetch): Promise<User> {
  const auth = req.headers.get('authorization') ?? '';
  if (!/^Bearer\s+\S+/.test(auth)) throw new HttpError(401, 'Sign in first.');
  const apikey = optEnv('SUPABASE_ANON_KEY') ?? req.headers.get('apikey') ?? '';
  const r = await fetchImpl(`${env('SUPABASE_URL')}/auth/v1/user`, { headers: { authorization: auth, apikey } });
  if (!r.ok) throw new HttpError(401, 'Your session ended. Sign in again.');
  const u = await r.json();
  const [p] = await sql`select role, status from profiles where id = ${u.id}`;
  if (!p) throw new HttpError(401, 'No account found.');
  if (p.status !== 'active') throw new HttpError(403, 'This account is disabled.');
  await sql`update profiles set last_active_at = now() where id = ${u.id} and (last_active_at is null or last_active_at < now() - interval '5 minutes')`;
  return { id: u.id, email: u.email ?? null, role: p.role };
}

let scheduled = false;
/** Make sure background sync is scheduled (once per function instance; cheap and idempotent). */
async function ensureScheduled(sql: Sql) {
  if (scheduled) return;
  scheduled = true;
  try { await sql`select public.schedule_sync(${env('SUPABASE_URL')})`; } catch (e) { console.error('schedule_sync', e); }
}

/** Wrap a function: CORS preflight, one DB connection per request, and every unexpected error logged. */
export function serve(name: string, fn: (req: Request, sql: Sql, path: string) => Promise<Response>) {
  // deno-lint-ignore no-explicit-any
  (globalThis as any).Deno.serve(async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
    const sql = connect();
    const path = new URL(req.url).pathname.replace(new RegExp(`^.*?/${name}`), '') || '/';
    try {
      await ensureScheduled(sql);
      return await fn(req, sql, path);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(name, e);
      await logError(sql, { category: 'backend', service: name, message: (e as Error).message ?? String(e), context: { path } });
      return json({ error: 'Something went wrong on our side. It has been logged.' }, 500);
    } finally {
      await sql.end({ timeout: 5 }).catch(() => {});
    }
  });
}

export async function body<T = Record<string, unknown>>(req: Request): Promise<T> {
  try { return await req.json(); } catch { return {} as T; }
}
