import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeGoogle } from './fake-google';
import { refreshCalendar, pushSessions, APP_CALENDAR } from '../../supabase/functions/_shared/calendar';
import { seal, resetKeyForTests } from '../../supabase/functions/_shared/crypto';

process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
resetKeyForTests();
const q = postgres({ host: '/tmp', port: 54329, user: 'postgres', database: 'kestrel', onnotice: () => {} });
const sql = q as never as Parameters<typeof refreshCalendar>[0];
const U = '00000000-0000-0000-0000-0000000000d1';
const g = new FakeGoogle();

beforeAll(async () => {
  await q`delete from auth.users where id = ${U}`;
  await q`insert into auth.users (id, email) values (${U}, 's@x.edu')`;
  await q`insert into google_tokens (user_id, refresh_token_enc) values (${U}, ${await seal('rt')})`;
  await q`insert into integrations (user_id, service, status) values (${U}, 'calendar', 'connected')`;
  await q`insert into courses (user_id, source, source_id, name) values (${U}, 'classroom', 'c1', 'Biology')`;
  g.calendars.push({ id: 'bio-class@group.calendar.google.com', summary: 'Biology' });
  g.events.set('primary@example.com', [
    { id: 'e1', summary: 'Soccer', start: { dateTime: '2026-12-02T21:00:00Z' }, end: { dateTime: '2026-12-02T23:00:00Z' } },
    { id: 'e2', summary: 'Holiday', start: { date: '2026-12-24' }, end: { date: '2026-12-25' } },
    { id: 'e3', summary: 'Gone', status: 'cancelled', start: { dateTime: '2026-12-03T21:00:00Z' }, end: { dateTime: '2026-12-03T22:00:00Z' } },
  ]);
  g.events.set('bio-class@group.calendar.google.com', [{ id: 'x', summary: 'Lab due', start: { dateTime: '2026-12-04T04:59:00Z' }, end: { dateTime: '2026-12-04T04:59:00Z' } }]);
});
afterAll(() => q.end());

describe('reading calendars', () => {
  it('caches events from chosen calendars and leaves Classroom class calendars off by default', async () => {
    const r = await refreshCalendar(sql, U, g.deps(), new Date('2026-11-30T00:00:00Z'), new Date('2026-12-31T00:00:00Z'));
    expect(r).toEqual({ calendars: 2, events: 2 });
    const cals = await q`select calendar_id, included, kind from calendars where user_id = ${U} order by calendar_id`;
    expect(cals.map(c => [c.included, c.kind])).toEqual([[false, 'school'], [true, 'personal']]);
    const ev = await q`select title, all_day, starts_on::text from calendar_events where user_id = ${U} order by title`;
    expect(ev.map(e => [e.title, e.all_day])).toEqual([['Holiday', true], ['Soccer', false]]);
  });
  it('keeps the student\'s choice on the next refresh', async () => {
    await q`update calendars set included = false where user_id = ${U} and calendar_id = 'primary@example.com'`;
    await refreshCalendar(sql, U, g.deps(), new Date('2026-11-30T00:00:00Z'), new Date('2026-12-31T00:00:00Z'));
    expect((await q`select included from calendars where calendar_id = 'primary@example.com' and user_id = ${U}`)[0].included).toBe(false);
  });
});

describe('study sessions in Google Calendar', () => {
  it('creates its own calendar, adds sessions, and never duplicates them', async () => {
    const [s] = await q`insert into study_sessions (user_id, title, starts_at, ends_at) values (${U}, 'Essay draft', '2026-12-02T20:00:00Z', '2026-12-02T21:00:00Z') returning id`;
    let r = await pushSessions(sql, U, g.deps());
    expect(r).toEqual({ created: 1, updated: 0, deleted: 0 });
    const app = g.calendars.find(c => c.summary === APP_CALENDAR)!;
    expect(g.events.get(app.id)).toHaveLength(1);
    r = await pushSessions(sql, U, g.deps());
    expect(r).toEqual({ created: 0, updated: 0, deleted: 0 });
    await q`update study_sessions set ends_at = '2026-12-02T21:30:00Z' where id = ${s.id}`;
    expect(await pushSessions(sql, U, g.deps())).toEqual({ created: 0, updated: 1, deleted: 0 });
    await q`delete from study_sessions where id = ${s.id}`;
    expect(await pushSessions(sql, U, g.deps())).toEqual({ created: 0, updated: 0, deleted: 1 });
    expect(g.events.get(app.id)).toHaveLength(0);
    expect(g.calendars.filter(c => c.summary === APP_CALENDAR)).toHaveLength(1);
  });
  it('only ever writes to its own calendar', () => {
    const writes = g.calls.filter(c => /^(POST|PATCH|DELETE) \/calendar\/v3\/calendars\/[^/]+\/events/.test(c));
    const app = encodeURIComponent(g.calendars.find(c => c.summary === APP_CALENDAR)!.id);
    expect(writes.length).toBeGreaterThan(0);
    expect(writes.every(w => w.includes(app))).toBe(true);
  });
});
