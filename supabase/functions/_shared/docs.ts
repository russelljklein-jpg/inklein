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
import { normalizeSyllabus, redact, syllabusScore, SYLLABUS_PROMPT, SYLLABUS_SCHEMA, type Proposal } from './core/syllabus.ts';
import { googleFileOf, parseGrades, parseSheet, SheetError, type Pasted } from './core/paste.ts';
import { similarity } from './core/work.ts';

const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const CLASSROOM = 'https://classroom.googleapis.com/v1';
const MAX_BYTES = 15_000_000;
const MAX_TEXT = 80_000;
const DAILY_AI_CALLS = 20;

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
    out.set(fileId, { fileId, title, url, score: syllabusScore(title), from });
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
    return { meta, text: strFromU8(xml).replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, '\t').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, '\'') };
  }
  if (m.startsWith('text/')) return { meta, text: new TextDecoder().decode(await gbytes(`${DRIVE}/${id}?alt=media&supportsAllDrives=true`, token, d, MAX_BYTES)) };
  throw new HttpError(422, 'Kestrel can read Google Docs, PDFs, Word files and Slides. This file is a different kind.');
}

function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Ask Gemini for the grading policy in one document. Only that document (and the class name) is sent. */
export async function askGemini(doc: { title: string; text?: string; pdf?: Uint8Array }, className: string, d: Pick<Deps, 'fetch'>): Promise<unknown> {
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
  const models = [...new Set([optEnv('GEMINI_MODEL'), 'gemini-flash-latest', 'gemini-2.5-flash'].filter(Boolean) as string[])];
  let last = '';
  for (const model of models) {
    const r = await d.fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      const text = j?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? '').join('') ?? '';
      try { return JSON.parse(text); } catch { throw new HttpError(502, 'Gemini\'s answer couldn\'t be read. Try again.'); }
    }
    if (r.status === 404) { last = `model ${model} not found`; continue; }
    if (r.status === 429) throw new HttpError(429, 'The free Gemini limit is used up for now. Try again in a few minutes.');
    if (r.status === 400 && /api key/i.test(j?.error?.message ?? '')) throw new HttpError(503, 'The Gemini key isn\'t valid. Check GEMINI_API_KEY.');
    throw new HttpError(502, `Gemini couldn't read this document (${j?.error?.message ?? r.status}).`);
  }
  throw new HttpError(502, `No Gemini model was available (${last}).`);
}

/** Read one file as the class's syllabus and save what was found for the student to review. */
export async function readSyllabus(sql: Sql, userId: string, courseId: string, fileId: string, d: Deps): Promise<{ id: string; status: string; proposal: Proposal | null; title: string; url: string | null }> {
  const [flags] = await sql`select value from app_settings where key = 'features'`;
  if (!flags?.value?.syllabus_ai) throw new HttpError(403, 'Syllabus reading is turned off.');
  const c = await course(sql, userId, courseId);
  await needDrive(sql, userId);
  const [use] = await sql`insert into ai_usage (user_id) values (${userId}) on conflict (user_id, day) do update set calls = ai_usage.calls + 1 returning calls`;
  if (use.calls > DAILY_AI_CALLS) throw new HttpError(429, `That's ${DAILY_AI_CALLS} documents today. Try again tomorrow.`);
  const token = await accessToken(sql, userId, d);
  let doc;
  try { doc = await readFile(fileId, token, d); }
  catch (e) {
    if (e instanceof GoogleError && (e.status === 404 || e.kind === 'permission')) throw new HttpError(404, 'Kestrel can\'t open that file. It may not be shared with you.');
    throw e;
  }
  if (doc.text != null && doc.text.trim().length < 40) throw new HttpError(422, 'That file has almost no text to read.');
  const raw = await askGemini({ title: doc.meta.name, text: doc.text, pdf: doc.pdf }, c.name, d);
  const proposal = normalizeSyllabus(raw);
  const status = proposal ? 'ok' : 'not_found';
  const [row] = await sql`insert into doc_reads (user_id, course_id, kind, file_id, file_title, file_url, status, result)
    values (${userId}, ${courseId}, 'syllabus', ${fileId}, ${doc.meta.name.slice(0, 300)}, ${doc.meta.webViewLink ?? null}, ${status}, ${sql.json((proposal ?? {}) as never)})
    returning id`;
  await sql`insert into app_events (user_id, name, props) values (${userId}, 'syllabus.read', ${sql.json({ found: !!proposal } as never)})`;
  return { id: row.id, status, proposal, title: doc.meta.name, url: doc.meta.webViewLink ?? null };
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
