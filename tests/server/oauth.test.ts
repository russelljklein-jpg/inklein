import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeGoogle } from './fake-google';
import { startConnect, finishConnect, disconnect } from '../../supabase/functions/_shared/oauth';
import { open, resetKeyForTests } from '../../supabase/functions/_shared/crypto';
import { accessToken, currentScopes } from '../../supabase/functions/_shared/google';

process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
resetKeyForTests();
const q = postgres({ host: '/tmp', port: 54329, user: 'postgres', database: 'inklein', onnotice: () => {} });
const sql = q as never as Parameters<typeof startConnect>[0];
const U = '00000000-0000-0000-0000-0000000000e1';
const cfg = { redirectUri: 'https://proj.supabase.co/functions/v1/google/callback', appUrl: 'https://app.example/inklein/' };
const g = new FakeGoogle();
g.now = Date.now();

beforeAll(async () => { await q`delete from auth.users where id = ${U}`; await q`insert into auth.users (id, email) values (${U}, 'student@school.edu')`; });
afterAll(() => q.end());

const stateOf = (url: string) => new URL(url).searchParams.get('state')!;

describe('connecting Google', () => {
  it('asks only for the scopes of the service being connected, offline', async () => {
    const url = new URL(await startConnect(sql, { id: U, email: 'student@school.edu' }, 'classroom', '/onboarding', cfg, 'cid'));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    const scopes = url.searchParams.get('scope')!.split(' ');
    expect(scopes.some(s => s.includes('calendar') || s.includes('drive'))).toBe(false);
    expect(scopes).toContain('https://www.googleapis.com/auth/classroom.coursework.me.readonly');
    // Only the narrowest scopes, once each: no older-name duplicates for Google's reviewers to question.
    expect(scopes).not.toContain('https://www.googleapis.com/auth/classroom.student-submissions.me.readonly');
    expect(new Set(scopes).size).toBe(scopes.length);
    expect([url.searchParams.get('access_type'), url.searchParams.get('include_granted_scopes')]).toEqual(['offline', 'true']);
    expect((await q`select status from integrations where user_id = ${U} and service = 'classroom'`)[0].status).toBe('awaiting');
  });
  it('stores the refresh token encrypted and returns to the app', async () => {
    const url = await startConnect(sql, { id: U, email: null }, 'classroom', '/onboarding', cfg, 'cid');
    const r = await finishConnect(sql, new URLSearchParams({ state: stateOf(url), code: 'good' }), g.deps(), cfg);
    expect(r.ok).toBe(true);
    expect(r.redirect).toBe('https://app.example/inklein/#/onboarding?connected=classroom');
    const [t] = await q`select refresh_token_enc, google_email from google_tokens where user_id = ${U}`;
    expect(t.refresh_token_enc).not.toContain('rt-new');
    expect(await open(t.refresh_token_enc)).toBe('rt-new');
    expect(t.google_email).toBe('student@school.edu');
    expect((await q`select status from integrations where user_id = ${U} and service = 'classroom'`)[0].status).toBe('connected');
  });
  it('never uses a permission Inklein no longer asks for, even when an old grant still has it', async () => {
    const DOCS = 'https://www.googleapis.com/auth/documents.readonly', FILE = 'https://www.googleapis.com/auth/drive.file';
    const CW = 'https://www.googleapis.com/auth/classroom.coursework.me.readonly';
    // An account that connected before drive.file: Google keeps documents.readonly in its grant (include_granted_scopes).
    await q`update google_tokens set scopes = ${['openid', 'email', CW, DOCS, FILE]}, access_token_enc = null, access_expires_at = null where user_id = ${U}`;
    g.refreshScopes = [];
    await accessToken(sql, U, g.deps());
    expect(g.refreshScopes).toEqual([['openid', 'email', CW, FILE].join(' ')]);
    expect(currentScopes([DOCS, 'https://www.googleapis.com/auth/drive.readonly'])).toBeUndefined();
    expect(currentScopes(['https://www.googleapis.com/auth/calendar.readonly'])).toBe('https://www.googleapis.com/auth/calendar.readonly');
  });
  it('accepts Google granting the coursework permission under its older name', async () => {
    const url = await startConnect(sql, { id: U, email: null }, 'classroom', null, cfg, 'cid');
    const r = await finishConnect(sql, new URLSearchParams({ state: stateOf(url), code: 'alias' }), g.deps(), cfg);
    expect(r.ok).toBe(true);
    expect((await q`select status from integrations where user_id = ${U} and service = 'classroom'`)[0].status).toBe('connected');
  });
  it('a calendar connection from before the narrower permissions (calendar.readonly) still counts as connected', async () => {
    const url = await startConnect(sql, { id: U, email: null }, 'calendar', null, cfg, 'cid');
    const r = await finishConnect(sql, new URLSearchParams({ state: stateOf(url), code: 'oldcal' }), g.deps(), cfg);
    expect(r.ok).toBe(true);
    expect((await q`select status from integrations where user_id = ${U} and service = 'calendar'`)[0].status).toBe('connected');
  });
  it('a state can only be used once', async () => {
    const url = await startConnect(sql, { id: U, email: null }, 'classroom', null, cfg, 'cid');
    await finishConnect(sql, new URLSearchParams({ state: stateOf(url), code: 'good' }), g.deps(), cfg);
    const again = await finishConnect(sql, new URLSearchParams({ state: stateOf(url), code: 'good' }), g.deps(), cfg);
    expect(again.ok).toBe(false);
    expect(again.redirect).toMatch(/expired/);
  });
  it('unchecked permissions leave it awaiting, with a clear reason', async () => {
    const url = await startConnect(sql, { id: U, email: null }, 'classroom', null, cfg, 'cid');
    const r = await finishConnect(sql, new URLSearchParams({ state: stateOf(url), code: 'partial' }), g.deps(), cfg);
    expect(r.ok).toBe(false);
    expect((await q`select status, last_error from integrations where user_id = ${U} and service = 'classroom'`)[0]).toMatchObject({ status: 'awaiting' });
  });
  it('connects everything on one Google screen, and still connects what was allowed when some boxes are left unchecked', async () => {
    const url = new URL(await startConnect(sql, { id: U, email: null }, 'all', '/onboarding', cfg, 'cid'));
    const scopes = url.searchParams.get('scope')!.split(' ');
    expect(scopes).toEqual(expect.arrayContaining(['https://www.googleapis.com/auth/classroom.courses.readonly', 'https://www.googleapis.com/auth/calendar.events.readonly', 'https://www.googleapis.com/auth/calendar.calendarlist.readonly', 'https://www.googleapis.com/auth/drive.file']));
    expect(scopes).not.toContain('https://www.googleapis.com/auth/calendar.readonly');   // narrower ones instead
    const r = await finishConnect(sql, new URLSearchParams({ state: stateOf(url.toString()), code: 'good' }), g.deps(), cfg);   // the fake grants Classroom only
    expect(r).toMatchObject({ ok: true, services: ['classroom'] });
    expect(r.redirect).toContain('error=partial');
    expect(Object.fromEntries((await q`select service, status from integrations where user_id = ${U}`).map(x => [x.service, x.status])))
      .toMatchObject({ classroom: 'connected', calendar: 'awaiting', drive: 'awaiting' });
  });
  it('a school admin block is recorded as restricted', async () => {
    const url = await startConnect(sql, { id: U, email: null }, 'calendar', null, cfg, 'cid');
    const r = await finishConnect(sql, new URLSearchParams({ state: stateOf(url), error: 'admin_policy_enforced' }), g.deps(), cfg);
    expect(r.redirect).toMatch(/error=admin_blocked/);
    expect((await q`select status, error_kind from integrations where user_id = ${U} and service = 'calendar'`)[0]).toEqual({ status: 'restricted', error_kind: 'admin_blocked' });
  });
  it('return paths can never leave the app', async () => {
    const url = await startConnect(sql, { id: U, email: null }, 'classroom', 'https://evil.example', cfg, 'cid');
    const r = await finishConnect(sql, new URLSearchParams({ state: stateOf(url), code: 'good' }), g.deps(), cfg);
    expect(r.redirect.startsWith('https://app.example/inklein/#/settings/connections')).toBe(true);
  });
  it('disconnecting the last service revokes Google access and deletes the token', async () => {
    await q`update integrations set status = 'disconnected' where user_id = ${U} and service <> 'classroom'`;
    await disconnect(sql, U, 'classroom', g.deps());
    expect(await q`select * from google_tokens where user_id = ${U}`).toHaveLength(0);
    expect(g.calls.some(c => c.startsWith('POST /revoke'))).toBe(true);
  });
});

describe('signing in with Google through Inklein\'s own address', () => {
  it('sends Google back to oauth.html, hands the app the ID token once, and refuses replays and strangers', async () => {
    const { startSignin, finishSignin, takeSignin } = await import('../../supabase/functions/_shared/oauth');
    const q = sql as unknown as postgres.Sql;
    const cfgS = { redirectUri: 'https://example.github.io/inklein/oauth.html', appUrl: 'https://example.github.io/inklein/' };
    const url = new URL(await startSignin(sql, cfgS, 'cid', '/grades'));
    expect(url.searchParams.get('redirect_uri')).toBe(cfgS.redirectUri);
    expect(url.searchParams.get('scope')).toBe('openid email profile');
    const state = url.searchParams.get('state')!;
    const deps = { ...g.deps(), fetch: async () => new Response(JSON.stringify({ access_token: 'at', id_token: 'header.payload.sig', expires_in: 3600 }), { status: 200 }) };
    const r = (await finishSignin(sql, new URLSearchParams({ code: 'c1', state }), deps, cfgS))!;
    const back = new URL(r.redirect);
    expect(back.origin + back.pathname).toBe('https://example.github.io/inklein/');
    const h = new URLSearchParams(back.hash.replace(/^#\/signin\?/, ''));
    expect(h.get('to')).toBe('/grades');
    expect(await finishSignin(sql, new URLSearchParams({ code: 'c1', state }), deps, cfgS)).toBeNull();   // the state is used up
    expect(await takeSignin(sql, h.get('handoff')!, deps)).toBe('header.payload.sig');
    expect(await takeSignin(sql, h.get('handoff')!, deps)).toBeNull();                                  // once only
    expect(await takeSignin(sql, 'not-a-real-handoff-key-123', deps)).toBeNull();
    expect(await finishSignin(sql, new URLSearchParams({ code: 'x', state: 'unknown' }), deps, cfgS)).toBeNull();   // a connection, not a sign-in
    expect((await q`select count(*)::int as n from google_signins`)[0].n).toBe(0);
  });

  it('a desktop sign-in ends on the page that opens the app, and only the app holding the secret gets the token', async () => {
    const { startSignin, finishSignin, takeSignin } = await import('../../supabase/functions/_shared/oauth');
    const { createHash } = await import('node:crypto');
    const cfgS = { redirectUri: 'https://example.github.io/inklein/oauth.html', appUrl: 'https://example.github.io/inklein/' };
    const verifier = 'a-long-random-secret-only-the-desktop-app-knows-123456';
    const bind = createHash('sha256').update(verifier).digest('hex');
    await expect(startSignin(sql, cfgS, 'cid', null, { desktop: true, bind: 'nope' })).rejects.toThrow();
    const deps = { ...g.deps(), fetch: async () => new Response(JSON.stringify({ access_token: 'at', id_token: 'desk.payload.sig', expires_in: 3600 }), { status: 200 }) };
    const go = async () => {
      const state = new URL(await startSignin(sql, cfgS, 'cid', null, { desktop: true, bind })).searchParams.get('state')!;
      const back = new URL((await finishSignin(sql, new URLSearchParams({ code: 'c1', state }), deps, cfgS))!.redirect);
      expect(back.hash).toMatch(/^#\/desktop\?signin=1&handoff=/);
      return new URLSearchParams(back.hash.replace(/^#\/desktop\?/, '')).get('handoff')!;
    };
    expect(await takeSignin(sql, await go(), deps)).toBeNull();                          // another app that read the link
    expect(await takeSignin(sql, await go(), deps, 'wrong-secret')).toBeNull();
    expect(await takeSignin(sql, await go(), deps, verifier)).toBe('desk.payload.sig');
  });
});
