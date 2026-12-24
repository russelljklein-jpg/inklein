// Classroom sync against a fake Google and a real Postgres with our migrations (`npm run test:db` first).
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeGoogle, work } from './fake-google';
import { syncClassroom, dueOf } from '../../supabase/functions/_shared/classroom';
import { seal, resetKeyForTests } from '../../supabase/functions/_shared/crypto';

process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
resetKeyForTests();
const sql = postgres({ host: '/tmp', port: 54329, user: 'postgres', database: 'inklein', onnotice: () => {} }) as never as Parameters<typeof syncClassroom>[0];
const U = '00000000-0000-0000-0000-0000000000c1';
let g: FakeGoogle;

const q = sql as unknown as postgres.Sql;
async function reset() {
  await q`delete from auth.users where id = ${U}`;
  await q`insert into auth.users (id, email) values (${U}, 'student@school.edu')`;
  await q`insert into google_tokens (user_id, refresh_token_enc) values (${U}, ${await seal('rt-1')})`;
  await q`insert into integrations (user_id, service, status) values (${U}, 'classroom', 'connected')`;
  g = new FakeGoogle();
  g.courses = [{ id: 'bio', name: 'Biology S1' }, { id: 'his', name: 'US History' }];
  g.works.set('bio', [
    work('bio', 'w1', 'Lab report: enzymes', { maxPoints: 20, dueDate: { year: 2026, month: 12, day: 4 }, dueTime: { hours: 4, minutes: 59 } }),
    work('bio', 'w2', 'Unit 3 Test', { maxPoints: 50, dueDate: { year: 2026, month: 11, day: 20 }, dueTime: { hours: 14 } }),
    work('bio', 'w3', 'Read chapter 6', { dueDate: { year: 2026, month: 12, day: 2 } }),
  ]);
  g.subs.set('bio', [
    { courseWorkId: 'w1', state: 'CREATED' },
    { courseWorkId: 'w2', state: 'RETURNED', assignedGrade: 44, updateTime: '2026-11-25T15:00:00Z' },
    { courseWorkId: 'w3', state: 'NEW' },
  ]);
  g.works.set('his', [work('his', 'h1', 'DBQ essay', { maxPoints: 100, dueDate: { year: 2026, month: 11, day: 25 }, dueTime: { hours: 4, minutes: 59 } })]);
  g.subs.set('his', [{ courseWorkId: 'h1', state: 'CREATED', late: true }]);
}
const rows = (t: string) => q`select * from ${q(t)} where user_id = ${U}`;
const assignment = async (sid: string) => (await q`select a.*, a.due_date::text as due_day from assignments a where user_id = ${U} and source_id = ${sid}`)[0];
const grade = async (sid: string) => (await q`select g.* from grades g join assignments a on a.id = g.assignment_id where a.user_id = ${U} and a.source_id = ${sid}`)[0];

beforeAll(async () => { await reset(); });
afterAll(() => q.end());

describe('first sync', () => {
  it('imports classes, assignments and grades', async () => {
    const r = await syncClassroom(sql, U, 'connect', g.deps());
    expect(r.status).toBe('ok');
    expect(r.stats).toMatchObject({ courses: 2, created: 4, graded: 1, errors: [] });
    const courses = await q`select name, term, color from courses where user_id = ${U} order by name`;
    expect(courses.map(c => [c.name, c.term])).toEqual([['Biology S1', 'Semester 1'], ['US History', null]]);
    expect(new Set(courses.map(c => c.color)).size).toBe(2);
    expect(await q`select method, missing_policy from grading_policies where user_id = ${U}`).toEqual([{ method: 'unset', missing_policy: 'unknown' }, { method: 'unset', missing_policy: 'unknown' }]);
  });
  it('keeps official deadlines exactly, including date-only ones', async () => {
    expect(new Date((await assignment('w1')).due_at).toISOString()).toBe('2026-12-04T04:59:00.000Z');
    expect((await assignment('w3')).due_day).toBe('2026-12-02');
    expect((await assignment('w3')).due_at).toBeNull();
    expect(dueOf(work('x', 'y', 't', { dueDate: { year: 2026, month: 1, day: 5 }, dueTime: {} })).due_at).toBe('2026-01-05T00:00:00.000Z');
  });
  it('labels estimates as estimates', async () => {
    const t = await assignment('w2');
    expect([t.kind, t.importance, t.importance_source, t.est_source]).toEqual(['test', 'high', 'estimated', 'estimated']);
    expect(t.est_minutes).toBeGreaterThan(0);
  });
  it('keeps graded, missing and ungraded apart, and never invents a zero', async () => {
    expect(await grade('w2')).toMatchObject({ state: 'graded', source: 'classroom' });
    expect(Number((await grade('w2')).points_earned)).toBe(44);
    expect(await grade('h1')).toMatchObject({ state: 'missing', points_earned: null });   // past due, not turned in
    expect(await grade('w1')).toMatchObject({ state: 'ungraded', points_earned: null });
    expect(await grade('w3')).toBeUndefined();   // no points: not a graded item
  });
  it('marks returned work done and stays quiet on the first import', async () => {
    expect((await assignment('w2')).status).toBe('done');
    expect(await rows('notifications')).toHaveLength(0);
    expect((await q`select status from sync_runs where user_id = ${U}`)[0].status).toBe('ok');
    expect((await q`select last_success_at from integrations where user_id = ${U}`)[0].last_success_at).not.toBeNull();
  });
});

describe('later syncs', () => {
  it('records deadline changes, new work, new grades and removals, and notifies', async () => {
    const t = await assignment('w1');
    await q`update assignments set planned_on = '2026-12-02', difficulty = 'easy', difficulty_source = 'student' where id = ${t.id}`;
    g.works.get('bio')![0].dueDate = { year: 2026, month: 12, day: 5 };            // moved a day later
    g.works.get('bio')!.push(work('bio', 'w4', 'Quiz: cell cycle', { maxPoints: 10, dueDate: { year: 2026, month: 12, day: 8 }, dueTime: { hours: 13 } }));
    g.subs.get('his')![0] = { courseWorkId: 'h1', state: 'RETURNED', assignedGrade: 88, updateTime: '2026-12-01T12:00:00Z' };
    g.works.set('his', [...g.works.get('his')!, work('his', 'h2', 'Map quiz')]);
    g.works.get('bio')!.splice(2, 1);                                                // w3 removed from Classroom
    const r = await syncClassroom(sql, U, 'scheduled', g.deps());
    expect(r.stats).toMatchObject({ created: 2, updated: 1, removed: 1, graded: 1 });
    const kinds = (await q`select kind from changes where user_id = ${U} and kind <> 'created' order by id`).map(c => c.kind);
    expect(kinds).toEqual(expect.arrayContaining(['due_changed', 'graded', 'removed']));
    const n = (await rows('notifications')).map(x => x.kind).sort();
    expect(n).toEqual(['due_changed', 'graded', 'new_assignment', 'new_assignment']);
    // Removed work is flagged, not deleted.
    expect(await assignment('w3')).toMatchObject({ source_removed: true });
    // The student's plan and their own rating survive the sync.
    const after = await assignment('w1');
    expect([after.planned_on?.toISOString?.().slice(0, 10) ?? after.planned_on, after.difficulty, after.difficulty_source]).toEqual(['2026-12-02', 'easy', 'student']);
    expect(new Date(after.due_at).toISOString()).toBe('2026-12-05T04:59:00.000Z');
  });
  it('running again changes nothing and sends nothing new', async () => {
    const before = (await rows('notifications')).length, beforeChanges = (await rows('changes')).length;
    const r = await syncClassroom(sql, U, 'scheduled', g.deps());
    expect(r.stats).toMatchObject({ created: 0, updated: 0, removed: 0, graded: 0, regraded: 0 });
    expect((await rows('notifications')).length).toBe(before);
    expect((await rows('changes')).length).toBe(beforeChanges);
    expect((await q`select count(*)::int n from assignments where user_id = ${U}`)[0].n).toBe(6);
  });
  it("a student's own grade wins; Classroom's number is kept beside it", async () => {
    const gr = await grade('w2');
    await q.begin(async t => {
      await t`select set_config('request.jwt.claims', ${JSON.stringify({ sub: U })}, true)`;
      await t`set local role authenticated`;
      await t`update grades set points_earned = 46 where id = ${gr.id}`;
    });
    g.subs.get('bio')!.find(s => s.courseWorkId === 'w2')!.assignedGrade = 45;
    await syncClassroom(sql, U, 'scheduled', g.deps());
    const after = await grade('w2');
    expect([after.source, Number(after.points_earned), Number(after.classroom_earned)]).toEqual(['student', 46, 45]);
  });
});

describe('a hidden class', () => {
  it('stays hidden and up to date, without notifications', async () => {
    await reset(); await syncClassroom(sql, U, 'connect', g.deps());
    await q`update courses set hidden = true where user_id = ${U} and source_id = 'his'`;
    g.works.get('his')!.push(work('his', 'h9', 'Hidden class quiz')); g.works.get('bio')!.push(work('bio', 'w9', 'Shown class quiz'));
    await syncClassroom(sql, U, 'scheduled', g.deps());
    expect(await assignment('h9')).toMatchObject({ title: 'Hidden class quiz' });
    expect((await q`select hidden from courses where user_id = ${U} and source_id = 'his'`)[0].hidden).toBe(true);
    expect((await rows('notifications')).map(n => n.title)).toEqual(['New in Biology S1: Shown class quiz']);
  });
});

describe('when things go wrong', () => {
  beforeEach(async () => { await reset(); await syncClassroom(sql, U, 'connect', g.deps()); });

  it('retries rate limits and server errors', async () => {
    g.failNext.push({ match: /courses\?/, status: 429, times: 2 });
    const r = await syncClassroom(sql, U, 'scheduled', g.deps());
    expect(r.status).toBe('ok');
  });
  it('a class whose list fails is reported, and nothing in it looks deleted', async () => {
    g.failNext.push({ match: /courses\/bio\/courseWork\?/, status: 500, times: 10 });
    const r = await syncClassroom(sql, U, 'scheduled', g.deps());
    expect(r.status).toBe('partial');
    expect(r.stats!.errors[0].course).toBe('Biology S1');
    expect((await q`select count(*)::int n from assignments where user_id = ${U} and source_removed`)[0].n).toBe(0);
    expect((await q`select count(*)::int n from error_logs where user_id = ${U} and category = 'sync'`)[0].n).toBeGreaterThan(0);
  });
  it('an empty class list never archives existing classes', async () => {
    g.courses = [];
    const r = await syncClassroom(sql, U, 'scheduled', g.deps());
    expect(r.stats!.errors[0].message).toMatch(/kept/);
    expect((await q`select count(*)::int n from courses where user_id = ${U} and archived`)[0].n).toBe(0);
  });
  it('expired Google access marks the connection expired', async () => {
    await q`update google_tokens set access_token_enc = null where user_id = ${U}`;
    g.refreshOk = false;
    const r = await syncClassroom(sql, U, 'scheduled', g.deps());
    expect(r.status).toBe('error');
    expect((await q`select status, error_kind from integrations where user_id = ${U}`)[0]).toEqual({ status: 'expired', error_kind: 'auth' });
  });
  it('an admin block is told apart from other errors', async () => {
    g.failNext.push({ match: /courses\?/, status: 403, times: 1, body: { error: { message: 'The domain administrator has disabled Classroom API', status: 'PERMISSION_DENIED' } } });
    await syncClassroom(sql, U, 'scheduled', g.deps());
    expect((await q`select status, error_kind from integrations where user_id = ${U}`)[0]).toEqual({ status: 'restricted', error_kind: 'admin_blocked' });
  });
  it('never runs twice at once, and recovers from a run that died', async () => {
    await q`insert into sync_runs (user_id, service, trigger) values (${U}, 'classroom', 'manual')`;
    expect((await syncClassroom(sql, U, 'manual', g.deps())).status).toBe('already_running');
    await q`update sync_runs set started_at = now() - interval '20 minutes' where user_id = ${U} and status = 'running'`;
    expect((await syncClassroom(sql, U, 'manual', g.deps())).status).toBe('ok');
    expect((await q`select count(*)::int n from sync_runs where user_id = ${U} and error = 'Interrupted before it finished'`)[0].n).toBe(1);
  });
});
