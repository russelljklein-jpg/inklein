import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeGoogle } from './fake-google';
import { startConnect, finishConnect, disconnect } from '../../supabase/functions/_shared/oauth';
import { open, resetKeyForTests } from '../../supabase/functions/_shared/crypto';

process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
resetKeyForTests();
const q = postgres({ host: '/tmp', port: 54329, user: 'postgres', database: 'kestrel', onnotice: () => {} });
const sql = q as never as Parameters<typeof startConnect>[0];
const U = '00000000-0000-0000-0000-0000000000e1';
const cfg = { redirectUri: 'https://proj.supabase.co/functions/v1/google/callback', appUrl: 'https://app.example/kestrel/' };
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
    expect([url.searchParams.get('access_type'), url.searchParams.get('include_granted_scopes')]).toEqual(['offline', 'true']);
    expect((await q`select status from integrations where user_id = ${U} and service = 'classroom'`)[0].status).toBe('awaiting');
  });
  it('stores the refresh token encrypted and returns to the app', async () => {
    const url = await startConnect(sql, { id: U, email: null }, 'classroom', '/onboarding', cfg, 'cid');
    const r = await finishConnect(sql, new URLSearchParams({ state: stateOf(url), code: 'good' }), g.deps(), cfg);
    expect(r.ok).toBe(true);
    expect(r.redirect).toBe('https://app.example/kestrel/#/onboarding?connected=classroom');
    const [t] = await q`select refresh_token_enc, google_email from google_tokens where user_id = ${U}`;
    expect(t.refresh_token_enc).not.toContain('rt-new');
    expect(await open(t.refresh_token_enc)).toBe('rt-new');
    expect(t.google_email).toBe('student@school.edu');
    expect((await q`select status from integrations where user_id = ${U} and service = 'classroom'`)[0].status).toBe('connected');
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
  it('a school admin block is recorded as restricted', async () => {
    const url = await startConnect(sql, { id: U, email: null }, 'calendar', null, cfg, 'cid');
    const r = await finishConnect(sql, new URLSearchParams({ state: stateOf(url), error: 'admin_policy_enforced' }), g.deps(), cfg);
    expect(r.redirect).toMatch(/error=admin_blocked/);
    expect((await q`select status, error_kind from integrations where user_id = ${U} and service = 'calendar'`)[0]).toEqual({ status: 'restricted', error_kind: 'admin_blocked' });
  });
  it('return paths can never leave the app', async () => {
    const url = await startConnect(sql, { id: U, email: null }, 'classroom', 'https://evil.example', cfg, 'cid');
    const r = await finishConnect(sql, new URLSearchParams({ state: stateOf(url), code: 'good' }), g.deps(), cfg);
    expect(r.redirect.startsWith('https://app.example/kestrel/#/settings/connections')).toBe(true);
  });
  it('disconnecting the last service revokes Google access and deletes the token', async () => {
    await q`update integrations set status = 'disconnected' where user_id = ${U} and service <> 'classroom'`;
    await disconnect(sql, U, 'classroom', g.deps());
    expect(await q`select * from google_tokens where user_id = ${U}`).toHaveLength(0);
    expect(g.calls.some(c => c.startsWith('POST /revoke'))).toBe(true);
  });
});
