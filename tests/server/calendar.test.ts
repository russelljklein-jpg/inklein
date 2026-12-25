import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeGoogle } from './fake-google';
import { refreshCalendar, pushSessions, syncInvites, APP_CALENDAR } from '../../supabase/functions/_shared/calendar';
import { seal, resetKeyForTests } from '../../supabase/functions/_shared/crypto';

process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
resetKeyForTests();
const q = postgres({ host: '/tmp', port: 54329, user: 'postgres', database: 'inklein', onnotice: () => {} });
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

describe('school days', () => {
  it('reads "Day 3" labels through the school year, only labels, and not again right away', async () => {
    await q`update calendars set included = true where user_id = ${U} and calendar_id = 'primary@example.com'`;
    const day = (date: string, summary: string) => ({ id: 'd' + date, summary, start: { date }, end: { date } });
    const near = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-14'].map((d, i) => day(d, `Day ${i + 1}`));
    const far = [day('2027-03-01', 'Day 6'), day('2027-03-02', 'Day 7'), day('2027-03-03', 'Day trip'), day('2027-03-04', 'Birthday')];
    g.events.set('primary@example.com', [...near, ...far]);
    const from = new Date('2026-11-30T00:00:00Z'), to = new Date('2026-12-31T00:00:00Z');
    // The stand-in for Google answers every range with everything, so take the later ones out of the near range's answer.
    await q`delete from calendar_events where user_id = ${U}`;
    const deps = g.deps(), real = deps.fetch;
    let looks = 0;
    deps.fetch = (async (u: string, i: RequestInit) => {
      const url = new URL(String(u)), label = url.searchParams.has('q');
      if (label && !url.searchParams.has('pageToken')) looks++;
      if (url.pathname.endsWith('/events')) g.events.set('primary@example.com', label ? far : near);
      return real(u, i);
    }) as typeof deps.fetch;
    const titles = async () => (await q`select title from calendar_events where user_id = ${U} and starts_on > '2027-01-01' order by starts_on`).map(r => r.title);
    await refreshCalendar(sql, U, deps, from, to);
    expect(await titles()).toEqual(['Day 6', 'Day 7']);
    await refreshCalendar(sql, U, deps, from, to);
    expect(looks).toBe(1);
    // Later, a day the school took away is gone.
    far.splice(0, 1);
    await q`update calendar_events set updated_at = updated_at - interval '1 day' where user_id = ${U}`;
    await refreshCalendar(sql, U, deps, from, to);
    expect(await titles()).toEqual(['Day 7']);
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

describe('inviting people', () => {
  const none = { sent: 0, updated: 0, cancelled: 0, failed: 0 };
  const invites = () => (g.events.get(g.calendars.find(c => c.summary === APP_CALENDAR)!.id) ?? []).filter(e => e.extendedProperties?.private?.inklein === 'invite') as unknown as { id: string; summary: string; recurrence: string[]; attendees: { email: string; responseStatus?: string }[] }[];
  const rid = '11111111-2222-4333-8444-555555555555';
  it('sends one invitation for a whole series, once, and keeps guests\' answers when it changes', async () => {
    const rule = q.json({ weekdays: [1], interval_weeks: 1, start_date: '2026-12-07', end_date: null, tz: 'America/New_York' });
    for (const d of ['2026-12-07', '2026-12-14', '2026-12-21'])
      await q`insert into study_sessions (user_id, title, starts_at, ends_at, source, guests, recurrence_id, recurrence_rule) values (${U}, 'Study group', ${d + 'T21:00:00Z'}, ${d + 'T22:00:00Z'}, 'event', ${['b@x.edu', 'a@x.edu']}, ${rid}, ${rule})`;
    expect(await syncInvites(sql, U, g.deps())).toEqual({ ...none, sent: 1 });
    expect(invites()).toHaveLength(1);
    expect(invites()[0].attendees).toEqual([{ email: 'a@x.edu' }, { email: 'b@x.edu' }]);
    expect(await syncInvites(sql, U, g.deps())).toEqual(none);
    invites()[0].attendees[0].responseStatus = 'accepted';
    await q`update study_sessions set title = 'Bio group' where recurrence_id = ${rid}`;
    expect(await syncInvites(sql, U, g.deps())).toEqual({ ...none, updated: 1 });
    expect(invites()[0]).toMatchObject({ summary: 'Bio group', attendees: [{ email: 'a@x.edu', responseStatus: 'accepted' }, { email: 'b@x.edu' }] });
  });
  it('sending the study plan leaves invitations alone and does not repeat them', async () => {
    expect(await pushSessions(sql, U, g.deps())).toEqual({ created: 0, updated: 0, deleted: 0 });
    expect(invites()).toHaveLength(1);
  });
  it('cancels when the event is deleted, and stays quiet about one that is over', async () => {
    await q`delete from study_sessions where recurrence_id = ${rid}`;
    await q`insert into study_sessions (user_id, title, starts_at, ends_at, source, guests) values (${U}, 'Last month', '2026-11-02T21:00:00Z', '2026-11-02T22:00:00Z', 'event', ${['a@x.edu']})`;
    expect(await syncInvites(sql, U, g.deps())).toEqual({ ...none, cancelled: 1 });
    expect(invites()).toHaveLength(0);
  });
  it('makes a new calendar when the one from an earlier connection is off limits, and keeps using it', async () => {
    const old = g.calendars.find(c => c.summary === APP_CALENDAR)!;
    g.locked.add(old.id);
    await q`insert into study_sessions (user_id, title, starts_at, ends_at, source, guests) values (${U}, 'Film night', '2026-12-18T21:00:00Z', '2026-12-18T22:00:00Z', 'event', ${['a@x.edu']})`;
    expect(await syncInvites(sql, U, g.deps())).toEqual({ ...none, sent: 1 });
    const made = () => g.calendars.filter(c => c.summary === APP_CALENDAR);
    expect(made()).toHaveLength(2);
    await refreshCalendar(sql, U, g.deps(), new Date('2026-11-30T00:00:00Z'), new Date('2026-12-31T00:00:00Z'));
    expect(await syncInvites(sql, U, g.deps())).toEqual(none);
    expect(made()).toHaveLength(2);
    g.locked.clear();
  });
  it('takes at most 20 people', async () => {
    const many = Array.from({ length: 21 }, (_, i) => `g${i}@x.edu`);
    await expect(q`insert into study_sessions (user_id, title, starts_at, ends_at, guests) values (${U}, 'x', '2026-12-02T21:00:00Z', '2026-12-02T22:00:00Z', ${many})`).rejects.toThrow(/check constraint/);
  });
});
