// Teachers' gradebooks: found in the class, read on sync, grades filled in (fake Google, real Postgres; `npm run test:db` first).
import postgres from 'postgres';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeGoogle, fakeDocsApis, work } from './fake-google';
import { syncClassroom } from '../../supabase/functions/_shared/classroom';
import { checkGradebooks, readLinked } from '../../supabase/functions/_shared/sheets';
import { findClassDocs as discoverDocs, readClassDocs } from '../../supabase/functions/_shared/coursedocs';
import { seal, resetKeyForTests } from '../../supabase/functions/_shared/crypto';

process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
resetKeyForTests();
const sql = postgres({ host: '/tmp', port: 54329, user: 'postgres', database: 'inklein', onnotice: () => {} }) as never as Parameters<typeof syncClassroom>[0];
const q = sql as unknown as postgres.Sql;
const U = '00000000-0000-0000-0000-0000000000d4';
const SHEET = '1GradesSheetForBioPeriod3xxxxxx';
let csv = 'Assignment,Score,Out of\nLab 1: Enzymes,18,20\nQuiz 2,9,10\nField trip form,1,1\n';
// The whole class's chemistry grades in one sheet, posted with no title: found by what's in it, and only this student's row is read.
const CLASS_SHEET = '1ChemClassSheetxxxxxxxxxxxxxxxx';
const CLASS_CSV = 'Student,Email,Stoichiometry quiz,Titration lab,Unit 2 test\nOut of,,10,20,100\nJo Adams,jadams@school.edu,6,14,71\nSam Student,student4@school.edu,9,19,94\nMia Zhou,mzhou@school.edu,10,20,99\n';
// Posted as an assignment, not a material: one sheet for the class in Physics, and in Latin a copy made for each student.
const ASSIGNED_SHEET = '1PhysicsGradesAssignedxxxxxxxxx';
const ASSIGNED_CSV = 'Name,Email,Kinematics quiz,Forces lab,Energy test\nOut of,,10,20,100\nSam Student,student4@school.edu,8,17,88\nJo Adams,jadams@school.edu,10,20,95\n';
const MY_COPY = '1LatinMyCopyOfGradeTrackerxxxx';
const MY_COPY_CSV = 'Assignment,Score,Out of\nDeclension quiz,9,10\nTranslation 4,18,20\n';
const PUBLISHED = 'Name,Essay 1,Essay 2,Reading quiz\nOut of,100,100,10\nSam Student,88,91,9\nJo Adams,70,75,6\n';

// A Bio teacher's standards gradebook: a column per standard score under Skill 1-4, then the teacher's summary.
const STD_SHEET = '1BioStandardsGradebookxxxxxxxxx';
let stdCsv = readFileSync(new URL('./fixtures/bio-gradebook.csv', import.meta.url), 'utf8').replaceAll('Klein, Russell', 'Student, Sam');

const g = new FakeGoogle();
const base = g.fetch;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
g.fetch = async (input, init = {}) => {
  const url = new URL(String(input)), p = url.pathname;
  let m: RegExpExecArray | null;
  if ((m = /^\/v1\/courses\/([^/]+)\/courseWorkMaterials$/.exec(p))) return reply({ courseWorkMaterial: m[1] === 'bio'
    ? [{ title: 'Class links', materials: [{ link: { url: `https://docs.google.com/spreadsheets/d/${SHEET}/edit#gid=0`, title: 'Period 3 Grades' } }, { link: { url: 'https://docs.google.com/spreadsheets/d/1RubricSheetxxxxxxxxxxxxxxxx/edit', title: 'Lab rubric' } }] }]
    : m[1] === 'chem' ? [{ title: 'Week 3', materials: [{ driveFile: { driveFile: { id: CLASS_SHEET, title: 'Untitled spreadsheet', alternateLink: `https://docs.google.com/spreadsheets/d/${CLASS_SHEET}/edit` } } }] }] : [] });
  if (url.host === 'docs.google.com' && p.startsWith('/spreadsheets/d/e/')) return new Response(PUBLISHED, { status: 200, headers: { 'content-type': 'text/csv' } });
  if ((m = /^\/v1\/courses\/([^/]+)\/announcements$/.exec(p))) return reply({ announcements: m[1] === 'eng' ? [{ text: 'Grades are posted on Veracross: https://portals.veracross.com/school/student' }] : [] });
  const api = fakeDocsApis({ [SHEET]: { name: 'Period 3 Grades', mimeType: 'application/vnd.google-apps.spreadsheet', text: csv, modifiedTime: '1' },
    [CLASS_SHEET]: { name: 'Untitled spreadsheet', mimeType: 'application/vnd.google-apps.spreadsheet', text: CLASS_CSV, modifiedTime: '1' },
    [ASSIGNED_SHEET]: { name: 'Physics P2', mimeType: 'application/vnd.google-apps.spreadsheet', text: ASSIGNED_CSV, modifiedTime: '1' },
    [MY_COPY]: { name: 'Sam Student - Grade tracker', mimeType: 'application/vnd.google-apps.spreadsheet', text: MY_COPY_CSV, modifiedTime: '1' },
    [STD_SHEET]: { name: 'Accelerated Bio Gradebook', mimeType: 'application/vnd.google-apps.spreadsheet', text: stdCsv, modifiedTime: '1' } }, input);
  if (api) return api;
  return base(input, init);
};
const cid = async (sid: string) => (await q`select id from courses where user_id = ${U} and source_id = ${sid}`)[0].id as string;
const grade = async (title: string) => (await q`select g.points_earned::float as e, g.points_possible::float as p, g.source from grades g join assignments a on a.id = g.assignment_id where a.user_id = ${U} and a.title = ${title}`)[0];

beforeAll(async () => {
  await q`delete from auth.users where id = ${U}`;
  await q`insert into auth.users (id, email) values (${U}, 'student4@school.edu')`;
  await q`insert into google_tokens (user_id, refresh_token_enc) values (${U}, ${await seal('rt-4')})`;
  await q`insert into integrations (user_id, service, status) values (${U}, 'classroom', 'connected'), (${U}, 'drive', 'connected')`;
  await q`update profiles set display_name = 'Sam Student' where id = ${U}`;
  g.courses = [{ id: 'bio', name: 'Biology' }, { id: 'eng', name: 'English 10' }, { id: 'chem', name: 'Chemistry' }];
  g.works.set('chem', [work('chem', 'c1', 'Stoichiometry quiz', { maxPoints: 10 }), work('chem', 'c2', 'Titration lab', { maxPoints: 20 }), work('chem', 'c3', 'Unit 2 test', { maxPoints: 100 })]);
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

  it('fills in grades from the sheet on sync, and adds work that is only in the gradebook, graded', async () => {
    expect(await checkGradebooks(sql, U, g.deps())).toBeGreaterThanOrEqual(1);
    expect(await grade('Lab 1: Enzymes')).toEqual({ e: 18, p: 20, source: 'gradebook' });
    expect(await grade('Quiz 2')).toEqual({ e: 9, p: 10, source: 'gradebook' });
    expect(await grade('Field trip form')).toEqual({ e: 1, p: 1, source: 'gradebook' });   // not in Classroom: added to the class
    expect((await q`select source, status, counts_for_grade from assignments where user_id = ${U} and title = 'Field trip form'`)[0]).toEqual({ source: 'gradebook', status: 'done', counts_for_grade: true });
    const notes = (await q`select title from notifications where user_id = ${U} order by title`).map(n => n.title);
    expect(notes).toContain('2 new grades from the gradebook: Biology');
    expect(notes).toContain('Added 1 assignment from the gradebook: Biology');
    // Checked again: nothing added twice.
    await q`update courses set gradebook_checked_at = null where user_id = ${U}`;
    await checkGradebooks(sql, U, g.deps());
    expect((await q`select count(*)::int as n from assignments where user_id = ${U} and title = 'Field trip form'`)[0].n).toBe(1);
  });

  it("never overwrites the student's own grade, and the sheet's grade wins over Classroom's", async () => {
    const lab = (await q`select id from assignments where user_id = ${U} and title = 'Lab 1: Enzymes'`)[0].id;
    await q`update grades set points_earned = 20, source = 'student' where assignment_id = ${lab}`;
    csv = 'Assignment,Score,Out of\nLab 1: Enzymes,17,20\nQuiz 2,8,10\n';
    await q`update courses set gradebook_checked_at = null where user_id = ${U}`;
    await checkGradebooks(sql, U, g.deps());
    expect(await grade('Lab 1: Enzymes')).toEqual({ e: 20, p: 20, source: 'student' });
    expect(await grade('Quiz 2')).toEqual({ e: 8, p: 10, source: 'gradebook' });
    g.subs.set('bio', [{ id: 's2', courseWorkId: 'b2', state: 'RETURNED', assignedGrade: 10 }] as never);
    await syncClassroom(sql, U, 'scheduled', g.deps());
    // Classroom says 10; the teacher's gradebook says 8, and the gradebook is what counts.
    expect(await grade('Quiz 2')).toMatchObject({ e: 8, p: 10, source: 'gradebook' });
    expect((await q`select classroom_earned::float as c from grades g join assignments a on a.id = g.assignment_id where a.user_id = ${U} and a.title = 'Quiz 2'`)[0].c).toBe(10);
  });

  it('finds a whole-class grade sheet by what is in it, and fills in only this student\'s own grades', async () => {
    await readClassDocs(sql, g.deps(), { until: Date.now() + 60_000, userId: U });
    const [chem] = await q`select gradebook_url, gradebook_source from courses where id = ${await cid('chem')}`;
    expect(chem).toEqual({ gradebook_url: `https://docs.google.com/spreadsheets/d/${CLASS_SHEET}/edit`, gradebook_source: 'found' });
    expect((await q`select role, used_for from class_docs where file_id = ${CLASS_SHEET}`)[0]).toEqual({ role: 'gradebook', used_for: ['gradebook'] });
    await q`update courses set gradebook_checked_at = null where user_id = ${U}`;
    await checkGradebooks(sql, U, g.deps());
    expect(await grade('Stoichiometry quiz')).toEqual({ e: 9, p: 10, source: 'gradebook' });
    expect(await grade('Titration lab')).toEqual({ e: 19, p: 20, source: 'gradebook' });
    expect(await grade('Unit 2 test')).toEqual({ e: 94, p: 100, source: 'gradebook' });
    expect((await q`select count(*)::int as n from ai_calls where user_id = ${U}`)[0].n).toBe(0);   // nobody's grades went to an AI
  });

  it('reads a sheet the teacher published to the web', async () => {
    await q`update courses set gradebook_url = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vSpublishedxxxxxxxxxxxxxxxx/pubhtml', gradebook_source = 'student', gradebook_checked_at = null
      where id = ${await cid('eng')}`;
    await checkGradebooks(sql, U, g.deps());
    expect(await grade('Essay 1')).toEqual({ e: 88, p: 100, source: 'gradebook' });
  });

  it('finds a gradebook posted as an assignment, whether one sheet for the class or the student\'s own copy', async () => {
    g.courses.push({ id: 'phys', name: 'Physics' }, { id: 'latin', name: 'Latin II' });
    g.works.set('phys', [work('phys', 'p0', 'Check your grades here', { materials: [{ driveFile: { driveFile: { id: ASSIGNED_SHEET, title: 'Physics P2', alternateLink: `https://docs.google.com/spreadsheets/d/${ASSIGNED_SHEET}/edit` } } }] }),
      work('phys', 'p1', 'Kinematics quiz', { maxPoints: 10 }), work('phys', 'p2', 'Forces lab', { maxPoints: 20 }), work('phys', 'p3', 'Energy test', { maxPoints: 100 })]);
    g.works.set('latin', [work('latin', 'l0', 'Your grade tracker'), work('latin', 'l1', 'Declension quiz', { maxPoints: 10 }), work('latin', 'l2', 'Translation 4', { maxPoints: 20 })]);
    g.subs.set('latin', [{ courseWorkId: 'l0', state: 'CREATED', assignmentSubmission: { attachments: [{ driveFile: { driveFile: { id: MY_COPY, title: 'Sam Student - Grade tracker', alternateLink: `https://docs.google.com/spreadsheets/d/${MY_COPY}/edit` } } }] } }] as never);
    await syncClassroom(sql, U, 'manual', g.deps());
    await discoverDocs(sql, U, g.deps());
    await readClassDocs(sql, g.deps(), { until: Date.now() + 60_000, userId: U });
    for (const [sid, file] of [['phys', ASSIGNED_SHEET], ['latin', MY_COPY]]) {
      const [c] = await q`select gradebook_url from courses where id = ${await cid(sid)}`;
      expect(c.gradebook_url).toContain(file);
    }
    await q`update courses set gradebook_checked_at = null where user_id = ${U}`;
    await checkGradebooks(sql, U, g.deps());
    expect(await grade('Kinematics quiz')).toEqual({ e: 8, p: 10, source: 'gradebook' });
    expect(await grade('Energy test')).toEqual({ e: 88, p: 100, source: 'gradebook' });
    expect(await grade('Translation 4')).toEqual({ e: 18, p: 20, source: 'gradebook' });
  });

  it('imports everything in a gradebook with categories and dates, and Classroom\'s copy takes over when it posts the same work', async () => {
    const HIST_SHEET = '1HistoryGradebookxxxxxxxxxxxxxxx';
    g.courses.push({ id: 'hist', name: 'US History' });
    g.works.set('hist', [work('hist', 'h1', 'Unit 1 Test', { maxPoints: 100 })]);
    await syncClassroom(sql, U, 'manual', g.deps());
    const hist = await cid('hist');
    await q`insert into grading_categories (user_id, course_id, name, weight, sort) values (${U}, ${hist}, 'Major', 60, 0), (${U}, ${hist}, 'Minor', 40, 1)`;
    const sheet = 'Assignment,Category,Date,Score,Out of\nUnit 1 Test,Major,10/2/2026,88,100\nReading check 3,Minor,10/9/2026,9,10\nSource analysis,Major,10/20/2026,45,50\nClass average,,,85,100\n';
    const base2 = g.fetch;
    g.fetch = async (input, init = {}) => {
      const api = fakeDocsApis({ [HIST_SHEET]: { name: 'P4 Grades', mimeType: 'application/vnd.google-apps.spreadsheet', text: sheet, modifiedTime: '1' } }, input);
      return api ?? base2(input, init);
    };
    await q`update courses set gradebook_url = ${`https://docs.google.com/spreadsheets/d/${HIST_SHEET}/edit`}, gradebook_source = 'found', gradebook_checked_at = null where id = ${hist}`;
    await checkGradebooks(sql, U, g.deps());
    const rows = await q`select a.title, a.source, a.due_date::text as due, c.name as cat, gr.points_earned::float as e from assignments a left join grading_categories c on c.id = a.category_id
      left join grades gr on gr.assignment_id = a.id where a.course_id = ${hist} and not a.hidden order by a.title`;
    expect(rows.map(r => [r.title, r.source, r.due, r.cat, r.e])).toEqual([
      ['Reading check 3', 'gradebook', '2026-10-09', 'Minor', 9],
      ['Source analysis', 'gradebook', '2026-10-20', 'Major', 45],
      ['Unit 1 Test', 'classroom', null, 'Major', 88],
    ]);
    // The teacher posts "Source analysis" in Classroom: its copy takes over, and the grade follows on the next check.
    g.works.set('hist', [...g.works.get('hist')!, work('hist', 'h2', 'Source analysis', { maxPoints: 50 })]);
    await syncClassroom(sql, U, 'manual', g.deps());
    await q`update courses set gradebook_checked_at = null where id = ${hist}`;
    await checkGradebooks(sql, U, g.deps());
    const sa = await q`select a.source, gr.points_earned::float as e from assignments a left join grades gr on gr.assignment_id = a.id where a.course_id = ${hist} and a.title = 'Source analysis' and not a.hidden`;
    expect(sa.map(r => [r.source, r.e])).toEqual([['classroom', 45]]);
    g.fetch = base2;
  });

  it('never lists the same work twice when the gradebook and Classroom name it differently', async () => {
    const bio = await cid('bio');
    // Classroom has the long title with its standard codes; the gradebook has the short one.
    g.works.set('bio', [...g.works.get('bio')!, work('bio', 'b3', 'Microscope Lab- Classifying Cells [3.4, 4.3]', { maxPoints: 4 }), work('bio', 'b4', 'Osmosis Lab', { maxPoints: 20 })]);
    await syncClassroom(sql, U, 'manual', g.deps());
    csv = 'Assignment,Score,Out of\nLab 1: Enzymes,17,20\nQuiz 2,8,10\nMicroscope Lab,3,4\nOsmosis Lab Report,18,20\n';
    // A copy added from the gradebook before this fix, still sitting next to Classroom's.
    const [old] = await q`insert into assignments (user_id, course_id, source, source_id, title, status, counts_for_grade, max_points, category_source, standards)
      values (${U}, ${bio}, 'gradebook', 'gb:osmosis-lab-report', 'Osmosis Lab Report', 'done', true, 20, null, ${['Investigation']}) returning id`;
    await q`insert into grades (user_id, course_id, assignment_id, state, points_earned, points_possible, source, graded_at) values (${U}, ${bio}, ${old.id}, 'graded', 18, 20, 'gradebook', now())`;
    await q`update courses set gradebook_checked_at = null where id = ${bio}`;
    await checkGradebooks(sql, U, g.deps());
    const shown = await q`select a.title, a.source, a.standards, gr.points_earned::float as e, gr.source as gs from assignments a left join grades gr on gr.assignment_id = a.id
      where a.course_id = ${bio} and not a.hidden and (a.title ilike '%microscope%' or a.title ilike '%osmosis%') order by a.title`;
    expect(shown.map(r => [r.title, r.source, r.e, r.gs, r.standards])).toEqual([
      ['Microscope Lab- Classifying Cells [3.4, 4.3]', 'classroom', 3, 'gradebook', null],
      ['Osmosis Lab', 'classroom', 18, 'gradebook', ['Investigation']],
    ]);
    // Synced again: still one of each, and the gradebook grade stays until Classroom posts its own.
    await syncClassroom(sql, U, 'manual', g.deps());
    await q`update courses set gradebook_checked_at = null where id = ${bio}`;
    await checkGradebooks(sql, U, g.deps());
    expect((await q`select count(*)::int as n from assignments where course_id = ${bio} and not hidden and (title ilike '%microscope%' or title ilike '%osmosis%')`)[0].n).toBe(2);
    expect(await grade('Osmosis Lab')).toEqual({ e: 18, p: 20, source: 'gradebook' });

    // The teacher deletes the Microscope Lab grade from the sheet: Inklein takes it out too.
    csv = 'Assignment,Score,Out of\nLab 1: Enzymes,17,20\nQuiz 2,8,10\nMicroscope Lab,,4\nOsmosis Lab Report,18,20\n';
    await q`update courses set gradebook_checked_at = null where id = ${bio}`;
    await checkGradebooks(sql, U, g.deps());
    const [ml] = await q`select g.state, g.points_earned from grades g join assignments a on a.id = g.assignment_id where a.title like 'Microscope Lab-%' and a.user_id = ${U}`;
    expect(ml).toEqual({ state: 'ungraded', points_earned: null });
    expect(await grade('Osmosis Lab')).toEqual({ e: 18, p: 20, source: 'gradebook' });
    // (Field trip form went too: this sheet doesn't list it any more.)
    expect((await q`select title, body from notifications where user_id = ${U} and dedupe_key like 'gradebook:removed:%' order by created_at desc limit 1`)[0])
      .toEqual({ title: 'A grade was taken out of the gradebook: Biology', body: 'Microscope Lab- Classifying Cells [3.4, 4.3]. Inklein took it out too.' });
  });
  it('a Bio standards gradebook: every score the teacher entered, on its standard and its work, and the grade the gradebook gives', async () => {
    g.courses.push({ id: 'abio', name: 'E- Accelerated Biology' });
    g.works.set('abio', [work('abio', 'a1', 'Microscope Lab- Classifying Cells [3.4, 4.3]', { maxPoints: 8 }), work('abio', 'a2', 'Classification Project (1.1, 4.2)', { maxPoints: 8 }),
      work('abio', 'a3', 'Individual Model and Explanation [2.1]', { maxPoints: 4 })]);
    await syncClassroom(sql, U, 'manual', g.deps());
    const ab = await cid('abio');
    await q`insert into grading_policies (course_id, user_id, method, skill_system, source) values (${ab}, ${U}, 'skills', 'bio', 'document')
      on conflict (course_id) do update set method = 'skills', skill_system = 'bio'`;
    await q`update courses set gradebook_url = ${`https://docs.google.com/spreadsheets/d/${STD_SHEET}/edit?gid=0`}, gradebook_checked_at = null where id = ${ab}`;
    // What an older reading of this sheet added as whole assignments goes.
    await q`insert into assignments (user_id, course_id, source, source_id, title, status) values (${U}, ${ab}, 'gradebook', 'gb:skill-1-collaboration', 'Skill 1: Collaboration', 'done')`;
    await checkGradebooks(sql, U, g.deps());
    const scores = async () => (await q`select s.standard, s.level, a.title as work, a.source from skill_scores s join assignments a on a.id = s.assignment_id
      where s.course_id = ${ab} and s.source = 'gradebook' order by s.source_key`).map(r => `${r.standard} ${r.level} ${r.work} (${r.source})`);
    const all = await scores();
    expect(all).toHaveLength(16);
    expect(all).toEqual(expect.arrayContaining([
      'Investigation 4 Microscope Lab- Classifying Cells [3.4, 4.3] (classroom)', 'Data Analysis 3 Microscope Lab- Classifying Cells [3.4, 4.3] (classroom)',
      'Data Analysis 3 Classification Project (1.1, 4.2) (classroom)', 'Problem Solving 4 Individual Model and Explanation [2.1] (classroom)',
      'Collaboration 4 Reflection on LC #2 (gradebook)', 'Problem Solving 2 Microscope Plan (gradebook)', 'Investigation 3 Learning Check 3 (gradebook)',
    ]));
    // "Learning Check 3" (Problem Solving) and "Learning Check #3" (Investigation) are one piece of work.
    expect((await q`select title from assignments where course_id = ${ab} and source = 'gradebook' and not hidden`).map(r => r.title).sort())
      .toEqual(['Class Discussion #1', 'Group Presentation', 'Learning Check #2', 'Learning Check #4', 'Learning Check 3', 'Microscope Plan', 'Reflection on LC #2']);
    // Each score keeps its code and its place in the sheet, left to right.
    expect((await q`select code, position from skill_scores where course_id = ${ab} and source = 'gradebook' order by position limit 3`).map(r => [r.code, r.position]))
      .toEqual([['1.4', 0], ['1.1', 1], ['1.1', 2]]);
    expect((await q`select gradebook_summary from courses where id = ${ab}`)[0].gradebook_summary)
      .toEqual({ levels: { Collaboration: '4', 'Problem Solving': '4', Investigation: '4', 'Data Analysis': '3' }, letter: 'A', from: 'the gradebook\'s skill modes' });

    // The teacher changes one score and deletes another: Inklein follows on the next sync, and nothing doubles up.
    stdCsv = stdCsv.replace(/^("?Student, Sam"?),4,3,4,/m, '$1,,3,4,').replace(/(Student, Sam"?,,3,4,(?:[^,\n]*,){10})4,2,/, '$14,3,');
    await q`update courses set gradebook_checked_at = null where id = ${ab}`;
    await checkGradebooks(sql, U, g.deps());
    const after = await scores();
    expect(after).toHaveLength(15);
    expect(after).toContain('Problem Solving 3 Microscope Plan (gradebook)');
    expect(after.some(x => x.includes('Reflection on LC #2'))).toBe(false);
    expect((await q`select title from assignments where course_id = ${ab} and title = 'Reflection on LC #2' and not hidden`)).toHaveLength(0);
    expect((await q`select title from notifications where user_id = ${U} and dedupe_key like ${'gradebook:std:' + ab + '%'} order by created_at`).map(r => r.title))
      .toEqual(['Gradebook: 16 new scores in E- Accelerated Biology', 'Gradebook: 1 changed, 1 taken out in E- Accelerated Biology']);
  });

  it('reads a gradebook as soon as it is linked, and says why when it can\'t', async () => {
    const ab = await cid('abio');
    const link = (url: string) => q`update courses set gradebook_url = ${url}, gradebook_source = 'student', gradebook_checked_at = null where id = ${ab}`;
    const problem = async () => (await q`select gradebook_error from courses where id = ${ab}`)[0].gradebook_error;
    await q`delete from skill_scores where course_id = ${ab}`;

    // Not shared with the student: no grades, and the class says so.
    await link('https://docs.google.com/spreadsheets/d/1NotSharedWithMexxxxxxxxxxxxx/edit');
    const no = await readLinked(sql, U, ab, g.deps());
    expect([no.status, no.message]).toEqual(['problem', 'Inklein can\'t open that sheet. Your teacher may not have shared it with your account.']);
    expect(await problem()).toBe(no.message);
    // A Drive link that isn't a Sheet or Doc is never read by a sync, so linking it has to say so.
    await link('https://drive.google.com/file/d/1SomePdfGradebookxxxxxxxxxxxxx/view');
    expect((await readLinked(sql, U, ab, g.deps())).message).toBe('That link isn\'t a Google Sheet or Doc.');

    // The right link: the scores are in when it answers, and the problem is gone.
    await link(`https://docs.google.com/spreadsheets/d/${STD_SHEET}/edit?gid=0`);
    const ok = await readLinked(sql, U, ab, g.deps());
    expect([ok.status, ok.message]).toEqual(['read', null]);
    expect(ok.grades).toBeGreaterThanOrEqual(15);
    expect(await problem()).toBeNull();

    // Google access missing, and a hidden class.
    await q`update integrations set status = 'disconnected' where user_id = ${U} and service = 'drive'`;
    expect((await readLinked(sql, U, ab, g.deps())).message).toMatch(/^Connect Google Docs/);
    await q`update integrations set status = 'connected' where user_id = ${U} and service = 'drive'`;
    await q`update courses set hidden = true where id = ${ab}`;
    expect((await readLinked(sql, U, ab, g.deps())).status).toBe('hidden');
    await q`update courses set hidden = false where id = ${ab}`;
  });
});
