// Database rules, run against a real Postgres with our migrations (start it with `npm run test:db`).
// These prove the privacy and integrity guarantees at the database level, not in the UI.
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const sql = postgres({ host: '/tmp', port: 54329, user: 'postgres', database: 'inklein', onnotice: () => {} });
const A = '00000000-0000-0000-0000-00000000000a';
const B = '00000000-0000-0000-0000-00000000000b';

/** Run queries as a signed-in student, the way PostgREST does. */
async function as<T>(uid: string, fn: (q: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return sql.begin(async q => {
    await q`select set_config('request.jwt.claims', ${JSON.stringify({ sub: uid, role: 'authenticated' })}, true)`;
    await q`set local role authenticated`;
    return fn(q);
  }) as Promise<T>;
}
const fails = async (p: Promise<unknown>) => { let err: unknown = null; try { await p; } catch (e) { err = e; } expect(err).not.toBeNull(); return err as Error; };

let courseA = '', assignA = '', classroomAssign = '';

beforeAll(async () => {
  await sql`truncate auth.users cascade`;
  await sql`insert into auth.users (id, email, raw_user_meta_data) values (${A}, 'a@example.com', '{"full_name":"Ava"}'), (${B}, 'b@example.com', '{}')`;
  // Sync (service role) adds an imported class and assignment for A.
  const [c] = await sql`insert into courses (user_id, source, source_id, name) values (${A}, 'classroom', 'c1', 'Biology') returning id`;
  courseA = c.id;
  const [a] = await sql`insert into assignments (user_id, course_id, source, source_id, title, due_at) values (${A}, ${courseA}, 'classroom', 'w1', 'Lab report', '2026-12-04T04:59:00Z') returning id`;
  classroomAssign = a.id;
});
afterAll(() => sql.end());

describe('profiles', () => {
  it('are created on sign-up from the Google name', async () => {
    const [p] = await sql`select display_name, role, status from profiles where id = ${A}`;
    expect(p).toEqual({ display_name: 'Ava', role: 'student', status: 'active' });
  });
  it('makes the listed admin emails admins on sign-up, whatever the letter case', async () => {
    const C = '00000000-0000-0000-0000-00000000000c';
    await sql`insert into auth.users (id, email) values (${C}, 'RuKlein@Packer.edu')`;
    expect((await sql`select role from profiles where id = ${C}`)[0].role).toBe('admin');
    await fails(as(A, q => q`select * from admin_emails`));   // the list itself isn't readable by students
    await sql`delete from auth.users where id = ${C}`;
  });
  it('students cannot make themselves admin', async () => {
    await fails(as(A, q => q`update profiles set role = 'admin' where id = ${A}`));
    await as(A, q => q`update profiles set display_name = 'Ava K' where id = ${A}`);
    const [p] = await sql`select display_name, role from profiles where id = ${A}`;
    expect(p).toEqual({ display_name: 'Ava K', role: 'student' });
  });
  it("can't read someone else's profile", async () => {
    expect(await as(B, q => q`select * from profiles where id = ${A}`)).toHaveLength(0);
  });
});

describe('reports to the people who run Inklein', () => {
  const D = '00000000-0000-0000-0000-00000000000d';
  const send = (uid: string, message: string) => as(uid, q => q`insert into feedback (user_id, kind, message, page, context) values (${uid}, 'problem', ${message}, 'grades', '{"app":"browser"}') returning id`);
  it('reach every admin in Updates, and only the sender can read theirs', async () => {
    await sql`insert into auth.users (id, email) values (${D}, 'ruklein@packer.edu')`;
    await send(A, 'My Biology grade is wrong');
    const n = await sql`select user_id, title, body, url from notifications where kind = 'feedback'`;
    expect(n).toEqual([{ user_id: D, title: 'Problem reported by Ava K', body: 'My Biology grade is wrong', url: '/admin/reports' }]);
    expect(await as(A, q => q`select id from feedback`)).toHaveLength(1);
    expect(await as(B, q => q`select id from feedback`)).toHaveLength(0);
    await sql`delete from auth.users where id = ${D}`;
  });
  it("can't be sent as someone else, blank, already resolved, or changed later", async () => {
    await fails(as(B, q => q`insert into feedback (user_id, kind, message) values (${A}, 'problem', 'x')`));
    await fails(send(A, '   '));
    await fails(as(A, q => q`insert into feedback (user_id, kind, message, resolved_at) values (${A}, 'idea', 'x', now())`));
    await fails(as(A, q => q`update feedback set message = 'y'`));
    await fails(as(A, q => q`delete from feedback`));
  });
  it('stop at twenty a day', async () => {
    for (let i = 0; i < 20; i++) await send(B, `report ${i}`);
    expect((await fails(send(B, 'one more'))).message).toContain('support@inklein.app');
  });
});

describe('privacy between students', () => {
  it('owner can add and read their own work', async () => {
    const r = await as(A, async q => {
      const [x] = await q`insert into assignments (user_id, course_id, source, title, due_date) values (${A}, ${courseA}, 'manual', 'Read ch. 4', '2026-12-03') returning id`;
      await q`insert into grades (user_id, course_id, assignment_id, state, points_earned, points_possible) values (${A}, ${courseA}, ${x.id}, 'graded', 9, 10)`;
      return x.id as string;
    });
    assignA = r;
    expect(await as(A, q => q`select id from assignments`)).toHaveLength(2);
  });
  it("another student sees none of it and can't change it", async () => {
    expect(await as(B, q => q`select * from assignments`)).toHaveLength(0);
    expect(await as(B, q => q`select * from grades`)).toHaveLength(0);
    expect(await as(B, q => q`select * from courses`)).toHaveLength(0);
    expect(await as(B, q => q`select * from grade_history`)).toHaveLength(0);
    const upd = await as(B, q => q`update assignments set status = 'done' where id = ${assignA} returning id`);
    expect(upd).toHaveLength(0);
    const del = await as(B, q => q`delete from grades returning id`);
    expect(del).toHaveLength(0);
  });
  it("can't insert rows for another user or point at their class", async () => {
    await fails(as(B, q => q`insert into assignments (user_id, source, title) values (${A}, 'manual', 'x')`));
    await fails(as(B, q => q`insert into assignments (user_id, course_id, source, title) values (${B}, ${courseA}, 'manual', 'x')`));
  });
  it('server-only tables are closed to students', async () => {
    await sql`insert into google_tokens (user_id, refresh_token_enc) values (${A}, 'enc') on conflict do nothing`;
    await fails(as(A, q => q`select * from google_tokens`));
    await fails(as(A, q => q`select * from audit_logs`));
    await fails(as(A, q => q`insert into integrations (user_id, service, status) values (${A}, 'classroom', 'connected')`));
  });
  it('a disabled account loses access', async () => {
    await sql`update profiles set status = 'disabled' where id = ${A}`;
    expect(await as(A, q => q`select * from assignments`)).toHaveLength(0);
    await sql`update profiles set status = 'active' where id = ${A}`;
    expect(await as(A, q => q`select * from assignments`)).toHaveLength(2);
  });
});

describe('standards-based grading and teacher gradebooks', () => {
  it('a student can set summatives to count double and link a gradebook', async () => {
    await as(A, async q => {
      await q`insert into grading_policies (user_id, course_id, method, category_average) values (${A}, ${courseA}, 'standards', 'mean')`;
      await q`insert into grading_categories (user_id, course_id, name, multiplier) values (${A}, ${courseA}, 'Summative', 2), (${A}, ${courseA}, 'Formative', 1)`;
      await q`update courses set gradebook_url = 'https://docs.google.com/spreadsheets/d/abc' where id = ${courseA}`;
    });
    const cats = await sql`select name, multiplier::float as m from grading_categories where course_id = ${courseA} order by name`;
    expect(cats.map(c => [c.name, c.m])).toEqual([['Formative', 1], ['Summative', 2]]);
    await fails(as(A, q => q`update courses set gradebook_url = 'javascript:alert(1)' where id = ${courseA}`));
    await fails(as(B, q => q`update grading_categories set multiplier = 5 where course_id = ${courseA} returning id`).then(r => { if (!(r as unknown[]).length) throw new Error('no rows'); }));
    await sql`delete from grading_categories where course_id = ${courseA}`; await sql`delete from grading_policies where course_id = ${courseA}`;
  });
});

describe('folders', () => {
  it('groups your own work, never someone else\'s', async () => {
    const f = await as(A, async q => {
      const [x] = await q`insert into folders (user_id, name, course_id) values (${A}, 'Lab report parts', ${courseA}) returning id`;
      await q`update assignments set folder_id = ${x.id} where id = ${assignA}`;
      return x.id as string;
    });
    expect((await sql`select folder_id from assignments where id = ${assignA}`)[0].folder_id).toBe(f);
    expect(await as(B, q => q`select id from folders`)).toHaveLength(0);
    const [fb] = await as(B, q => q`insert into folders (user_id, name) values (${B}, 'Mine') returning id`);
    await fails(as(A, q => q`update assignments set folder_id = ${fb.id} where id = ${assignA}`));   // B's folder
    await sql`delete from folders where id = ${f}`;
    expect((await sql`select folder_id from assignments where id = ${assignA}`)[0].folder_id).toBeNull();
  });
});

describe('notes', () => {
  it('are private, can sit in your own folder, and survive the folder being deleted', async () => {
    const f = await as(A, async q => (await q`insert into folders (user_id, name) values (${A}, 'Essay') returning id`)[0].id as string);
    const [n] = await as(A, q => q`insert into notes (user_id, title, body, color, folder_id, course_id) values (${A}, 'Ideas', 'one
two', 'yellow', ${f}, ${courseA}) returning id, pinned`);
    expect(n.pinned).toBe(false);
    expect(await as(B, q => q`select id from notes`)).toHaveLength(0);
    await fails(as(B, q => q`update notes set body = 'mine now' where id = ${n.id} returning id`).then(r => { if (!r.length) throw new Error('no rows'); }));
    const [fb] = await as(B, q => q`insert into folders (user_id, name) values (${B}, 'B folder') returning id`);
    await fails(as(A, q => q`update notes set folder_id = ${fb.id} where id = ${n.id}`));   // B's folder
    await fails(as(A, q => q`insert into notes (user_id, title, color) values (${A}, 'x', 'Not A Color')`));
    await as(A, q => q`delete from folders where id = ${f}`);
    const [after] = await sql`select folder_id, title from notes where id = ${n.id}`;
    expect(after).toEqual({ folder_id: null, title: 'Ideas' });
  });
});

describe('background photos', () => {
  const img = 'data:image/webp;base64,AAAA';
  it('belong to one student and are capped at twelve', async () => {
    for (let i = 0; i < 12; i++) await as(A, q => q`insert into user_photos (user_id, label, thumb, data) values (${A}, ${'p' + i}, ${img}, ${img})`);
    const e = await fails(as(A, q => q`insert into user_photos (user_id, label, thumb, data) values (${A}, 'one more', ${img}, ${img})`));
    expect(e.message).toMatch(/up to 12/);
    expect(await as(B, q => q`select id from user_photos`)).toHaveLength(0);
    await fails(as(A, q => q`insert into user_photos (user_id, thumb, data) values (${A}, 'javascript:alert(1)', ${img})`));
    await sql`delete from user_photos where user_id = ${A}`;
  });
});

describe('department standards scores', () => {
  it('a student records their own standard scores, and nobody else can see or add to them', async () => {
    await as(A, q => q`insert into grading_policies (course_id, user_id, method, skill_system) values (${courseA}, ${A}, 'skills', 'bio')
      on conflict (course_id) do update set method = 'skills', skill_system = 'bio'`);
    const [row] = await as(A, q => q`insert into skill_scores (user_id, course_id, assignment_id, title, standard, level, scored_on)
      values (${A}, ${courseA}, ${assignA}, 'Lab 3', 'Investigation', '3', '2026-11-10') returning id`);
    expect(row.id).toBeTruthy();
    expect(await as(B, q => q`select id from skill_scores`)).toHaveLength(0);
    await fails(as(B, q => q`insert into skill_scores (user_id, course_id, title, standard, level) values (${B}, ${courseA}, 'x', 'Investigation', '4')`));
    await fails(as(A, q => q`insert into grading_policies (course_id, user_id, method, skill_system) values (${courseA}, ${A}, 'skills', 'chemistry')
      on conflict (course_id) do update set skill_system = 'chemistry'`));
    await sql`delete from skill_scores where id = ${row.id}`;
    await sql`update grading_policies set method = 'unset', skill_system = null where course_id = ${courseA}`;
  });
});

describe('official deadlines vs plans', () => {
  it('students can plan imported work without touching the deadline', async () => {
    await as(A, q => q`update assignments set planned_on = '2026-12-02', plan_order = 20, difficulty = 'challenging', difficulty_source = 'student' where id = ${classroomAssign}`);
    const [a] = await sql`select planned_on::text, plan_order, due_at from assignments where id = ${classroomAssign}`;
    expect(a.planned_on).toBe('2026-12-02');
    expect(a.plan_order).toBe(20);
    expect(new Date(a.due_at).toISOString()).toBe('2026-12-04T04:59:00.000Z');
  });
  it('students can split imported work into parts; anything but a list is refused', async () => {
    const parts = [{ day: '2026-12-01', minutes: 45, done_on: null }, { day: '2026-12-02', minutes: 45, done_on: null }];
    await as(A, q => q`update assignments set work_parts = ${sql.json(parts)} where id = ${classroomAssign}`);
    expect((await sql`select work_parts from assignments where id = ${classroomAssign}`)[0].work_parts).toEqual(parts);
    await fails(as(A, q => q`update assignments set work_parts = '{"a":1}'::jsonb where id = ${classroomAssign}`));
    await fails(as(A, q => q`update assignments set work_parts = '[]'::jsonb where id = ${classroomAssign}`));
    await as(A, q => q`update assignments set work_parts = null where id = ${classroomAssign}`);
  });
  it("students can't change an imported deadline or title", async () => {
    await fails(as(A, q => q`update assignments set due_at = '2026-12-10T00:00:00Z' where id = ${classroomAssign}`));
    await fails(as(A, q => q`update assignments set title = 'x' where id = ${classroomAssign}`));
    await fails(as(A, q => q`update assignments set source = 'manual' where id = ${classroomAssign}`));
  });
  it("students can't fake imported rows", async () => {
    await fails(as(A, q => q`insert into assignments (user_id, course_id, source, source_id, title) values (${A}, ${courseA}, 'classroom', 'w9', 'fake')`));
  });
  it('a manual assignment deadline is the student\'s to edit', async () => {
    await as(A, q => q`update assignments set due_date = '2026-12-05' where id = ${assignA}`);
    const [a] = await sql`select due_date::text from assignments where id = ${assignA}`;
    expect(a.due_date).toBe('2026-12-05');
  });
  it('a deadline is a moment or a day, never both', async () => {
    await fails(as(A, q => q`update assignments set due_at = now() where id = ${assignA}`));
  });
});

describe('grades', () => {
  it('keep missing, exempt, ungraded and zero apart', async () => {
    await as(A, async q => {
      for (const [t, st, e, p] of [['Quiz 1', 'missing', null, 10], ['Quiz 2', 'exempt', null, 10], ['Quiz 3', 'ungraded', null, null], ['Quiz 4', 'graded', 0, 10]] as const) {
        const [x] = await q`insert into assignments (user_id, course_id, source, title) values (${A}, ${courseA}, 'manual', ${t}) returning id`;
        await q`insert into grades (user_id, course_id, assignment_id, state, points_earned, points_possible) values (${A}, ${courseA}, ${x.id}, ${st}, ${e}, ${p})`;
      }
    });
    const rows = await sql`select a.title, g.state, g.points_earned from grades g join assignments a on a.id = g.assignment_id where a.title like 'Quiz %' order by a.title`;
    expect(rows.map(r => [r.state, r.points_earned === null ? null : Number(r.points_earned)])).toEqual([['missing', null], ['exempt', null], ['ungraded', null], ['graded', 0]]);
  });
  it('a graded state needs a score', async () => {
    const [x] = await sql`select id from assignments where title = 'Quiz 3'`;
    await fails(as(A, q => q`update grades set state = 'graded' where assignment_id = ${x.id}`));
  });
  it('every change is recorded with who made it', async () => {
    const [g] = await sql`select id from grades where assignment_id = ${assignA}`;
    await as(A, q => q`update grades set points_earned = 10 where id = ${g.id}`);
    const h = await sql`select change, actor, old->>'points_earned' as was, new->>'points_earned' as now from grade_history where grade_id = ${g.id} order by id`;
    expect(h.map(r => [r.change, r.actor, r.was, r.now])).toEqual([['created', 'student', null, '9'], ['updated', 'student', '9', '10']]);
  });
  it('a student edit takes over from Classroom, keeping what Classroom said', async () => {
    const [g] = await sql`insert into grades (user_id, course_id, assignment_id, state, points_earned, points_possible, source, classroom_earned, classroom_possible)
                          values (${A}, ${courseA}, ${classroomAssign}, 'graded', 18, 20, 'classroom', 18, 20) returning id`;
    await as(A, q => q`update grades set points_earned = 19 where id = ${g.id}`);
    const [r] = await sql`select source, points_earned, classroom_earned from grades where id = ${g.id}`;
    expect([r.source, Number(r.points_earned), Number(r.classroom_earned)]).toEqual(['student', 19, 18]);
    await fails(as(A, q => q`update grades set classroom_earned = 20 where id = ${g.id}`));
  });
  it('undoing that edit hands the grade back to Classroom', async () => {
    const was = () => sql`select id, source, points_earned from grades where assignment_id = ${classroomAssign}`.then(r => r[0]);
    const g = await was();
    await as(A, q => q`update grades set points_earned = 18, source = 'classroom' where id = ${g.id}`);
    expect([(await was()).source, Number((await was()).points_earned)]).toEqual(['classroom', 18]);
    await as(A, q => q`update grades set points_earned = 17 where id = ${g.id}`);   // and a new edit is the student's again
    expect((await was()).source).toBe('student');
  });
});

describe('deleting an account', () => {
  it('removes every row the student owned', async () => {
    await sql`delete from auth.users where id = ${A}`;
    for (const t of ['profiles', 'courses', 'assignments', 'grades', 'grade_history', 'google_tokens']) {
      const [{ n }] = await sql`select count(*)::int as n from ${sql(t)} where ${sql(t === 'profiles' ? 'id' : 'user_id')} = ${A}`;
      expect([t, n]).toEqual([t, 0]);
    }
  });
});
