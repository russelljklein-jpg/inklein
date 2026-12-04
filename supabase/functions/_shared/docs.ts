/**
 * Stage 2: reading course documents.
 *  - Syllabus: find likely files in the class (Classroom materials and assignment attachments), read one
 *    from Drive, send ONLY that document to Gemini, check the answer (core/syllabus) and save it for review.
 *  - Teacher gradebook: read a linked Google Sheet (or Doc) as CSV/text and match rows to the class's work.
 * Nothing here changes a grade or a grading policy. The student reviews and applies.
 */
import { unzipSync, strFromU8 } from 'fflate';
import { logError, type Sql } from './db.ts';
import { accessToken, allPages, GoogleError, type Deps } from './google.ts';
import { kindOfUrl, NotGoogleFile, readGoogle, revisionOf } from './gdocs.ts';
import { optEnv } from './env.ts';
import { deadlinesFor } from './classtimes.ts';
import { AiBusy, AiRejected, askOther, logCall, providers, type Provider } from './ai.ts';
import { HttpError } from './http.ts';
import { APPLY_AT, chooseProposal, localGrading, looksLikeGrading, looksLikeSchedule, normalizeItems, normalizeSyllabus, policySig, redact, sameItem, schoolYearOf, syllabusScore, termsFor,
  SYLLABUS_PROMPT, SYLLABUS_SCHEMA, type DocItem, type Proposal } from './core/syllabus.ts';
import { backoffMinutes, cooldownFor, FALLBACK_MODELS, rankModels, tryOrder } from './core/gemini.ts';
import { DEFAULT_SCALE, guessCategory } from './core/grades.ts';
import { googleFileOf, gradebookScore, parseGrades, parseSheet, SheetError, type Pasted } from './core/paste.ts';
import { estimateMinutes, guessDifficulty, guessImportance, guessKind, similarity } from './core/work.ts';

const CLASSROOM = 'https://classroom.googleapis.com/v1';
const MAX_BYTES = 15_000_000;
const MAX_TEXT = 80_000;
const DAILY_AI_CALLS = 30;

export interface Candidate { fileId: string; title: string; url: string | null; score: number; from: string; where: 'materials' | 'announcement' | 'assignment' | 'link' }

async function course(sql: Sql, userId: string, courseId: string) {
  const [c] = await sql`select id, name, source, source_id, gradebook_url from courses where id = ${courseId} and user_id = ${userId}`;
  if (!c) throw new HttpError(404, 'Class not found.');
  return c;
}

async function needDrive(sql: Sql, userId: string) {
  const [i] = await sql`select status from integrations where user_id = ${userId} and service = 'drive'`;
  if (!i || i.status !== 'connected') throw new HttpError(409, 'Connect Google Docs and Sheets so Inklein can open course files.');
}

type GMat = { driveFile?: { driveFile?: { id: string; title?: string; alternateLink?: string } }; link?: { url: string; title?: string } };

/** Files in a class that might be the syllabus, course expectations or a schedule, most likely first. */
export async function candidates(sql: Sql, userId: string, courseId: string, d: Deps, token?: string): Promise<Candidate[]> {
  const c = await course(sql, userId, courseId);
  const out = new Map<string, Candidate>();
  const links: { title: string; url: string }[] = [];   // every link seen, for finding the teacher's gradebook
  const add = (fileId: string, title: string, url: string | null, from: string, where: Candidate['where']) => {
    if (!fileId || out.has(fileId)) return;
    out.set(fileId, { fileId, title, url, score: syllabusScore(title, c.name), from, where });
  };
  const addMats = (mats: GMat[] | undefined, from: string, where: Candidate['where']) => {
    for (const x of mats ?? []) {
      const f = x.driveFile?.driveFile;
      if (f?.id) { add(f.id, f.title ?? from ?? 'Drive file', f.alternateLink ?? null, from, where); if (f.alternateLink) links.push({ title: f.title ?? from, url: f.alternateLink }); }
      else if (x.link?.url) { links.push({ title: x.link.title || from, url: x.link.url }); const g = googleFileOf(x.link.url); if (g) add(g.id, x.link.title ?? from, x.link.url, from, where); }
    }
  };
  if (c.source === 'classroom' && c.source_id) {
    const [conn] = await sql`select status from integrations where user_id = ${userId} and service = 'classroom'`;
    if (conn?.status === 'connected') {
      token ??= await accessToken(sql, userId, d);
      type Mat = { title?: string; materials?: GMat[] };
      type Ann = { text?: string; materials?: GMat[] };
      const [mats, anns] = await Promise.all([
        allPages<Mat>(`${CLASSROOM}/courses/${c.source_id}/courseWorkMaterials?pageSize=100`, 'courseWorkMaterial', token, d, 10).catch(() => [] as Mat[]),
        allPages<Ann>(`${CLASSROOM}/courses/${c.source_id}/announcements?pageSize=50`, 'announcements', token, d, 4).catch(() => [] as Ann[]),
      ]);
      for (const m of mats) addMats(m.materials, m.title ?? 'Class materials', 'materials');
      for (const an of anns) {
        addMats(an.materials, (an.text ?? 'Announcement').split('\n')[0].slice(0, 80), 'announcement');
        // Links typed into an announcement ("Grades are posted here: https://..."), titled by their own line.
        for (const ln of (an.text ?? '').split('\n')) for (const u of ln.match(/https?:\/\/[^\s)>\]]+/g) ?? []) links.push({ title: ln.replace(u, '').trim().slice(0, 120) || 'Announcement link', url: u });
      }
    }
  }
  const work = await sql`select title, materials from assignments where course_id = ${courseId} and user_id = ${userId} and source = 'classroom' and jsonb_array_length(materials) > 0`;
  for (const w of work) for (const m of w.materials as { type: string; title: string; url: string | null; driveId?: string }[]) {
    if (m.type === 'drive' && m.driveId) add(m.driveId, m.title, m.url, w.title, 'assignment');
    else if (m.type === 'link') { const g = googleFileOf(m.url); if (g) add(g.id, m.title, m.url, w.title, 'assignment'); }
    if (m.url) links.push({ title: m.title || w.title, url: m.url });
  }
  await adoptGradebook(sql, userId, { id: c.id as string, gradebook_url: (c.gradebook_url as string | null) ?? null }, links);
  if (c.gradebook_url) { const g = googleFileOf(c.gradebook_url); if (g && g.kind === 'doc') add(g.id, 'Linked document', c.gradebook_url, 'Your link', 'link'); }
  return [...out.values()].sort((a, b) => b.score - a.score).slice(0, 40);
}

/**
 * The teacher's gradebook, found among the class's links: kept on the class so it shows as a link and (for a
 * Google Sheet) is read on every sync. A link the student set is never replaced; one Inklein found is replaced
 * only by a likelier one.
 */
async function adoptGradebook(sql: Sql, userId: string, c: { id: string; gradebook_url: string | null }, links: { title: string; url: string }[]) {
  const best = links.map(l => ({ ...l, s: gradebookScore(l.title, l.url) })).filter(l => l.s >= 6).sort((a, b) => b.s - a.s)[0];
  if (!best || best.url === c.gradebook_url) return;
  const [cur] = await sql`select gradebook_source, gradebook_title, gradebook_url from courses where id = ${c.id}`;
  if (cur?.gradebook_url && (cur.gradebook_source !== 'found' || gradebookScore(cur.gradebook_title ?? '', cur.gradebook_url) >= best.s)) return;
  await sql`update courses set gradebook_url = ${best.url.slice(0, 1000)}, gradebook_source = 'found', gradebook_title = ${best.title.slice(0, 200)}, gradebook_checked_at = null where id = ${c.id}`;
  const [k] = await sql`select name from courses where id = ${c.id}`;
  const sheet = googleFileOf(best.url)?.kind === 'sheet';
  await notify(sql, userId, 'gradebook', `Found the gradebook for ${k?.name ?? 'a class'}`,
    sheet ? 'Inklein checks it on every sync and fills in grades Classroom doesn\'t have.' : 'It\'s linked on the class page. Grades from that site can be pasted in.', `/grades/${c.id}`, `gradebook:found:${c.id}:${best.url.slice(0, 200)}`);
}

interface FileMeta { id: string; name: string; mimeType: string; size?: string; webViewLink?: string; modifiedTime?: string; rev?: string }

/** A PDF or Word file in Drive: Inklein can't open it without the read-any-file Drive permission, so it's uploaded instead. */
export const UPLOAD_IT = 'This is a PDF or Word file, which Inklein can\'t open from Drive. Download it from Classroom and upload it here.';

/** The document's contents in a form Gemini can take: plain text, or the PDF itself. */
/**
 * The words in a PDF, when it has real text (not a scan). Reading text is faster and cheaper than sending
 * the whole PDF to an AI, and lets Inklein's own reader find the grade breakdown first. Null for scans.
 */
export async function pdfText(bytes: Uint8Array): Promise<string | null> {
  try {
    const { extractText, getDocumentProxy } = await import('unpdf');
    const doc = await getDocumentProxy(new Uint8Array(bytes));
    const { text } = await extractText(doc, { mergePages: true });
    const t = (Array.isArray(text) ? text.join('\n') : text).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return t.replace(/\s+/g, '').length >= 40 ? t : null;
  } catch { return null; }
}

async function readFile(fileId: string, token: string, d: Deps, url?: string | null): Promise<{ meta: FileMeta; text?: string; pdf?: Uint8Array }> {
  const g = await readGoogle(fileId, kindOfUrl(url), token, d);
  return { meta: { id: g.id, name: g.name, mimeType: 'google/' + g.kind, webViewLink: url ?? g.url, rev: g.rev }, text: g.text };
}

/** The text of a Word (.docx) file. Table rows stay on one line, cells separated by tabs. */
export function docxText(bytes: Uint8Array): string {
  let zip: Record<string, Uint8Array>;
  try { zip = unzipSync(bytes); } catch { throw new HttpError(422, 'That Word file looks damaged.'); }
  const xml = zip['word/document.xml'];
  if (!xml) throw new HttpError(422, 'That Word file looks damaged.');
  return strFromU8(xml).replace(/<\/w:p>\s*<\/w:tc>/g, '\t').replace(/<\/w:tr>/g, '\n').replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, '\t').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, '\'');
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
// Tests start from a clean slate: shared model state and cached answers from before the reset are ignored.
// The cut-off is read from the database's own clock, so a gap between that clock and this one can't hide rows.
let stateSince = new Date(0);
let resetPending = false;
export function resetGeminiForTests() { cooling.clear(); modelCache = null; resetPending = true; }
async function since(sql: Sql): Promise<Date> {
  if (resetPending) {
    resetPending = false;
    try { const [r] = await sql`select now() as t`; stateSince = new Date(r.t); } catch { stateSince = new Date(); }
  }
  return stateSince;
}
/** Like a fresh function instance: forgets what this one learned, keeps what's shared in the database. */
export function newInstanceForTests() { cooling.clear(); modelCache = null; }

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

/** Model rest times and last success, shared across function runs. Failing to read or save never stops a read. */
async function modelState(sql?: Sql): Promise<{ model: string; coolUntil: number; lastOk: number }[]> {
  if (!sql) return [];
  try {
    const from = await since(sql);
    return (await sql`select model, cool_until, last_ok_at from ai_model_state where updated_at >= ${from}`).map(r => ({
      model: r.model as string, coolUntil: r.cool_until ? new Date(r.cool_until).getTime() : 0, lastOk: r.last_ok_at ? new Date(r.last_ok_at).getTime() : 0 }));
  } catch { return []; }
}
async function saveModel(sql: Sql | undefined, model: string, v: { ok?: boolean; coolUntil?: number }) {
  if (!sql) return;
  try {
    if (v.ok) await sql`insert into ai_model_state (model, last_ok_at, cool_until) values (${model}, now(), null)
      on conflict (model) do update set last_ok_at = now(), cool_until = null, updated_at = now()`;
    else await sql`insert into ai_model_state (model, cool_until) values (${model}, ${new Date(v.coolUntil!)})
      on conflict (model) do update set cool_until = greatest(coalesce(ai_model_state.cool_until, excluded.cool_until), excluded.cool_until), updated_at = now()`;
  } catch { /* best effort */ }
}

/**
 * Ask Gemini for the grading policy in one document. Only that document (and the class name) is sent.
 * Rotates through every free Flash model (each has its own quota), skipping ones that are cooling down,
 * and makes up to three passes before `deadline`. Throws GeminiBusy when nothing got through in time.
 */
export async function askGemini(doc: { title: string; text?: string; pdf?: Uint8Array }, className: string, d: Pick<Deps, 'fetch'> & Partial<Pick<Deps, 'sleep'>>,
  o: { deadline?: number; exclude?: string[]; sql?: Sql } = {}): Promise<{ raw: unknown; model: string }> {
  const deadline = o.deadline ?? Date.now() + 55_000;
  const key = optEnv('GEMINI_API_KEY');
  if (!key) throw new HttpError(503, 'Syllabus reading isn\'t set up yet.');
  const header = `Class: ${className}\nDocument: ${doc.title}\n\n`;
  // A PDF with real text goes as text (quicker); a scanned one goes as the PDF itself.
  const parts = doc.pdf && !doc.text
    ? [{ inline_data: { mime_type: 'application/pdf', data: b64(doc.pdf) } }, { text: header + 'Read the attached PDF.' }]
    : [{ text: header + redact(doc.text ?? '').slice(0, MAX_TEXT) }];
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: SYLLABUS_PROMPT }] },
    contents: [{ role: 'user', parts }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: SYLLABUS_SCHEMA, temperature: 0 },
  });
  const shared = await modelState(o.sql);
  for (const m of shared) if (m.coolUntil > (cooling.get(m.model) ?? 0)) cooling.set(m.model, m.coolUntil);
  const models = tryOrder(await geminiModels(key, d), shared, Date.now());
  const rest = (model: string, ms: number) => { cooling.set(model, Date.now() + ms); if (ms >= 30_000) void saveModel(o.sql, model, { coolUntil: Date.now() + ms }); };
  // A text document should answer in seconds; a slow model gets left behind rather than eating the whole budget.
  const perModel = doc.pdf && !doc.text ? 40_000 : 20_000;
  const refused = new Set<string>(o.exclude ?? []);
  const excluded = refused.size;
  let last = '', tried = 0;
  const reasons: string[] = [];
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
          method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body, signal: AbortSignal.timeout(Math.min(perModel, left - 1000)) });
        j = await r.json().catch(() => ({}));
      } catch (e) {
        rest(model, (e as Error).name === 'TimeoutError' ? 60_000 : 15_000);
        last = `${model}: ${(e as Error).name === 'TimeoutError' ? 'timed out' : 'network error'}`;
        reasons.push(last);
        continue;
      }
      if (r.ok) {
        const text = j?.candidates?.[0]?.content?.parts?.map(p => p.text ?? '').join('') ?? '';
        try { const raw = JSON.parse(text); void saveModel(o.sql, model, { ok: true }); return { raw, model }; } catch { last = `${model}: unreadable answer`; continue; }
      }
      const msg = j?.error?.message ?? String(r.status);
      if ((r.status === 400 || r.status === 401 || r.status === 403) && /api.?key|API_KEY|has not been used|is disabled|permission/i.test(msg))
        throw new HttpError(503, 'Document reading isn\'t set up. Check the reading key in Supabase.');
      const cd = cooldownFor(r.status, j?.error);
      if (cd) rest(model, cd);
      else if (r.status === 400) refused.add(model);
      last = `${model}: ${msg.slice(0, 160)}`;
      reasons.push(`${model} ${r.status}: ${msg.slice(0, 70)}`);
    }
  }
  if (tried > 0 && refused.size - excluded >= tried) throw new GeminiRejected(last);
  throw new GeminiBusy(reasons.length ? reasons.join(' | ').slice(0, 480) : 'every reading model is resting after recent errors');
}

/** SHA-256 of everything that decides the AI's answer: the instructions, the class, the title and the document. */
async function answerKey(className: string, doc: { title: string; text?: string; pdf?: Uint8Array }): Promise<string> {
  const head = new TextEncoder().encode(`${SYLLABUS_PROMPT}\n${JSON.stringify(SYLLABUS_SCHEMA)}\n${className}\n${doc.title}\n`);
  const body = doc.text != null ? new TextEncoder().encode(doc.text) : (doc.pdf ?? new Uint8Array());
  const all = new Uint8Array(head.length + body.length); all.set(head); all.set(body, head.length);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', all))].map(b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Read a document with AI: Gemini first, then any other provider that has a key (see ai.ts), logging
 * every attempt. Throws GeminiBusy when nobody answered in time, GeminiRejected when the file can't be read.
 */
export async function askAI(sql: Sql, userId: string | null, task: string, doc: { title: string; text?: string; pdf?: Uint8Array }, className: string,
  d: Pick<Deps, 'fetch'> & Partial<Pick<Deps, 'sleep'>>, o: { deadline?: number; exclude?: string[]; fresh?: boolean } = {}): Promise<{ raw: unknown; model: string; provider: Provider | 'cache' }> {
  const deadline = o.deadline ?? Date.now() + 55_000;
  const order = providers();
  if (!order.length) throw new HttpError(503, 'Syllabus reading isn\'t set up yet.');
  // A classmate's identical copy was already read: reuse that answer (a recheck or the accuracy check always asks again).
  const key = o.exclude?.length || o.fresh ? null : await answerKey(className, doc);
  if (key) {
    const from = await since(sql);
    const [hit] = await sql`select raw, model from ai_answer_cache where key = ${key} and created_at >= ${from}`.catch(() => []);
    if (hit) {
      await logCall(sql, { userId, provider: 'cache', model: hit.model, task, ok: true, ms: 0, inChars: 0, outChars: 0 });
      return { raw: hit.raw, model: hit.model, provider: 'cache' };
    }
  }
  const keep = async (raw: unknown, provider: string, model: string) => {
    if (key) await sql`insert into ai_answer_cache (key, raw, provider, model) values (${key}, ${sql.json(raw as never)}, ${provider}, ${model}) on conflict (key) do nothing`.catch(() => {});
  };
  // The instructions and answer format go with every request, so they count toward size and cost too.
  const inChars = SYLLABUS_PROMPT.length + JSON.stringify(SYLLABUS_SCHEMA).length + ((doc.text?.length ?? 0) || (doc.pdf ? Math.round(doc.pdf.length * 0.6) : 0));
  let busy = false, rejected = 0, tried = 0;
  for (const p of order) {
    if (p !== 'gemini' && (o.exclude?.length || Date.now() > deadline - 8_000)) continue;   // a recheck stays with Gemini's other models
    tried++;
    const t0 = Date.now();
    try {
      if (p === 'gemini') {
        const r = await askGemini(doc, className, d, { ...o, deadline, sql });
        await logCall(sql, { userId, provider: p, model: r.model, task, ok: true, ms: Date.now() - t0, inChars, outChars: JSON.stringify(r.raw).length });
        await keep(r.raw, p, r.model);
        return { ...r, provider: p };
      }
      const r = await askOther(p, doc, { system: SYLLABUS_PROMPT, schema: SYLLABUS_SCHEMA, header: `Class: ${className}\nDocument: ${doc.title}\n\n`, maxText: MAX_TEXT }, d, Math.min(45_000, deadline - Date.now()));
      await logCall(sql, { userId, provider: p, model: r.model, task, ok: true, ms: Date.now() - t0, inChars, outChars: r.outChars });
      await keep(r.raw, p, r.model);
      return { raw: r.raw, model: r.model, provider: p };
    } catch (e) {
      await logCall(sql, { userId, provider: p, model: p, task, ok: false, ms: Date.now() - t0, inChars, outChars: 0, error: (e as Error).message });
      if (e instanceof GeminiRejected || e instanceof AiRejected) rejected++;
      else if (e instanceof GeminiBusy || e instanceof AiBusy || (e as Error).name === 'TimeoutError' || (e as Error).name === 'SyntaxError') busy = true;
      else if (p === 'gemini') throw e;   // a configuration problem worth showing
      else busy = true;
    }
  }
  if (!busy && rejected && rejected === tried) throw new GeminiRejected('No AI provider could read this file.');
  throw new GeminiBusy('Every AI provider is busy right now.');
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
  const [seen] = await sql`select url from course_docs where course_id = ${courseId} and file_id = ${fileId} and url is not null limit 1`;
  let doc;
  try { doc = await readFile(fileId, token, d, seen?.url ?? null); }
  catch (e) {
    if (e instanceof NotGoogleFile) throw new HttpError(422, UPLOAD_IT);
    if (e instanceof GoogleError && (e.status === 404 || e.kind === 'permission')) throw new HttpError(404, 'Inklein can\'t open that file. It may not be shared with you.');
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
      const deadline = Date.now() + 50_000;
      const first = await askAI(sql, userId, 'syllabus', { title: doc.meta.name, text: doc.text, pdf: doc.pdf }, c.name, d, { deadline });
      await aiCount(sql, userId);
      let ai = normalizeSyllabus(first.raw);
      if (ai && ai.confidence < APPLY_AT && !local && Date.now() < deadline - 20_000 && !(await aiCapped(sql, userId))) {
        // Incomplete (weights don't add up): ask a different model once.
        const second = await askAI(sql, userId, 'syllabus-recheck', { title: doc.meta.name, text: doc.text, pdf: doc.pdf }, c.name, d, { deadline, exclude: [first.model] }).catch(() => null);
        if (second) { await aiCount(sql, userId); const p2 = normalizeSyllabus(second.raw); if (p2 && p2.confidence > ai.confidence) ai = p2; }
      }
      proposal = chooseProposal(ai, local);
    } catch (e) {
      if (local && (e instanceof GeminiBusy || e instanceof GeminiRejected || (e instanceof HttpError && e.status === 503))) proposal = local;
      else if (e instanceof GeminiBusy) {
        await queueDoc(sql, userId, courseId, fileId, doc.meta);
        throw new HttpError(503, 'Reading is busy right now. Inklein will keep trying this file in the background and set up the class when it gets through.');
      } else if (e instanceof GeminiRejected) throw new HttpError(422, 'Inklein couldn\'t read this file. Try another one.');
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
// Automatic reading of course documents
//
// Every sync lists the likely documents in each class (course_docs). Each one is read once, for the
// grading policy and for dated work, then checked for edits every 15 minutes and read again when the
// teacher changes it. When Gemini is busy, a document waits and is tried again with backoff; a clear
// "Name … NN%" breakdown in the text sets up grading without waiting.
// ---------------------------------------------------------------------------

const MIN_SCORE = 2;
/** A PDF or Word file this syllabus-like is worth asking the student to upload (the app shows the same ask). */
const ASK_UPLOAD_AT = 5;
const WATCH_USEFUL_MIN = 15;
const WATCH_OTHER_MIN = 360;
const REREAD_GAP_MIN = 20;

/** List each active Classroom class's likely documents and remember the new ones. Never throws. */
export async function discoverDocs(sql: Sql, userId: string, d: Deps): Promise<number> {
  let found = 0;
  try {
    const classes = await sql`select id from courses where user_id = ${userId} and source = 'classroom' and not archived`;
    if (!classes.length) return 0;
    const token = await accessToken(sql, userId, d);
    await Promise.all([0, 1, 2].map(async lane => { for (let k = lane; k < classes.length; k += 3) { const c = classes[k];
      try {
        // Class materials and announcement files are checked whatever their title ("Untitled document" happens);
        // files attached to ordinary assignments only when the title looks like a syllabus or schedule.
        const cands = (await candidates(sql, userId, c.id, d, token)).filter(x => x.score >= MIN_SCORE || (x.where !== 'assignment' && x.score > -2));
        for (const x of cands) {
          const [r] = await sql`insert into course_docs (user_id, course_id, file_id, title, url, score)
            values (${userId}, ${c.id}, ${x.fileId}, ${x.title.slice(0, 300)}, ${x.url && /^https?:\/\//i.test(x.url) ? x.url : null}, ${x.score})
            on conflict (course_id, file_id) do update set title = excluded.title, score = greatest(course_docs.score, excluded.score), updated_at = now()
            returning (xmax = 0) as inserted`;
          if (r?.inserted) found++;
        }
      } catch (e) {
        await logError(sql, { severity: 'warning', category: 'import', service: 'classroom', userId, message: `Finding course documents: ${(e as Error).message}` });
      }
    } }));
  } catch (e) {
    await logError(sql, { severity: 'warning', category: 'import', service: 'classroom', userId, message: `Finding course documents: ${(e as Error).message}` });
  }
  return found;
}

/** Put work with no category (including work the student added) into the class's categories, by its title. */
export async function sortUncategorized(sql: Sql, userId: string): Promise<number> {
  const cats = await sql`select id, course_id, name, match_terms from grading_categories where user_id = ${userId}`;
  if (!cats.length) return 0;
  const work = await sql`select id, course_id, title from assignments where user_id = ${userId} and category_id is null and category_source is null
    and not hidden and course_id = any(${[...new Set(cats.map(c => c.course_id as string))]})`;
  let n = 0;
  for (const a of work) {
    const cid = guessCategory(a.title, cats.filter(c => c.course_id === a.course_id).map(c => ({ id: c.id, name: c.name, matchTerms: c.match_terms })));
    if (cid) { await sql`update assignments set category_id = ${cid}, category_source = 'auto' where id = ${a.id} and category_id is null`; n++; }
  }
  return n;
}

async function readUpload(sql: Sql, userId: string, id: string): Promise<{ meta: FileMeta; text?: string; pdf?: Uint8Array }> {
  const [u] = await sql`select id, name, mime, text, pdf, created_at from course_uploads where id = ${id} and user_id = ${userId}`;
  if (!u) throw new HttpError(404, 'That upload is gone.');
  const meta: FileMeta = { id: 'upload:' + u.id, name: u.name, mimeType: u.mime, modifiedTime: new Date(u.created_at).toISOString() };
  if (!u.pdf) return { meta, text: u.text };
  const pdf = new Uint8Array(u.pdf);
  return { meta, pdf, text: u.text ?? await pdfText(pdf) ?? undefined };
}

export interface UploadResult { status: 'done' | 'waiting'; applied: boolean; added: number; review: { id: string; proposal: Proposal } | null; found: boolean }

const UPLOAD_MAX = 6_000_000;

/**
 * A syllabus the student uploaded: keep it, then read it now, the same way as a Classroom document
 * (grading set up when the class has none, dated work added). If Gemini is busy, it's tried again later.
 */
export async function uploadDoc(sql: Sql, userId: string, courseId: string, f: { name: string; mime: string; bytes: Uint8Array }, d: Deps): Promise<UploadResult>;
export async function uploadDoc(sql: Sql, userId: string, courseId: string, f: { name: string; mime: string; bytes: Uint8Array }, d: Deps, o: { readNow: false }): Promise<Stored>;
export async function uploadDoc(sql: Sql, userId: string, courseId: string, f: { name: string; mime: string; bytes: Uint8Array }, d: Deps, o: { readNow?: boolean } = {}): Promise<UploadResult | Stored> {
  const [flags] = await sql`select value from app_settings where key = 'features'`;
  if (!flags?.value?.syllabus_ai) throw new HttpError(403, 'Syllabus reading is turned off.');
  await course(sql, userId, courseId);
  if (!f.bytes.length) throw new HttpError(400, 'That file is empty.');
  if (f.bytes.length > UPLOAD_MAX) throw new HttpError(413, 'That file is over 6 MB. Try a smaller copy, or share it as a Google Doc link.');
  const name = (f.name || 'Syllabus').replace(/[\u0000-\u001f]/g, '').slice(0, 300);
  const pdf = f.mime === 'application/pdf' || /\.pdf$/i.test(name) || (f.bytes[0] === 0x25 && f.bytes[1] === 0x50 && f.bytes[2] === 0x44 && f.bytes[3] === 0x46);
  const docx = /wordprocessingml/.test(f.mime) || /\.docx$/i.test(name);
  let text: string | null = null;
  if (docx) text = docxText(f.bytes);
  else if (pdf) text = await pdfText(f.bytes);   // kept with the PDF; null for a scan
  else {
    if (!/^text\//.test(f.mime) && !/\.(txt|md|csv)$/i.test(name)) throw new HttpError(415, 'Upload a PDF, a Word file (.docx) or a text file.');
    text = new TextDecoder().decode(f.bytes);
  }
  if (!pdf && text != null && text.trim().length < 40) throw new HttpError(422, 'That file has almost no text to read.');
  const [u] = await sql`insert into course_uploads (user_id, course_id, name, mime, size, text, pdf)
    values (${userId}, ${courseId}, ${name}, ${pdf ? 'application/pdf' : docx ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'text/plain'}, ${f.bytes.length}, ${text}, ${pdf ? f.bytes : null})
    returning id`;
  const fileId = 'upload:' + u.id;
  const [doc] = await sql`insert into course_docs (user_id, course_id, file_id, title, score) values (${userId}, ${courseId}, ${fileId}, ${name}, 99) returning id`;
  // The "upload the syllabus" ask for this class is answered.
  await sql`update notifications set read_at = now() where user_id = ${userId} and read_at is null and dedupe_key in
    (select 'syllabus:upload:' || id from course_docs where user_id = ${userId} and course_id = ${courseId} and needs_upload)`;
  if (o.readNow === false) return { status: 'stored', docId: doc.id, chars: text?.length ?? 0, scanned: pdf && !text };
  return readUploaded(sql, userId, doc.id, d);
}

/** What storing an upload found, before it's read: how much text there is, or that it's a scan. */
export interface Stored { status: 'stored'; docId: string; chars: number; scanned: boolean }

/** Read an uploaded document now (grading and due dates), and say what happened. */
export async function readUploaded(sql: Sql, userId: string, docId: string, d: Deps): Promise<UploadResult> {
  const [doc] = await sql`select id, file_id from course_docs where id = ${docId} and user_id = ${userId}`;
  if (!doc) throw new HttpError(404, 'That upload isn\'t here anymore.');
  const fileId = doc.file_id as string;
  const pdf = !!(await sql`select 1 from course_uploads where 'upload:' || id = ${fileId} and pdf is not null`).length;
  const r = await runDocJobs(sql, d, { until: Date.now() + 58_000, userId, docId: doc.id, maxDocs: 2 });
  const [after] = await sql`select status, items from course_docs where id = ${doc.id}`;
  const [read] = await sql`select id, status, result from doc_reads where user_id = ${userId} and file_id = ${fileId} order by created_at desc limit 1`;
  await sql`insert into app_events (user_id, name, props) values (${userId}, 'syllabus.upload', ${sql.json({ pdf, applied: r.applied.length > 0, added: r.added } as never)})`;
  return {
    status: after?.status === 'read' || after?.status === 'skip' ? 'done' : 'waiting',
    applied: r.applied.length > 0, added: r.added,
    review: read?.status === 'ok' && read.result?.categories ? { id: read.id, proposal: read.result as Proposal } : null,
    found: !!read || r.added > 0 || (after?.items ?? 0) > 0,
  };
}

/** A file the student picked by hand while Gemini was busy: read it first, soon. */
export async function queueDoc(sql: Sql, userId: string, courseId: string, fileId: string, meta?: FileMeta): Promise<void> {
  await sql`insert into course_docs (user_id, course_id, file_id, title, url, score, next_at)
    values (${userId}, ${courseId}, ${fileId}, ${meta?.name?.slice(0, 300) ?? null}, ${meta?.webViewLink ?? null}, 99, now() + interval '2 minutes')
    on conflict (course_id, file_id) do update set status = 'pending', score = 99, next_at = least(course_docs.next_at, excluded.next_at), updated_at = now()`;
}

/** Documents waiting to be read for this student, and whether they're stuck waiting for Drive. */
export async function docStatus(sql: Sql, userId: string): Promise<{ reading: number; needsDrive: boolean }> {
  const [r] = await sql`select count(*) filter (where status in ('pending', 'reading') and next_at <= now() + interval '1 minute')::int as due,
      (select status from integrations where user_id = ${userId} and service = 'drive') as drive
    from course_docs where user_id = ${userId}`;
  const due = r?.due ?? 0;
  return { reading: r?.drive === 'connected' ? due : 0, needsDrive: due > 0 && r?.drive !== 'connected' };
}

/**
 * Check read documents for edits: one cheap Drive call each, no AI. Only an edited document goes back in
 * line to be read (and only then does Gemini see it). `now` (a Sync tap) checks every document right away
 * and re-reads an edited one immediately; the background check spaces re-reads out.
 */
export async function checkDocs(sql: Sql, d: Deps, o: { userId?: string; limit?: number; until: number; now?: boolean }): Promise<number> {
  const due = await sql`select cd.id, cd.user_id, cd.file_id, cd.url, cd.read_rev, cd.read_at, cd.items, cd.policy_sig from course_docs cd
    join integrations i on i.user_id = cd.user_id and i.service = 'drive' and i.status = 'connected'
    join courses c on c.id = cd.course_id and not c.archived
    where cd.status in ('read', 'skip') and not starts_with(cd.file_id, 'upload:') and not cd.needs_upload and (${!!o.now} or coalesce(cd.check_at, now()) <= now())
      ${o.userId ? sql`and cd.user_id = ${o.userId}` : sql``}
    order by cd.check_at nulls first limit ${o.limit ?? 60}`;
  const tokens = new Map<string, string>();
  let changed = 0;
  for (const doc of due) {
    if (Date.now() > o.until - 15_000) break;
    try {
      if (!tokens.has(doc.user_id)) tokens.set(doc.user_id, await accessToken(sql, doc.user_id, d));
      const rev = await revisionOf(doc.file_id, kindOfUrl(doc.url), tokens.get(doc.user_id)!, d);
      const useful = (doc.items ?? 0) > 0 || !!doc.policy_sig;
      if (doc.read_rev && rev !== doc.read_rev) {
        const soonest = !o.now && doc.read_at ? +new Date(doc.read_at) + REREAD_GAP_MIN * 60_000 : 0;   // a teacher typing doesn't cost a read per keystroke
        await sql`update course_docs set status = 'pending', seen_rev = ${rev}, modified_at = now(), next_at = ${new Date(Math.max(Date.now(), soonest))}, updated_at = now() where id = ${doc.id}`;
        changed++;
      } else {
        // First check since revisions were tracked: this is the version that was read.
        await sql`update course_docs set seen_rev = ${rev}, read_rev = coalesce(read_rev, ${rev}), check_at = now() + make_interval(mins => ${useful ? WATCH_USEFUL_MIN : WATCH_OTHER_MIN}), updated_at = now() where id = ${doc.id}`;
      }
    } catch (e) {
      if (e instanceof GoogleError && e.kind === 'auth') { tokens.delete(doc.user_id); continue; }
      if (e instanceof NotGoogleFile) { await sql`update course_docs set needs_upload = true, check_at = null, updated_at = now() where id = ${doc.id}`; continue; }
      await sql`update course_docs set check_at = now() + interval '1 day', last_error = ${(e as Error).message.slice(0, 500)}, updated_at = now() where id = ${doc.id}`;
    }
  }
  return changed;
}

type Doc = { id: string; course_id: string; user_id: string; file_id: string; url: string | null; score: number; title: string | null; attempts: number; policy_sig: string | null; read_at: string | null; items: number };
type Budget = { docs: number; geminiDown: boolean; why: string };

/**
 * Read due documents until `until` (epoch ms). Safe to run from several places at once: each document is
 * claimed with a lock. Once Gemini is busy everywhere, the rest of the run only does what the text alone
 * allows (a clear grading breakdown); everything else waits for the next try.
 */
export async function runDocJobs(sql: Sql, d: Deps, o: { until: number; userId?: string; docId?: string; maxDocs?: number }): Promise<{ ran: number; applied: string[]; added: number }> {
  const out = { ran: 0, applied: [] as string[], added: 0 };
  const [flags] = await sql`select value from app_settings where key = 'features'`;
  if (!flags?.value?.syllabus_ai) return out;
  const budget: Budget = { docs: o.maxDocs ?? 10, geminiDown: false, why: '' };
  while (Date.now() < o.until - 20_000 && budget.docs > 0) {
    const [doc] = await sql`update course_docs cd set status = 'reading', locked_until = now() + interval '4 minutes', updated_at = now()
      where cd.id = (
        select x.id from course_docs x
        join profiles p on p.id = x.user_id and p.status = 'active'
        where (x.status = 'pending' or (x.status = 'reading' and x.locked_until < now())) and x.next_at <= now()
          and (starts_with(x.file_id, 'upload:') or exists (select 1 from integrations i where i.user_id = x.user_id and i.service = 'drive' and i.status = 'connected'))
          ${o.userId ? sql`and x.user_id = ${o.userId}` : sql``} ${o.docId ? sql`and x.id = ${o.docId}` : sql``}
        order by x.score desc, x.next_at limit 1 for update of x skip locked)
      returning cd.id, cd.course_id, cd.user_id, cd.file_id, cd.url, cd.score, cd.title, cd.attempts, cd.policy_sig, cd.read_at, cd.items`;
    if (!doc) break;
    out.ran++;
    try {
      const r = await readDoc(sql, doc as unknown as Doc, d, o.until, budget);
      if (r.applied) out.applied.push(r.applied);
      out.added += r.added ?? 0;
    } catch (e) {
      const msg = (e as Error).message ?? String(e);
      await sql`update course_docs set status = 'pending', attempts = attempts + 1, next_at = now() + make_interval(mins => ${backoffMinutes(doc.attempts + 1)}),
        last_error = ${msg.slice(0, 500)}, locked_until = null, updated_at = now() where id = ${doc.id}`;
      await logError(sql, { severity: 'warning', category: 'import', service: 'gemini', userId: doc.user_id, message: `Reading course document: ${msg}` });
    }
  }
  return out;
}

async function readDoc(sql: Sql, doc: Doc, d: Deps, until: number, budget: Budget): Promise<{ applied?: string; added?: number }> {
  const userId = doc.user_id;
  const upload = doc.file_id.startsWith('upload:');
  let rev: string | null = null;
  const done = (o: { status: 'read' | 'skip'; modified: string | null; useful: boolean; items?: number; sig?: string | null }) =>
    sql`update course_docs set status = ${o.status}, read_modified = ${o.modified}, modified_at = coalesce(${o.modified}, modified_at), read_rev = ${rev}, seen_rev = coalesce(${rev}, seen_rev), read_at = now(),
      check_at = now() + make_interval(mins => ${upload ? 525600 : o.useful ? WATCH_USEFUL_MIN : WATCH_OTHER_MIN}), attempts = 0, last_error = null, locked_until = null,
      items = ${o.items ?? 0}, policy_sig = coalesce(${o.sig ?? null}, policy_sig), updated_at = now() where id = ${doc.id}`;
  const later = (minutes: number, err: string, busy: boolean) =>
    sql`update course_docs set status = 'pending', attempts = attempts + ${busy ? 1 : 0}, next_at = now() + make_interval(mins => ${minutes}),
      last_error = ${err.slice(0, 500)}, locked_until = null, updated_at = now() where id = ${doc.id}`;

  const [c] = await sql`select c.id, c.name, c.archived from courses c where c.id = ${doc.course_id} and c.user_id = ${userId}`;
  if (!c || c.archived) { await done({ status: 'skip', modified: null, useful: false }); return {}; }

  let file: Awaited<ReturnType<typeof readFile>>;
  try { file = upload ? await readUpload(sql, userId, doc.file_id.slice(7)) : await readFile(doc.file_id, await accessToken(sql, userId, d), d, doc.url); }
  catch (e) {
    if (e instanceof GoogleError && e.kind === 'auth') throw e;
    if (e instanceof NotGoogleFile) {
      // A PDF or Word file. If it looks like the syllabus, ask for it once; Inklein reads uploads the same way.
      await sql`update course_docs set status = 'skip', needs_upload = true, read_at = now(), check_at = null, locked_until = null, updated_at = now() where id = ${doc.id}`;
      if (doc.score >= ASK_UPLOAD_AT) await notify(sql, userId, 'syllabus', `Upload the syllabus for ${c.name}`,
        `"${doc.title ?? 'A course document'}" is ${/\.pdf$/i.test(doc.title ?? '') ? 'a PDF' : /\.docx?$/i.test(doc.title ?? '') ? 'a Word file' : 'a PDF or Word file'}, which Inklein can't open straight from Drive. Download it and upload it in Grades so Inklein can set up grading and dates.`, `/grades/${c.id}`, `syllabus:upload:${doc.id}`);
      return {};
    }
    await done({ status: 'skip', modified: null, useful: false });   // not shared with the student, deleted, or a kind Inklein can't read
    return {};
  }
  const meta = file.meta, modified = meta.modifiedTime ?? null;
  rev = meta.rev ?? null;
  const text = file.text?.trim() ?? null;
  const [{ score }] = await sql`select score from course_docs where id = ${doc.id}`;
  const strong = score >= MIN_SCORE;   // titled like a syllabus or schedule; anything else must show it in its text
  if (!strong && text == null) { await done({ status: 'skip', modified, useful: false }); return {}; }   // an untitled PDF or slide deck: not worth Gemini's quota
  const grading = text == null || (strong ? looksLikeGrading(text) : !!localGrading(text) || (/grading|weight|categor/i.test(text) && /\d\s*%/.test(text)));
  const schedule = text == null || (looksLikeSchedule(text) && (strong || /\bdue\b/i.test(text)));
  if (text != null && (text.length < 40 || (!grading && !schedule))) { await done({ status: 'skip', modified, useful: false }); return {}; }

  const local = text ? localGrading(text) : null;
  const pol = await policyState(sql, c.id);
  const ownsPolicy = !!doc.policy_sig && doc.policy_sig === pol.sig;           // Inklein set it from this file and the student hasn't changed it
  const wantsPolicy = pol.method === 'unset' || ownsPolicy;
  const needsAi = schedule || (grading && (wantsPolicy || upload) && !local);

  let ai: Proposal | null = null, raw: unknown = null, aiOk = false, aiError = budget.geminiDown ? budget.why : '';
  const models: string[] = [];
  if (needsAi && !budget.geminiDown && !(await aiCapped(sql, userId))) {
    for (let ask = 0; ask < 2; ask++) {
      if (ask === 1 && (local || !wantsPolicy || !ai || ai.confidence >= APPLY_AT || budget.docs <= 0 || Date.now() > until - 30_000)) break;
      budget.docs--;
      try {
        const r = await askAI(sql, userId, ask ? 'syllabus-recheck' : 'syllabus', { title: meta.name, text: file.text, pdf: file.pdf }, c.name, d, { deadline: Math.min(until - 10_000, Date.now() + 60_000), exclude: models });
        models.push(r.model);
        await aiCount(sql, userId);
        if (!aiOk) raw = r.raw;
        aiOk = true;
        const p = normalizeSyllabus(r.raw);
        if (p && (!ai || p.confidence > ai.confidence)) ai = p;
      } catch (e) {
        const busy = e instanceof GeminiBusy, config = e instanceof HttpError && e.status === 503;
        if (!busy && !config && !(e instanceof GeminiRejected)) throw e;
        aiError = (e as Error).message;
        if (ask === 0 && (busy || config)) { budget.geminiDown = true; budget.why = aiError; }
        if (ask === 0 && e instanceof GeminiRejected) aiOk = true;   // the file can't be read by Gemini: don't keep trying it
        break;
      }
    }
  }

  // Grading.
  let applied: string | undefined, sig: string | null = null;
  const proposal = chooseProposal(ai, local);
  if (proposal && (wantsPolicy || upload)) {
    const how: 'ai' | 'text' = proposal === ai ? 'ai' : 'text';
    const newSig = sigOf(proposal);
    if (wantsPolicy && proposal.confidence >= APPLY_AT && newSig !== pol.sig && (pol.method === 'unset' ? pol.ncat === 0 : ownsPolicy)) {
      if (await applyProposal(sql, userId, c.id, proposal, meta.webViewLink ?? null, how, pol.method === 'unset' ? null : pol.sig)) {
        sig = newSig;
        applied = c.name;
        await saveRead(sql, userId, c.id, doc.file_id, meta, 'applied', proposal);
        await notifySetUp(sql, userId, c.id, c.name, meta.name, proposal, pol.method !== 'unset');
        await sql`insert into app_events (user_id, name, props) values (${userId}, 'syllabus.auto', ${sql.json({ method: proposal.method, categories: proposal.categories.length, how, models, update: pol.method !== 'unset' } as never)})`;
      }
    } else if (upload && proposal.confidence >= APPLY_AT && newSig !== pol.sig) {
      await saveRead(sql, userId, c.id, doc.file_id, meta, 'ok', proposal);   // the class has the student's own setup: offer it, don't replace it
    } else if (proposal.confidence < APPLY_AT && pol.method === 'unset' && (aiOk || !needsAi)) {
      await saveRead(sql, userId, c.id, doc.file_id, meta, 'ok', proposal);
      await notify(sql, userId, 'syllabus', `Check the grading for ${c.name}`,
        `Inklein read "${meta.name}" but parts were unclear. Open the class and choose Read the syllabus to review it.`, `/grades/${c.id}`, `syllabus:review:${doc.id}`);
    }
  }

  // Dated work.
  let items = doc.items, added = 0;
  if (aiOk && raw) {
    const r = await importItems(sql, userId, { id: c.id, name: c.name }, doc, meta, normalizeItems(raw, today(d), schoolYearOf(meta.name, file.text ?? null)), today(d));
    items = r.total; added = r.added;
  }

  if (needsAi && !aiOk) {
    // Gemini was busy (or the daily limit was reached): grading may already be set from the text; the rest waits.
    const capped = !budget.geminiDown && await aiCapped(sql, userId);
    if (sig) await sql`update course_docs set policy_sig = ${sig} where id = ${doc.id}`;
    await later(capped ? minutesToTomorrow() : backoffMinutes(doc.attempts + 1), capped ? 'Daily document limit reached' : `Reading: ${aiError || 'busy'}`, !capped);
    return { applied, added };
  }
  await done({ status: 'read', modified, useful: !!(sig ?? (ownsPolicy ? doc.policy_sig : null)) || items > 0 || (text != null && schedule), items, sig });
  return { applied, added };
}

const today = (d: Deps) => new Date(d.now()).toISOString().slice(0, 10);

function sigOf(p: Proposal): string {
  const method = p.method === 'unknown' ? 'weighted' : p.method;
  return policySig(method, p.categories.map(c => ({ weight: method === 'weighted' ? c.weight : null, multiplier: c.multiplier ?? 1, isExtraCredit: c.extraCredit })));
}

async function policyState(sql: Sql, courseId: string): Promise<{ method: string; ncat: number; sig: string }> {
  const [g] = await sql`select method from grading_policies where course_id = ${courseId}`;
  const cats = await sql`select weight, multiplier, is_extra_credit from grading_categories where course_id = ${courseId}`;
  const method = g?.method ?? 'unset';
  return { method, ncat: cats.length, sig: policySig(method, cats.map(x => ({ weight: x.weight == null ? null : Number(x.weight), multiplier: Number(x.multiplier ?? 1), isExtraCredit: x.is_extra_credit }))) };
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
  await sql`insert into notifications (user_id, kind, title, body, url, dedupe_key) values (${userId}, ${kind}, ${title.slice(0, 200)}, ${body.slice(0, 500)}, ${url}, ${key})
    on conflict (user_id, dedupe_key) do nothing`;
}

function notifySetUp(sql: Sql, userId: string, courseId: string, name: string, file: string, p: Proposal, update: boolean) {
  const cats = p.method === 'points' ? 'Total points'
    : p.method === 'standards' ? p.categories.map(x => `${x.name} ×${x.multiplier ?? 1}`).join(', ')
    : p.categories.map(x => `${x.name} ${x.weight ?? '?'}%`).join(', ');
  return notify(sql, userId, 'syllabus', `${update ? 'Grading updated' : 'Grading set up'}: ${name}`,
    `${cats}. From "${file}". Tap to check it; you can change anything.`, `/grades/${courseId}`, `syllabus:set:${courseId}:${Date.now()}`);
}

/**
 * Set up a class's grading from a proposal: categories, method, scale, missing-work rule, then sort the
 * class's work into the new categories. Checked inside the transaction: the class must still be unset, or
 * (when `replaceSig` is given) still exactly the setup Inklein made, so a student's own changes are never
 * overwritten. Work the student sorted by hand stays put.
 */
async function applyProposal(sql: Sql, userId: string, courseId: string, p: Proposal, url: string | null, how: 'ai' | 'text', replaceSig: string | null = null): Promise<boolean> {
  const method = p.method === 'unknown' ? 'weighted' : p.method;
  const scale = p.scale?.map(s => ({ ...s, gpa: DEFAULT_SCALE.find(x => x.letter === s.letter)?.gpa ?? null })) ?? null;
  const notes = [...(how === 'text' ? ['Read from the grade breakdown in the syllabus.'] : []), ...p.notes].join('\n') || null;
  return await sql.begin(async tx => {
    const [pol] = await tx`select method from grading_policies where course_id = ${courseId} and user_id = ${userId} for update`;
    if (!pol) return false;
    const cur = await tx`select weight, multiplier, is_extra_credit from grading_categories where course_id = ${courseId}`;
    if (replaceSig == null) { if (pol.method !== 'unset' || cur.length) return false; }
    else {
      const now = policySig(pol.method, cur.map(x => ({ weight: x.weight == null ? null : Number(x.weight), multiplier: Number(x.multiplier ?? 1), isExtraCredit: x.is_extra_credit })));
      if (now !== replaceSig) return false;
      await tx`delete from grading_categories where course_id = ${courseId}`;
    }
    const made: { id: string; name: string; match_terms: string[] }[] = [];
    for (const [i, cat] of p.categories.entries()) {
      const terms = cat.terms.length ? cat.terms : termsFor(cat.name);
      const [row] = await tx`insert into grading_categories (user_id, course_id, name, weight, multiplier, drop_lowest, is_extra_credit, match_terms, sort)
        values (${userId}, ${courseId}, ${cat.name}, ${method === 'weighted' ? cat.weight : null}, ${cat.multiplier ?? 1}, ${cat.dropLowest}, ${cat.extraCredit}, ${terms}, ${i})
        on conflict (course_id, name) do update set weight = excluded.weight, multiplier = excluded.multiplier, match_terms = excluded.match_terms
        returning id, name, match_terms`;
      made.push(row as never);
    }
    await tx`update grading_policies set method = ${method}, source = 'extracted', confidence = ${p.confidence}, document_url = ${url}, notes = ${notes}, auto_sig = ${sigOf(p)},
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

const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);

/**
 * Turn a document's dated work into Inklein assignments (source "syllabus"), and keep them in step with
 * the document: a moved date updates the assignment, a new line adds one. Work already in Classroom isn't
 * added twice. Past work isn't added. The first read of a document sends one summary notification.
 */
async function importItems(sql: Sql, userId: string, course: { id: string; name: string }, doc: Doc, meta: FileMeta, items: DocItem[], day: string): Promise<{ added: number; total: number }> {
  const first = !doc.read_at;
  const prefix = doc.file_id + ':';
  const [{ tz }] = await sql`select timezone as tz from profiles where id = ${userId}`;
  // due_date here is the day it's due, whether stored as a day or as a moment (the start of class).
  const mine = (await sql`select id, title, source_id, coalesce(due_date, (due_at at time zone ${tz})::date)::text as due_date, due_at, due_time_source, hidden, source_removed from assignments
    where user_id = ${userId} and course_id = ${course.id} and source = 'syllabus' and starts_with(source_id, ${prefix})`) as unknown as
    { id: string; title: string; source_id: string; due_date: string | null; due_at: string | null; due_time_source: string | null; hidden: boolean; source_removed: boolean }[];
  const classroom = await sql`select title, coalesce(due_date, (due_at at time zone 'UTC')::date)::text as due from assignments
    where user_id = ${userId} and course_id = ${course.id} and source = 'classroom'`;
  const cats = await sql`select id, name, weight, match_terms from grading_categories where course_id = ${course.id}`;
  const deadlines = await deadlinesFor(sql, userId, course.id, items);
  const used = new Set<string>(), keys = new Set<string>();
  const daysApart = (a: string, b: string) => Math.abs(+new Date(a) - +new Date(b)) / 864e5;
  let added = 0;
  for (const [i, it] of items.entries()) {
    const dl = deadlines[i];
    let key = prefix + slug(it.title);
    for (let n = 2; keys.has(key); n++) key = prefix + slug(it.title) + '-' + n;
    keys.add(key);
    const ex = mine.find(m => !used.has(m.id) && m.source_id === key)
      ?? mine.find(m => !used.has(m.id) && sameItem(m.title, it.title) >= 0.75 && (m.due_date === it.due || !items.some(o => o !== it && o.due === m.due_date && sameItem(o.title, m.title) >= 0.75)));
    if (ex) {
      used.add(ex.id);
      const fixed = ex.due_time_source === 'student';   // the student fixed this one; the document doesn't undo that
      const timeChanged = !fixed && (ex.due_at ? new Date(ex.due_at).toISOString() : null) !== dl.due_at;
      if ((!fixed && ex.due_date !== it.due) || timeChanged || ex.title !== it.title || ex.source_removed) {
        if (fixed) await sql`update assignments set title = ${it.title}, source_removed = false, last_synced_at = now() where id = ${ex.id}`;
        else await sql`update assignments set title = ${it.title}, due_date = ${dl.due_date}, due_at = ${dl.due_at}, due_time_source = ${dl.source}, source_removed = false, last_synced_at = now() where id = ${ex.id}`;
        if (!fixed && ex.due_date !== it.due) {
          await sql`insert into changes (user_id, assignment_id, course_id, kind, old, new, source) values (${userId}, ${ex.id}, ${course.id}, 'due_changed',
            ${sql.json({ due_date: ex.due_date } as never)}, ${sql.json({ due_date: it.due } as never)}, 'extraction')`;
          if (!ex.hidden) await notify(sql, userId, 'due_changed', `Deadline changed: ${it.title}`, `${course.name}. Now due ${dayText(it.due, tz)}. From "${meta.name}".`, `/assignments/${ex.id}`, `due:${ex.id}:${it.due}`);
        }
      }
      continue;
    }
    if (it.due < day) continue;   // past work isn't added
    if (classroom.some(w => sameItem(w.title, it.title) >= 0.75 && (!w.due || daysApart(w.due, it.due) <= 7))) continue;   // Classroom has it
    const kindGuess = guessKind(it.title).kind;
    const kind = kindGuess === 'assignment' && it.kind === 'assessment' ? 'test' : kindGuess;
    const catId = guessCategory(it.title, cats.map(x => ({ id: x.id, name: x.name, matchTerms: x.match_terms })));
    const cw = catId ? Number(cats.find(x => x.id === catId)?.weight ?? 0) : null;
    const imp = guessImportance({ title: it.title, kind, categoryWeight: cw });
    const diff = guessDifficulty({ kind });
    const est = estimateMinutes({ title: it.title, courseId: course.id, kind, difficulty: diff.value });
    const about = (it.note ? `${it.note}\n\n` : '') + `From "${meta.name}".`;
    const [row] = await sql`insert into assignments (user_id, course_id, source, source_id, title, description, link, kind, due_date, due_at, due_time_source, category_id, category_source,
        difficulty, difficulty_source, importance, importance_source, est_minutes, est_source, status, last_synced_at)
      values (${userId}, ${course.id}, 'syllabus', ${key}, ${it.title}, ${about}, ${meta.webViewLink ?? null}, ${kind}, ${dl.due_date}, ${dl.due_at}, ${dl.source}, ${catId}, ${catId ? 'auto' : null},
        ${diff.value}, 'estimated', ${imp.value}, 'estimated', ${est.minutes}, 'estimated', 'todo', now())
      on conflict (user_id, source, source_id) do nothing returning id`;
    if (!row) continue;
    added++;
    await sql`insert into changes (user_id, assignment_id, course_id, kind, new, source) values (${userId}, ${row.id}, ${course.id}, 'created', ${sql.json({ title: it.title, due_date: it.due } as never)}, 'extraction')`;
    if (!first) await notify(sql, userId, 'new_assignment', `New in ${course.name}: ${it.title}`, `${dayText(it.due, tz)}. From "${meta.name}".`, `/assignments/${row.id}`, `new:${row.id}`);
  }
  // Upcoming work that's no longer in the document: marked removed (kept, never deleted). Skipped when this
  // read found far fewer items than last time, which is more likely a misread than a teacher deleting half the list.
  const gone = mine.filter(m => !used.has(m.id) && !m.source_removed && m.due_date && m.due_date >= day);
  if (gone.length && items.length >= Math.ceil(doc.items / 2)) {
    for (const m of gone) {
      await sql`update assignments set source_removed = true, last_synced_at = now() where id = ${m.id}`;
      await sql`insert into changes (user_id, assignment_id, course_id, kind, old, source) values (${userId}, ${m.id}, ${course.id}, 'removed', ${sql.json({ title: m.title } as never)}, 'extraction')`;
    }
  }
  if (first && added) await notify(sql, userId, 'new_assignment', `Added ${added} assignment${added === 1 ? '' : 's'} to ${course.name}`,
    `Dates from "${meta.name}". Inklein checks it for changes every 15 minutes.`, `/grades/${course.id}`, `syllabus:items:${doc.id}`);
  return { added, total: items.length };
}

function dayText(day: string, tz: string): string {
  void tz;
  return 'due ' + new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
}

export interface GradebookRow extends Pasted { match: { id: string; title: string } | null; current: { earned: number | null; possible: number | null } | null; change: 'new' | 'changed' | 'same' }

/** Read the teacher's linked Google Sheet (or Doc) and line its rows up with this class's work. */
export async function readGradebook(sql: Sql, userId: string, courseId: string, d: Deps): Promise<{ rows: GradebookRow[]; title: string }> {
  const c = await course(sql, userId, courseId);
  const f = googleFileOf(c.gradebook_url);
  if (!f) throw new HttpError(422, 'Inklein can only read a Google Sheet or Doc. For other gradebook sites, copy the grades and use Paste grades.');
  await needDrive(sql, userId);
  const token = await accessToken(sql, userId, d);
  let text: string, title = 'Teacher\'s gradebook';
  try {
    if (f.kind !== 'sheet' && f.kind !== 'doc') throw new HttpError(422, 'That link isn\'t a Google Sheet or Doc.');
    const g = await readGoogle(f.id, f.kind, token, d, f.gid);
    title = g.name; text = g.text;
  } catch (e) {
    if (e instanceof GoogleError && (e.status === 404 || e.kind === 'permission')) throw new HttpError(404, 'Inklein can\'t open that sheet. Your teacher may not have shared it with your account.');
    throw e;
  }
  let parsed: Pasted[];
  try { parsed = f.kind === 'sheet' ? parseSheet(text) : parseGrades(text); }
  catch (e) { if (e instanceof SheetError) throw new HttpError(422, e.message); throw e; }
  if (!parsed.length && text.trim().length > 20) parsed = await aiGrades(sql, userId, text, d).catch(() => []);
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

/**
 * On sync: read each class's teacher sheet and fill in grades Classroom doesn't have. Classroom's own grade always
 * wins, and a grade the student typed is never touched. Rows that don't match an assignment are left for the
 * student to look at (one notice). Checked at most every 30 minutes per class.
 */
export async function checkGradebooks(sql: Sql, userId: string, d: Deps): Promise<number> {
  const due = await sql`select c.id, c.name from courses c join integrations i on i.user_id = c.user_id and i.service = 'drive' and i.status = 'connected'
    where c.user_id = ${userId} and c.gradebook_url ~* 'docs\\.google\\.com/(spreadsheets|document)/d/' and not c.archived
      and (c.gradebook_checked_at is null or c.gradebook_checked_at < now() - interval '30 minutes') limit 8`;
  let n = 0;
  for (const c of due) {
    try {
      const { rows, title } = await readGradebook(sql, userId, c.id, d);
      const applied: string[] = [];
      for (const r of rows) {
        if (!r.match || r.change === 'same' || !(r.possible > 0)) continue;
        const [g] = await sql`select id, source, state, classroom_earned from grades where assignment_id = ${r.match.id}`;
        if (g && (g.source === 'student' || g.classroom_earned != null)) continue;   // the student's entry, or Classroom has graded it
        if (g) await sql`update grades set state = 'graded', points_earned = ${r.earned}, points_possible = ${r.possible}, source = 'gradebook', graded_at = coalesce(graded_at, now()), updated_at = now() where id = ${g.id}`;
        else await sql`insert into grades (user_id, course_id, assignment_id, state, points_earned, points_possible, source, graded_at) values (${userId}, ${c.id}, ${r.match.id}, 'graded', ${r.earned}, ${r.possible}, 'gradebook', now())`;
        await sql`insert into changes (user_id, assignment_id, course_id, kind, new, source) values (${userId}, ${r.match.id}, ${c.id}, ${g?.state === 'graded' ? 'regraded' : 'graded'}, ${sql.json({ earned: r.earned, possible: r.possible, from: title } as never)}, 'gradebook')`;
        applied.push(`${r.match.title} ${r.earned}/${r.possible}`);
      }
      if (applied.length) {
        n++;
        await notify(sql, userId, 'graded', `${applied.length === 1 ? 'New grade' : `${applied.length} new grades`} from the gradebook: ${c.name}`,
          applied.slice(0, 4).join(', ') + (applied.length > 4 ? ', and more' : ''), '/grades/' + c.id, `gradebook:applied:${c.id}:${applied.join('|').slice(0, 300)}`);
      }
      const loose = rows.filter(r => !r.match && r.change === 'new');
      if (loose.length) await notify(sql, userId, 'gradebook', `${loose.length} grade${loose.length === 1 ? '' : 's'} in the gradebook didn't match: ${c.name}`,
        `${loose.slice(0, 3).map(r => r.title).join(', ')}. Open the class and choose Check the teacher's gradebook to add them.`, '/grades/' + c.id,
        `gradebook:loose:${c.id}:${loose.map(r => r.title).sort().join('|').slice(0, 300)}`);
    } catch (e) {
      await sql`update courses set gradebook_checked_at = now() where id = ${c.id}`;
      await sql`insert into error_logs (severity, category, service, user_id, message) values ('warning', 'import', 'drive', ${userId}, ${('Gradebook sheet: ' + (e as Error).message).slice(0, 2000)})`;
    }
  }
  return n;
}

const GRADES_SCHEMA = { type: 'OBJECT', properties: { grades: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
  title: { type: 'STRING' }, earned: { type: 'NUMBER' }, possible: { type: 'NUMBER' } }, required: ['title', 'earned', 'possible'] } } }, required: ['grades'] };

/**
 * Grades in a layout Inklein's own reader can't follow, read by an AI. Never Gemini (its free tier may keep what
 * it's sent; Inklein sends Gemini course documents only), so this needs a Claude or OpenAI key and is off without one.
 * Email addresses and phone numbers are taken out first; the student's name is never sent.
 */
export async function aiGrades(sql: Sql, userId: string, text: string, d: Deps): Promise<Pasted[]> {
  const ps = providers().filter(p => p === 'anthropic' || p === 'openai') as Exclude<Provider, 'gemini'>[];
  if (!ps.length) throw new HttpError(501, 'Inklein couldn\'t find scores in that. Copy the rows that show each assignment with its score.');
  if (await aiCapped(sql, userId)) throw new HttpError(429, 'That\'s a lot of reading today. Try again tomorrow, or paste fewer lines.');
  const [p] = await sql`select display_name, email from profiles where id = ${userId}`;
  let clean = redact(text);
  for (const w of [p?.display_name, ...(String(p?.display_name ?? '').split(/\s+/))].filter((x): x is string => !!x && x.length >= 3)) clean = clean.split(w).join('[name]');
  const ask = { system: 'You read a student\'s own grades copied from a teacher\'s gradebook website or sheet. List each assignment that has a score: its title as written, the points earned and the points possible. A percent means possible is 100. Leave out totals, averages, category or term grades, and anything without a score. Never invent a score.',
    schema: GRADES_SCHEMA, header: 'Copied gradebook text:\n\n', maxText: 20_000 };
  for (const prov of ps) {
    const t0 = Date.now();
    try {
      const r = await askOther(prov, { title: 'Pasted grades', text: clean }, ask, d, 40_000);
      await logCall(sql, { userId, provider: prov, model: r.model, task: 'grades', ok: true, ms: Date.now() - t0, inChars: clean.length, outChars: r.outChars });
      const list = ((r.raw as { grades?: unknown[] })?.grades ?? []) as { title?: unknown; earned?: unknown; possible?: unknown }[];
      return list.map(g => ({ title: String(g.title ?? '').trim().slice(0, 200), earned: Number(g.earned), possible: Number(g.possible), line: '' }))
        .filter(g => g.title && isFinite(g.earned) && g.possible > 0 && g.earned >= 0 && g.earned <= g.possible * 1.5)
        // Only scores that really appear in what was pasted: no made-up numbers.
        .filter(g => new RegExp(`(^|[^\\d.])${String(g.earned).replace('.', '\\.')}([^\\d]|$)`).test(text))
        .slice(0, 300);
    } catch (e) {
      await logCall(sql, { userId, provider: prov, model: '?', task: 'grades', ok: false, ms: Date.now() - t0, inChars: clean.length, outChars: 0, error: (e as Error).message });
    }
  }
  throw new HttpError(503, 'Couldn\'t read those grades right now. Try again in a minute.');
}
