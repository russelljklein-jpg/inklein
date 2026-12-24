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

/** 'all' asks for Classroom, Calendar and Drive on one Google screen, so a new student connects once. */
export async function startConnect(sql: Sql, user: { id: string; email: string | null }, service: Service | 'all', returnTo: string | null, cfg: OAuthConfig, clientId: string): Promise<string> {
  const state = randomToken(24);
  const services: Service[] = service === 'all' ? ['classroom', 'calendar', 'drive'] : [service];
  await sql`delete from oauth_states where expires_at < now()`;
  await sql`insert into oauth_states (state, user_id, service, return_to) values (${state}, ${user.id}, ${service}, ${safeReturn(returnTo)})`;
  for (const s of services) await sql`insert into integrations (user_id, service, status) values (${user.id}, ${s}, 'awaiting')
    on conflict (user_id, service) do update set status = case when integrations.status = 'connected' then 'connected' else 'awaiting' end, updated_at = now()`;
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.searchParams.set('client_id', clientId);
  u.searchParams.set('redirect_uri', cfg.redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', [...SCOPES.base, ...services.flatMap(s => SCOPES[s])].join(' '));
  u.searchParams.set('access_type', 'offline');
  u.searchParams.set('include_granted_scopes', 'true');
  u.searchParams.set('prompt', 'consent');
  u.searchParams.set('state', state);
  if (user.email) u.searchParams.set('login_hint', user.email);
  return u.toString();
}

/**
 * Signing in with Google, through Inklein's own address (see web/public/oauth.html) rather than Supabase's,
 * so Google's screen names Inklein. Only openid, email and profile are asked for here.
 */
export async function startSignin(sql: Sql, cfg: OAuthConfig, clientId: string, returnTo: string | null, desk: { desktop?: boolean; bind?: string } = {}): Promise<string> {
  const state = randomToken(24);
  const bind = desk.desktop && /^[0-9a-f]{64}$/.test(desk.bind ?? '') ? desk.bind! : null;
  if (desk.desktop && !bind) throw new Error('A desktop sign-in needs its binding.');
  await sql`delete from google_signins where expires_at < now()`;
  await sql`insert into google_signins (state, return_to, bind, desktop) values (${state}, ${safeReturn(returnTo)}, ${bind}, ${!!bind})`;
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.searchParams.set('client_id', clientId);
  u.searchParams.set('redirect_uri', cfg.redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', 'openid email profile');
  u.searchParams.set('prompt', 'select_account');
  u.searchParams.set('state', state);
  return u.toString();
}

/** Google came back from a sign-in (not a connection): swap the code for an ID token and send the app a one-time handoff key. */
export async function finishSignin(sql: Sql, params: URLSearchParams, d: Deps, cfg: OAuthConfig): Promise<{ redirect: string } | null> {
  const state = params.get('state') ?? '';
  const [st] = state ? await sql`select return_to, expires_at, desktop from google_signins where state = ${state} and handoff is null` : [];
  if (!st) return null;
  // A desktop sign-in ends on a browser page that opens the app (views/desktop.tsx); a web one goes straight in.
  const back = (q: Record<string, string>) => { const u = new URL(cfg.appUrl); u.hash = (st.desktop ? '/desktop?signin=1&' : '/signin?') + new URLSearchParams(q).toString(); return u.toString(); };
  const drop = () => sql`delete from google_signins where state = ${state}`;
  if (+new Date(st.expires_at) < d.now()) { await drop(); return { redirect: back({ error: 'expired' }) }; }
  if (params.get('error')) { await drop(); return { redirect: back({ error: params.get('error') === 'access_denied' ? 'denied' : 'failed' }) }; }
  let idToken: string | undefined;
  try { idToken = (await exchangeCode(params.get('code') ?? '', cfg.redirectUri, d)).id_token; } catch { /* below */ }
  if (!idToken) { await drop(); return { redirect: back({ error: 'failed' }) }; }
  const handoff = randomToken(24);
  await sql`update google_signins set handoff = ${handoff}, id_token_enc = ${await seal(idToken)}, expires_at = now() + interval '2 minutes' where state = ${state}`;
  return { redirect: back({ handoff, ...(st.return_to ? { to: st.return_to } : {}) }) };
}

/** The app trades its handoff key (once) for the Google ID token, which it gives to Supabase to sign in. */
export async function takeSignin(sql: Sql, handoff: string, d: Pick<Deps, 'now'>, verifier?: string): Promise<string | null> {
  if (!/^[\w-]{20,64}$/.test(handoff)) return null;
  const [row] = await sql`delete from google_signins where handoff = ${handoff} returning id_token_enc, expires_at, bind`;
  if (!row || +new Date(row.expires_at) < d.now()) return null;
  // A desktop sign-in is only for the app that started it: it must show the secret behind the binding.
  if (row.bind && (!verifier || await sha256hex(verifier) !== row.bind)) return null;
  return await open(row.id_token_enc);
}

async function sha256hex(s: string): Promise<string> {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  return [...b].map(x => x.toString(16).padStart(2, '0')).join('');
}

/** Only paths inside the app; never an outside URL. */
function safeReturn(r: string | null): string | null { return r && /^\/[A-Za-z0-9/_\-?=&.]*$/.test(r) && !r.startsWith('//') ? r : null; }

export async function finishConnect(sql: Sql, params: URLSearchParams, d: Deps, cfg: OAuthConfig): Promise<{ redirect: string; userId?: string; service?: Service | 'all'; services?: Service[]; ok: boolean }> {
  const back = (path: string | null, q: Record<string, string>) => {
    const u = new URL(cfg.appUrl);
    const p = path ?? '/settings/connections';
    u.hash = p + (p.includes('?') ? '&' : '?') + new URLSearchParams(q).toString();
    return u.toString();
  };
  const stateParam = params.get('state') ?? '';
  const [st] = stateParam ? await sql`delete from oauth_states where state = ${stateParam} returning user_id, service, return_to, expires_at` : [];
  if (!st || +new Date(st.expires_at) < d.now()) return { redirect: back(null, { error: 'That sign-in link expired. Try connecting again.' }), ok: false };
  const service = st.service as Service | 'all', userId = st.user_id as string;
  const services: Service[] = service === 'all' ? ['classroom', 'calendar', 'drive'] : [service];

  const err = params.get('error');
  if (err) {
    const blocked = err === 'admin_policy_enforced' || err === 'org_internal' || err === 'unauthorized_client';
    await sql`update integrations set status = ${blocked ? 'restricted' : 'disconnected'}, error_kind = ${blocked ? 'admin_blocked' : 'permission'},
      last_error = ${blocked ? 'Your school\'s Google admin has not approved this app yet.' : 'You chose not to allow access.'}, last_error_at = now(), updated_at = now()
      where user_id = ${userId} and service = any(${services})`;
    return { redirect: back(st.return_to, { error: blocked ? 'admin_blocked' : 'denied', service }), ok: false, userId, service, services };
  }

  const t = await exchangeCode(params.get('code') ?? '', cfg.redirectUri, d);
  const granted = new Set((t.scope ?? '').split(/\s+/).filter(Boolean));
  const neededFor = (s: Service) => SCOPES[s] as readonly string[];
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
    // Connections made before the narrower Calendar permissions granted calendar.readonly, which covers both.
    'https://www.googleapis.com/auth/calendar.calendarlist.readonly': [
      'https://www.googleapis.com/auth/calendar.readonly', 'https://www.googleapis.com/auth/calendar',
      'https://www.googleapis.com/auth/calendar.calendarlist',
    ],
    'https://www.googleapis.com/auth/calendar.events.readonly': [
      'https://www.googleapis.com/auth/calendar.readonly', 'https://www.googleapis.com/auth/calendar',
      'https://www.googleapis.com/auth/calendar.events',
    ],
  };
  const missingFor = (svc: Service) => neededFor(svc).filter(s => !granted.has(s) && !(equiv[s] ?? []).some(e => granted.has(e)));
  const short = services.filter(s => missingFor(s).length);
  const claims = idTokenClaims(t.id_token);

  const [existing] = await sql`select refresh_token_enc, google_sub from google_tokens where user_id = ${userId}`;
  if (existing?.google_sub && claims.sub && existing.google_sub !== claims.sub) {
    // A different Google account than the one already connected: replace it everywhere.
    await revoke(await open(existing.refresh_token_enc), d);
    await sql`update integrations set status = 'disconnected', updated_at = now() where user_id = ${userId} and not (service = any(${services}))`;
  }
  const refresh = t.refresh_token ?? (existing && existing.google_sub === claims.sub ? await open(existing.refresh_token_enc) : null);
  if (!refresh) return { redirect: back(st.return_to, { error: 'Google did not return offline access. Try again.', service }), ok: false, userId, service, services };
  await sql`insert into google_tokens (user_id, google_sub, google_email, refresh_token_enc, access_token_enc, access_expires_at, scopes)
    values (${userId}, ${claims.sub ?? null}, ${claims.email ?? null}, ${await seal(refresh)}, ${await seal(t.access_token)}, ${new Date(d.now() + t.expires_in * 1000)}, ${[...granted]})
    on conflict (user_id) do update set google_sub = excluded.google_sub, google_email = excluded.google_email, refresh_token_enc = excluded.refresh_token_enc,
      access_token_enc = excluded.access_token_enc, access_expires_at = excluded.access_expires_at, scopes = excluded.scopes, updated_at = now()`;

  // Each service is connected if all of its permissions were allowed; with 'all', the rest still connect.
  const full = services.filter(s => !short.includes(s));
  for (const svc of short) {
    await sql`update integrations set status = 'awaiting', scopes = ${neededFor(svc).filter(s => granted.has(s))}, google_email = ${claims.email ?? null},
      error_kind = 'permission', last_error = ${'Some permissions were left unchecked. Connect again and allow all of them.'}, last_error_at = now(), updated_at = now()
      where user_id = ${userId} and service = ${svc}`;
  }
  for (const svc of full) {
    await sql`update integrations set status = 'connected', scopes = ${[...neededFor(svc)]}, google_email = ${claims.email ?? null}, connected_at = coalesce(connected_at, now()),
      last_error = null, error_kind = null, updated_at = now() where user_id = ${userId} and service = ${svc}`;
    await sql`insert into app_events (user_id, name, props) values (${userId}, 'integration.connected', ${sql.json({ service: svc } as never)})`;
    // Docs, Sheets and Slides that couldn't be opened before (no Docs permission yet) can be read now.
    if (svc === 'drive') await sql`update class_docs set status = 'new', next_check_at = now(), attempts = 0
      where user_id = ${userId} and status = 'no_access' and not ignored and kind in ('doc', 'sheet', 'slides')`;
  }
  if (short.length) return { redirect: back(st.return_to, { error: 'partial', service: short.join(',') }), ok: full.length > 0, userId, service, services: full };
  return { redirect: back(st.return_to, { connected: service }), ok: true, userId, service, services: full };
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
