/**
 * Stage 2: reading course documents.
 *  - Syllabus: find likely files in the class (Classroom materials and assignment attachments), read one
 *    from Drive, send ONLY that document to Gemini, check the answer (core/syllabus) and save it for review.
 *  - Teacher gradebook: read a linked Google Sheet (or Doc) as CSV/text and match rows to the class's work.
 * Nothing here changes a grade or a grading policy. The student reviews and applies.
 */
import { unzipSync, strFromU8 } from 'fflate';
import type { Sql } from './db.ts';
import { accessToken, allPages, gbytes, gfetch, GoogleError, gtext, type Deps } from './google.ts';
import { optEnv } from './env.ts';
import { HttpError } from './http.ts';
import { APPLY_AT, chooseProposal, localGrading, looksLikeGrading, normalizeSyllabus, redact, syllabusScore, termsFor, SYLLABUS_PROMPT, SYLLABUS_SCHEMA, type Proposal } from './core/syllabus.ts';
import { backoffMinutes, cooldownFor, FALLBACK_MODELS, rankModels } from './core/gemini.ts';
import { DEFAULT_SCALE, guessCategory } from './core/grades.ts';
import { googleFileOf, parseGrades, parseSheet, SheetError, type Pasted } from './core/paste.ts';
import { similarity } from './core/work.ts';

const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const CLASSROOM = 'https://classroom.googleapis.com/v1';
const MAX_BYTES = 15_000_000;
const MAX_TEXT = 80_000;
const DAILY_AI_CALLS = 30;

export interface Candidate { fileId: string; title: string; url: string | null; score: number; from: string }

async function course(sql: Sql, userId: string, courseId: string) {
  const [c] = await sql`select id, name, source, source_id, gradebook_url from courses where id = ${courseId} and user_id = ${userId}`;
  if (!c) throw new HttpError(404, 'Class not found.');
  return c;
}

async function needDrive(sql: Sql, userId: string) {
  const [i] = await sql`select status from integrations where user_id = ${userId} and service = 'drive'`;
  if (!i || i.status !== 'connected') throw new HttpError(409, 'Connect Google Drive so Kestrel can open course files.');
}

/** Files in a class that might be the syllabus, most likely first. */
export async function candidates(sql: Sql, userId: string, courseId: string, d: Deps): Promise<Candidate[]> {
  const c = await course(sql, userId, courseId);
  const out = new Map<string, Candidate>();
  const add = (fileId: string, title: string, url: string | null, from: string) => {
    if (!fileId || out.has(fileId)) return;
    out.set(fileId, { fileId, title, url, score: syllabusScore(title, c.name), from });
  };
  if (c.source === 'classroom' && c.source_id) {
    const [conn] = await sql`select status from integrations where user_id = ${userId} and service = 'classroom'`;
    if (conn?.status === 'connected') {
      const token = await accessToken(sql, userId, d);
      type Mat = { title?: string; materials?: { driveFile?: { driveFile?: { id: string; title?: string; alternateLink?: string } } }[] };
      const mats = await allPages<Mat>(`${CLASSROOM}/courses/${c.source_id}/courseWorkMaterials?pageSize=100`, 'courseWorkMaterial', token, d, 10).catch(() => [] as Mat[]);
      for (const m of mats) for (const x of m.materials ?? []) {
        const f = x.driveFile?.driveFile;
        if (f?.id) add(f.id, f.title ?? m.title ?? 'Drive file', f.alternateLink ?? null, m.title ?? 'Class materials');
      }
    }
  }
  const work = await sql`select title, materials from assignments where course_id = ${courseId} and user_id = ${userId} and jsonb_array_length(materials) > 0`;
  for (const w of work) for (const m of w.materials as { type: string; title: string; url: string | null; driveId?: string }[])
    if (m.type === 'drive' && m.driveId) add(m.driveId, m.title, m.url, w.title);
  if (c.gradebook_url) { const g = googleFileOf(c.gradebook_url); if (g && g.kind === 'doc') add(g.id, 'Linked document', c.gradebook_url, 'Your link'); }
  return [...out.values()].sort((a, b) => b.score - a.score).slice(0, 25);
}

interface FileMeta { id: string; name: string; mimeType: string; size?: string; webViewLink?: string }

/** The document's contents in a form Gemini can take: plain text, or the PDF itself. */
async function readFile(fileId: string, token: string, d: Deps): Promise<{ meta: FileMeta; text?: string; pdf?: Uint8Array }> {
  const meta = await gfetch<FileMeta>(`${DRIVE}/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,webViewLink&supportsAllDrives=true`, token, d);
  const id = encodeURIComponent(fileId);
  const m = meta.mimeType;
  if (m === 'application/vnd.google-apps.document' || m === 'application/vnd.google-apps.presentation')
    return { meta, text: await gtext(`${DRIVE}/${id}/export?mimeType=text/plain`, token, d) };
  if (m === 'application/vnd.google-apps.spreadsheet') return { meta, text: await gtext(`${DRIVE}/${id}/export?mimeType=text/csv`, token, d) };
  if (m === 'application/pdf') return { meta, pdf: await gbytes(`${DRIVE}/${id}?alt=media&supportsAllDrives=true`, token, d, MAX_BYTES) };
  if (m === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    const zip = unzipSync(await gbytes(`${DRIVE}/${id}?alt=media&supportsAllDrives=true`, token, d, MAX_BYTES));
    const xml = zip['word/document.xml'];
    if (!xml) throw new HttpError(422, 'That Word file looks damaged.');
    return { meta, text: strFromU8(xml).replace(/<\/w:p>\s*<\/w:tc>/g, '\t').replace(/<\/w:tr>/g, '\n').replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, '\t').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, '\'') };
  }
  if (m.startsWith('text/')) return { meta, text: new TextDecoder().decode(await gbytes(`${DRIVE}/${id}?alt=media&supportsAllDrives=true`, token, d, MAX_BYTES)) };
  throw new HttpError(422, 'Kestrel can read Google Docs, PDFs, Word files and Slides. This file is a different kind.');
}

function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Every Flash model was busy, rate-limited or timed out. Worth trying again later. */
export class GeminiBusy extends Error {}
/** Every model refused this particular document (too big, unreadable). Trying again won't help. */
export class GeminiRejected extends Error {}

// Per function instance: which models exist, and which to leave alone for a while.
const cooling = new Map<string, number>();
let modelCache: { at: number; ttl: number; list: string[] } | null = null;
export function resetGeminiForTests() { cooling.clear(); modelCache = null; }

async function geminiModels(key: string, d: Pick<Deps, 'fetch'>): Promise<string[]> {
  if (modelCache && Date.now() - modelCache.at < modelCache.ttl) return modelCache.list;
  let found: string[] = [];
  try {
    const r = await d.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(8000) });
    if (r.ok) found = rankModels((await r.json())?.models ?? []);
  } catch { /* use the known list */ }
  const list = [...new Set([optEnv('GEMINI_MODEL'), ...found, ...FALLBACK_MODELS].filter(Boolean) as string[])].slice(0, 12);
  modelCache = { at: Date.now(), ttl: found.length ? 6 * 3600e3 : 10 * 60e3, list };
  return list;
}

/**
 * Ask Gemini for the grading policy in one document. Only that document (and the class name) is sent.
 * Rotates through every free Flash model (each has its own quota), skipping ones that are cooling down,
 * and makes up to three passes before `deadline`. Throws GeminiBusy when nothing got through in time.
 */
export async function askGemini(doc: { title: string; text?: string; pdf?: Uint8Array }, className: string, d: Pick<Deps, 'fetch'> & Partial<Pick<Deps, 'sleep'>>,
  o: { deadline?: number; exclude?: string[] } = {}): Promise<{ raw: unknown; model: string }> {
  const deadline = o.deadline ?? Date.now() + 55_000;
  const key = optEnv('GEMINI_API_KEY');
  if (!key) throw new HttpError(503, 'Syllabus reading isn\'t set up yet.');
  const header = `Class: ${className}\nDocument: ${doc.title}\n\n`;
  const parts = doc.pdf
    ? [{ inline_data: { mime_type: 'application/pdf', data: b64(doc.pdf) } }, { text: header + 'Read the attached PDF.' }]
    : [{ text: header + redact(doc.text ?? '').slice(0, MAX_TEXT) }];
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: SYLLABUS_PROMPT }] },
    contents: [{ role: 'user', parts }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: SYLLABUS_SCHEMA, temperature: 0 },
  });
  const models = await geminiModels(key, d);
  const refused = new Set<string>(o.exclude ?? []);
  const excluded = refused.size;
  let last = '', tried = 0;
  for (let pass = 0; pass < 3; pass++) {
    if (pass) {
      const wait = pass === 1 ? 3000 : 8000;
      if (Date.now() + wait + 6000 > deadline) break;
      await (d.sleep ?? sleep)(wait);
    }
    for (const model of models) {
      if (refused.has(model) || (cooling.get(model) ?? 0) > Date.now()) continue;
      const left = deadline - Date.now();
      if (left < 5000) break;
      tried++;
      let r: Response, j: { candidates?: { content?: { parts?: { text?: string }[] } }[]; error?: { message?: string; details?: unknown[] } };
      try {
        r = await d.fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body, signal: AbortSignal.timeout(Math.min(45_000, left)) });
        j = await r.json().catch(() => ({}));
      } catch (e) {
        cooling.set(model, Date.now() + 15_000);
        last = `${model}: ${(e as Error).name === 'TimeoutError' ? 'timed out' : 'network error'}`;
        continue;
      }
      if (r.ok) {
        const text = j?.candidates?.[0]?.content?.parts?.map(p => p.text ?? '').join('') ?? '';
        try { return { raw: JSON.parse(text), model }; } catch { last = `${model}: unreadable answer`; continue; }
      }
      const msg = j?.error?.message ?? String(r.status);
      if ((r.status === 400 || r.status === 401 || r.status === 403) && /api.?key|API_KEY|has not been used|is disabled|permission/i.test(msg))
        throw new HttpError(503, 'The Gemini key isn\'t working. Check GEMINI_API_KEY in Supabase.');
      const cd = cooldownFor(r.status, j?.error);
      if (cd) cooling.set(model, Date.now() + cd);
      else if (r.status === 400) refused.add(model);
      last = `${model}: ${msg.slice(0, 160)}`;
    }
  }
  if (tried > 0 && refused.size - excluded >= tried) throw new GeminiRejected(last);
  throw new GeminiBusy(last || 'every Gemini model is resting after recent errors');
}

async function aiCapped(sql: Sql, userId: string): Promise<boolean> {
  const [u] = await sql`select calls from ai_usage where user_id = ${userId} and day = current_date`;
  return (u?.calls ?? 0) >= DAILY_AI_CALLS;
}
const aiCount = (sql: Sql, userId: string) =>
  sql`insert into ai_usage (user_id, calls) values (${userId}, 1) on conflict (user_id, day) do update set calls = ai_usage.calls + 1`;

/** Read one file as the class's syllabus and save what was found for the student to review. */
export async function readSyllabus(sql: Sql, userId: string, courseId: string, fileId: string, d: Deps): Promise<{ id: string; status: string; proposal: Proposal | null; title: string; url: string | null }> {
  const [flags] = await sql`select value from app_settings where key = 'features'`;
  if (!flags?.value?.syllabus_ai) throw new HttpError(403, 'Syllabus reading is turned off.');
  const c = await course(sql, userId, courseId);
  await needDrive(sql, userId);
  const token = await accessToken(sql, userId, d);
  let doc;
  try { doc = await readFile(fileId, token, d); }
  catch (e) {
    if (e instanceof GoogleError && (e.status === 404 || e.kind === 'permission')) throw new HttpError(404, 'Kestrel can\'t open that file. It may not be shared with you.');
    throw e;
  }
  if (doc.text != null && doc.text.trim().length < 40) throw new HttpError(422, 'That file has almost no text to read.');
  const local = doc.text ? localGrading(doc.text) : null;
  let proposal: Proposal | null;
  if (await aiCapped(sql, userId)) {
    if (!local) throw new HttpError(429, `That's ${DAILY_AI_CALLS} documents today. Try again tomorrow.`);
    proposal = local;
  } else {
    try {
      const { raw } = await askGemini({ title: doc.meta.name, text: doc.text, pdf: doc.pdf }, c.name, d, { deadline: Date.now() + 50_000 });
      await aiCount(sql, userId);
      proposal = chooseProposal(normalizeSyllabus(raw), local);
    } catch (e) {
      if (local && (e instanceof GeminiBusy || e instanceof GeminiRejected || (e instanceof HttpError && e.status === 503))) proposal = local;
      else if (e instanceof GeminiBusy) {
        await queueSyllabus(sql, userId, courseId, fileId);
        throw new HttpError(503, 'Gemini is busy right now. Kestrel will keep trying this file in the background and set up the class when it gets through.');
      } else if (e instanceof GeminiRejected) throw new HttpError(422, 'Gemini couldn\'t read this file. Try another one.');
      else throw e;
    }
  }
  const status = proposal ? 'ok' : 'not_found';
  const [row] = await sql`insert into doc_reads (user_id, course_id, kind, file_id, file_title, file_url, status, result)
    values (${userId}, ${courseId}, 'syllabus', ${fileId}, ${doc.meta.name.slice(0, 300)}, ${doc.meta.webViewLink ?? null}, ${status}, ${sql.json((proposal ?? {}) as never)})
    returning id`;
  await sql`insert into app_events (user_id, name, props) values (${userId}, 'syllabus.read', ${sql.json({ found: !!proposal, local: proposal === local && !!local } as never)})`;
  return { id: row.id, status, proposal, title: doc.meta.name, url: doc.meta.webViewLink ?? null };
}

// ---------------------------------------------------------------------------
// Automatic syllabus reading
// ---------------------------------------------------------------------------

const MAX_FILES_PER_CLASS = 8;
const MAX_SEARCHES = 8;

/** Make sure every Classroom class without a grading setup has a job. Cheap; called on every sync. */
export async function enqueueSyllabi(sql: Sql, userId: string): Promise<void> {
  await sql`insert into syllabus_jobs (course_id, user_id)
    select c.id, c.user_id from courses c join grading_policies g on g.course_id = c.id
    where c.user_id = ${userId} and c.source = 'classroom' and not c.archived and g.method = 'unset'
    on conflict (course_id) do update set status = 'pending', next_at = now(), updated_at = now()
      where syllabus_jobs.status = 'skipped'`;
}

/** A file the student picked by hand while Gemini was busy: try it first, soon. */
export async function queueSyllabus(sql: Sql, userId: string, courseId: string, fileId: string | null): Promise<void> {
  await sql`insert into syllabus_jobs (course_id, user_id, prefer_file, next_at) values (${courseId}, ${userId}, ${fileId}, now() + interval '2 minutes')
    on conflict (course_id) do update set status = 'pending', prefer_file = coalesce(excluded.prefer_file, syllabus_jobs.prefer_file),
      tried = array_remove(syllabus_jobs.tried, ${fileId ?? ''}), next_at = least(syllabus_jobs.next_at, excluded.next_at), updated_at = now()`;
}

/** Jobs for this student that will run now (Drive connected) or are stuck waiting for Drive. */
export async function syllabusStatus(sql: Sql, userId: string): Promise<{ reading: number; needsDrive: boolean }> {
  const [r] = await sql`select count(*) filter (where j.status in ('pending', 'running') and j.next_at <= now() + interval '1 minute')::int as due,
      bool_or(coalesce(i.status, '') = 'connected') as drive
    from syllabus_jobs j left join integrations i on i.user_id = j.user_id and i.service = 'drive'
    where j.user_id = ${userId}`;
  const due = r?.due ?? 0;
  return { reading: r?.drive ? due : 0, needsDrive: due > 0 && !r?.drive };
}

type Job = { course_id: string; user_id: string; attempts: number; searches: number; tried: string[]; prefer_file: string | null };

/**
 * Work through due jobs until `until` (epoch ms). Safe to run from several places at once: each job is
 * claimed with a lock. Once Gemini is busy everywhere, the rest of the run only sets up classes whose
 * syllabus text is clear enough on its own; the others wait for the next try.
 */
export async function runSyllabusJobs(sql: Sql, d: Deps, o: { until: number; userId?: string; maxDocs?: number }): Promise<{ applied: string[]; ran: number }> {
  const out = { applied: [] as string[], ran: 0 };
  const [flags] = await sql`select value from app_settings where key = 'features'`;
  if (!flags?.value?.syllabus_ai) return out;
  const budget = { docs: o.maxDocs ?? 8, geminiDown: false };
  while (Date.now() < o.until - 20_000 && budget.docs > 0) {
    const [job] = await sql`update syllabus_jobs j set status = 'running', locked_until = now() + interval '4 minutes', updated_at = now()
      where j.course_id = (
        select s.course_id from syllabus_jobs s
        join integrations i on i.user_id = s.user_id and i.service = 'drive' and i.status = 'connected'
        join profiles p on p.id = s.user_id and p.status = 'active'
        where (s.status = 'pending' or (s.status = 'running' and s.locked_until < now())) and s.next_at <= now()
          ${o.userId ? sql`and s.user_id = ${o.userId}` : sql``}
        order by s.next_at limit 1 for update of s skip locked)
      returning j.course_id, j.user_id, j.attempts, j.searches, j.tried, j.prefer_file`;
    if (!job) break;
    out.ran++;
    let r: { applied?: string; stop?: boolean };
    try { r = await runJob(sql, job as unknown as Job, d, o.until, budget); }
    catch (e) {
      const msg = (e as Error).message ?? String(e);
      await sql`update syllabus_jobs set status = 'pending', attempts = attempts + 1, next_at = now() + make_interval(mins => ${backoffMinutes(job.attempts + 1)}),
        last_error = ${msg.slice(0, 500)}, locked_until = null, updated_at = now() where course_id = ${job.course_id}`;
      await sql`insert into error_logs (severity, category, service, user_id, message) values ('warning', 'import', 'gemini', ${job.user_id}, ${('Auto syllabus: ' + msg).slice(0, 2000)})`.catch(() => {});
      r = {};
    }
    if (r.applied) out.applied.push(r.applied);
    if (r.stop) break;
  }
  return out;
}

async function runJob(sql: Sql, job: Job, d: Deps, until: number, budget: { docs: number; geminiDown: boolean }): Promise<{ applied?: string; stop?: boolean }> {
  const id = job.course_id, userId = job.user_id;
  const finish = (status: string, result: string) =>
    sql`update syllabus_jobs set status = ${status}, result = ${result.slice(0, 300)}, locked_until = null, updated_at = now() where course_id = ${id}`;
  const later = (minutes: number, err: string | null, busy: boolean) =>
    sql`update syllabus_jobs set status = 'pending', attempts = attempts + ${busy ? 1 : 0}, next_at = now() + make_interval(mins => ${minutes}),
      last_error = ${err ? err.slice(0, 500) : null}, locked_until = null, updated_at = now() where course_id = ${id}`;
  const markTried = async (fileId: string) => {
    job.tried = [...job.tried, fileId];
    await sql`update syllabus_jobs set tried = array_append(tried, ${fileId}), prefer_file = case when prefer_file = ${fileId} then null else prefer_file end where course_id = ${id}`;
  };

  const [c] = await sql`select c.id, c.name, c.archived, g.method, (select count(*)::int from grading_categories x where x.course_id = c.id) as ncat
    from courses c join grading_policies g on g.course_id = c.id where c.id = ${id} and c.user_id = ${userId}`;
  if (!c || c.archived || c.method !== 'unset') { await finish('skipped', 'Grading was already set up.'); return {}; }

  const cands = await candidates(sql, userId, id, d);
  if (job.prefer_file && !cands.some(x => x.fileId === job.prefer_file)) cands.unshift({ fileId: job.prefer_file, title: 'Chosen file', url: null, score: 99, from: 'You' });
  const todo = cands
    .map(x => (x.fileId === job.prefer_file ? { ...x, score: 99 } : x))
    .filter(x => !job.tried.includes(x.fileId) && x.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  if (!todo.length) {
    const n = job.searches + 1;
    if (n >= MAX_SEARCHES || job.tried.length >= MAX_FILES_PER_CLASS) await finish('none', 'No syllabus with a grading policy was found in this class.');
    else await sql`update syllabus_jobs set status = 'pending', searches = ${n}, next_at = now() + interval '2 days', locked_until = null, updated_at = now() where course_id = ${id}`;
    return {};
  }

  const token = await accessToken(sql, userId, d);
  for (const f of todo) {
    if (Date.now() > until - 15_000 || budget.docs <= 0) { await later(0, null, false); return { stop: true }; }
    let doc: Awaited<ReturnType<typeof readFile>>;
    try { doc = await readFile(f.fileId, token, d); }
    catch (e) {
      if (e instanceof GoogleError && e.kind === 'auth') throw e;
      await markTried(f.fileId); continue;   // not shared with the student, deleted, or a kind Kestrel can't read
    }
    if (doc.text != null && (doc.text.trim().length < 40 || !looksLikeGrading(doc.text))) { await markTried(f.fileId); continue; }

    const local = doc.text ? localGrading(doc.text) : null;
    let ai: Proposal | null = null;
    const models: string[] = [];
    if (budget.geminiDown) {
      // Gemini was busy everywhere a moment ago in this run: don't wait on it again, use the text if it's enough.
      if (!local) { await later(backoffMinutes(job.attempts + 1), 'Gemini was busy', true); return {}; }
    } else if (await aiCapped(sql, userId)) {
      if (!local) { await later(minutesToTomorrow(), 'Daily document limit reached', false); return {}; }
    } else {
      // Up to two Gemini answers from different models; a second only when the first was incomplete and there's no text fallback.
      for (let ask = 0; ask < 2; ask++) {
        if (ask === 1 && (local || (ai && ai.confidence >= APPLY_AT) || budget.docs <= 0 || Date.now() > until - 30_000)) break;
        budget.docs--;
        try {
          const r = await askGemini({ title: doc.meta.name, text: doc.text, pdf: doc.pdf }, c.name, d, { deadline: Math.min(until - 10_000, Date.now() + 60_000), exclude: models });
          models.push(r.model);
          await aiCount(sql, userId);
          const p = normalizeSyllabus(r.raw);
          if (p && (!ai || p.confidence > ai.confidence)) ai = p;
          if (!p && ask === 0) break;   // "not a grading document": a second opinion isn't worth the quota
        } catch (e) {
          const busy = e instanceof GeminiBusy, config = e instanceof HttpError && e.status === 503;
          if (!busy && !config && !(e instanceof GeminiRejected)) throw e;
          if (ask === 1) break;
          if (busy || config) budget.geminiDown = true;
          if (!local) {
            if (e instanceof GeminiRejected) break;
            await later(config ? 360 : backoffMinutes(job.attempts + 1), (e as Error).message, true);
            return {};
          }
          break;
        }
      }
    }
    const proposal = chooseProposal(ai, local);
    const how: 'ai' | 'text' = proposal && proposal === ai ? 'ai' : 'text';
    if (!proposal) {
      await markTried(f.fileId);
      await saveRead(sql, userId, id, f.fileId, doc.meta, 'not_found', {});
      continue;
    }
    const meta = doc.meta;
    if (proposal.confidence >= APPLY_AT && c.ncat === 0 && await applyProposal(sql, userId, id, proposal, meta.webViewLink ?? null, how)) {
      await saveRead(sql, userId, id, f.fileId, meta, 'applied', proposal);
      await notifySetUp(sql, userId, c.id, c.name, meta.name, proposal);
      await finish('done', `Set up from "${meta.name}" (${how === 'ai' ? models.join(', ') : models.length ? 'text; Gemini was incomplete' : 'text'}).`);
      await sql`insert into app_events (user_id, name, props) values (${userId}, 'syllabus.auto', ${sql.json({ method: proposal.method, categories: proposal.categories.length, how, models } as never)})`;
      return { applied: c.name };
    }
    // Found something, but not sure enough (or the class already has categories): leave it for the student.
    await saveRead(sql, userId, id, f.fileId, meta, 'ok', proposal);
    await notify(sql, userId, 'syllabus', `Check the grading for ${c.name}`,
      `Kestrel read "${meta.name}" but parts were unclear. Open the class and choose Read the syllabus to review it.`, `/grades/${c.id}`, `syllabus:review:${c.id}`);
    await finish('done', 'Found a policy that needs review.');
    return {};
  }
  await sql`update syllabus_jobs set status = 'pending', next_at = now(), locked_until = null, updated_at = now() where course_id = ${id}`;
  return {};
}

function minutesToTomorrow(): number {
  const now = new Date(), next = new Date(now);
  next.setUTCHours(24, 5, 0, 0);
  return Math.ceil((+next - +now) / 60_000);
}

async function saveRead(sql: Sql, userId: string, courseId: string, fileId: string, meta: FileMeta, status: string, result: unknown) {
  await sql`insert into doc_reads (user_id, course_id, kind, file_id, file_title, file_url, status, result)
    values (${userId}, ${courseId}, 'syllabus', ${fileId}, ${meta.name.slice(0, 300)}, ${meta.webViewLink ?? null}, ${status}, ${sql.json(result as never)})`;
}

async function notify(sql: Sql, userId: string, kind: string, title: string, body: string, url: string, key: string) {
  const [p] = await sql`select prefs from profiles where id = ${userId}`;
  if ((p?.prefs?.notifications ?? {})[kind] === false) return;
  await sql`insert into notifications (user_id, kind, title, body, url, dedupe_key) values (${userId}, ${kind}, ${title.slice(0, 200)}, ${body}, ${url}, ${key})
    on conflict (user_id, dedupe_key) do nothing`;
}

function notifySetUp(sql: Sql, userId: string, courseId: string, name: string, file: string, p: Proposal) {
  const cats = p.method === 'points' ? 'Total points'
    : p.method === 'standards' ? p.categories.map(x => `${x.name} ×${x.multiplier ?? 1}`).join(', ')
    : p.categories.map(x => `${x.name} ${x.weight ?? '?'}%`).join(', ');
  return notify(sql, userId, 'syllabus', `Grading set up: ${name}`, `${cats}. From "${file}". Tap to check it.`.slice(0, 400), `/grades/${courseId}`, `syllabus:set:${courseId}:${Date.now()}`);
}

/**
 * Set up a class's grading from a proposal: categories, method, scale, missing-work rule, then sort
 * the class's work into the new categories. Only when the class is still unset, checked inside the
 * transaction, so a student's own setup is never overwritten. Work the student sorted by hand stays put.
 */
async function applyProposal(sql: Sql, userId: string, courseId: string, p: Proposal, url: string | null, how: 'ai' | 'text'): Promise<boolean> {
  const method = p.method === 'unknown' ? 'weighted' : p.method;
  const scale = p.scale?.map(s => ({ ...s, gpa: DEFAULT_SCALE.find(x => x.letter === s.letter)?.gpa ?? null })) ?? null;
  const notes = [...(how === 'text' ? ['Read from the grade breakdown in the syllabus.'] : []), ...p.notes].join('\n') || null;
  return await sql.begin(async tx => {
    const [pol] = await tx`select method from grading_policies where course_id = ${courseId} and user_id = ${userId} for update`;
    if (!pol || pol.method !== 'unset') return false;
    const made: { id: string; name: string; match_terms: string[] }[] = [];
    for (const [i, cat] of p.categories.entries()) {
      const terms = cat.terms.length ? cat.terms : termsFor(cat.name);
      const [row] = await tx`insert into grading_categories (user_id, course_id, name, weight, multiplier, drop_lowest, is_extra_credit, match_terms, sort)
        values (${userId}, ${courseId}, ${cat.name}, ${method === 'weighted' ? cat.weight : null}, ${cat.multiplier ?? 1}, ${cat.dropLowest}, ${cat.extraCredit}, ${terms}, ${i})
        on conflict (course_id, name) do update set weight = excluded.weight, multiplier = excluded.multiplier, match_terms = excluded.match_terms
        returning id, name, match_terms`;
      made.push(row as never);
    }
    await tx`update grading_policies set method = ${method}, source = 'extracted', confidence = ${p.confidence}, document_url = ${url}, notes = ${notes},
        ${scale ? tx`scale = ${tx.json(scale as never)},` : tx``}
        ${p.missing !== 'unknown' ? tx`missing_policy = ${p.missing},` : tx``}
        ${method === 'standards' ? tx`category_average = 'mean',` : tx``}
        updated_at = now()
      where course_id = ${courseId}`;
    if (made.length) {
      const work = await tx`select id, title from assignments where course_id = ${courseId} and user_id = ${userId} and counts_for_grade
        and (category_source is null or category_source = 'auto')`;
      const cats = made.map(m => ({ id: m.id, name: m.name, matchTerms: m.match_terms }));
      for (const a of work) {
        const cid = guessCategory(a.title, cats);
        if (cid) await tx`update assignments set category_id = ${cid}, category_source = 'auto' where id = ${a.id}`;
      }
    }
    return true;
  }) as boolean;
}

export interface GradebookRow extends Pasted { match: { id: string; title: string } | null; current: { earned: number | null; possible: number | null } | null; change: 'new' | 'changed' | 'same' }

/** Read the teacher's linked Google Sheet (or Doc) and line its rows up with this class's work. */
export async function readGradebook(sql: Sql, userId: string, courseId: string, d: Deps): Promise<{ rows: GradebookRow[]; title: string }> {
  const c = await course(sql, userId, courseId);
  const f = googleFileOf(c.gradebook_url);
  if (!f) throw new HttpError(422, 'Kestrel can only read a Google Sheet or Doc. For other gradebook sites, copy the grades and use Paste grades.');
  await needDrive(sql, userId);
  const token = await accessToken(sql, userId, d);
  let text: string, title = 'Teacher\'s gradebook';
  try {
    const meta = await gfetch<FileMeta>(`${DRIVE}/${f.id}?fields=id,name,mimeType&supportsAllDrives=true`, token, d);
    title = meta.name;
    if (meta.mimeType === 'application/vnd.google-apps.spreadsheet')
      text = await gtext(f.gid ? `https://docs.google.com/spreadsheets/d/${f.id}/export?format=csv&gid=${f.gid}` : `${DRIVE}/${f.id}/export?mimeType=text/csv`, token, d);
    else if (meta.mimeType === 'application/vnd.google-apps.document') text = await gtext(`${DRIVE}/${f.id}/export?mimeType=text/plain`, token, d);
    else throw new HttpError(422, 'That link isn\'t a Google Sheet or Doc.');
  } catch (e) {
    if (e instanceof GoogleError && (e.status === 404 || e.kind === 'permission')) throw new HttpError(404, 'Kestrel can\'t open that sheet. Your teacher may not have shared it with your account.');
    throw e;
  }
  let parsed: Pasted[];
  try { parsed = f.kind === 'sheet' ? parseSheet(text) : parseGrades(text); }
  catch (e) { if (e instanceof SheetError) throw new HttpError(422, e.message); throw e; }
  const work = await sql`select a.id, a.title, g.points_earned, g.points_possible from assignments a
    left join grades g on g.assignment_id = a.id where a.course_id = ${courseId} and a.user_id = ${userId} and not a.hidden`;
  const rows: GradebookRow[] = parsed.map(p => {
    const best = work.map(w => ({ w, s: similarity(w.title, p.title) })).sort((a, b) => b.s - a.s)[0];
    const m = best && best.s >= 0.6 ? best.w : null;
    const cur = m ? { earned: m.points_earned == null ? null : Number(m.points_earned), possible: m.points_possible == null ? null : Number(m.points_possible) } : null;
    const change = !m || cur!.earned == null ? 'new' : cur!.earned === p.earned && (cur!.possible == null || cur!.possible === p.possible) ? 'same' : 'changed';
    return { ...p, match: m ? { id: m.id, title: m.title } : null, current: cur, change };
  });
  await sql`update courses set gradebook_checked_at = now() where id = ${courseId}`;
  return { rows, title };
}

/** Scheduled: tell a student when their teacher's sheet has grades Kestrel doesn't. Never changes grades. */
export async function checkGradebooks(sql: Sql, userId: string, d: Deps): Promise<number> {
  const due = await sql`select c.id, c.name from courses c join integrations i on i.user_id = c.user_id and i.service = 'drive' and i.status = 'connected'
    where c.user_id = ${userId} and c.gradebook_url ~* 'docs\\.google\\.com/(spreadsheets|document)/d/' and not c.archived
      and (c.gradebook_checked_at is null or c.gradebook_checked_at < now() - interval '6 hours') limit 5`;
  let n = 0;
  for (const c of due) {
    try {
      const { rows } = await readGradebook(sql, userId, c.id, d);
      const diff = rows.filter(r => r.change !== 'same');
      if (!diff.length) continue;
      const key = 'gradebook:' + c.id + ':' + diff.map(r => `${r.title}=${r.earned}/${r.possible}`).sort().join('|').slice(0, 400);
      await sql`insert into notifications (user_id, kind, title, body, url, dedupe_key)
        values (${userId}, 'gradebook', ${`New grades in your teacher's sheet: ${c.name}`}, ${`${diff.length} to review`}, ${'/grades/' + c.id}, ${key})
        on conflict (user_id, dedupe_key) do nothing`;
      n++;
    } catch (e) {
      await sql`update courses set gradebook_checked_at = now() where id = ${c.id}`;
      await sql`insert into error_logs (severity, category, service, user_id, message) values ('warning', 'import', 'drive', ${userId}, ${('Gradebook sheet: ' + (e as Error).message).slice(0, 2000)})`;
    }
  }
  return n;
}
