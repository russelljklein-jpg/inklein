// Course documents (the two background systems in _shared/coursedocs.ts) and the teacher's gradebook.
// Everything here is a last resort: Inklein finds and reads a class's documents by itself on every sync.
//
// POST /docs/picker    {courseId?}                           a drive.file-only token for Google's file picker, and the files to preselect
// POST /docs/picked    {courseId?, files: [{id, name, mimeType, url}]} the student picked these in the picker: read them now
// POST /docs/add       {courseId, url}                       a Google Doc/Sheet/Slides link the student adds; read now
// POST /docs/upload    {courseId, name, mime, data, replaces?} a file the student uploads (or a copy of a Classroom PDF); read now
// POST /docs/ignore    {courseId, docId, ignored}            don't use this document (its work leaves; grading settles again)
// POST /docs/grading   {courseId, docId}                     use this document for the class's grading
// POST /docs/recheck   {courseId}                            look for documents and read the class's documents again now
// POST /docs/gradebook {courseId}                            read the teacher's linked Google Sheet; rows to review
// POST /docs/linked    {courseId}                            read the gradebook just linked, and fill in its grades now
// POST /docs/paste     {text}                                grades pasted in a layout the app couldn't read
// POST /docs/retime    {courseId}                            class times changed: re-time the class's document work
import { serve, requireUser, json, body, HttpError } from '../_shared/http.ts';
import { defaultDeps, pickerToken } from '../_shared/google.ts';
import { optEnv } from '../_shared/env.ts';
import { aiGrades, readGradebook, readLinked } from '../_shared/sheets.ts';
import { addLink, addUpload, findClassDocs, needsPick, picked, readClassDocs, setIgnored, useForGrading, type PickedFile } from '../_shared/coursedocs.ts';
import { retime } from '../_shared/classtimes.ts';

const UUID = /^[0-9a-f-]{36}$/i;

serve('docs', async (req, sql, path) => {
  const user = await requireUser(req, sql);
  const b = await body<{ files?: PickedFile[]; courseId?: string; docId?: string; url?: string; name?: string; mime?: string; data?: string; replaces?: string; ignored?: boolean; text?: string }>(req);
  if (path === '/paste') {
    if (!b.text || typeof b.text !== 'string' || b.text.length > 60_000) throw new HttpError(400, 'Paste the grades first (up to about 60,000 characters).');
    return json({ rows: await aiGrades(sql, user.id, b.text, defaultDeps()) });
  }
  if (path === '/picker' || path === '/picked') {
    const courseId = b.courseId && UUID.test(b.courseId) ? b.courseId : null;
    const [i] = await sql`select status from integrations where user_id = ${user.id} and service = 'drive'`;
    if (i?.status !== 'connected') throw new HttpError(409, 'Connect Google Docs so Inklein can open course documents.');
    if (path === '/picker') {
      const { token, expiresIn } = await pickerToken(sql, user.id, defaultDeps());
      // The API key and the project number are public (Google's picker runs in the page); the key is limited to the Picker API and Inklein's sites.
      return json({ token, expiresIn, apiKey: optEnv('GOOGLE_PICKER_API_KEY') ?? null, appId: (optEnv('GOOGLE_CLIENT_ID') ?? '').split('-')[0] || null, files: await needsPick(sql, user.id, courseId) });
    }
    const files = (Array.isArray(b.files) ? b.files : []).filter(f => f && typeof f.id === 'string' && /^[\w-]{10,200}$/.test(f.id)).slice(0, 100)
      .map(f => ({ id: f.id, name: typeof f.name === 'string' ? f.name : undefined, mimeType: typeof f.mimeType === 'string' ? f.mimeType : undefined, url: typeof f.url === 'string' ? f.url : undefined }));
    if (!files.length) throw new HttpError(400, 'Pick at least one file.');
    return json(await picked(sql, user.id, files, courseId, defaultDeps()));
  }
  if (!b.courseId || !UUID.test(b.courseId)) throw new HttpError(400, 'Which class?');
  const [c] = await sql`select id, source from courses where id = ${b.courseId} and user_id = ${user.id}`;
  if (!c) throw new HttpError(404, 'Class not found.');
  const d = defaultDeps();
  switch (path) {
    case '/add':
      if (!b.url || typeof b.url !== 'string') throw new HttpError(400, 'Paste a link to a Google Doc, Sheet or Slides file.');
      return json(await addLink(sql, user.id, b.courseId, b.url, d));
    case '/upload': {
      if (!b.data || typeof b.data !== 'string') throw new HttpError(400, 'Pick a file to upload.');
      let bytes: Uint8Array;
      try { bytes = Uint8Array.from(atob(b.data.replace(/^data:[^,]*,/, '')), ch => ch.charCodeAt(0)); }
      catch { throw new HttpError(400, 'That file didn\'t upload properly. Try again.'); }
      return json(await addUpload(sql, user.id, b.courseId, { name: String(b.name ?? ''), mime: String(b.mime ?? ''), bytes }, d, b.replaces && UUID.test(b.replaces) ? b.replaces : null));
    }
    case '/ignore':
      if (!b.docId || !UUID.test(b.docId)) throw new HttpError(400, 'Which document?');
      await setIgnored(sql, user.id, b.docId, b.ignored !== false);
      return json({ ok: true });
    case '/grading':
      if (!b.docId || !UUID.test(b.docId)) throw new HttpError(400, 'Which document?');
      return json(await useForGrading(sql, user.id, b.docId));
    case '/recheck': {
      if (c.source === 'classroom') await findClassDocs(sql, user.id, d, { courseIds: [b.courseId] });
      const r = await readClassDocs(sql, d, { userId: user.id, courseId: b.courseId, force: true, until: Date.now() + 50_000, maxAi: 6 });
      return json(r);
    }
    case '/gradebook': return json(await readGradebook(sql, user.id, b.courseId, d));
    case '/linked': return json(await readLinked(sql, user.id, b.courseId, d));
    case '/retime': return json({ retimed: await retime(sql, user.id, b.courseId) });
  }
  throw new HttpError(404, 'Not found');
});
