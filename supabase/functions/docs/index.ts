// Course documents (the two background systems in _shared/coursedocs.ts) and the teacher's gradebook.
// Everything here is a last resort: Inklein finds and reads a class's documents by itself on every sync.
//
// POST /docs/add       {courseId, url}                       a Google Doc/Sheet/Slides link the student adds; read now
// POST /docs/upload    {courseId, name, mime, data, replaces?} a file the student uploads (or a copy of a Classroom PDF); read now
// POST /docs/ignore    {courseId, docId, ignored}            don't use this document (its work leaves; grading settles again)
// POST /docs/grading   {courseId, docId}                     use this document for the class's grading
// POST /docs/recheck   {courseId}                            look for documents and read the class's documents again now
// POST /docs/gradebook {courseId}                            read the teacher's linked Google Sheet; rows to review
// POST /docs/paste     {text}                                grades pasted in a layout the app couldn't read
// POST /docs/retime    {courseId}                            class times changed: re-time the class's document work
import { serve, requireUser, json, body, HttpError } from '../_shared/http.ts';
import { defaultDeps } from '../_shared/google.ts';
import { aiGrades, readGradebook } from '../_shared/sheets.ts';
import { addLink, addUpload, findClassDocs, readClassDocs, setIgnored, useForGrading } from '../_shared/coursedocs.ts';
import { retime } from '../_shared/classtimes.ts';

const UUID = /^[0-9a-f-]{36}$/i;

serve('docs', async (req, sql, path) => {
  const user = await requireUser(req, sql);
  const b = await body<{ courseId?: string; docId?: string; url?: string; name?: string; mime?: string; data?: string; replaces?: string; ignored?: boolean; text?: string }>(req);
  if (path === '/paste') {
    if (!b.text || typeof b.text !== 'string' || b.text.length > 60_000) throw new HttpError(400, 'Paste the grades first (up to about 60,000 characters).');
    return json({ rows: await aiGrades(sql, user.id, b.text, defaultDeps()) });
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
    case '/retime': return json({ retimed: await retime(sql, user.id, b.courseId) });
  }
  throw new HttpError(404, 'Not found');
});
