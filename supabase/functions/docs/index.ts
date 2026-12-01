// POST /docs/candidates {courseId}           files in the class that might be the syllabus
// POST /docs/syllabus   {courseId, fileId}   read one with Gemini; returns the suggested grading setup to review
// POST /docs/gradebook  {courseId}           read the teacher's linked Google Sheet; returns rows to review
import { serve, requireUser, json, body, HttpError } from '../_shared/http.ts';
import { defaultDeps } from '../_shared/google.ts';
import { candidates, readGradebook, readSyllabus } from '../_shared/docs.ts';
import { googleFileOf } from '../_shared/core/paste.ts';

serve('docs', async (req, sql, path) => {
  const user = await requireUser(req, sql);
  const b = await body<{ courseId?: string; fileId?: string; url?: string }>(req);
  if (!b.courseId || !/^[0-9a-f-]{36}$/i.test(b.courseId)) throw new HttpError(400, 'Which class?');
  const d = defaultDeps();
  if (path === '/candidates') return json({ files: await candidates(sql, user.id, b.courseId, d) });
  if (path === '/syllabus') {
    const fileId = b.fileId ?? googleFileOf(b.url)?.id;
    if (!fileId || !/^[\w-]{10,}$/.test(fileId)) throw new HttpError(400, 'Pick a file, or paste a Google Drive link.');
    return json(await readSyllabus(sql, user.id, b.courseId, fileId, d));
  }
  if (path === '/gradebook') return json(await readGradebook(sql, user.id, b.courseId, d));
  throw new HttpError(404, 'Not found');
});
