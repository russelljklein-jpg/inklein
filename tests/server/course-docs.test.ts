// The two course-document systems end to end, against a fake Google + Gemini and a real Postgres (`npm run test:db` first).
//  A: how a class is graded, set up from its documents (course expectations first) with nothing for the student to do.
//  B: dated work in documents (a unit syllabus with nightly homework) added as assignments, and kept in step on every check.
import { readFileSync } from 'node:fs';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeGoogle, work, fakeDocsApis, type FakeFile } from './fake-google';
import { syncClassroom } from '../../supabase/functions/_shared/classroom';
import { addLink, addUpload, docsBusy, findClassDocs, needsPick, picked, readClassDocs, recheckDocs, setIgnored, settleDepartments, sortUncategorized, useForGrading } from '../../supabase/functions/_shared/coursedocs';
import { termsFor } from '../../supabase/functions/_shared/core/coursedocs';
import { resetGeminiForTests } from '../../supabase/functions/_shared/reader';
import { seal, resetKeyForTests } from '../../supabase/functions/_shared/crypto';

process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
process.env.GEMINI_API_KEY = 'test-gemini-key';
resetKeyForTests();
const sql = postgres({ host: '/tmp', port: 54329, user: 'postgres', database: 'inklein', onnotice: () => {} }) as never as Parameters<typeof syncClassroom>[0];
const q = sql as unknown as postgres.Sql;
const U = '00000000-0000-0000-0000-0000000000c2';
const fixture = (n: string) => readFileSync(new URL('./fixtures/' + n, import.meta.url), 'utf8');

const DRIVER_ED = `DRIVER EDUCATION
Spring 2026
Grading Policy
Attendance – 25%
Class Participation – 25%
Midterm Exam – 25%
Final Exam – 25%`;
const EXP = 'f-exp-00000000000000000000';    // US History course expectations, linked in an announcement
const UNIT = 'f-unit1-000000000000000000';   // "Unit 1 Syllabus" material whose file is "Untitled document"
const DOC = 'application/vnd.google-apps.document';

const files: Record<string, FakeFile> = {
  [EXP]: { name: 'Course Expectations', mimeType: DOC, text: fixture('at-nyc-course-expectations.txt'), modifiedTime: '2026-09-01T00:00:00Z' },
  [UNIT]: { name: 'Untitled document', mimeType: DOC, text: fixture('unit-1-syllabus.txt'), modifiedTime: '2026-11-20T00:00:00Z' },
  'f-notes': { name: 'Unit 1 Notes', mimeType: DOC, text: 'Chapter 1 vocabulary: muckraker, trust, tenement.', modifiedTime: '2026-09-01T00:00:00Z' },
  'f-drv': { name: 'Driver Education Syllabus', mimeType: DOC, text: DRIVER_ED, modifiedTime: '2026-09-01T00:00:00Z' },
  'f-chem': { name: 'Chemistry Course Info.pdf', mimeType: 'application/pdf', modifiedTime: '2026-09-01T00:00:00Z' },
  'f-apbio-00000000000000000': { name: 'AP Biology Course Expectations', mimeType: DOC, modifiedTime: '2026-09-01T00:00:00Z',
    text: 'AP Biology Course Expectations\nAssessment\nSummative assessments (tests, lab reports) show what you have learned.\nFormative assessments (homework, quizzes) are practice: they are checked for completion.\nEach summative is scored 1-4 on the department standards.' },
  'f-gov-0000000000000000000': { name: 'Government Course Expectations', mimeType: DOC, modifiedTime: '2026-09-01T00:00:00Z',
    text: 'Government Course Expectations\nGrading\nTests 50%\nPapers 30%\nParticipation 20%\nSemester grade: Quarter 1 40%, Quarter 2 40%, Semester exam 20%.' },
  'f-spa-0000000000000000000': { name: 'AT Spanish Course Expectations', mimeType: DOC, modifiedTime: '2026-09-01T00:00:00Z',
    text: 'AT Spanish Literature: Course Expectations\nHomework:\nWill be assigned regularly and is a valuable opportunity to practice skills. Though homework assignments do not count toward your average, they are an invaluable part of the learning process.\n' +
      'Class Participation:\nThere is no participation component to your grade.\nWhat Did I Get?:\nAll graded assessments will receive one of the following grades for each standard being assessed:\n' +
      'Exceeds+ / Exceeds / Meets / Approaches+\nApproaches / Developing+ / Developing / Insufficient Evidence\nGrade Breakdown\n' +
      'Quarter Grade = 25% Reading Avg / 25% Writing Avg / 25% Listening Avg / 25% Speaking Avg\nFirst Semester Grade = 45% 1st Quarter Avg / 55% 2nd Quarter Avg\n' +
      'Second Semester Grade = 50% 3rd Quarter Avg / 50% 4th Quarter Avg\nFinal Grade = 45% 1st Semester Avg / 55% 2nd Semester Avg' },
  'f-added-0000000000000000000': { name: 'Unit 2 homework calendar', mimeType: DOC, text: 'Unit 2: The New Deal\nMon 2/8 Read Foner ch. 21 and take notes\nWed 2/10 Unit 2 quiz', modifiedTime: '2026-11-01T00:00:00Z' },
};
const mats: Record<string, unknown[]> = {
  hist: [{ title: 'Unit 1 Syllabus', materials: [{ driveFile: { driveFile: { id: UNIT, title: 'Untitled document', alternateLink: `https://docs.google.com/document/d/${UNIT}/edit` } } },
    { driveFile: { driveFile: { id: 'f-notes', title: 'Unit 1 Notes', alternateLink: 'https://docs.google.com/document/d/f-notes/edit' } } }] }],
  drv: [{ title: 'Start here', materials: [{ driveFile: { driveFile: { id: 'f-drv', title: 'Driver Education Syllabus' } } }] }],
  apbio: [{ title: 'Course Expectations', materials: [{ driveFile: { driveFile: { id: 'f-apbio-00000000000000000', title: 'AP Biology Course Expectations', alternateLink: 'https://docs.google.com/document/d/f-apbio-00000000000000000/edit' } } }] }],
  gov: [{ title: 'Course Expectations', materials: [{ driveFile: { driveFile: { id: 'f-gov-0000000000000000000', title: 'Government Course Expectations', alternateLink: 'https://docs.google.com/document/d/f-gov-0000000000000000000/edit' } } }] }],
  spa: [{ title: 'Course Expectations', materials: [{ driveFile: { driveFile: { id: 'f-spa-0000000000000000000', title: 'AT Spanish Course Expectations', alternateLink: 'https://docs.google.com/document/d/f-spa-0000000000000000000/edit' } } }] }],
  chem: [{ title: 'Course info', materials: [{ driveFile: { driveFile: { id: 'f-chem', title: 'Chemistry Course Info.pdf', alternateLink: 'https://drive.google.com/file/d/f-chem/view' } } }] }],
};
const anns: Record<string, unknown[]> = { hist: [{ text: 'Welcome back! Here are the course expectations.', materials: [{ link: { url: `https://docs.google.com/document/d/${EXP}/edit`, title: 'Course Expectations' } }] }] };
// US History's Classroom gradebook has its own categories: a course document's grading replaces them.
const GRADEBOOK = { calculationType: 'WEIGHTED_CATEGORIES', displaySetting: 'SHOW_OVERALL_GRADE', gradeCategories: [
  { id: 'c-maj', name: 'Major', weight: 700000 }, { id: 'c-min', name: 'Minor', weight: 300000 }] };

type Reply = { status: number; body: unknown };
const byDoc: Record<string, Reply[]> = {};          // the AI's answers, by document title; none means every model is busy
const busy: Reply = { status: 503, body: { error: { message: 'This model is currently experiencing high demand.' } } };
const aiCalls: string[] = [];
const answer = (o: unknown): Reply => ({ status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify(o) }] } }] } });

const g = new FakeGoogle();
const base = g.fetch;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
g.fetch = async (input, init = {}) => {
  const url = new URL(String(input)), p = url.pathname;
  let m: RegExpExecArray | null;
  if (url.host === 'generativelanguage.googleapis.com') {
    if (p === '/v1beta/models') return reply({ models: ['gemini-2.5-flash', 'gemini-2.5-flash-lite'].map(n => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) });
    if (/:generateContent$/.test(p)) {
      const title = /\\nDocument: ([^\\]+)/.exec(String(init.body))?.[1] ?? '';
      aiCalls.push(title);
      const r = byDoc[title]?.shift() ?? busy;
      return reply(r.body, r.status);
    }
  }
  if ((m = /^\/v1\/courses\/([^/]+)\/courseWorkMaterials$/.exec(p))) return reply({ courseWorkMaterial: mats[m[1]] ?? [] });
  if ((m = /^\/v1\/courses\/([^/]+)\/announcements$/.exec(p))) return reply({ announcements: anns[m[1]] ?? [] });
  const api = fakeDocsApis(files, input);
  if (api) return api;
  return base(input, init);
};
const read = () => readClassDocs(sql, g.deps(), { until: Date.now() + 120_000, userId: U });
/** The next scheduled check, now: every document is looked at again. */
const recheck = async () => { await q`update class_docs set next_check_at = now() - interval '1 second' where user_id = ${U} and status in ('read', 'waiting')`; return read(); };
/** The teacher edits a document: its words change, so the saved AI answer no longer applies. */
const edit = (id: string, text: string) => { files[id].text = text; files[id].modifiedTime = new Date().toISOString(); };

const cid = async (sid: string) => (await q`select id from courses where user_id = ${U} and source_id = ${sid}`)[0].id as string;
const doc = async (file: string) => (await q`select * from class_docs where user_id = ${U} and file_id = ${file}`)[0];
const policy = async (sid: string) => (await q`select * from grading_policies where course_id = ${await cid(sid)}`)[0];
const cats = async (sid: string) => (await q`select name, weight::float as weight from grading_categories where course_id = ${await cid(sid)} order by sort`).map(r => [r.name, r.weight]);
const docWork = async (sid: string, file?: string) => (await q`select a.title, coalesce(a.due_date, (a.due_at at time zone p.timezone)::date)::text as due, a.unit, a.hidden, a.source_removed
  from assignments a join profiles p on p.id = a.user_id left join class_docs cd on cd.id = a.doc_id
  where a.course_id = ${await cid(sid)} and a.source = 'syllabus' ${file ? q`and cd.file_id = ${file}` : q``} order by 2, 1`).map(r => [r.title, r.due, r.hidden ? 'hidden' : r.source_removed ? 'removed' : 'shown']);
const notes = async () => (await q`select title from notifications where user_id = ${U} order by created_at, title`).map(n => n.title as string);

let features: unknown = null;
beforeAll(async () => {
  features = (await q`select value from app_settings where key = 'features'`)[0]?.value ?? null;
  await q`insert into app_settings (key, value) values ('features', '{"syllabus_ai": true}'::jsonb)
    on conflict (key) do update set value = app_settings.value || '{"syllabus_ai": true}'::jsonb`;
  await q`delete from auth.users where id = ${U}`;
  await q`insert into auth.users (id, email) values (${U}, 'student2@school.edu')`;
  await q`insert into google_tokens (user_id, refresh_token_enc) values (${U}, ${await seal('rt-2')})`;
  await q`insert into integrations (user_id, service, status) values (${U}, 'classroom', 'connected'), (${U}, 'drive', 'connected')`;
  await q`delete from ai_answer_cache`;
  g.courses = [{ id: 'hist', name: 'US History', gradebookSettings: GRADEBOOK }, { id: 'drv', name: 'Driver Education' }, { id: 'chem', name: 'Chemistry' }];
  g.works.set('hist', [work('hist', 'h1', 'Source Paper #2', { maxPoints: 100, dueDate: { year: 2026, month: 11, day: 4 } })]);
  g.works.set('drv', [work('drv', 'd1', 'Midterm Exam', { maxPoints: 100 })]);
  g.works.set('chem', [work('chem', 'c1', 'Lab 2: Density', { maxPoints: 20 })]);
  resetGeminiForTests();
});
afterAll(async () => {
  if (features == null) await q`delete from app_settings where key = 'features'`;
  else await q`update app_settings set value = ${q.json(features as never)} where key = 'features'`;
  await q.end();
});

describe('finding course documents', () => {
  it('lists every document in a class (materials, announcement links), ranked by what its title or post says', async () => {
    expect((await syncClassroom(sql, U, 'connect', g.deps())).status).toBe('ok');
    expect((await policy('hist')).source).toBe('classroom');   // Classroom's gradebook, until a document says more
    expect(await findClassDocs(sql, U, g.deps())).toBe(5);
    expect(await findClassDocs(sql, U, g.deps())).toBe(0);     // found once
    expect(await doc(EXP)).toMatchObject({ title: 'Course Expectations', found_in: 'announcement', status: 'new' });
    expect((await doc(EXP)).rank_grading).toBeGreaterThanOrEqual(100);
    // An untitled file posted as "Unit 1 Syllabus": named and ranked by its post.
    expect(await doc(UNIT)).toMatchObject({ title: 'Unit 1 Syllabus', status: 'new' });
    expect((await doc(UNIT)).rank_work).toBeGreaterThanOrEqual(90);
    // A PDF in Drive is read through Drive once the student picks it (drive.file); found, it's read like the rest.
    expect(await doc('f-chem')).toMatchObject({ kind: 'pdf', status: 'new' });
  });
});

describe('System A and B on the first read, with every AI model busy', () => {
  it('sets up grading from the course expectations and adds the unit\'s nightly homework, using Inklein\'s own readers', async () => {
    await read();
    expect(aiCalls.length).toBeGreaterThan(0);   // tried, but busy
    // A: the course expectations replace Classroom's gradebook categories.
    expect(await cats('hist')).toEqual([['Engagement', 10], ['Formative Assessments', 30], ['Source Papers / Final Assessment', 60]]);
    expect(await policy('hist')).toMatchObject({ source: 'document', doc_id: (await doc(EXP)).id, method: 'weighted' });
    expect(await cats('drv')).toEqual([['Attendance', 25], ['Class Participation', 25], ['Midterm Exam', 25], ['Final Exam', 25]]);
    expect((await doc(EXP)).used_for).toContain('grading');
    // B: every night's homework from the table, due the next class; the test and the DBQ; no field trip.
    const w = await docWork('hist', UNIT);
    expect(w).toEqual(expect.arrayContaining([
      [expect.stringMatching(/^Read Foner ch\. 18/), '2027-01-13', 'shown'],
      ['Read Riis excerpt and annotate', '2027-01-15', 'shown'],
      [expect.stringMatching(/^Response journal #1/), '2027-01-19', 'shown'],
      ['Read Foner pp. 663-680', '2027-01-25', 'shown'],
      [expect.stringMatching(/^Unit 1 Test/), '2027-01-28', 'shown'],
      [expect.stringMatching(/^DBQ essay/), '2027-02-02', 'shown'],
    ]));
    expect(w.some(([t]) => /Tenement|^none$/i.test(t as string))).toBe(false);
    const unitDoc = await doc(UNIT);
    expect(unitDoc).toMatchObject({ status: 'waiting', role: 'work' });   // read now, checked again when the AI is back
    expect(unitDoc.work_added).toBe(w.length);
    expect(unitDoc.used_for).toEqual(['work']);
    expect((await q`select count(*)::int as n from assignments where doc_id = ${unitDoc.id} and unit = 'Unit 1'`)[0].n).toBe(w.length);
    expect(await notes()).toEqual(expect.arrayContaining(['US History is set up', `Added ${w.length} assignments to US History`]));
    // The course expectations' own schedule counts too.
    expect(await docWork('hist', EXP)).toContainEqual(['Source Paper #3', '2026-12-17', 'shown']);
    // The handout has nothing to use and costs no AI.
    expect(await doc('f-notes')).toMatchObject({ status: 'read', role: 'none' });
    expect(aiCalls).not.toContain('Unit 1 Notes');
  });

  it('keeps the readers\' work when the AI answers later, with nothing added twice', async () => {
    resetGeminiForTests();
    aiCalls.length = 0;
    const before = (await docWork('hist', UNIT)).length;
    byDoc['Unit 1 Syllabus'] = [answer({ isGradingDocument: false, method: 'unknown', categories: [], items: [
      { title: 'Read Foner ch. 18, pp. 650-662; answer questions 1-4', month: 1, day: 13, kind: 'assignment', unit: 'Unit 1: The Progressive Era' },
      { title: 'Read Riis excerpt and annotate', month: 1, day: 15, kind: 'assignment' },
      { title: 'Unit 1 Quiz', month: 1, day: 21, kind: 'assessment' },
      { title: 'Unit 1 Test', month: 1, day: 28, kind: 'assessment' },
      { title: 'Tenement Museum field trip', month: 1, day: 26, kind: 'event' },
    ] })];
    byDoc['Course Expectations'] = [answer({ isGradingDocument: true, method: 'weighted', missing: 'unknown',
      categories: [{ name: 'Engagement', weight: 10 }, { name: 'Formative Assessments', weight: 30 }, { name: 'Source Papers / Final Assessment', weight: 60 }],
      items: [{ title: 'Source Paper #3', month: 12, day: 17, kind: 'assignment' }, { title: 'Tenement Museum', month: 9, day: 22, kind: 'event' }] })];
    await q`update class_docs set next_check_at = now() - interval '1 second' where user_id = ${U} and status = 'waiting'`;
    await read();
    expect(aiCalls).toContain('Unit 1 Syllabus');
    const w = await docWork('hist', UNIT);
    expect(w.filter(([t]) => /Riis/.test(t as string))).toHaveLength(1);
    expect(w.filter(([t]) => /^Unit 1 Test/.test(t as string))).toHaveLength(1);
    expect(w).toContainEqual(['Unit 1 Quiz', '2027-01-21', 'shown']);
    expect(w.filter(([t]) => t === 'Unit 1 Quiz')).toHaveLength(1);   // the readers found it in the "In class" column; the AI too
    expect(w.length).toBe(before);
    expect(await doc(UNIT)).toMatchObject({ status: 'read', attempts: 0 });
    expect(await doc(EXP)).toMatchObject({ status: 'read', grading_how: 'ai' });
  });

  it('checks again without reading anything that didn\'t change', async () => {
    aiCalls.length = 0;
    const r = await recheck();
    expect(r.read).toBeGreaterThan(0);
    expect(r.added).toBe(0);
    expect(aiCalls).toHaveLength(0);
  });
});

describe('System B keeps up with the teacher', () => {
  it('adds a night the teacher just added, moves a moved date, and retires work taken out', async () => {
    const text = fixture('unit-1-syllabus.txt')
      .replace('Wed 1/13\tJacob Riis primary sources\tRead Riis excerpt and annotate', 'Thu 1/14\tJacob Riis primary sources\tRead Riis excerpt and annotate')
      .replace('Mon 1/25\tReview\tStudy for Unit 1 Test', 'Mon 1/25\tReview\tStudy for Unit 1 Test\nWed 1/27\tReform debate\tWrite a one-page position paper')
      .replace('Thu 1/21\tUnit 1 Quiz; Labor and reform\tRead Foner pp. 663-680\n', '');
    edit(UNIT, text);
    byDoc['Unit 1 Syllabus'] = [answer({ isGradingDocument: false, method: 'unknown', categories: [], items: [
      { title: 'Read Foner ch. 18, pp. 650-662; answer questions 1-4', month: 1, day: 14, kind: 'assignment' },
      { title: 'Read Riis excerpt and annotate', month: 1, day: 15, kind: 'assignment' },
      { title: 'Unit 1 Test', month: 1, day: 28, kind: 'assessment' },
      { title: 'Study for Unit 1 Test', month: 1, day: 27, kind: 'assignment' },
      { title: 'Write a one-page position paper', month: 1, day: 28, kind: 'assignment' },
    ] })];
    const r = await recheck();
    expect(r.added).toBeGreaterThanOrEqual(1);
    const w = await docWork('hist');
    expect(w).toContainEqual(['Write a one-page position paper', '2027-01-28', 'shown']);
    expect(w).toContainEqual([expect.stringMatching(/^Read Foner ch\. 18/), '2027-01-14', 'shown']);   // the class moved to Thursday
    expect(w).toContainEqual(['Read Foner pp. 663-680', '2027-01-25', 'removed']);                  // the teacher took that night out
    expect(w).toContainEqual(['Unit 1 Quiz', '2027-01-21', 'removed']);
    expect(await notes()).toEqual(expect.arrayContaining(['New in US History: Write a one-page position paper', expect.stringMatching(/^Date changed: Read Foner ch\. 18/)]));
  });

  it('never undoes the student\'s own edits, and Classroom\'s copy of the same work wins', async () => {
    const hist = await cid('hist');
    // The student renames one and moves another (as the app does, through the student's own session).
    await q.begin(async tx => {
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: U, role: 'authenticated' })}, true)`;
      await tx`set local role authenticated`;
      await tx`update assignments set title = 'Riis reading + notes' where course_id = ${hist} and title = 'Read Riis excerpt and annotate'`;
    });
    expect((await q`select student_edited from assignments where course_id = ${hist} and title = 'Riis reading + notes'`)[0].student_edited).toBe(true);
    edit(UNIT, files[UNIT].text + '\n');   // the teacher touches the document again
    byDoc['Unit 1 Syllabus'] = [answer({ isGradingDocument: false, method: 'unknown', categories: [], items: [
      { title: 'Read Riis excerpt and annotate', month: 1, day: 15, kind: 'assignment' },
      { title: 'Unit 1 Test', month: 1, day: 28, kind: 'assessment' },
    ] })];
    await recheck();
    const w = await docWork('hist');
    expect(w).toContainEqual(['Riis reading + notes', '2027-01-15', 'shown']);
    expect(w.filter(([t]) => /Riis/.test(t as string))).toHaveLength(1);

    // Classroom posts the DBQ as a real assignment: the document's copy steps aside.
    g.works.set('hist', [...g.works.get('hist')!, work('hist', 'h2', 'DBQ essay', { maxPoints: 100, dueDate: { year: 2027, month: 2, day: 2 } })]);
    await syncClassroom(sql, U, 'manual', g.deps());
    expect(w.find(([t]) => /^DBQ/.test(t as string))).toBeTruthy();
    expect((await docWork('hist')).find(([t]) => /^DBQ/.test(t as string))![2]).toBe('hidden');
    await recheck();
    expect((await q`select count(*)::int as n from assignments where course_id = ${hist} and title ilike 'DBQ%' and not hidden`)[0].n).toBe(1);
  });
});

describe('System A keeps up too, but never over the student', () => {
  it('follows the teacher\'s new weights, then leaves a setup the student changed alone', async () => {
    const t = files[EXP].text!;
    edit(EXP, t.replace(/\n10%/, '\n20%').replace(/\n30%/, '\n20%'));
    await recheck();
    expect(await cats('hist')).toEqual([['Engagement', 20], ['Formative Assessments', 20], ['Source Papers / Final Assessment', 60]]);

    await q`update grading_categories set weight = 25 where course_id = ${await cid('hist')} and name = 'Engagement'`;
    await q`update grading_categories set weight = 15 where course_id = ${await cid('hist')} and name = 'Formative Assessments'`;
    edit(EXP, t);
    await recheck();
    expect(await cats('hist')).toEqual([['Engagement', 25], ['Formative Assessments', 15], ['Source Papers / Final Assessment', 60]]);
    expect((await doc(EXP)).used_for).not.toContain('grading');   // the setup is the student's now, not the document's
    // The student's pick beats that, as a last resort.
    expect(await useForGrading(sql, U, (await doc(EXP)).id)).toEqual({ applied: true });
    expect(await cats('hist')).toEqual([['Engagement', 10], ['Formative Assessments', 30], ['Source Papers / Final Assessment', 60]]);
    expect((await doc(EXP)).used_for).toContain('grading');
  });

  it('sorts work into the document\'s categories, including work the student added', async () => {
    await q`insert into assignments (user_id, course_id, source, title) values (${U}, ${await cid('hist')}, 'manual', 'Memo #4 Due Level 2: Formative Assessments')`;
    expect(await sortUncategorized(sql, U)).toBeGreaterThanOrEqual(1);
    expect((await q`select x.name from assignments a join grading_categories x on x.id = a.category_id where a.title = 'Memo #4 Due Level 2: Formative Assessments'`)[0].name).toBe('Formative Assessments');
  });

  it('US History: memos go under formative, and work the student sorted stays put', async () => {
    const hist = await cid('hist');
    const [src] = await q`select id from grading_categories where course_id = ${hist} and name like 'Source Papers%'`;
    // Sorted wrong before (the document's words weren't read), except one the student chose.
    for (const [t, by] of [['Memo #11', 'auto'], ['Mini-Memo on parks', 'auto'], ['Group presentation 4', 'auto'], ['Film paper', 'student']])
      await q`insert into assignments (user_id, course_id, source, title, category_id, category_source) values (${U}, ${hist}, 'manual', ${t}, ${src.id}, ${by})`;
    await q`update grading_categories set match_terms = ${termsFor('Formative Assessments')} where course_id = ${hist} and name = 'Formative Assessments'`;
    await q`update class_docs set text_hash = null where course_id = ${hist}`;
    await recheck();
    expect((await q`select match_terms as m from grading_categories where course_id = ${hist} and name = 'Formative Assessments'`)[0].m).toContain('memo');
    await sortUncategorized(sql, U);
    const rows = await q`select a.title, x.name from assignments a join grading_categories x on x.id = a.category_id where a.course_id = ${hist} and a.title in ('Memo #11', 'Mini-Memo on parks', 'Group presentation 4', 'Film paper') order by a.title`;
    expect(rows.map(r => [r.title, r.name])).toEqual([['Film paper', 'Source Papers / Final Assessment'], ['Group presentation 4', 'Formative Assessments'], ['Memo #11', 'Formative Assessments'], ['Mini-Memo on parks', 'Formative Assessments']]);
  });
});

describe('the last-resort controls', () => {
  it('a copy of a PDF stands in for it, and is read straight away', async () => {
    const text = 'Chemistry course information\nGrading\nTests 50%\nLabs 30%\nHomework 20%\nLab report 3 due December 15';
    const r = await addUpload(sql, U, await cid('chem'), { name: 'chem.txt', mime: 'text/plain', bytes: new TextEncoder().encode(text) }, g.deps(), (await doc('f-chem')).id);
    expect(r).toMatchObject({ status: 'read', usedForGrading: true });
    expect(await cats('chem')).toEqual([['Tests', 50], ['Labs', 30], ['Homework', 20]]);
    expect(await doc('f-chem')).toMatchObject({ ignored: true });
    expect((await q`select title from class_docs where id = ${r.docId}`)[0].title).toBe('Chemistry Course Info.pdf');
  });

  it('a Google Doc link the class never posted is read like the rest', async () => {
    const r = await addLink(sql, U, await cid('hist'), 'https://docs.google.com/document/d/f-added-0000000000000000000/edit', g.deps());
    expect(r).toMatchObject({ role: 'work', work: 2 });
    expect(await docWork('hist')).toEqual(expect.arrayContaining([[expect.stringMatching(/Foner ch\. 21/), '2027-02-08', 'shown'], [expect.stringMatching(/Unit 2 quiz/i), '2027-02-10', 'shown']]));
    expect((await doc('f-added-0000000000000000000')).title).toBe('Unit 2 homework calendar');
  });

  it('"don\'t use this document" takes its upcoming work away, and brings it back', async () => {
    const d = await doc('f-added-0000000000000000000');
    await setIgnored(sql, U, d.id, true);
    expect((await docWork('hist')).filter(([t]) => /Foner ch\. 21|Unit 2 quiz/i.test(t as string)).every(x => x[2] === 'removed')).toBe(true);
    await setIgnored(sql, U, d.id, false);
    expect((await docWork('hist')).filter(([t]) => /Foner ch\. 21|Unit 2 quiz/i.test(t as string)).every(x => x[2] === 'shown')).toBe(true);
  });

  it('a biology class described as summative and formative gets the Biology department\'s standards, from Classroom or its course expectations', async () => {
    g.courses.push({ id: 'apbio', name: 'AP Biology', gradebookSettings: { calculationType: 'WEIGHTED_CATEGORIES', displaySetting: 'SHOW_OVERALL_GRADE',
      gradeCategories: [{ id: 'c-sum', name: 'Summative', weight: 800000 }, { id: 'c-form', name: 'Formative', weight: 200000 }] } });
    g.works.set('apbio', [work('apbio', 'b1', 'Cell membrane lab report', { maxPoints: 4 })]);
    await syncClassroom(sql, U, 'manual', g.deps());
    expect(await policy('apbio')).toMatchObject({ method: 'skills', skill_system: 'bio', source: 'classroom' });
    await findClassDocs(sql, U, g.deps(), { courseIds: [await cid('apbio')] });
    await read();
    expect(await policy('apbio')).toMatchObject({ method: 'skills', skill_system: 'bio', source: 'document', doc_id: (await doc('f-apbio-00000000000000000')).id });
    expect((await doc('f-apbio-00000000000000000')).used_for).toContain('grading');
    expect(await notes()).toContain('AP Biology is set up');
  });

  it('a biology class graded out of 4 in Classroom is on the department\'s standards, even set to plain summative/formative', async () => {
    g.courses.push({ id: 'hbio', name: 'Honors Biology' });
    g.works.set('hbio', ['Enzymes lab', 'Graphing rates', 'Unit 1 Quiz', 'Group poster'].map((t, i) => work('hbio', 'hb' + i, t, { maxPoints: 4 })));
    await syncClassroom(sql, U, 'manual', g.deps());
    const hb = await cid('hbio');
    // The student had picked "summative/formative" (a template) earlier.
    await q`insert into grading_policies (course_id, user_id, method, source) values (${hb}, ${U}, 'standards', 'template')
      on conflict (course_id) do update set method = 'standards', source = 'template', skill_system = null`;
    expect(await settleDepartments(sql, U)).toBeGreaterThanOrEqual(1);
    expect(await policy('hbio')).toMatchObject({ method: 'skills', skill_system: 'bio', source: 'classroom' });
    // A class whose setup the student made themselves (weighted, their own categories) is left alone.
    const chem = await cid('chem');
    await q`update grading_policies set method = 'weighted', source = 'manual' where course_id = ${chem}`;
    expect((await policy('chem')).method).toBe('weighted');
    await settleDepartments(sql, U);
    expect((await policy('chem')).method).toBe('weighted');
  });

  it('sets up semester and quarter weighting from the course expectations, and leaves weighting the student set alone', async () => {
    await q`insert into grading_periods (user_id, name, starts_on, ends_on) values (${U}, 'Quarter 1', '2026-09-09', '2026-11-06'), (${U}, 'Quarter 2', '2026-11-09', '2027-01-29'),
      (${U}, 'Quarter 3', '2027-02-01', '2027-04-09'), (${U}, 'Quarter 4', '2027-04-12', '2027-06-11')`;
    g.courses.push({ id: 'gov', name: 'Government' });
    g.works.set('gov', []);
    await syncClassroom(sql, U, 'manual', g.deps());
    const govAnswer = (q1: number) => answer({ isGradingDocument: true, method: 'weighted', missing: 'unknown', items: [],
      categories: [{ name: 'Tests', weight: 50 }, { name: 'Papers', weight: 30 }, { name: 'Participation', weight: 20 }],
      gradingPeriods: [{ name: 'Quarter 1', weight: q1, partOf: 'Semester' }, { name: 'Quarter 2', weight: 80 - q1, partOf: 'Semester' }, { name: 'Semester exam', weight: 20, partOf: 'Semester' }] });
    resetGeminiForTests();
    byDoc['Government Course Expectations'] = [govAnswer(40)];
    await findClassDocs(sql, U, g.deps(), { courseIds: [await cid('gov')] });
    await read();
    const tree = async () => (await policy('gov')).periods as { from: string; nodes: { name: string; children: { key: string; weight: number }[] }[] };
    expect((await tree()).from).toBe('document');
    expect((await tree()).nodes[0].children.map(c => [c.key, c.weight])).toEqual([['q1', 40], ['q2', 40], ['s1x', 20]]);
    // The teacher changes the weights: Inklein follows.
    edit('f-gov-0000000000000000000', files['f-gov-0000000000000000000'].text!.replace('Quarter 1 40%, Quarter 2 40%', 'Quarter 1 30%, Quarter 2 50%'));
    byDoc['Government Course Expectations'] = [govAnswer(30)];
    await recheck();
    expect((await tree()).nodes[0].children.map(c => [c.key, c.weight])).toEqual([['q1', 30], ['q2', 50], ['s1x', 20]]);
    // The student sets their own: a later edit leaves it alone.
    await q`update grading_policies set periods = jsonb_set(periods, '{from}', '"student"') where course_id = ${await cid('gov')}`;
    edit('f-gov-0000000000000000000', files['f-gov-0000000000000000000'].text + '\n');
    byDoc['Government Course Expectations'] = [govAnswer(45)];
    await recheck();
    expect((await tree()).nodes[0].children.map(c => [c.key, c.weight])).toEqual([['q1', 30], ['q2', 50], ['s1x', 20]]);
  });

  it('sets up AT Spanish from its expectations: the World Language standards, quarters in semesters, and homework left out', async () => {
    g.courses.push({ id: 'spa', name: 'B-Band AT Spanish Lit' });
    g.works.set('spa', [work('spa', 's1', 'Tarea: preguntas sobre el cuento', { maxPoints: 100 }), work('spa', 's2', 'Lectura: análisis del cuento', { maxPoints: 100 }),
      work('spa', 's3', 'Examen Unidad 3', { maxPoints: 100 })]);
    await syncClassroom(sql, U, 'manual', g.deps());
    resetGeminiForTests();
    await findClassDocs(sql, U, g.deps(), { courseIds: [await cid('spa')] });
    await read();
    const p = await policy('spa');
    expect(p).toMatchObject({ method: 'skills', skill_system: 'language', source: 'document' });
    expect((p.periods as { nodes: { key: string; weight: number; children: { key: string; weight: number }[] }[] }).nodes.map(n => [n.key, n.weight, n.children.map(c => [c.key, c.weight])]))
      .toEqual([['s1', 45, [['q1', 45], ['q2', 55]]], ['s2', 55, [['q3', 50], ['q4', 50]]]]);
    const counts = async () => Object.fromEntries((await q`select title, counts_for_grade, counts_source from assignments where course_id = ${await cid('spa')}`).map(r => [r.title, [r.counts_for_grade, r.counts_source]]));
    expect(await counts()).toEqual({ 'Tarea: preguntas sobre el cuento': [false, 'document'], 'Lectura: análisis del cuento': [true, null], 'Examen Unidad 3': [true, null] });
    // The student counts it anyway: the document never takes that back.
    await q`update assignments set counts_for_grade = true, counts_source = 'student' where course_id = ${await cid('spa')} and title like 'Tarea%'`;
    await recheck();
    expect((await counts())['Tarea: preguntas sobre el cuento']).toEqual([true, 'student']);
  });

  it('reads the text out of an uploaded PDF, so its grade breakdown is found even while every AI is busy', async () => {
    resetGeminiForTests();
    g.courses.push({ id: 'bio', name: 'Biology' });
    await syncClassroom(sql, U, 'manual', g.deps());
    const bytes = new Uint8Array(readFileSync(new URL('./fixtures/biology-syllabus.pdf', import.meta.url)));
    const r = await addUpload(sql, U, await cid('bio'), { name: 'Biology syllabus.pdf', mime: 'application/pdf', bytes }, g.deps());
    expect(r).toMatchObject({ usedForGrading: true });
    expect(await cats('bio')).toEqual([['Tests', 40], ['Labs', 35], ['Homework', 25]]);
    expect((await docWork('bio')).some(([t, due]) => /Lab report 2/.test(t as string) && due === '2026-12-08')).toBe(true);
  });
});

describe('every sync looks at every course document again', () => {
  it('makes every document due now (except one checked a moment ago, uploads, and ones set aside)', async () => {
    await q`update class_docs set next_check_at = now() + interval '6 hours', checked_at = now() - interval '2 minutes' where user_id = ${U} and status = 'read'`;
    const [{ n }] = await q`select count(*)::int as n from class_docs where user_id = ${U} and status = 'read' and not ignored and not starts_with(file_id, 'upload:') and kind in ('doc', 'sheet', 'slides', 'other')`;
    expect(await recheckDocs(sql, U)).toBe(n);
    expect((await q`select count(*)::int as n from class_docs where user_id = ${U} and status = 'read' and next_check_at > now() and not ignored and not starts_with(file_id, 'upload:') and kind in ('doc', 'sheet', 'slides', 'other')`)[0].n).toBe(0);
    // Checked a moment ago: not again.
    await q`update class_docs set next_check_at = now() + interval '6 hours', checked_at = now() where user_id = ${U} and status = 'read'`;
    expect(await recheckDocs(sql, U)).toBe(0);
  });
});

describe('Google\'s file picker (drive.file)', () => {
  it('lists files Inklein can\'t open yet, and reads a PDF from Drive once the student picks it', async () => {
    // Not picked yet: Drive says not found, so it waits for the student's OK.
    await q`update class_docs set ignored = false, status = 'new', next_check_at = now() where user_id = ${U} and file_id = 'f-chem'`;
    const saved = files['f-chem'];
    delete files['f-chem'];
    await read();
    expect(await doc('f-chem')).toMatchObject({ status: 'no_access' });
    expect((await needsPick(sql, U)).map(f => f.id)).toContain('f-chem');
    expect((await needsPick(sql, U, await cid('hist'))).map(f => f.id)).not.toContain('f-chem');
    // Picked: it's downloaded through Drive and read like any other document.
    files['f-chem'] = { ...saved, bytes: new Uint8Array(readFileSync(new URL('./fixtures/biology-syllabus.pdf', import.meta.url))) };
    const r = await picked(sql, U, [{ id: 'f-chem', name: saved.name, mimeType: 'application/pdf' }], null, g.deps());
    expect(r.matched).toBe(1);
    expect(['read', 'waiting']).toContain((await doc('f-chem')).status);
    expect((await needsPick(sql, U)).map(f => f.id)).not.toContain('f-chem');
  });

  it('adds a picked file Inklein didn\'t know about to the class', async () => {
    files['f-extra-000000000000000'] = { name: 'Extra credit list', mimeType: DOC, text: 'Extra credit: read chapter 4', modifiedTime: '2026-09-02T00:00:00Z' };
    const r = await picked(sql, U, [{ id: 'f-extra-000000000000000', name: 'Extra credit list', mimeType: DOC }], await cid('hist'), g.deps());
    expect(r.added).toBe(1);
    expect(await doc('f-extra-000000000000000')).toMatchObject({ kind: 'doc', found_in: 'student' });
  });
});

describe('a class the student has hidden', () => {
  it('is left alone: nothing found, read or asked for until it\'s shown again', async () => {
    const F = 'f-extra-000000000000000', hist = await cid('hist');
    await q`update courses set hidden = true where id = ${hist}`;
    await q`update class_docs set status = 'new', next_check_at = now() where user_id = ${U} and file_id = ${F}`;
    await q`delete from class_docs where user_id = ${U} and file_id = 'f-notes'`;
    await findClassDocs(sql, U, g.deps());
    expect(await doc('f-notes')).toBeUndefined();
    await read();
    expect(await doc(F)).toMatchObject({ status: 'new' });
    expect(await docsBusy(sql, U)).toMatchObject({ reading: 0 });
    // As a PDF (only PDF and Word files are ever chosen in the picker).
    await q`update class_docs set status = 'no_access', kind = 'pdf' where user_id = ${U} and file_id = ${F}`;
    expect((await needsPick(sql, U)).map(f => f.id)).not.toContain(F);

    await q`update courses set hidden = false where id = ${hist}`;
    expect((await needsPick(sql, U)).map(f => f.id)).toContain(F);
    // A Google Doc Inklein can't open isn't for the picker: the student's account can't open it either.
    await q`update class_docs set kind = 'doc' where user_id = ${U} and file_id = ${F}`;
    expect((await needsPick(sql, U)).map(f => f.id)).not.toContain(F);
    await q`update class_docs set status = 'new', next_check_at = now() where user_id = ${U} and file_id = ${F}`;
    await read();
    expect((await doc(F)).status).not.toBe('new');
  });
});

describe('a spreadsheet schedule for every section of a class', () => {
  const S = 'f-bands-00000000000000000000';
  it('replaces the raw rows added before with only what this student has to do', async () => {
    const chem = await cid('chem');
    files[S] = { name: 'Syllabus (all bands) 2026-27', mimeType: 'application/vnd.google-apps.spreadsheet', modifiedTime: '1',
      text: 'Cycle Day,Day,Date,All Bands,A,B\n2,Mon,1/4/27,,Work period,First email draft due\n3,Tues,1/5/27,Chapel presentation (Ana),,"Work Period\n(Bea, Cole)"\n4,Wed,1/6/27,"Q2 Ends\nMid-semester reflection due",,\n5,Thurs,1/7/27,,Work period,update presentation 3\n' };
    // As an earlier version left it: read, unchanged since, with rows of the sheet as work.
    const [d] = await q`insert into class_docs (user_id, course_id, file_id, kind, title, url, found_in, rank_grading, rank_work, status, text_hash, read_at, work_count, next_check_at)
      values (${U}, ${chem}, ${S}, 'sheet', 'Syllabus (all bands) 2026-27', ${`https://docs.google.com/spreadsheets/d/${S}/edit`}, 'material', 0, 100, 'read', 'old', now(), 40, now()) returning id`;
    await q`insert into assignments (user_id, course_id, source, source_id, doc_id, title, due_date, status) values
      (${U}, ${chem}, 'syllabus', ${S + ':a'}, ${d.id}, '3,Tues, ,Chapel presentation (Ana),,"Work Period', '2027-01-05', 'todo'),
      (${U}, ${chem}, 'syllabus', ${S + ':b'}, ${d.id}, '5,Thurs, ,,Work period,update presentation 3', '2027-01-07', 'todo')`;
    aiCalls.length = 0;
    await read();
    expect((await docWork('chem', S)).filter(w => w[2] === 'shown')).toEqual([['Mid-semester reflection', '2027-01-06', 'shown']]);
    expect((await docWork('chem', S)).filter(w => w[2] === 'removed')).toHaveLength(2);
    expect(aiCalls).not.toContain('Syllabus (all bands) 2026-27');   // other students' names stay here
    await recheck();
    expect((await docWork('chem', S)).filter(w => w[2] === 'shown')).toHaveLength(1);
  });
});

describe('a style guide', () => {
  it('never gives work, takes back what it gave before, and isn\'t sent to be read', async () => {
    const F = 'f-style-0000000000000000000', drv = await cid('drv'), name = 'History Chicago Manual of Style Reference Guide';
    files[F] = { name, mimeType: DOC, modifiedTime: '1', text: 'Books\nWrite the author first.\nNewspapers\nRead on March 3 and review by April 9 the example paper.\nWriter, Jane. "Court Ruling." Some Journal, February 19, 2002.\n' };
    const [d] = await q`insert into class_docs (user_id, course_id, file_id, kind, title, url, found_in, rank_grading, rank_work, status, text_hash, read_at, work_count, next_check_at)
      values (${U}, ${drv}, ${F}, 'doc', ${name}, ${`https://docs.google.com/document/d/${F}/edit`}, 'material', 0, 0, 'waiting', null, now(), 6, now()) returning id`;
    await q`insert into assignments (user_id, course_id, source, source_id, doc_id, title, due_date, status) values (${U}, ${drv}, 'syllabus', ${F + ':a'}, ${d.id}, 'Writer, Jane. "Court Ruling." Some Journal', '2027-02-19', 'todo')`;
    aiCalls.length = 0;
    await read();
    expect((await docWork('drv', F)).map(w => w[2])).toEqual(['removed']);
    expect(await doc(F)).toMatchObject({ status: 'read', work_count: 0 });
    expect(aiCalls).not.toContain(name);
  });
});
