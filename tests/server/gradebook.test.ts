// Grading set up from Classroom's own gradebook settings, against a fake Google and a real Postgres (`npm run test:db` first).
import postgres from 'postgres';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeGoogle, work } from './fake-google';
import { syncClassroom } from '../../supabase/functions/_shared/classroom';
import { setupFrom } from '../../supabase/functions/_shared/gradebook';
import { policySig } from '../../supabase/functions/_shared/core/coursedocs';
import { seal, resetKeyForTests } from '../../supabase/functions/_shared/crypto';

process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
resetKeyForTests();
const sql = postgres({ host: '/tmp', port: 54329, user: 'postgres', database: 'inklein', onnotice: () => {} }) as never as Parameters<typeof syncClassroom>[0];
const q = sql as unknown as postgres.Sql;
const U = '00000000-0000-0000-0000-0000000000a9';
let g: FakeGoogle;

const WEIGHTED = { calculationType: 'WEIGHTED_CATEGORIES', displaySetting: 'SHOW_OVERALL_GRADE', gradeCategories: [
  { id: 'c-tests', name: 'Tests', weight: 500000 }, { id: 'c-hw', name: 'Homework', weight: 200000 }, { id: 'c-labs', name: 'Labs', weight: 300000 }] };

beforeEach(async () => {
  await q`delete from auth.users where id = ${U}`;
  await q`insert into auth.users (id, email) values (${U}, 'grader@school.edu')`;
  await q`insert into google_tokens (user_id, refresh_token_enc) values (${U}, ${await seal('rt-1')})`;
  await q`insert into integrations (user_id, service, status) values (${U}, 'classroom', 'connected')`;
  g = new FakeGoogle();
  g.courses = [{ id: 'chem', name: 'Chemistry', gradebookSettings: WEIGHTED }];
  g.works.set('chem', [
    work('chem', 'k1', 'Stoichiometry quiz', { maxPoints: 20, dueDate: { year: 2026, month: 11, day: 20 }, gradeCategory: { id: 'c-tests', name: 'Tests' } }),
    work('chem', 'k2', 'Worksheet 4', { maxPoints: 10, dueDate: { year: 2026, month: 11, day: 21 }, gradeCategory: { id: 'c-hw', name: 'Homework' } }),
    work('chem', 'k3', 'Titration', { maxPoints: 30, dueDate: { year: 2026, month: 11, day: 22 }, gradeCategory: { id: 'c-labs', name: 'Labs' } }),
  ]);
  g.subs.set('chem', [{ courseWorkId: 'k1', state: 'RETURNED', assignedGrade: 18 }, { courseWorkId: 'k2', state: 'RETURNED', assignedGrade: 7 }, { courseWorkId: 'k3', state: 'CREATED' }]);
});
afterAll(() => q.end());

const policy = async () => (await q`select p.method, p.source, p.missing_policy, p.auto_sig from grading_policies p where user_id = ${U}`)[0];
const cats = async () => (await q`select name, weight::float as weight, source_id from grading_categories where user_id = ${U} order by sort`).map(c => [c.name, c.weight, c.source_id]);
const catOf = async (sid: string) => (await q`select c.name, a.category_source from assignments a left join grading_categories c on c.id = a.category_id where a.user_id = ${U} and a.source_id = ${sid}`)[0];

describe('reading Classroom gradebook settings', () => {
  it('weighted categories become a weighted setup, weights in percent', () => {
    expect(setupFrom(WEIGHTED)).toEqual({ method: 'weighted', categories: [
      { sourceId: 'c-tests', name: 'Tests', weight: 50 }, { sourceId: 'c-hw', name: 'Homework', weight: 20 }, { sourceId: 'c-labs', name: 'Labs', weight: 30 }] });
    expect(setupFrom({ calculationType: 'WEIGHTED_CATEGORIES', gradeCategories: [{ id: 'a', name: 'Quizzes', weight: 123400 }] })?.categories[0].weight).toBe(12.34);
  });
  it('total points counts only when students are shown the overall grade', () => {
    expect(setupFrom({ calculationType: 'TOTAL_POINTS', displaySetting: 'SHOW_OVERALL_GRADE' })?.method).toBe('points');
    expect(setupFrom({ calculationType: 'TOTAL_POINTS', displaySetting: 'HIDE_OVERALL_GRADE' })).toBeNull();
    expect(setupFrom({ calculationType: 'CALCULATION_TYPE_UNSPECIFIED' })).toBeNull();
    expect(setupFrom({ calculationType: 'WEIGHTED_CATEGORIES', gradeCategories: [] })).toBeNull();
    expect(setupFrom(undefined)).toBeNull();
  });
});

describe('sync sets up grading with nothing for the student to do', () => {
  it('sets up the class from Classroom and puts each assignment in its Classroom category', async () => {
    expect((await syncClassroom(sql, U, 'connect', g.deps())).status).toBe('ok');
    expect(await policy()).toMatchObject({ method: 'weighted', source: 'classroom', missing_policy: 'exclude' });
    expect(await cats()).toEqual([['Tests', 50, 'c-tests'], ['Homework', 20, 'c-hw'], ['Labs', 30, 'c-labs']]);
    expect(await catOf('k2')).toEqual({ name: 'Homework', category_source: 'classroom' });
    expect(await catOf('k3')).toEqual({ name: 'Labs', category_source: 'classroom' });
  });
  it('follows the teacher when the weights change, and does nothing when they don\'t', async () => {
    await syncClassroom(sql, U, 'connect', g.deps());
    g.courses[0].gradebookSettings = { ...WEIGHTED, gradeCategories: [{ id: 'c-tests', name: 'Tests', weight: 600000 }, { id: 'c-hw', name: 'Homework', weight: 100000 }, { id: 'c-labs', name: 'Labs', weight: 300000 }] };
    await syncClassroom(sql, U, 'scheduled', g.deps());
    expect(await cats()).toEqual([['Tests', 60, 'c-tests'], ['Homework', 10, 'c-hw'], ['Labs', 30, 'c-labs']]);
    const before = await q`select updated_at from grading_policies where user_id = ${U}`;
    await syncClassroom(sql, U, 'scheduled', g.deps());
    expect(await q`select updated_at from grading_policies where user_id = ${U}`).toEqual(before);
  });
  it("never overwrites a setup the student changed, or work they sorted themselves", async () => {
    await syncClassroom(sql, U, 'connect', g.deps());
    await q`update grading_categories set weight = 40 where user_id = ${U} and name = 'Tests'`;
    await q`update grading_categories set weight = 30 where user_id = ${U} and name = 'Homework'`;
    const [hw] = await q`select id from grading_categories where user_id = ${U} and name = 'Homework'`;
    await q`update assignments set category_id = ${hw.id}, category_source = 'student' where user_id = ${U} and source_id = 'k3'`;
    g.courses[0].gradebookSettings = { ...WEIGHTED, gradeCategories: [{ id: 'c-tests', name: 'Tests', weight: 700000 }, { id: 'c-hw', name: 'Homework', weight: 100000 }, { id: 'c-labs', name: 'Labs', weight: 200000 }] };
    await syncClassroom(sql, U, 'scheduled', g.deps());
    expect(await cats()).toEqual([['Tests', 40, 'c-tests'], ['Homework', 30, 'c-hw'], ['Labs', 30, 'c-labs']]);
    expect(await catOf('k3')).toEqual({ name: 'Homework', category_source: 'student' });
  });
  it('replaces a setup Inklein read from a syllabus, since Classroom is how the teacher actually adds it up', async () => {
    await syncClassroom(sql, U, 'connect', g.deps());
    const [c] = await q`select id from courses where user_id = ${U}`;
    await q`delete from grading_categories where course_id = ${c.id}`;
    await q`insert into grading_categories (user_id, course_id, name, weight) values (${U}, ${c.id}, 'Assessments', 70), (${U}, ${c.id}, 'Classwork', 30)`;
    await q`update grading_policies set method = 'weighted', source = 'extracted', auto_sig = ${policySig('weighted', [{ weight: 70 }, { weight: 30 }])} where course_id = ${c.id}`;
    await syncClassroom(sql, U, 'scheduled', g.deps());
    expect(await policy()).toMatchObject({ method: 'weighted', source: 'classroom' });
    expect((await cats()).map(x => x[0])).toEqual(['Tests', 'Homework', 'Labs']);
  });
  it('leaves a class alone when Classroom has no overall grade, so the syllabus can set it up', async () => {
    g.courses[0].gradebookSettings = { calculationType: 'TOTAL_POINTS', displaySetting: 'HIDE_OVERALL_GRADE' };
    await syncClassroom(sql, U, 'connect', g.deps());
    expect(await policy()).toMatchObject({ method: 'unset' });
    expect(await cats()).toEqual([]);
  });
});
