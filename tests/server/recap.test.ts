import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { heatOf, recapWeeks, recapWords } from '../../supabase/functions/_shared/core/recap';
import { resetKeyForTests } from '../../supabase/functions/_shared/crypto';
import { b64u, encrypt, pushHost, pushKeys, pushTo, unb64u, validDevice } from '../../supabase/functions/_shared/webpush';
import { recapMail } from '../../supabase/functions/_shared/recapmail';
import { dueNow, sendRecaps } from '../../supabase/functions/_shared/weekly';

process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
resetKeyForTests();
const q = postgres({ host: '/tmp', port: 54329, user: 'postgres', database: 'inklein', onnotice: () => {} });
const sql = q as never as Parameters<typeof sendRecaps>[0];
const U = '00000000-0000-0000-0000-0000000000e7';
// Sunday, December 20, 2026, 5:10 PM in New York.
const SUN = Date.parse('2026-12-20T22:10:00Z');

const jwk = (d: string, pub: Uint8Array) => ({ kty: 'EC', crv: 'P-256', d, x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33)) });
async function device(host = 'fcm.googleapis.com') {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  return { endpoint: `https://${host}/send/${Math.random()}`, p256dh: b64u(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))), auth: b64u(crypto.getRandomValues(new Uint8Array(16))) };
}

beforeAll(async () => {
  await q`delete from auth.users where id = ${U}`;
  await q`insert into auth.users (id, email) values (${U}, 'week@x.edu')`;
  await q`update profiles set timezone = 'America/New_York', last_active_at = now() where id = ${U}`;
  const [c] = await q`insert into courses (user_id, source, source_id, name) values (${U}, 'classroom', 'w1', 'History') returning id`;
  const add = (title: string, due: string, status: string, est: number) => q`insert into assignments (user_id, course_id, source, title, due_date, status, est_minutes) values (${U}, ${c.id}, 'manual', ${title}, ${due}, ${status}, ${est})`;
  await add('Essay', '2026-12-16', 'done', 600); await add('Reading', '2026-12-20', 'todo', 500); await add('Next', '2026-12-22', 'todo', 60);
});
beforeEach(async () => { await q`delete from notifications where user_id = ${U}`; await q`delete from push_devices where user_id = ${U}`; await q`update profiles set prefs = '{}'::jsonb where id = ${U}`; });
afterAll(async () => { await q`delete from auth.users where id = ${U}`; await q.end(); });

describe('how heavy a week is', () => {
  it('goes by the hours the student wants to work', () => {
    expect([0, 200, 500, 1100].map(m => heatOf(m))).toEqual([0, 0, 1, 2]);
    expect(heatOf(200, [30, 30, 30, 30, 30, 30, 30])).toBe(2);
  });
  it('is about the week ending from Friday on, and the one that ended before that', () => {
    expect(recapWeeks('2026-12-20')).toEqual({ over: '2026-12-14', next: '2026-12-21' });
    expect(recapWeeks('2026-12-21')).toEqual({ over: '2026-12-14', next: '2026-12-21' });
    expect(recapWeeks('2026-12-24')).toEqual({ over: '2026-12-14', next: '2026-12-21' });
  });
});

describe('push messages', () => {
  it('encrypts exactly as the standard\'s own example (RFC 8291)', async () => {
    const pub = unb64u('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'), alg = { name: 'ECDH', namedCurve: 'P-256' };
    const pair = { privateKey: await crypto.subtle.importKey('jwk', jwk('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', pub), alg, false, ['deriveBits']), publicKey: await crypto.subtle.importKey('raw', pub, alg, true, []) };
    const d = { endpoint: '', p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
    expect(b64u(await encrypt(d, 'When I grow up, I want to be a watermelon', { salt: unb64u('DGv6ra1nlYgDCS1FRnbzlw'), pair })))
      .toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  });
  it('only goes to browser makers\' push services', async () => {
    for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/x', 'https://updates.push.services.mozilla.com/x', 'https://wns2-by3p.notify.windows.com/x']) expect(pushHost(ok)).toBe(true);
    for (const no of ['http://fcm.googleapis.com/x', 'https://evil.com/x', 'https://fcm.googleapis.com.evil.com/x', 'https://evilpush.apple.com/x', 'https://a@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://169.254.169.254/', 'nope']) expect(pushHost(no)).toBe(false);
    const d = await device();
    expect(validDevice(d)).toBe(true); expect(validDevice({ ...d, auth: 'short' })).toBe(false); expect(validDevice({})).toBe(false); expect(validDevice(null)).toBe(false);
  });
  it('signs with one lasting key and forgets a device that is gone', async () => {
    const a = await device(), b = await device('web.push.apple.com');
    for (const d of [a, b]) await q`insert into push_devices (user_id, endpoint, p256dh, auth) values (${U}, ${d.endpoint}, ${d.p256dh}, ${d.auth})`;
    const auths: string[] = [];
    const f = (async (u: string, i: RequestInit) => { auths.push((i.headers as Record<string, string>).authorization); return new Response(null, { status: String(u).includes('apple') ? 410 : 201 }); }) as typeof fetch;
    expect(await pushTo(sql, U, { title: 't', body: 'b', url: '/', tag: 'x' }, f)).toBe(1);
    expect((await q`select endpoint from push_devices where user_id = ${U}`).map(r => r.endpoint)).toEqual([a.endpoint]);
    const { pub } = await pushKeys(sql), [, jwt, k] = /^vapid t=(\S+), k=(\S+)$/.exec(auths[0])!;
    expect(k).toBe(pub);
    const key = await crypto.subtle.importKey('raw', unb64u(pub), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']), [h, p, s] = jwt.split('.');
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb64u(s), new TextEncoder().encode(`${h}.${p}`))).toBe(true);
  });
  it('keeps devices and the key out of reach of the app', async () => {
    const [r] = await q`select has_table_privilege('authenticated', 'push_devices', 'select') a, has_table_privilege('authenticated', 'push_key', 'select') b, has_table_privilege('anon', 'push_key', 'select') c`;
    expect(r).toEqual({ a: false, b: false, c: false });
  });
});

describe('Sunday evening', () => {
  const none = (async () => new Response(null, { status: 201 })) as typeof fetch;
  it('starts at 5 PM on Sunday where the student is', () => {
    expect(dueNow(SUN, 'America/New_York')).toBe(true); expect(dueNow(SUN - 36e5, 'America/New_York')).toBe(false);
    expect(dueNow(SUN, 'America/Los_Angeles')).toBe(false); expect(dueNow(SUN - 864e5, 'America/New_York')).toBe(false); expect(dueNow(SUN, 'Not/AZone')).toBe(false);
  });
  it('tells the student once, in the app and on their devices, with no names or grades', async () => {
    const d = await device(); await q`insert into push_devices (user_id, endpoint, p256dh, auth) values (${U}, ${d.endpoint}, ${d.p256dh}, ${d.auth})`;
    let calls = 0; const f = (async () => { calls++; return new Response(null, { status: 201 }); }) as typeof fetch;
    await Promise.all([sendRecaps(sql, { now: SUN, fetch: f }), sendRecaps(sql, { now: SUN, fetch: f })]);
    await sendRecaps(sql, { now: SUN + 36e5, fetch: f });
    expect(calls).toBe(1);
    const n = await q`select title, body, url from notifications where user_id = ${U} and kind = 'recap'`;
    expect(n.map(x => ({ ...x }))).toEqual([{ title: 'A big week, wrapped', body: 'You finished 1 thing. Next week: low, 1 thing due.', url: '/recap/play' }]);
  });
  it('stays quiet when it is off, on other days, and when there is nothing to say', async () => {
    const got = async () => (await q`select 1 from notifications where user_id = ${U}`).length;
    await sendRecaps(sql, { now: SUN - 2 * 864e5, fetch: none }); expect(await got()).toBe(0);
    await sendRecaps(sql, { now: SUN + 28 * 864e5, fetch: none }); expect(await got()).toBe(0);
    await q`update profiles set prefs = '{"notifications":{"recap":false}}'::jsonb where id = ${U}`;
    await sendRecaps(sql, { now: SUN, fetch: none }); expect(await got()).toBe(0);
  });
  it('emails only students who asked, and only once a key is set', async () => {
    const to: unknown[] = []; const f = (async (u: string, i: RequestInit) => { if (String(u).includes('resend')) to.push(JSON.parse(String(i.body)).to); return new Response('{}'); }) as typeof fetch;
    const again = async () => { await q`delete from notifications where user_id = ${U}`; await sendRecaps(sql, { now: SUN, fetch: f }); };
    process.env.RESEND_API_KEY = 'k'; await again(); expect(to).toEqual([]);
    await q`update profiles set prefs = '{"recapEmail":true}'::jsonb where id = ${U}`;
    delete process.env.RESEND_API_KEY; await again(); expect(to).toEqual([]);
    process.env.RESEND_API_KEY = 'k'; await again(); expect(to).toEqual([['week@x.edu']]); delete process.env.RESEND_API_KEY;
  });
  it('says clear, not low, for a week with nothing due', () => {
    const w = { days: [0, 0, 0, 0, 0, 0, 0], nextDays: [0, 0, 0, 0, 0, 0, 0], finished: 0, due: 0, heat: 0 as const, nextDue: 0, nextHeat: 0 as const };
    expect(recapWords(w).body).toBe('Nothing due next week so far.'); expect(recapMail(w).html).toContain('Clear'); 
  });
});
