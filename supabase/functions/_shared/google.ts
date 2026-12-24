/** Google OAuth and REST calls: retries with backoff, pagination, and errors sorted into kinds the app can act on. */
import type { Sql } from './db.ts';
import { open, seal } from './crypto.ts';
import { ALLOWED_SCOPES, env } from './env.ts';

export type ErrorKind = 'auth' | 'permission' | 'admin_blocked' | 'rate_limit' | 'api' | 'network';

export class GoogleError extends Error {
  constructor(message: string, public kind: ErrorKind, public status = 0, public reason = '') { super(message); }
}

export interface Deps {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  clientId: string;
  clientSecret: string;
  now: () => number;
}

export function defaultDeps(): Deps {
  return {
    fetch: (...a) => fetch(...a), sleep: ms => new Promise(r => setTimeout(r, ms)),
    clientId: env('GOOGLE_CLIENT_ID'), clientSecret: env('GOOGLE_CLIENT_SECRET'), now: () => Date.now(),
  };
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token';

export interface TokenResponse { access_token: string; expires_in: number; refresh_token?: string; scope?: string; id_token?: string }

export async function exchangeCode(code: string, redirectUri: string, d: Deps): Promise<TokenResponse> {
  const r = await d.fetch(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: d.clientId, client_secret: d.clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new GoogleError(`Google sign-in failed: ${j.error_description ?? j.error ?? r.status}`, 'auth', r.status, j.error ?? '');
  return j;
}

/** A fresh access token. With scope, one that carries only those permissions (a subset of what was granted). */
export async function refreshAccess(refreshToken: string, d: Deps, scope?: string): Promise<TokenResponse> {
  let last: unknown;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await d.fetch(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ refresh_token: refreshToken, client_id: d.clientId, client_secret: d.clientSecret, grant_type: 'refresh_token', ...(scope ? { scope } : {}) }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) return j;
      if (j.error === 'invalid_grant') throw new GoogleError('Google access expired or was removed. Reconnect to keep syncing.', 'auth', r.status, 'invalid_grant');
      if (j.error === 'admin_policy_enforced' || j.error === 'org_internal') throw new GoogleError('Your school\'s Google admin has blocked this app.', 'admin_blocked', r.status, j.error);
      if (r.status >= 500 || r.status === 429) { last = new GoogleError(`Google token service ${r.status}`, r.status === 429 ? 'rate_limit' : 'api', r.status); await d.sleep(500 * 2 ** i); continue; }
      throw new GoogleError(`Couldn't refresh Google access: ${j.error ?? r.status}`, 'auth', r.status, j.error ?? '');
    } catch (e) {
      if (e instanceof GoogleError && (e.kind === 'auth' || e.kind === 'admin_blocked')) throw e;
      last = e instanceof GoogleError ? e : new GoogleError(`Network problem reaching Google: ${(e as Error).message}`, 'network');
      await d.sleep(500 * 2 ** i);
    }
  }
  throw last;
}

export async function revoke(token: string, d: Deps): Promise<void> {
  await d.fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }) }).catch(() => {});
}

/** A Google API call with retries for rate limits and server errors (exponential backoff, Retry-After respected). */
export async function gfetch<T = unknown>(url: string, token: string, d: Deps, init: RequestInit = {}): Promise<T> {
  const r = await gresponse(url, token, d, init);
  return (r.status === 204 ? null : await r.json()) as T;
}

/** A file's contents as text (Drive export or download). */
export async function gtext(url: string, token: string, d: Deps): Promise<string> { return (await gresponse(url, token, d)).text(); }

/** A file's contents as bytes, refusing anything larger than maxBytes. */
export async function gbytes(url: string, token: string, d: Deps, maxBytes: number): Promise<Uint8Array> {
  const r = await gresponse(url, token, d);
  const len = Number(r.headers.get('content-length') ?? 0);
  if (len > maxBytes) throw new GoogleError(`That file is too big to read (${Math.round(len / 1e6)} MB).`, 'api', 413);
  const b = new Uint8Array(await r.arrayBuffer());
  if (b.length > maxBytes) throw new GoogleError(`That file is too big to read (${Math.round(b.length / 1e6)} MB).`, 'api', 413);
  return b;
}

async function gresponse(url: string, token: string, d: Deps, init: RequestInit = {}): Promise<Response> {
  let attempt = 0;
  for (;;) {
    let r: Response;
    try {
      r = await d.fetch(url, { ...init, headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}`, ...(init.body ? { 'content-type': 'application/json' } : {}) } });
    } catch (e) {
      if (attempt++ < 3) { await d.sleep(400 * 2 ** attempt); continue; }
      throw new GoogleError(`Network problem reaching Google: ${(e as Error).message}`, 'network');
    }
    if (r.ok) return r;
    const body = await r.json().catch(() => ({}));
    const reason: string = body?.error?.errors?.[0]?.reason ?? body?.error?.status ?? '';
    const msg: string = body?.error?.message ?? `Google returned ${r.status}`;
    const rateLimited = r.status === 429 || (r.status === 403 && /rateLimit|userRateLimit|quota/i.test(reason));
    if ((rateLimited || r.status >= 500) && attempt++ < 4) {
      const ra = Number(r.headers.get('retry-after'));
      await d.sleep(ra > 0 ? Math.min(ra, 30) * 1000 : 500 * 2 ** attempt + Math.random() * 250);
      continue;
    }
    if (rateLimited) throw new GoogleError('Google is limiting requests right now. Sync will try again later.', 'rate_limit', r.status, reason);
    if (r.status === 401) throw new GoogleError('Google access expired. Reconnect to keep syncing.', 'auth', 401, reason);
    if (r.status === 403) {
      const blocked = /admin|domain|policy|ApiDisabled|SERVICE_DISABLED|not enabled/i.test(msg + reason);
      throw new GoogleError(blocked ? `Not allowed: ${msg}` : `Permission denied: ${msg}`, blocked ? 'admin_blocked' : 'permission', 403, reason);
    }
    if (r.status === 404) throw new GoogleError(`Not found: ${msg}`, 'api', 404, reason);
    throw new GoogleError(msg, 'api', r.status, reason);
  }
}

/** Every item across all pages. Throws if any page fails, so a partial list is never mistaken for a complete one. */
export async function allPages<T>(url: string, key: string, token: string, d: Deps, maxPages = 50): Promise<T[]> {
  const out: T[] = [];
  let pageToken = '';
  for (let i = 0; i < maxPages; i++) {
    const u = new URL(url);
    if (pageToken) u.searchParams.set('pageToken', pageToken);
    const j = await gfetch<Record<string, unknown>>(u.toString(), token, d);
    out.push(...((j?.[key] as T[]) ?? []));
    pageToken = (j?.nextPageToken as string) ?? '';
    if (!pageToken) return out;
  }
  throw new GoogleError(`Stopped after ${maxPages} pages of ${key}`, 'api');
}

/** A valid access token for the user, refreshing and re-storing it when needed. */
export async function accessToken(sql: Sql, userId: string, d: Deps): Promise<string> {
  const [row] = await sql`select refresh_token_enc, access_token_enc, access_expires_at, scopes from google_tokens where user_id = ${userId}`;
  if (!row) throw new GoogleError('Google isn\'t connected.', 'auth', 0, 'no_token');
  if (row.access_token_enc && row.access_expires_at && +new Date(row.access_expires_at) - d.now() > 120_000) return open(row.access_token_enc);
  try {
    const t = await refreshAccess(await open(row.refresh_token_enc), d, currentScopes(row.scopes));
    await sql`update google_tokens set access_token_enc = ${await seal(t.access_token)},
      access_expires_at = ${new Date(d.now() + t.expires_in * 1000)}, updated_at = now()
      ${t.refresh_token ? sql`, refresh_token_enc = ${await seal(t.refresh_token)}` : sql``} where user_id = ${userId}`;
    return t.access_token;
  } catch (e) {
    if (e instanceof GoogleError && (e.kind === 'auth' || e.kind === 'admin_blocked')) {
      await sql`update integrations set status = ${e.kind === 'auth' ? 'expired' : 'restricted'}, last_error = ${e.message},
        last_error_at = now(), error_kind = ${e.kind}, updated_at = now() where user_id = ${userId} and status = 'connected'`;
    }
    throw e;
  }
}

/**
 * A short-lived token for Google's file picker in the student's browser. It carries drive.file alone (Google
 * narrows a refreshed token to the scopes asked for), so the page never holds Classroom or Calendar access.
 */
/**
 * The scopes to ask for when refreshing: what the account granted, minus anything Inklein no longer uses, so an old
 * grant of documents.readonly (from before drive.file) never reaches an access token. Undefined (no narrowing) only
 * when the grant is unknown.
 */
export function currentScopes(granted: string[] | null | undefined): string | undefined {
  const keep = (granted ?? []).filter(s => ALLOWED_SCOPES.has(s));
  return keep.length ? keep.join(' ') : undefined;
}

export async function pickerToken(sql: Sql, userId: string, d: Deps): Promise<{ token: string; expiresIn: number }> {
  const [row] = await sql`select refresh_token_enc from google_tokens where user_id = ${userId}`;
  if (!row) throw new GoogleError('Google isn\'t connected.', 'auth', 0, 'no_token');
  const t = await refreshAccess(await open(row.refresh_token_enc), d, 'https://www.googleapis.com/auth/drive.file');
  return { token: t.access_token, expiresIn: t.expires_in };
}

/** The email and Google id inside an id_token we just received from Google's token endpoint over TLS. */
export function idTokenClaims(idToken?: string): { sub?: string; email?: string } {
  if (!idToken) return {};
  try { return JSON.parse(atob(idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch { return {}; }
}
