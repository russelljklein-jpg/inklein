// POST /docs/candidates {courseId}           files in the class that might be the syllabus
// POST /docs/syllabus   {courseId, fileId}   read one with Gemini; returns the suggested grading setup to review
// POST /docs/gradebook  {courseId}           read the teacher's linked Google Sheet; returns rows to review
// POST /docs/paste      {text}               grades pasted in a layout the app couldn't read: read by Claude/OpenAI (never Gemini)
// POST /docs/upload     {courseId, name, mime, data (base64)}   a syllabus file the student uploads: kept, read now, set up
// POST /docs/retime     {courseId}           class times changed: give the class's document work new deadline times
//   /docs/upload with stage: 'store' only keeps the file and pulls out its text; then POST /docs/read {courseId, docId} reads it.
//   The app shows those as separate steps, so the student sees what's actually happening.
import { serve, requireUser, json, body, HttpError } from '../_shared/http.ts';
import { defaultDeps } from '../_shared/google.ts';
import { aiGrades, candidates, readGradebook, readSyllabus, readUploaded, uploadDoc } from '../_shared/docs.ts';
import { googleFileOf } from '../_shared/core/paste.ts';
import { retime } from '../_shared/classtimes.ts';

serve('docs', async (req, sql, path) => {
  const user = await requireUser(req, sql);
  const b = await body<{ courseId?: string; fileId?: string; url?: string; name?: string; mime?: string; data?: string; stage?: string; docId?: string; text?: string }>(req);
  // Grades pasted in a layout the app couldn't read itself.
  if (path === '/paste') {
    if (!b.text || typeof b.text !== 'string' || b.text.length > 60_000) throw new HttpError(400, 'Paste the grades first (up to about 60,000 characters).');
    return json({ rows: await aiGrades(sql, user.id, b.text, defaultDeps()) });
  }
  if (!b.courseId || !/^[0-9a-f-]{36}$/i.test(b.courseId)) throw new HttpError(400, 'Which class?');
  const d = defaultDeps();
  if (path === '/candidates') return json({ files: await candidates(sql, user.id, b.courseId, d) });
  if (path === '/retime') {
    const [c] = await sql`select id from courses where id = ${b.courseId} and user_id = ${user.id}`;
    if (!c) throw new HttpError(404, 'Class not found.');
    return json({ retimed: await retime(sql, user.id, b.courseId) });
  }
  if (path === '/syllabus') {
    const fileId = b.fileId ?? googleFileOf(b.url)?.id;
    if (!fileId || !/^[\w-]{10,}$/.test(fileId)) throw new HttpError(400, 'Pick a file, or paste a Google Drive link.');
    return json(await readSyllabus(sql, user.id, b.courseId, fileId, d));
  }
  if (path === '/gradebook') return json(await readGradebook(sql, user.id, b.courseId, d));
  if (path === '/upload') {
    if (!b.data || typeof b.data !== 'string') throw new HttpError(400, 'Pick a file to upload.');
    let bytes: Uint8Array;
    try { bytes = Uint8Array.from(atob(b.data.replace(/^data:[^,]*,/, '')), ch => ch.charCodeAt(0)); }
    catch { throw new HttpError(400, 'That file didn\'t upload properly. Try again.'); }
    const f = { name: String(b.name ?? ''), mime: String(b.mime ?? ''), bytes };
    return json(b.stage === 'store' ? await uploadDoc(sql, user.id, b.courseId, f, d, { readNow: false }) : await uploadDoc(sql, user.id, b.courseId, f, d));
  }
  if (path === '/read') {
    if (!b.docId || !/^[0-9a-f-]{36}$/i.test(b.docId)) throw new HttpError(400, 'Which upload?');
    return json(await readUploaded(sql, user.id, b.docId, d));
  }
  throw new HttpError(404, 'Not found');
});
