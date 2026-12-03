// Teachers' gradebooks: found in the class, read on sync, grades filled in (fake Google, real Postgres; `npm run test:db` first).
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeGoogle, work } from './fake-google';
import { syncClassroom } from '../../supabase/functions/_shared/classroom';
import { checkGradebooks, discoverDocs } from '../../supabase/functions/_shared/docs';
import { seal, resetKeyForTests } from '../../supabase/functions/_shared/crypto';

process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
resetKeyForTests();
const sql = postgres({ host: '/tmp', port: 54329, user: 'postgres', database: 'inklein', onnotice: () => {} }) as never as Parameters<typeof syncClassroom>[0];
const q = sql as unknown as postgres.Sql;
const U = '00000000-0000-0000-0000-0000000000d4';
const SHEET = '1GradesSheetForBioPeriod3xxxxxx';
let csv = 'Assignment,Score,Out of\nLab 1: Enzymes,18,20\nQuiz 2,9,10\nField trip form,1,1\n';

const g = new FakeGoogle();
const base = g.fetch;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
g.fetch = async (input, init = {}) => {
  const url = new URL(String(input)), p = url.pathname;
  let m: RegExpExecArray | null;
  if ((m = /^\/v1\/courses\/([^/]+)\/courseWorkMaterials$/.exec(p))) return reply({ courseWorkMaterial: m[1] === 'bio'
    ? [{ title: 'Class links', materials: [{ link: { url: `https://docs.google.com/spreadsheets/d/${SHEET}/edit#gid=0`, title: 'Period 3 Grades' } }, { link: { url: 'https://docs.google.com/spreadsheets/d/1RubricSheetxxxxxxxxxxxxxxxx/edit', title: 'Lab rubric' } }] }] : [] });
  if ((m = /^\/v1\/courses\/([^/]+)\/announcements$/.exec(p))) return reply({ announcements: m[1] === 'eng' ? [{ text: 'Grades are posted on Veracross: https://portals.veracross.com/school/student' }] : [] });
  if ((m = /^\/drive\/v3\/files\/([^/]+)(\/export)?$/.exec(p))) {
    if (decodeURIComponent(m[1]) !== SHEET) return reply({ error: { message: 'File not found' } }, 404);
    if (m[2]) return new Response(csv, { status: 200 });
    return reply({ id: SHEET, name: 'Period 3 Grades', mimeType: 'application/vnd.google-apps.spreadsheet' });
  }
  if (url.host === 'docs.google.com' && p.includes('/export')) return new Response(csv, { status: 200 });
  return base(input, init);
};
const cid = async (sid: string) => (await q`select id from courses where user_id = ${U} and source_id = ${sid}`)[0].id as string;
const grade = async (title: string) => (await q`select g.points_earned::float as e, g.points_possible::float as p, g.source from grades g join assignments a on a.id = g.assignment_id where a.user_id = ${U} and a.title = ${title}`)[0];

beforeAll(async () => {
  await q`delete from auth.users where id = ${U}`;
  await q`insert into auth.users (id, email) values (${U}, 'student4@school.edu')`;
  await q`insert into google_tokens (user_id, refresh_token_enc) values (${U}, ${await seal('rt-4')})`;
  await q`insert into integrations (user_id, service, status) values (${U}, 'classroom', 'connected'), (${U}, 'drive', 'connected')`;
  g.courses = [{ id: 'bio', name: 'Biology' }, { id: 'eng', name: 'English 10' }];
  g.works.set('bio', [work('bio', 'b1', 'Lab 1: Enzymes', { maxPoints: 20 }), work('bio', 'b2', 'Quiz 2', { maxPoints: 10 })]);
  g.works.set('eng', [work('eng', 'e1', 'Essay 1', { maxPoints: 100 })]);
});
afterAll(async () => { await q`delete from auth.users where id = ${U}`; await q.end(); });

describe('teacher gradebooks', () => {
  it('finds the grade sheet and the gradebook site in the class, not the rubric', async () => {
    expect((await syncClassroom(sql, U, 'connect', g.deps())).status).toBe('ok');
    await discoverDocs(sql, U, g.deps());
    const [bio] = await q`select gradebook_url, gradebook_source, gradebook_title from courses where id = ${await cid('bio')}`;
    expect(bio.gradebook_url).toContain(SHEET);
    expect([bio.gradebook_source, bio.gradebook_title]).toEqual(['found', 'Period 3 Grades']);
    const [eng] = await q`select gradebook_url from courses where id = ${await cid('eng')}`;
    expect(eng.gradebook_url).toBe('https://portals.veracross.com/school/student');
  });

  it('fills in grades from the sheet on sync, and leaves rows that match nothing for the student', async () => {
    expect(await checkGradebooks(sql, U, g.deps())).toBe(1);
    expect(await grade('Lab 1: Enzymes')).toEqual({ e: 18, p: 20, source: 'gradebook' });
    expect(await grade('Quiz 2')).toEqual({ e: 9, p: 10, source: 'gradebook' });
    const notes = (await q`select title from notifications where user_id = ${U} order by title`).map(n => n.title);
    expect(notes).toContain('2 new grades from the gradebook: Biology');
    expect(notes).toContain('1 grade in the gradebook didn\'t match: Biology');
  });

  it("never overwrites the student's own grade, and Classroom's grade replaces the sheet's", async () => {
    const lab = (await q`select id from assignments where user_id = ${U} and title = 'Lab 1: Enzymes'`)[0].id;
    await q`update grades set points_earned = 20, source = 'student' where assignment_id = ${lab}`;
    csv = 'Assignment,Score,Out of\nLab 1: Enzymes,17,20\nQuiz 2,8,10\n';
    await q`update courses set gradebook_checked_at = null where user_id = ${U}`;
    await checkGradebooks(sql, U, g.deps());
    expect(await grade('Lab 1: Enzymes')).toEqual({ e: 20, p: 20, source: 'student' });
    expect(await grade('Quiz 2')).toEqual({ e: 8, p: 10, source: 'gradebook' });
    g.subs.set('bio', [{ id: 's2', courseWorkId: 'b2', state: 'RETURNED', assignedGrade: 10 }] as never);
    await syncClassroom(sql, U, 'scheduled', g.deps());
    expect(await grade('Quiz 2')).toMatchObject({ e: 10, p: 10 });
  });
});
