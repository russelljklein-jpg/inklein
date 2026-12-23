/**
 * Reading a course document's words: Google Docs/Sheets/Slides through their own APIs, uploads (PDF and Word),
 * and the AI reading service (Gemini first, then any other provider with a key; see ai.ts). Used by the course
 * documents systems (coursedocs.ts). Only the one document (with email addresses and phone numbers removed)
 * and the class name are ever sent.
 */
import { unzipSync, strFromU8 } from 'fflate';
import type { Sql } from './db.ts';
import { gbytes, gfetch, type Deps } from './google.ts';
import { kindOfUrl, NotGoogleFile, readGoogle } from './gdocs.ts';
import { optEnv } from './env.ts';
import { AiBusy, AiRejected, askOther, logCall, providers, type Provider } from './ai.ts';
import { HttpError } from './http.ts';
import { READ_PROMPT as SYLLABUS_PROMPT, READ_SCHEMA as SYLLABUS_SCHEMA, redact } from './core/coursedocs.ts';
import { cooldownFor, FALLBACK_MODELS, rankModels, tryOrder } from './core/gemini.ts';

export const MAX_TEXT = 80_000;
/** Documents sent to the reading service per student per day, so one account can't use up the free quota. */
export const DAILY_AI_CALLS = 40;

export interface FileMeta { id: string; name: string; mimeType: string; size?: string; webViewLink?: string; modifiedTime?: string; rev?: string }

export const UPLOAD_IT = 'Inklein can only read PDF, Word (.docx) and Google files. Download this one and upload a PDF copy here.';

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

export async function readFile(fileId: string, token: string, d: Deps, url?: string | null): Promise<{ meta: FileMeta; text?: string; pdf?: Uint8Array; tabs?: { title: string; text: string }[] }> {
  try {
    const g = await readGoogle(fileId, kindOfUrl(url), token, d);
    return { meta: { id: g.id, name: g.name, mimeType: 'google/' + g.kind, webViewLink: url ?? g.url, rev: g.rev }, text: g.text, tabs: g.tabs };
  } catch (e) {
    if (!(e instanceof NotGoogleFile)) throw e;
    return readDriveFile(fileId, token, d, url);
  }
}

const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const PDF = 'application/pdf', DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const DRIVE_MAX = 6_000_000;

/**
 * A PDF or Word file in Drive, downloaded with drive.file (so only one the student picked for Inklein). Throws
 * NotGoogleFile for other kinds of file (an image, an old .doc) and GoogleError 403/404 when it wasn't picked.
 */
export async function readDriveFile(fileId: string, token: string, d: Deps, url?: string | null): Promise<{ meta: FileMeta; text?: string; pdf?: Uint8Array }> {
  const e = encodeURIComponent(fileId);
  const m = await gfetch<{ name: string; mimeType: string; size?: string; webViewLink?: string; modifiedTime?: string; md5Checksum?: string }>(
    `${DRIVE}/${e}?fields=name,mimeType,size,webViewLink,modifiedTime,md5Checksum&supportsAllDrives=true`, token, d);
  if (m.mimeType !== PDF && m.mimeType !== DOCX) throw new NotGoogleFile('Not a PDF, Word or Google file.');
  const bytes = await gbytes(`${DRIVE}/${e}?alt=media&supportsAllDrives=true`, token, d, DRIVE_MAX);
  const text = m.mimeType === DOCX ? docxText(bytes) : await pdfText(bytes);
  return {
    meta: { id: fileId, name: m.name, mimeType: m.mimeType, size: m.size, webViewLink: m.webViewLink ?? url ?? undefined, modifiedTime: m.modifiedTime, rev: m.md5Checksum ?? m.modifiedTime },
    text: text ?? undefined, pdf: text ? undefined : bytes,
  };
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
  if (!key) throw new HttpError(503, 'Document reading isn\'t set up yet.');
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
  if (!order.length) throw new HttpError(503, 'Document reading isn\'t set up yet.');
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

export async function aiCapped(sql: Sql, userId: string): Promise<boolean> {
  const [u] = await sql`select calls from ai_usage where user_id = ${userId} and day = current_date`;
  return (u?.calls ?? 0) >= DAILY_AI_CALLS;
}
export const aiCount = (sql: Sql, userId: string) =>
  sql`insert into ai_usage (user_id, calls) values (${userId}, 1) on conflict (user_id, day) do update set calls = ai_usage.calls + 1`;
