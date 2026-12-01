/**
 * Connecting Google services, one at a time. The browser is sent to Google with a one-time state;
 * Google sends it back to /google/callback with a code, which is swapped for tokens here on the
 * server. The refresh token is encrypted and never leaves the server.
 */
import type { Sql } from './db.ts';
import { open, randomToken, seal } from './crypto.ts';
import { SCOPES, type Service } from './env.ts';
import { exchangeCode, idTokenClaims, revoke, type Deps } from './google.ts';

export interface OAuthConfig { redirectUri: string; appUrl: string }

export async function startConnect(sql: Sql, user: { id: string; email: string | null }, service: Service, returnTo: string | null, cfg: OAuthConfig, clientId: string): Promise<string> {
  const state = randomToken(24);
  await sql`delete from oauth_states where expires_at < now()`;
  await sql`insert into oauth_states (state, user_id, service, return_to) values (${state}, ${user.id}, ${service}, ${safeReturn(returnTo)})`;
  await sql`insert into integrations (user_id, service, status) values (${user.id}, ${service}, 'awaiting')
    on conflict (user_id, service) do update set status = case when integrations.status = 'connected' then 'connected' else 'awaiting' end, updated_at = now()`;
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.searchParams.set('client_id', clientId);
  u.searchParams.set('redirect_uri', cfg.redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', [...SCOPES.base, ...SCOPES[service]].join(' '));
  u.searchParams.set('access_type', 'offline');
  u.searchParams.set('include_granted_scopes', 'true');
  u.searchParams.set('prompt', 'consent');
  u.searchParams.set('state', state);
  if (user.email) u.searchParams.set('login_hint', user.email);
  return u.toString();
}

/** Only paths inside the app; never an outside URL. */
function safeReturn(r: string | null): string | null { return r && /^\/[A-Za-z0-9/_\-?=&.]*$/.test(r) && !r.startsWith('//') ? r : null; }

export async function finishConnect(sql: Sql, params: URLSearchParams, d: Deps, cfg: OAuthConfig): Promise<{ redirect: string; userId?: string; service?: Service; ok: boolean }> {
  const back = (path: string | null, q: Record<string, string>) => {
    const u = new URL(cfg.appUrl);
    u.hash = (path ?? '/settings/connections') + '?' + new URLSearchParams(q).toString();
    return u.toString();
  };
  const stateParam = params.get('state') ?? '';
  const [st] = stateParam ? await sql`delete from oauth_states where state = ${stateParam} returning user_id, service, return_to, expires_at` : [];
  if (!st || +new Date(st.expires_at) < d.now()) return { redirect: back(null, { error: 'That sign-in link expired. Try connecting again.' }), ok: false };
  const service = st.service as Service, userId = st.user_id as string;

  const err = params.get('error');
  if (err) {
    const blocked = err === 'admin_policy_enforced' || err === 'org_internal' || err === 'unauthorized_client';
    await sql`update integrations set status = ${blocked ? 'restricted' : 'disconnected'}, error_kind = ${blocked ? 'admin_blocked' : 'permission'},
      last_error = ${blocked ? 'Your school\'s Google admin has not approved this app yet.' : 'You chose not to allow access.'}, last_error_at = now(), updated_at = now()
      where user_id = ${userId} and service = ${service}`;
    return { redirect: back(st.return_to, { error: blocked ? 'admin_blocked' : 'denied', service }), ok: false, userId, service };
  }

  const t = await exchangeCode(params.get('code') ?? '', cfg.redirectUri, d);
  const granted = new Set((t.scope ?? '').split(/\s+/).filter(Boolean));
  const needed = SCOPES[service];
  // Google's granular consent sometimes grants equivalent scopes under different names.
  const equiv: Record<string, string[]> = {
    'https://www.googleapis.com/auth/classroom.coursework.me.readonly': [
      'https://www.googleapis.com/auth/classroom.student-submissions.me.readonly',
      'https://www.googleapis.com/auth/classroom.coursework.me',
    ],
    'https://www.googleapis.com/auth/classroom.student-submissions.me.readonly': [
      'https://www.googleapis.com/auth/classroom.coursework.me.readonly',
      'https://www.googleapis.com/auth/classroom.coursework.me',
    ],
  };
  const missing = needed.filter(s => !granted.has(s) && !(equiv[s] ?? []).some(e => granted.has(e)));
  const claims = idTokenClaims(t.id_token);

  const [existing] = await sql`select refresh_token_enc, google_sub from google_tokens where user_id = ${userId}`;
  if (existing?.google_sub && claims.sub && existing.google_sub !== claims.sub) {
    // A different Google account than the one already connected: replace it everywhere.
    await revoke(await open(existing.refresh_token_enc), d);
    await sql`update integrations set status = 'disconnected', updated_at = now() where user_id = ${userId} and service <> ${service}`;
  }
  const refresh = t.refresh_token ?? (existing && existing.google_sub === claims.sub ? await open(existing.refresh_token_enc) : null);
  if (!refresh) return { redirect: back(st.return_to, { error: 'Google did not return offline access. Try again.', service }), ok: false, userId, service };
  await sql`insert into google_tokens (user_id, google_sub, google_email, refresh_token_enc, access_token_enc, access_expires_at, scopes)
    values (${userId}, ${claims.sub ?? null}, ${claims.email ?? null}, ${await seal(refresh)}, ${await seal(t.access_token)}, ${new Date(d.now() + t.expires_in * 1000)}, ${[...granted]})
    on conflict (user_id) do update set google_sub = excluded.google_sub, google_email = excluded.google_email, refresh_token_enc = excluded.refresh_token_enc,
      access_token_enc = excluded.access_token_enc, access_expires_at = excluded.access_expires_at, scopes = excluded.scopes, updated_at = now()`;

  if (missing.length) {
    await sql`update integrations set status = 'awaiting', scopes = ${needed.filter(s => granted.has(s))}, google_email = ${claims.email ?? null},
      error_kind = 'permission', last_error = ${'Some permissions were left unchecked. Connect again and allow all of them.'}, last_error_at = now(), updated_at = now()
      where user_id = ${userId} and service = ${service}`;
    return { redirect: back(st.return_to, { error: 'partial', service }), ok: false, userId, service };
  }
  await sql`update integrations set status = 'connected', scopes = ${[...needed]}, google_email = ${claims.email ?? null}, connected_at = coalesce(connected_at, now()),
    last_error = null, error_kind = null, updated_at = now() where user_id = ${userId} and service = ${service}`;
  await sql`insert into app_events (user_id, name, props) values (${userId}, 'integration.connected', ${sql.json({ service } as never)})`;
  return { redirect: back(st.return_to, { connected: service }), ok: true, userId, service };
}

/** Stop using a service. When nothing is left connected, Google access is revoked and the token deleted. */
export async function disconnect(sql: Sql, userId: string, service: Service, d: Deps): Promise<void> {
  await sql`update integrations set status = 'disconnected', updated_at = now() where user_id = ${userId} and service = ${service}`;
  const [{ n }] = await sql`select count(*)::int as n from integrations where user_id = ${userId} and status in ('connected', 'expired', 'failing')`;
  if (n === 0) {
    const [tok] = await sql`delete from google_tokens where user_id = ${userId} returning refresh_token_enc`;
    if (tok) await revoke(await open(tok.refresh_token_enc), d);
  }
  if (service === 'calendar') await sql`delete from calendar_events where user_id = ${userId}`;
}
