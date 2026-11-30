/** Server database access. Edge functions connect as the service user, which RLS does not restrict,
 *  so every query here must filter by the user it's working for. */
import postgres from 'postgres';
import { env } from './env.ts';

export type Sql = postgres.Sql<Record<string, never>>;

export function connect(url = env('SUPABASE_DB_URL')): Sql {
  return postgres(url, { prepare: false, max: 3, idle_timeout: 10, connect_timeout: 10, onnotice: () => {} }) as unknown as Sql;
}

/** Record an error for the admin dashboard. Never includes tokens or document contents. */
export async function logError(sql: Sql, e: { severity?: 'info' | 'warning' | 'error' | 'critical'; category: string; service?: string; userId?: string | null; message: string; context?: Record<string, unknown> }) {
  try {
    await sql`insert into error_logs (severity, category, service, user_id, message, context)
      values (${e.severity ?? 'error'}, ${e.category}, ${e.service ?? null}, ${e.userId ?? null}, ${e.message.slice(0, 2000)}, ${sql.json((e.context ?? {}) as never)})`;
  } catch { /* logging must never break the request */ }
}
