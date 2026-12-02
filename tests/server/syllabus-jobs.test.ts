// Automatic syllabus reading against a fake Google + Gemini and a real Postgres (`npm run test:db` first).
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeGoogle, work } from './fake-google';
import { syncClassroom } from '../../supabase/functions/_shared/classroom';
import { enqueueSyllabi, resetGeminiForTests, runSyllabusJobs } from '../../supabase/functions/_shared/docs';
import { seal, resetKeyForTests } from '../../supabase/functions/_shared/crypto';

process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
process.env.GEMINI_API_KEY = 'test-gemini-key';
resetKeyForTests();
const sql = postgres({ host: '/tmp', port: 54329, user: 'postgres', database: 'kestrel', onnotice: () => {} }) as never as Parameters<typeof syncClassroom>[0];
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

type Reply = { status: number; body: unknown };
const files: Record<string, { name: string; mimeType: string; text?: string }> = {
  'f-drv': { name: 'Driver Education Syllabus', mimeType: 'application/vnd.google-apps.document', text: DRIVER_ED },
  'f-notes': { name: 'Unit 1 Notes', mimeType: 'application/vnd.google-apps.document', text: 'Chapter 1 vocabulary and reading questions.' },
  'f-chem': { name: 'Chemistry Course Info', mimeType: 'application/pdf' },
};
let gemini: Reply[] = [];          // replies in order; when empty, `geminiDefault`
let geminiDefault: Reply = { status: 503, body: { error: { message: 'This model is currently experiencing high demand.' } } };
const geminiCalls: string[] = [];

const g = new FakeGoogle();
const base = g.fetch;
const reply = (body: unknown, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
g.fetch = async (input, init = {}) => {
  const url = new URL(String(input)), p = url.pathname;
  let m: RegExpExecArray | null;
  if (url.host === 'generativelanguage.googleapis.com') {
    if (p === '/v1beta/models') return reply({ models: ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro'].map(n => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) });
    if ((m = /^\/v1beta\/models\/([^:]+):generateContent$/.exec(p))) {
      geminiCalls.push(m[1]);
      const r = gemini.shift() ?? geminiDefault;
      return reply(r.body, r.status);
    }
  }
  if ((m = /^\/v1\/courses\/([^/]+)\/courseWorkMaterials$/.exec(p))) {
    const mats = m[1] === 'drv' ? [{ title: 'Start here', materials: [{ driveFile: { driveFile: { id: 'f-drv', title: 'Driver Education Syllabus' } } }, { driveFile: { driveFile: { id: 'f-notes', title: 'Unit 1 Notes' } } }] }]
      : m[1] === 'chem' ? [{ title: 'Course info', materials: [{ driveFile: { driveFile: { id: 'f-chem', title: 'Chemistry Course Info' } } }] }] : [];
    return reply({ courseWorkMaterial: mats });
  }
  if ((m = /^\/drive\/v3\/files\/([^/]+)(\/export)?$/.exec(p))) {
    const f = files[decodeURIComponent(m[1])];
    if (!f) return reply({ error: { message: 'File not found' } }, 404);
    if (m[2]) return new Response(f.text ?? '', { status: 200 });
    if (url.searchParams.get('alt') === 'media') return new Response(new Uint8Array([37, 80, 68, 70, 45, 49]), { status: 200 });
    return reply({ id: m[1], name: f.name, mimeType: f.mimeType, webViewLink: `https://drive.google.com/file/d/${m[1]}/view` });
  }
  return base(input, init);
};
const d = g.deps();
const run = () => runSyllabusJobs(sql, g.deps(), { until: Date.now() + 120_000, userId: U });
const job = async (sid: string) => (await q`select j.* from syllabus_jobs j join courses c on c.id = j.course_id where c.user_id = ${U} and c.source_id = ${sid}`)[0];
const policy = async (sid: string) => (await q`select g.* from grading_policies g join courses c on c.id = g.course_id where c.user_id = ${U} and c.source_id = ${sid}`)[0];
const cats = async (sid: string) => (await q`select x.name, x.weight::float as weight from grading_categories x join courses c on c.id = x.course_id where c.user_id = ${U} and c.source_id = ${sid} order by x.sort`).map(r => [r.name, r.weight]);
const due = (sid: string) => q`update syllabus_jobs set next_at = now() where course_id = (select id from courses where user_id = ${U} and source_id = ${sid})`;

let features: unknown = null;
beforeAll(async () => {
  features = (await q`select value from app_settings where key = 'features'`)[0]?.value ?? null;
  await q`insert into app_settings (key, value) values ('features', '{"syllabus_ai": true}'::jsonb)
    on conflict (key) do update set value = app_settings.value || '{"syllabus_ai": true}'::jsonb`;
  await q`delete from auth.users where id = ${U}`;
  await q`insert into auth.users (id, email) values (${U}, 'driver@school.edu')`;
  await q`insert into google_tokens (user_id, refresh_token_enc) values (${U}, ${await seal('rt-2')})`;
  await q`insert into integrations (user_id, service, status) values (${U}, 'classroom', 'connected'), (${U}, 'drive', 'connected')`;
  g.courses = [{ id: 'drv', name: 'Driver Education' }, { id: 'chem', name: 'Chemistry' }];
  g.works.set('drv', [work('drv', 'd1', 'Midterm Exam', { maxPoints: 100 }), work('drv', 'd2', 'Final Exam Review', { maxPoints: 50 })]);
  g.works.set('chem', [work('chem', 'c1', 'Lab 2: Density', { maxPoints: 20 })]);
  resetGeminiForTests();
});
afterAll(async () => {
  if (features == null) await q`delete from app_settings where key = 'features'`;
  else await q`update app_settings set value = ${q.json(features as never)} where key = 'features'`;
  await q.end();
});

describe('automatic syllabus reading', () => {
  it('queues every new class when it syncs', async () => {
    expect((await syncClassroom(sql, U, 'connect', d)).status).toBe('ok');
    expect((await job('drv')).status).toBe('pending');
    expect((await job('chem')).status).toBe('pending');
  });

  it('sets up a text syllabus even while every Gemini model is overloaded, and keeps retrying the PDF', async () => {
    const r = await run();
    expect(r.applied).toEqual(['Driver Education']);
    expect(geminiCalls).not.toContain('gemini-2.5-pro');                       // only Flash models are used
    expect(new Set(geminiCalls)).toEqual(new Set(['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-2.0-flash', 'gemini-2.0-flash-lite']));
    expect(await cats('drv')).toEqual([['Attendance', 25], ['Class Participation', 25], ['Midterm Exam', 25], ['Final Exam', 25]]);
    expect(await policy('drv')).toMatchObject({ method: 'weighted', source: 'extracted' });
    const sorted = await q`select a.title, x.name from assignments a join grading_categories x on x.id = a.category_id where a.user_id = ${U} order by a.title`;
    expect(sorted.map(s => [s.title, s.name])).toEqual([['Final Exam Review', 'Final Exam'], ['Midterm Exam', 'Midterm Exam']]);
    expect((await q`select title from notifications where user_id = ${U}`).map(n => n.title)).toEqual(['Grading set up: Driver Education']);
    expect((await job('drv')).status).toBe('done');

    // The PDF can only be read by Gemini: it waits and tries again, nothing is half-applied.
    const chem = await job('chem');
    expect(chem).toMatchObject({ status: 'pending', attempts: 1, tried: [] });
    expect(+chem.next_at).toBeGreaterThan(Date.now() + 60_000);
    expect(chem.last_error).toMatch(/busy|high demand|resting/);
    expect((await policy('chem')).method).toBe('unset');
  });

  it('gets through on a later try, moving on from a busy model to one that answers', async () => {
    resetGeminiForTests();
    geminiCalls.length = 0;
    await due('chem');
    gemini = [
      { status: 503, body: { error: { message: 'overloaded' } } },
      { status: 429, body: { error: { message: 'Quota exceeded', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '30s' }] } } },
      { status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify({ isGradingDocument: true, method: 'weighted', missing: 'zero',
        categories: [{ name: 'Tests', weight: 60, terms: ['test', 'exam'] }, { name: 'Labs', weight: 40, terms: ['lab'] }],
        scale: [{ letter: 'A', min: 90 }, { letter: 'B', min: 80 }, { letter: 'C', min: 70 }, { letter: 'F', min: 0 }] }) }] } }] } },
    ];
    const r = await run();
    expect(r.applied).toEqual(['Chemistry']);
    expect(geminiCalls).toHaveLength(3);
    expect(new Set(geminiCalls).size).toBe(3);                                   // a different model each time
    expect(await cats('chem')).toEqual([['Tests', 60], ['Labs', 40]]);
    expect(await policy('chem')).toMatchObject({ method: 'weighted', missing_policy: 'zero', source: 'extracted' });
    expect((await policy('chem')).scale.map((s: { letter: string }) => s.letter)).toEqual(['A', 'B', 'C', 'F']);
    expect((await q`select a.title, x.name from assignments a join grading_categories x on x.id = a.category_id where a.source_id = 'c1' and a.user_id = ${U}`)[0].name).toBe('Labs');
    expect((await job('chem')).status).toBe('done');
  });

  it('uses the full breakdown from the text when Gemini answers with only part of it', async () => {
    await q`update grading_policies set method = 'unset', source = 'manual' where course_id = (select id from courses where user_id = ${U} and source_id = 'drv')`;
    await q`delete from grading_categories where course_id = (select id from courses where user_id = ${U} and source_id = 'drv')`;
    await q`update syllabus_jobs set status = 'pending', next_at = now() where course_id = (select id from courses where user_id = ${U} and source_id = 'drv')`;
    resetGeminiForTests();
    geminiCalls.length = 0;
    gemini = [{ status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify({ isGradingDocument: true, method: 'weighted', missing: 'zero', categories: [{ name: 'Attendance', weight: 25 }] }) }] } }] } }];
    expect((await run()).applied).toEqual(['Driver Education']);
    expect(geminiCalls).toHaveLength(1);                                         // the text was enough; no second model needed
    expect(await cats('drv')).toEqual([['Attendance', 25], ['Class Participation', 25], ['Midterm Exam', 25], ['Final Exam', 25]]);
    expect(await policy('drv')).toMatchObject({ method: 'weighted', missing_policy: 'zero' });
    expect((await job('drv')).result).toMatch(/Gemini was incomplete/);
  });

  it('asks a second model when an answer is incomplete and there is no text to fall back on, and leaves it for review if still unclear', async () => {
    g.courses.push({ id: 'spa', name: 'Spanish' });
    files['f-spa'] = { name: 'Spanish Syllabus', mimeType: 'application/pdf' };
    const prev = g.fetch;
    g.fetch = async (input, init) => new URL(String(input)).pathname === '/v1/courses/spa/courseWorkMaterials'
      ? reply({ courseWorkMaterial: [{ title: 'Syllabus', materials: [{ driveFile: { driveFile: { id: 'f-spa', title: 'Spanish Syllabus' } } }] }] }) : prev(input, init);
    await syncClassroom(sql, U, 'manual', g.deps());
    resetGeminiForTests();
    geminiCalls.length = 0;
    const partial = { status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify({ isGradingDocument: true, method: 'weighted', categories: [{ name: 'Tests', weight: 50 }, { name: 'Homework' }] }) }] } }] } };
    gemini = [partial, partial];
    expect((await run()).applied).toEqual([]);
    expect(geminiCalls).toHaveLength(2);
    expect(new Set(geminiCalls).size).toBe(2);
    expect((await policy('spa')).method).toBe('unset');                         // never applied half a policy
    expect((await q`select title from notifications where user_id = ${U} and dedupe_key = ${'syllabus:review:' + (await job('spa')).course_id}`)).toHaveLength(1);
    expect(await job('spa')).toMatchObject({ status: 'done' });
  });

  it('never touches a class the student set up, and never sends the same file twice', async () => {
    await q`update grading_policies set method = 'points' where course_id = (select id from courses where user_id = ${U} and source_id = 'drv')`;
    g.courses.push({ id: 'art', name: 'Studio Art' });
    g.works.set('art', [work('art', 'a1', 'Sketchbook', { maxPoints: 10 })]);
    files['f-art'] = { name: 'Studio Art Syllabus', mimeType: 'application/vnd.google-apps.document', text: 'Studio Art. Grades are based on your portfolio and effort.' };
    const base2 = g.fetch;
    g.fetch = async (input, init) => {
      const p = new URL(String(input)).pathname;
      if (p === '/v1/courses/art/courseWorkMaterials') return reply({ courseWorkMaterial: [{ title: 'Syllabus', materials: [{ driveFile: { driveFile: { id: 'f-art', title: 'Studio Art Syllabus' } } }] }] });
      return base2(input, init);
    };
    await syncClassroom(sql, U, 'manual', g.deps());
    resetGeminiForTests();
    geminiCalls.length = 0;
    gemini = [{ status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify({ isGradingDocument: false, method: 'unknown', categories: [] }) }] } }] } }];
    await run();
    expect(geminiCalls).toHaveLength(1);
    expect(await job('art')).toMatchObject({ status: 'pending', tried: ['f-art'], searches: 1 });   // checks again in 2 days
    await due('art');
    await run();
    expect(geminiCalls).toHaveLength(1);                                         // the same file is never sent again
    expect(await job('art')).toMatchObject({ status: 'pending', searches: 2 });
    await enqueueSyllabi(sql, U);
    expect((await q`select count(*)::int as n from syllabus_jobs where user_id = ${U}`)[0].n).toBe(4);
    expect((await policy('drv')).method).toBe('points');
  });
});
