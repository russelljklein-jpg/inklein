// Automatic reading of course documents against a fake Google + Gemini and a real Postgres (`npm run test:db` first).
import { readFileSync } from 'node:fs';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeGoogle, work } from './fake-google';
import { syncClassroom } from '../../supabase/functions/_shared/classroom';
import { checkDocs, discoverDocs, resetGeminiForTests, runDocJobs, sortUncategorized, uploadDoc } from '../../supabase/functions/_shared/docs';
import { seal, resetKeyForTests } from '../../supabase/functions/_shared/crypto';

process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
process.env.GEMINI_API_KEY = 'test-gemini-key';
resetKeyForTests();
const sql = postgres({ host: '/tmp', port: 54329, user: 'postgres', database: 'inklein', onnotice: () => {} }) as never as Parameters<typeof syncClassroom>[0];
const q = sql as unknown as postgres.Sql;
const U = '00000000-0000-0000-0000-0000000000c2';

const DRIVER_ED = `DRIVER EDUCATION
Spring 2026
Course Requirements
Attendance – No more than 2 absences permitted (lecture or driving).
Class Participation – Active involvement in discussions and activities is expected.
Midterm Exam – A DMV-based state assessment covering the first half of the semester (must pass to continue).
Final Exam – A cumulative DMV-based assessment (must pass to complete course).
Grading Policy
Attendance – 25%
Class Participation – 25%
Midterm Exam – 25%
Final Exam – 25%`;
const AT_NYC = readFileSync(new URL('./fixtures/at-nyc-course-expectations.txt', import.meta.url), 'utf8');
const HIST = 'f-hist-0000000000000000000';

const files: Record<string, { name: string; mimeType: string; text?: string; modifiedTime: string }> = {
  'f-drv': { name: 'Driver Education Syllabus', mimeType: 'application/vnd.google-apps.document', text: DRIVER_ED, modifiedTime: '2026-09-01T00:00:00Z' },
  'f-notes': { name: 'Unit 1 Notes', mimeType: 'application/vnd.google-apps.document', text: 'Chapter 1 vocabulary.', modifiedTime: '2026-09-01T00:00:00Z' },
  'f-chem': { name: 'Chemistry Course Info', mimeType: 'application/pdf', modifiedTime: '2026-09-01T00:00:00Z' },
  [HIST]: { name: 'Course Expectations', mimeType: 'application/vnd.google-apps.document', text: AT_NYC, modifiedTime: '2026-09-01T00:00:00Z' },
  'f-eng': { name: 'Untitled document', mimeType: 'application/vnd.google-apps.document', text: 'English 10\nHow you are graded\nEssays 50%\nHomework 30%\nParticipation 20%', modifiedTime: '2026-09-01T00:00:00Z' },
  'f-eng-slides': { name: 'Untitled presentation', mimeType: 'application/vnd.google-apps.presentation', text: 'Gatsby chapter 3 discussion questions and themes for today.', modifiedTime: '2026-09-01T00:00:00Z' },
};
const mats: Record<string, unknown[]> = {
  drv: [{ title: 'Start here', materials: [{ driveFile: { driveFile: { id: 'f-drv', title: 'Driver Education Syllabus' } } }, { driveFile: { driveFile: { id: 'f-notes', title: 'Unit 1 Notes' } } }] }],
  chem: [{ title: 'Course info', materials: [{ driveFile: { driveFile: { id: 'f-chem', title: 'Chemistry Course Info' } } }] }],
  eng: [{ title: 'Week 1', materials: [{ driveFile: { driveFile: { id: 'f-eng', title: 'Untitled document' } } }, { driveFile: { driveFile: { id: 'f-eng-slides', title: 'Untitled presentation' } } }] }],
};
const anns: Record<string, unknown[]> = { hist: [{ text: 'Welcome back! Here are the course expectations.', materials: [{ link: { url: `https://docs.google.com/document/d/${HIST}/edit`, title: 'Course Expectations' } }] }] };

type Reply = { status: number; body: unknown };
let gemini: Reply[] = [];                         // in order, for any document…
const byDoc: Record<string, Reply[]> = {};         // …or for one document, by its title
const busy: Reply = { status: 503, body: { error: { message: 'This model is currently experiencing high demand.' } } };
const geminiCalls: string[] = [];
const answer = (o: unknown): Reply => ({ status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify(o) }] } }] } });

const g = new FakeGoogle();
const base = g.fetch;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
g.fetch = async (input, init = {}) => {
  const url = new URL(String(input)), p = url.pathname;
  let m: RegExpExecArray | null;
  if (url.host === 'generativelanguage.googleapis.com') {
    if (p === '/v1beta/models') return reply({ models: ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro'].map(n => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) });
    if ((m = /^\/v1beta\/models\/([^:]+):generateContent$/.exec(p))) {
      geminiCalls.push(m[1]);
      const title = /\\nDocument: ([^\\]+)/.exec(String(init.body))?.[1] ?? '';   // the header line, not the prompt
      const r = byDoc[title]?.shift() ?? gemini.shift() ?? busy;
      return reply(r.body, r.status);
    }
  }
  if ((m = /^\/v1\/courses\/([^/]+)\/courseWorkMaterials$/.exec(p))) return reply({ courseWorkMaterial: mats[m[1]] ?? [] });
  if ((m = /^\/v1\/courses\/([^/]+)\/announcements$/.exec(p))) return reply({ announcements: anns[m[1]] ?? [] });
  if ((m = /^\/drive\/v3\/files\/([^/]+)(\/export)?$/.exec(p))) {
    const f = files[decodeURIComponent(m[1])];
    if (!f) return reply({ error: { message: 'File not found' } }, 404);
    if (m[2]) return new Response(f.text ?? '', { status: 200 });
    if (url.searchParams.get('alt') === 'media') return new Response(new Uint8Array([37, 80, 68, 70, 45, 49]), { status: 200 });
    return reply({ id: m[1], name: f.name, mimeType: f.mimeType, modifiedTime: f.modifiedTime, webViewLink: `https://drive.google.com/file/d/${m[1]}/view` });
  }
  return base(input, init);
};
const run = () => runDocJobs(sql, g.deps(), { until: Date.now() + 120_000, userId: U });
const check = () => checkDocs(sql, g.deps(), { userId: U, until: Date.now() + 60_000 });
const teacherEdits = async (at: string) => {
  files[HIST].modifiedTime = at;
  // A real edit changes the text, so no saved answer applies; here the fake AI's answer changes instead.
  await q`delete from ai_answer_cache`;
  await q`update course_docs set check_at = now(), read_at = now() - interval '1 hour' where user_id = ${U}`;
  return check();
};
const cid = async (sid: string) => (await q`select id from courses where user_id = ${U} and source_id = ${sid}`)[0].id as string;
const doc = async (file: string) => (await q`select * from course_docs where user_id = ${U} and file_id = ${file}`)[0];
const policy = async (sid: string) => (await q`select * from grading_policies where course_id = ${await cid(sid)}`)[0];
const cats = async (sid: string) => (await q`select name, weight::float as weight from grading_categories where course_id = ${await cid(sid)} order by sort`).map(r => [r.name, r.weight]);
const work_ = async (sid: string) => (await q`select title, due_date::text as due, hidden, source_removed from assignments where course_id = ${await cid(sid)} and source = 'syllabus' order by due_date, title`)
  .map(r => [r.title, r.due, r.hidden ? 'hidden' : r.source_removed ? 'removed' : 'shown']);
const titles = async () => (await q`select title from notifications where user_id = ${U} order by created_at, title`).map(n => n.title);
const histAnswer = (over: Record<string, unknown> = {}) => ({
  isGradingDocument: true, method: 'weighted', missing: 'unknown',
  categories: [{ name: 'Engagement', weight: 10 }, { name: 'Formative Assessments', weight: 30 }, { name: 'Source Papers / Final Assessment', weight: 60 }],
  items: [
    { title: 'Tenement Museum', month: 9, day: 22, kind: 'event' },
    { title: 'Source Paper #1', month: 10, day: 13, kind: 'assignment' },
    { title: 'Source Paper #3', month: 12, day: 17, kind: 'assignment' },
    { title: 'Film memo', month: 1, day: 12, kind: 'assignment' },
    { title: 'Presentations', month: 1, day: 14, kind: 'assessment' },
    { title: 'Presentations', month: 1, day: 15, kind: 'assessment' },
  ],
  ...over,
});

let features: unknown = null;
beforeAll(async () => {
  features = (await q`select value from app_settings where key = 'features'`)[0]?.value ?? null;
  await q`insert into app_settings (key, value) values ('features', '{"syllabus_ai": true}'::jsonb)
    on conflict (key) do update set value = app_settings.value || '{"syllabus_ai": true}'::jsonb`;
  await q`delete from auth.users where id = ${U}`;
  await q`insert into auth.users (id, email) values (${U}, 'student2@school.edu')`;
  await q`insert into google_tokens (user_id, refresh_token_enc) values (${U}, ${await seal('rt-2')})`;
  await q`insert into integrations (user_id, service, status) values (${U}, 'classroom', 'connected'), (${U}, 'drive', 'connected')`;
  g.courses = [{ id: 'drv', name: 'Driver Education' }, { id: 'chem', name: 'Chemistry' }, { id: 'hist', name: 'AT New York City in US History' }];
  g.works.set('drv', [work('drv', 'd1', 'Midterm Exam', { maxPoints: 100 }), work('drv', 'd2', 'Final Exam Review', { maxPoints: 50 })]);
  g.works.set('chem', [work('chem', 'c1', 'Lab 2: Density', { maxPoints: 20 })]);
  g.works.set('hist', [work('hist', 'h1', 'Source Paper #2', { maxPoints: 100, dueDate: { year: 2026, month: 11, day: 4 } })]);
  resetGeminiForTests();
});
afterAll(async () => {
  if (features == null) await q`delete from app_settings where key = 'features'`;
  else await q`update app_settings set value = ${q.json(features as never)} where key = 'features'`;
  await q.end();
});

describe('course documents', () => {
  it('finds syllabi and course expectations (also linked in announcements), and skips ordinary handouts', async () => {
    expect((await syncClassroom(sql, U, 'connect', g.deps())).status).toBe('ok');
    expect(await discoverDocs(sql, U, g.deps())).toBe(3);
    expect((await q`select file_id from course_docs where user_id = ${U} order by file_id`).map(r => r.file_id)).toEqual(['f-chem', 'f-drv', HIST]);
  });

  it('sets up grading from the text while every Gemini model is overloaded, and keeps the rest in line', async () => {
    const r = await run();
    expect(r.applied.sort()).toEqual(['AT New York City in US History', 'Driver Education']);
    expect(await cats('drv')).toEqual([['Attendance', 25], ['Class Participation', 25], ['Midterm Exam', 25], ['Final Exam', 25]]);
    expect(await cats('hist')).toEqual([['Engagement', 10], ['Formative Assessments', 30], ['Source Papers / Final Assessment', 60]]);
    expect(geminiCalls).not.toContain('gemini-2.5-pro');
    // Driver Ed has no dates, so it's done. The course expectations have a schedule and the PDF needs Gemini: both wait.
    expect(await doc('f-drv')).toMatchObject({ status: 'read' });
    expect(await doc(HIST)).toMatchObject({ status: 'pending', attempts: 1 });
    expect(await doc('f-chem')).toMatchObject({ status: 'pending', attempts: 1 });
    expect((await policy('chem')).method).toBe('unset');
  });

  it('adds dated work when Gemini gets through, skipping trips and past dates, and leaves its own matching setup alone', async () => {
    resetGeminiForTests();
    geminiCalls.length = 0;
    await q`update course_docs set next_at = now() where user_id = ${U}`;
    byDoc['Course Expectations'] = [answer(histAnswer())];
    byDoc['Chemistry Course Info'] = [{ status: 503, body: { error: { message: 'overloaded' } } },
      answer({ isGradingDocument: true, method: 'weighted', missing: 'zero', items: [], categories: [{ name: 'Tests', weight: 60 }, { name: 'Labs', weight: 40 }] })];
    const r = await run();
    expect(r.applied).toEqual(['Chemistry']);
    expect(await work_('hist')).toEqual([
      ['Source Paper #3', '2026-12-17', 'shown'], ['Film memo', '2027-01-12', 'shown'], ['Presentations', '2027-01-14', 'shown'], ['Presentations', '2027-01-15', 'shown']]);
    expect(await cats('hist')).toEqual([['Engagement', 10], ['Formative Assessments', 30], ['Source Papers / Final Assessment', 60]]);
    expect(await cats('chem')).toEqual([['Tests', 60], ['Labs', 40]]);
    expect(await titles()).toEqual(expect.arrayContaining(['Added 4 assignments to AT New York City in US History', 'Grading set up: Chemistry']));
    expect(await doc(HIST)).toMatchObject({ status: 'read', items: 5 });
  });

  it('never reads an unchanged document again', async () => {
    geminiCalls.length = 0;
    await q`update course_docs set check_at = now() where user_id = ${U}`;
    expect(await check()).toBe(0);
    await run();
    expect(geminiCalls).toHaveLength(0);
  });

  it('follows the teacher\'s edits: moved dates, new work, and Classroom posting the same thing', async () => {
    expect(await teacherEdits('2026-12-01T16:00:00Z')).toBe(1);
    const items = histAnswer().items.map(i => (i.title === 'Film memo' ? { ...i, day: 13 } : i));
    byDoc['Course Expectations'] = [answer(histAnswer({ items: [...items, { title: 'Draft of presentation', month: 2, day: 1, kind: 'assignment' }] }))];
    await run();
    expect(await work_('hist')).toEqual([
      ['Source Paper #3', '2026-12-17', 'shown'], ['Film memo', '2027-01-13', 'shown'], ['Presentations', '2027-01-14', 'shown'], ['Presentations', '2027-01-15', 'shown'],
      ['Draft of presentation', '2027-02-01', 'shown']]);
    expect(await titles()).toEqual(expect.arrayContaining(['Deadline changed: Film memo', 'New in AT New York City in US History: Draft of presentation']));

    g.works.set('hist', [...g.works.get('hist')!, work('hist', 'h2', 'Source Paper #3', { maxPoints: 100, dueDate: { year: 2026, month: 12, day: 17 } })]);
    await syncClassroom(sql, U, 'manual', g.deps());
    expect((await work_('hist'))[0]).toEqual(['Source Paper #3', '2026-12-17', 'hidden']);
  });

  it('gives syllabus work a time: the document\'s, else the start of that day\'s class, else none (flagged)', async () => {
    const hist = await cid('hist');
    await q`update profiles set timezone = 'America/New_York' where id = ${U}`;
    await q`insert into calendars (user_id, calendar_id, summary, included) values (${U}, 'school', 'Packer schedule', true) on conflict do nothing`;
    // US History meets Mondays at 9 (three weeks in the calendar) and once at 10:15 on Monday Feb 1.
    for (const d of ['2027-01-04', '2027-01-11', '2027-01-18']) await q`insert into calendar_events (user_id, calendar_id, event_id, title, starts_at, ends_at)
      values (${U}, 'school', ${'h' + d}, 'US History', ${d + 'T09:00:00-05:00'}, ${d + 'T09:45:00-05:00'})`;
    await q`insert into calendar_events (user_id, calendar_id, event_id, title, starts_at, ends_at) values (${U}, 'school', 'h-feb1', 'US History', '2027-02-01T10:15:00-05:00', '2027-02-01T11:00:00-05:00')`;
    expect(await teacherEdits('2026-12-01T16:10:00Z')).toBe(1);
    const items = histAnswer().items.map(i => i.title === 'Source Paper #3' ? { ...i, hour: 23, minute: 59 } : i.title === 'Film memo' ? { ...i, day: 13 } : i);
    byDoc['Course Expectations'] = [answer(histAnswer({ items: [...items, { title: 'Draft of presentation', month: 2, day: 1, kind: 'assignment' }, { title: 'Walking tour notes', month: 2, day: 1, kind: 'assignment', description: 'Bring two copies.' }] }))];
    await run();
    const times = async () => Object.fromEntries((await q`select title, due_date::text as d, to_char(due_at at time zone 'America/New_York', 'YYYY-MM-DD HH24:MI') as at, due_time_source as src
      from assignments where course_id = ${hist} and source = 'syllabus' and not hidden order by title`).map(r => [r.title, [r.d ?? r.at, r.src]]));
    expect(await times()).toMatchObject({
      'Film memo': ['2027-01-13', 'unknown'],                      // Wednesday: no class Inklein knows of
      'Draft of presentation': ['2027-02-01 10:15', 'class'],    // that day's class, from the calendar
    });
    expect((await q`select description from assignments where course_id = ${hist} and title = 'Walking tour notes'`)[0].description).toMatch(/^Bring two copies\./);

    // Weekly times found in the calendar, then the student adds Wednesday's: the unknown one gets a time.
    const { detectMeetings, retime } = await import('../../supabase/functions/_shared/classtimes');
    expect(await detectMeetings(sql, U)).toContain(hist);
    expect((await q`select weekday, start_min, source from class_meetings where course_id = ${hist}`)).toEqual([{ weekday: 0, start_min: 540, source: 'calendar' }]);
    await q`insert into class_meetings (user_id, course_id, weekday, start_min, end_min, source) values (${U}, ${hist}, 2, 790, 840, 'student')`;
    expect(await retime(sql, U, hist)).toBeGreaterThan(0);
    expect((await times())['Film memo']).toEqual(['2027-01-13 13:10', 'class']);
    expect(await detectMeetings(sql, U)).not.toContain(hist);   // the student's own times are never replaced

    // A deadline the student fixed stays fixed when the document is read again.
    await q`update assignments set due_at = '2027-01-13T20:00:00Z', due_date = null, due_time_source = 'student' where course_id = ${hist} and title = 'Film memo'`;
    expect(await teacherEdits('2026-12-01T16:20:00Z')).toBe(1);
    byDoc['Course Expectations'] = [answer(histAnswer({ items: [...items, { title: 'Draft of presentation', month: 2, day: 1, kind: 'assignment' }, { title: 'Walking tour notes', month: 2, day: 1, kind: 'assignment' }] }))];
    await run();
    expect((await times())['Film memo']).toEqual(['2027-01-13 15:00', 'student']);
  });

  it('reads untitled class materials only when their text has a grade breakdown, and sorts work the student added', async () => {
    g.courses.push({ id: 'eng', name: 'English 10' });
    g.works.set('eng', []);
    await syncClassroom(sql, U, 'manual', g.deps());
    expect(await discoverDocs(sql, U, g.deps())).toBe(2);
    geminiCalls.length = 0;
    await run();
    expect(geminiCalls).toHaveLength(0);                                         // the text was enough; the slides were never sent
    expect(await cats('eng')).toEqual([['Essays', 50], ['Homework', 30], ['Participation', 20]]);
    expect(await doc('f-eng-slides')).toMatchObject({ status: 'skip' });
    await q`insert into assignments (user_id, course_id, source, title) values (${U}, ${await cid('hist')}, 'manual', 'Memo #4 Due Level 2: Formative Assessments')`;
    expect(await sortUncategorized(sql, U)).toBeGreaterThanOrEqual(1);
    expect((await q`select x.name from assignments a join grading_categories x on x.id = a.category_id where a.title = 'Memo #4 Due Level 2: Formative Assessments'`)[0].name).toBe('Formative Assessments');
  });

  it('updates grading it set up when the document changes, but never a setup the student changed', async () => {
    await teacherEdits('2026-12-01T16:30:00Z');
    byDoc['Course Expectations'] = [answer(histAnswer({ categories: [{ name: 'Engagement', weight: 20 }, { name: 'Formative Assessments', weight: 20 }, { name: 'Source Papers / Final Assessment', weight: 60 }] }))];
    await run();
    expect(await cats('hist')).toEqual([['Engagement', 20], ['Formative Assessments', 20], ['Source Papers / Final Assessment', 60]]);
    expect(await titles()).toContain('Grading updated: AT New York City in US History');

    await q`update grading_categories set weight = 25 where course_id = ${await cid('hist')} and name = 'Engagement'`;
    await q`update grading_categories set weight = 15 where course_id = ${await cid('hist')} and name = 'Formative Assessments'`;
    await teacherEdits('2026-12-01T16:45:00Z');
    byDoc['Course Expectations'] = [answer(histAnswer())];
    await run();
    expect(await cats('hist')).toEqual([['Engagement', 25], ['Formative Assessments', 15], ['Source Papers / Final Assessment', 60]]);
  });

  it('reads an uploaded syllabus right away: grading for an unset class, and its due dates', async () => {
    g.courses.push({ id: 'art', name: 'Studio Art' });
    g.works.set('art', []);
    await syncClassroom(sql, U, 'manual', g.deps());
    resetGeminiForTests();
    byDoc['art-syllabus.txt'] = [answer({ isGradingDocument: true, method: 'weighted', missing: 'exclude', categories: [{ name: 'Projects', weight: 70 }, { name: 'Sketchbook', weight: 30 }],
      items: [{ title: 'Portfolio review', month: 12, day: 15, kind: 'assessment' }, { title: 'Gallery trip', month: 12, day: 10, kind: 'event' }] })];
    const text = 'Studio Art syllabus\nGrading\nProjects 70%\nSketchbook 30%\nPortfolio review due December 15\nGallery trip December 10';
    const r = await uploadDoc(sql, U, await cid('art'), { name: 'art-syllabus.txt', mime: 'text/plain', bytes: new TextEncoder().encode(text) }, g.deps());
    expect(r).toMatchObject({ status: 'done', applied: true, added: 1 });
    expect(await cats('art')).toEqual([['Projects', 70], ['Sketchbook', 30]]);
    expect(await work_('art')).toEqual([['Portfolio review', '2026-12-15', 'shown']]);
    // An upload is never checked for edits (it can't change).
    await q`update course_docs set check_at = now() where user_id = ${U}`;
    geminiCalls.length = 0;
    await check();
    expect(geminiCalls).toHaveLength(0);
  });

  it('offers an upload\'s grading for review when the class already has the student\'s own setup', async () => {
    resetGeminiForTests();
    const text = 'Studio Art, revised\nProjects 50%\nSketchbook 50%';
    const r = await uploadDoc(sql, U, await cid('art'), { name: 'art-revised.txt', mime: 'text/plain', bytes: new TextEncoder().encode(text) }, g.deps());
    expect(r.applied).toBe(false);
    expect(r.review?.proposal.categories.map(c => [c.name, c.weight])).toEqual([['Projects', 50], ['Sketchbook', 50]]);
    expect(await cats('art')).toEqual([['Projects', 70], ['Sketchbook', 30]]);   // nothing replaced until the student says so
  });

  it('keeps an uploaded PDF and tries again later when Gemini is busy', async () => {
    resetGeminiForTests();
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 10, 37, 37, 69, 79, 70]);
    const r = await uploadDoc(sql, U, await cid('chem'), { name: 'Chem syllabus.pdf', mime: 'application/pdf', bytes: pdf }, g.deps());
    expect(r.status).toBe('waiting');
    const row = (await q`select cd.status, cd.attempts, u.size from course_docs cd join course_uploads u on 'upload:' || u.id = cd.file_id where u.name = 'Chem syllabus.pdf'`)[0];
    expect(row).toMatchObject({ status: 'pending', attempts: 1, size: pdf.length });
    await expect(uploadDoc(sql, U, await cid('chem'), { name: 'notes.exe', mime: 'application/octet-stream', bytes: new Uint8Array([1, 2, 3]) }, g.deps())).rejects.toThrow(/PDF, a Word file/);
  });

  it('reads the text out of a PDF, so its grade breakdown is found even while every AI is busy', async () => {
    resetGeminiForTests();
    g.courses.push({ id: 'bio', name: 'Biology' });
    await syncClassroom(sql, U, 'manual', g.deps());
    const bytes = new Uint8Array(readFileSync(new URL('./fixtures/biology-syllabus.pdf', import.meta.url)));
    const r = await uploadDoc(sql, U, await cid('bio'), { name: 'Biology syllabus.pdf', mime: 'application/pdf', bytes }, g.deps());
    expect(r).toMatchObject({ applied: true });
    expect(await cats('bio')).toEqual([['Tests', 40], ['Labs', 35], ['Homework', 25]]);
    const [u] = await q`select text from course_uploads where name = 'Biology syllabus.pdf'`;
    expect(u.text).toMatch(/Dec 8 - Lab report 2 due by 11:59 pm/);
  });
});
