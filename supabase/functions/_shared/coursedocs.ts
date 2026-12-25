/**
 * Course documents: two systems that run on every sync, with nothing for the student to do.
 *
 *  find   Every Classroom class's materials, announcements and assignment attachments are listed. Each Google
 *         Doc, Sheet, Slides, PDF or Word file becomes a
 *         class_docs row, ranked by title: course expectations first for grading, unit syllabi and homework
 *         calendars first for work.
 *  read   New documents are read straight away; read ones are checked again on a schedule (work documents
 *         every 20 minutes, others every few hours) and read again only when their words changed. Inklein's
 *         own readers go first (no AI); the reading service fills in what they can't.
 *  A      settleGrading: of every document in the class with a complete grading answer, the best-ranked one
 *         sets the class's categories, weights, scale, missing-work rule and grading periods. A setup the
 *         student changed is never replaced.
 *  B      applyWork: dated work in a document becomes assignments (source 'syllabus', linked to the document),
 *         kept in step on every read: new nights' homework is added, moved dates move, work that left the
 *         document is retired. Classroom's own assignments and other documents' work are never duplicated, and
 *         a student's edits are never undone.
 */
import { logError, type Sql } from './db.ts';
import { accessToken, allPages, GoogleError, type Deps } from './google.ts';
import { NotGoogleFile } from './gdocs.ts';
import { HttpError } from './http.ts';
import { notify } from './classroom.ts';
import { deadlinesFor } from './classtimes.ts';
import { adoptGradebook, gradesInSheet, scaleOf, whoIs } from './sheets.ts';
import { aiCapped, aiCount, askAI, docxText, GeminiBusy, GeminiRejected, pdfText, readFile } from './reader.ts';
import { googleFileOf, looksLikeGradebook, publishedCsvOf } from './core/paste.ts';
import { suggestSystem } from './core/skills.ts';
import { DEFAULT_SCALE, categoryExamples, guessCategory } from './core/grades.ts';
import { estimateMinutes, guessDifficulty, guessImportance, guessKind } from './core/work.ts';
import { cleanTree, leaves, type PeriodNode, type PeriodTree } from './core/periods.ts';
import { backoffMinutes } from './core/gemini.ts';
import {
  APPLY_AT, isStyleGuide, combineGrading, combineWork, withListedWork, deptSystemOf, UNCOUNTED_TITLE, uncountedKinds, type UncountedKind, gradingSig, localGrading, localPeriods, localWork, mentionsPeriodWeights, normalizeGrading, normalizeWork, periodsWith, quarterStyle, pickGrading, planWork, policySig,
  rankTitle, schoolYearOf, signals, termsFor, unitOfTitle, type DocRole, type ExistingWork, type Grading,
} from './core/coursedocs.ts';
import { sheetWork } from './core/sheetwork.ts';

const CLASSROOM = 'https://classroom.googleapis.com/v1';
/** How often a read document is checked for edits, by what it's used for. */
const CHECK_WORK_MIN = 20, CHECK_GRADING_MIN = 6 * 60, CHECK_OTHER_MIN = 24 * 60, CHECK_COPY_MIN = 7 * 24 * 60;
const UPLOAD_MAX = 6_000_000;

const today = (d: Pick<Deps, 'now'>) => new Date(d.now()).toISOString().slice(0, 10);
const kindOf = (url: string | null | undefined, title: string): 'doc' | 'sheet' | 'slides' | 'pdf' | 'word' | 'other' => {
  const g = googleFileOf(url ?? '');
  if (g?.kind === 'doc' || g?.kind === 'sheet' || g?.kind === 'slides') return g.kind;
  if (/\.pdf$/i.test(title)) return 'pdf';
  if (/\.docx?$/i.test(title)) return 'word';
  return 'other';
};

async function sha(text: string): Promise<string> {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...b.slice(0, 16)].map(x => x.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------------------
// Find
// ---------------------------------------------------------------------------

type GMat = { driveFile?: { driveFile?: { id: string; title?: string; alternateLink?: string } }; link?: { url: string; title?: string } };
interface Found { fileId: string; title: string; url: string | null; foundIn: 'material' | 'announcement' | 'assignment'; postTitle: string; postedAt: string | null; alone?: boolean }

/** List every likely course document in the student's Classroom classes (not ones they've hidden) and remember new ones. Never throws. */
export async function findClassDocs(sql: Sql, userId: string, d: Deps, o: { courseIds?: string[] } = {}): Promise<number> {
  let added = 0;
  try {
    const classes = await sql`select id, name, source_id, gradebook_url from courses where user_id = ${userId} and source = 'classroom' and not archived and not hidden
      ${o.courseIds?.length ? sql`and id = any(${o.courseIds})` : sql``}`;
    if (!classes.length) return 0;
    const token = await accessToken(sql, userId, d);
    await Promise.all([0, 1, 2].map(async lane => {
      for (let k = lane; k < classes.length; k += 3) {
        const c = classes[k];
        try { const n = await findInClass(sql, userId, { id: c.id, name: c.name, sourceId: c.source_id, gradebookUrl: c.gradebook_url }, token, d); added += n; }
        catch (e) { await logError(sql, { severity: 'warning', category: 'import', service: 'classroom', userId, message: `Finding course documents in ${c.name}: ${(e as Error).message}` }); }
      }
    }));
  } catch (e) {
    if (!(e instanceof GoogleError && e.kind === 'auth')) await logError(sql, { severity: 'warning', category: 'import', service: 'classroom', userId, message: `Finding course documents: ${(e as Error).message}` });
  }
  return added;
}

async function findInClass(sql: Sql, userId: string, c: { id: string; name: string; sourceId: string; gradebookUrl: string | null }, token: string, d: Deps): Promise<number> {
  const found = new Map<string, Found>();
  const links: { title: string; url: string }[] = [];
  const add = (f: Found) => { if (f.fileId && !found.has(f.fileId)) found.set(f.fileId, f); };
  const fromMats = (mats: GMat[] | undefined, postTitle: string, foundIn: Found['foundIn'], postedAt: string | null) => {
    // The post's title speaks for its file only when it's the post's one file ("Unit 1 Syllabus" with a single doc).
    const alone = (mats ?? []).filter(m => m.driveFile?.driveFile?.id || googleFileOf(m.link?.url)).length === 1;
    for (const m of mats ?? []) {
      const f = m.driveFile?.driveFile;
      if (f?.id) { add({ fileId: f.id, title: f.title ?? postTitle, url: f.alternateLink ?? null, foundIn, postTitle, postedAt, alone }); if (f.alternateLink) links.push({ title: f.title ?? postTitle, url: f.alternateLink }); }
      else if (m.link?.url) {
        links.push({ title: m.link.title || postTitle, url: m.link.url });
        const g = googleFileOf(m.link.url);
        if (g) add({ fileId: g.id, title: m.link.title || postTitle, url: m.link.url, foundIn, postTitle, postedAt, alone });
      }
    }
  };
  const fromText = (text: string | undefined, postTitle: string, foundIn: Found['foundIn'], postedAt: string | null) => {
    for (const ln of (text ?? '').split('\n')) for (const u of ln.match(/https?:\/\/[^\s)>\]]+/g) ?? []) {
      const title = ln.replace(u, '').replace(/[:\-–—]\s*$/, '').trim().slice(0, 120) || postTitle;
      links.push({ title, url: u });
      const g = googleFileOf(u);
      if (g) add({ fileId: g.id, title, url: u, foundIn, postTitle, postedAt });
    }
  };
  type Mat = { title?: string; description?: string; materials?: GMat[]; creationTime?: string; updateTime?: string };
  type Ann = { text?: string; materials?: GMat[]; creationTime?: string; updateTime?: string };
  const [mats, anns] = await Promise.all([
    allPages<Mat>(`${CLASSROOM}/courses/${c.sourceId}/courseWorkMaterials?pageSize=100`, 'courseWorkMaterial', token, d, 10).catch(() => [] as Mat[]),
    allPages<Ann>(`${CLASSROOM}/courses/${c.sourceId}/announcements?pageSize=100`, 'announcements', token, d, 5).catch(() => [] as Ann[]),
  ]);
  for (const m of mats) { fromMats(m.materials, m.title ?? 'Class materials', 'material', m.updateTime ?? m.creationTime ?? null); fromText(m.description, m.title ?? 'Class materials', 'material', m.updateTime ?? null); }
  for (const a of anns) { const head = (a.text ?? 'Announcement').split('\n')[0].slice(0, 80); fromMats(a.materials, head, 'announcement', a.updateTime ?? a.creationTime ?? null); fromText(a.text, head, 'announcement', a.updateTime ?? null); }
  // Files on assignments, the teacher's and the student's own copies: every Google Sheet (a gradebook is often
  // posted as an assignment, and it's recognised by what's in it), and other files whose title or assignment
  // says they're a syllabus, schedule or calendar.
  const work = await sql`select title, description, materials, my_files from assignments where course_id = ${c.id} and user_id = ${userId} and source = 'classroom'`;
  for (const w of work) {
    const files = [...(w.materials ?? []), ...(w.my_files ?? [])] as { type: string; title: string; url: string | null; driveId?: string }[];
    const alone = files.length === 1;
    for (const m of files) {
      if (m.url) { links.push({ title: m.title || w.title, url: m.url }); if (w.title && w.title !== m.title) links.push({ title: w.title, url: m.url }); }
      const g = m.type === 'link' ? googleFileOf(m.url) : null;
      const id = m.type === 'drive' ? m.driveId : g?.id;
      if (!id) continue;
      const sheet = (g?.kind ?? kindOf(m.url, m.title)) === 'sheet';
      const r = rankTitle(m.title ?? '', c.name), rp = rankTitle(w.title ?? '', c.name);
      if (!sheet && Math.max(r.grading, r.work, rp.grading, rp.work) < 50) continue;
      add({ fileId: id, title: m.title || w.title, url: m.url, foundIn: 'assignment', postTitle: w.title, postedAt: null, alone });
    }
  }
  await adoptGradebook(sql, userId, { id: c.id, gradebook_url: c.gradebookUrl }, links).catch(() => {});
  let n = 0;
  for (const f of found.values()) {
    // The post's own title often says more than the file's ("Unit 1 Syllabus" posting "Untitled document").
    const untitled = /^(untitled|copy of untitled)/i.test(f.title);
    const a = rankTitle(f.title, c.name), b = f.alone || untitled ? rankTitle(f.postTitle, c.name) : { grading: 0, work: 0 };
    const rg = Math.max(a.grading, b.grading), rw = Math.max(a.work, b.work);
    const title = untitled && f.postTitle ? f.postTitle : f.title;
    const kind = kindOf(f.url, f.title);
    const [r] = await sql`insert into class_docs (user_id, course_id, file_id, kind, title, url, found_in, posted_at, rank_grading, rank_work, status)
      values (${userId}, ${c.id}, ${f.fileId}, ${kind}, ${title.slice(0, 300)}, ${f.url && /^https?:\/\//i.test(f.url) ? f.url.slice(0, 1000) : null}, ${f.foundIn},
        ${f.postedAt}, ${rg}, ${rw}, 'new')
      on conflict (course_id, file_id) do update set title = excluded.title, url = coalesce(excluded.url, class_docs.url), posted_at = coalesce(excluded.posted_at, class_docs.posted_at),
        rank_grading = greatest(class_docs.rank_grading, excluded.rank_grading), rank_work = greatest(class_docs.rank_work, excluded.rank_work),
        next_check_at = case when excluded.posted_at is not null and excluded.posted_at is distinct from class_docs.posted_at then now() else class_docs.next_check_at end
      returning (xmax = 0) as inserted`;
    if (r?.inserted) n++;
  }
  // A PDF or Word file the student already uploaded a copy of (same name) is covered by that copy.
  await sql`update class_docs d set ignored = true where d.course_id = ${c.id} and d.status in ('needs_copy', 'no_access') and d.kind in ('pdf', 'word') and not d.ignored
    and exists (select 1 from class_docs u where u.course_id = d.course_id and starts_with(u.file_id, 'upload:') and not u.ignored and lower(u.title) = lower(d.title))`;
  return n;
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

interface DocRow { id: string; user_id: string; course_id: string; file_id: string; kind: string; title: string | null; url: string | null; status: string;
  text_hash: string | null; rank_grading: number; rank_work: number; work_count: number; read_at: string | null; attempts: number; found_in: string }
type Budget = { ai: number; aiDown: boolean };

/** What one read found, for the endpoints that read a document the student added and say what happened. */
export interface ReadOutcome { status: string; role: DocRole; grading: boolean; usedForGrading: boolean; work: number; added: number; waiting: boolean; message: string | null }

/**
 * Read documents that are new, waiting for the reading service, or due a check, until `until`. Best-ranked first.
 * With `userId`/`courseId` only that student's or class's documents; `force` reads them all now. A class the student
 * has hidden is left alone: its documents wait as they are, and are read once the class is shown again.
 */
export async function readClassDocs(sql: Sql, d: Deps, o: { until: number; userId?: string; courseId?: string; docId?: string; force?: boolean; maxAi?: number }): Promise<{ read: number; added: number }> {
  const out = { read: 0, added: 0 };
  const budget: Budget = { ai: o.maxAi ?? 12, aiDown: false };
  const tried = new Set<string>();
  while (Date.now() < o.until - 15_000) {
    const [doc] = await sql`update class_docs cd set status = 'reading', next_check_at = now() + interval '5 minutes'
      from (
        select x.id, x.status as was from class_docs x join profiles p on p.id = x.user_id and p.status = 'active'
        where not x.ignored and not exists (select 1 from courses c where c.id = x.course_id and c.hidden) and x.id <> all(${[...tried, '00000000-0000-0000-0000-000000000000']}::uuid[])
          and (x.kind in ('doc', 'sheet', 'slides', 'pdf', 'word', 'other') or starts_with(x.file_id, 'upload:'))
          and (${!!o.force} or x.status = 'new' or (x.status in ('waiting', 'reading', 'read', 'no_access', 'unreadable') and x.next_check_at <= now()))
          and (starts_with(x.file_id, 'upload:') or exists (select 1 from integrations i where i.user_id = x.user_id and i.service = 'drive' and i.status = 'connected'))
          ${o.userId ? sql`and x.user_id = ${o.userId}` : sql``} ${o.courseId ? sql`and x.course_id = ${o.courseId}` : sql``} ${o.docId ? sql`and x.id = ${o.docId}` : sql``}
        order by (x.status = 'new') desc, greatest(x.rank_grading, x.rank_work) desc, x.next_check_at limit 1
        for update of x skip locked) s
      where cd.id = s.id
      returning cd.id, cd.user_id, cd.course_id, cd.file_id, cd.kind, cd.title, cd.url, s.was as status, cd.text_hash, cd.rank_grading, cd.rank_work, cd.work_count, cd.read_at, cd.attempts, cd.found_in`;
    if (!doc) break;
    tried.add(doc.id);
    out.read++;
    try { out.added += (await readOne(sql, doc as unknown as DocRow, d, budget, !!o.force)).added; }
    catch (e) {
      if (e instanceof GoogleError && e.kind === 'auth') {
        await sql`update class_docs set status = 'waiting', last_error = 'Google needs to be reconnected', next_check_at = now() + interval '1 hour' where id = ${doc.id}`;
        if (o.userId) break; else continue;
      }
      await sql`update class_docs set status = 'waiting', attempts = attempts + 1, last_error = ${String((e as Error).message ?? e).slice(0, 500)},
        next_check_at = now() + make_interval(mins => ${backoffMinutes(doc.attempts + 1)}) where id = ${doc.id}`;
      await logError(sql, { severity: 'warning', category: 'import', service: 'gemini', userId: doc.user_id, message: `Reading "${doc.title}": ${(e as Error).message}` });
    }
  }
  return out;
}

/** The words in a document, or why there aren't any. */
async function wordsOf(sql: Sql, doc: DocRow, d: Deps): Promise<{ text: string | null; pdf?: Uint8Array; name: string; url: string | null; kind?: string; tabs?: { title: string; text: string }[] } | { problem: 'needs_copy' | 'no_access' | 'unreadable' }> {
  if (doc.file_id.startsWith('upload:')) {
    const [u] = await sql`select upload_text, upload_pdf, title from class_docs where id = ${doc.id}`;
    const pdf = u?.upload_pdf ? new Uint8Array(u.upload_pdf) : undefined;
    const text = u?.upload_text ?? (pdf ? await pdfText(pdf) : null);
    if (!text && !pdf) return { problem: 'unreadable' };
    return { text, pdf: text ? undefined : pdf, name: u.title ?? 'Uploaded document', url: null };
  }
  try {
    const f = await readFile(doc.file_id, await accessToken(sql, doc.user_id, d), d, doc.url);
    return { text: f.text ?? null, pdf: f.pdf, name: f.meta.name, url: f.meta.webViewLink ?? doc.url, kind: f.meta.mimeType === 'application/pdf' ? 'pdf' : /wordprocessingml/.test(f.meta.mimeType) ? 'word' : f.meta.mimeType.replace('google/', ''), tabs: f.tabs };
  } catch (e) {
    if (e instanceof NotGoogleFile) return { problem: 'needs_copy' };
    if (e instanceof GoogleError && e.kind !== 'auth' && (e.status === 403 || e.status === 404 || e.kind === 'permission')) return { problem: 'no_access' };
    throw e;
  }
}

async function readOne(sql: Sql, doc: DocRow, d: Deps, budget: Budget, force: boolean): Promise<{ added: number; outcome: ReadOutcome }> {
  const userId = doc.user_id;
  const [c] = await sql`select id, name, archived from courses where id = ${doc.course_id} and user_id = ${userId}`;
  const base: ReadOutcome = { status: 'read', role: 'none', grading: false, usedForGrading: false, work: 0, added: 0, waiting: false, message: null };
  if (!c || c.archived) { await sql`update class_docs set status = 'read', next_check_at = now() + interval '7 days' where id = ${doc.id}`; return { added: 0, outcome: base }; }
  const w = await wordsOf(sql, doc, d);
  if ('problem' in w) {
    const mins = w.problem === 'needs_copy' ? CHECK_COPY_MIN : CHECK_OTHER_MIN;
    // A file the student hasn't chosen in Google's picker yet (drive.file): tell them once, per class and day.
    if (w.problem === 'no_access' && doc.status === 'new' && !['doc', 'sheet', 'slides'].includes(doc.kind)) {
      await notify(sql, userId, 'syllabus', `New class files in ${c.name}`, 'Choose them in Google so Inklein can read them: select them all, then press Select.',
        `/grades/${c.id}`, `pick:${c.id}:${today(d)}`);
    }
    await sql`update class_docs set status = ${w.problem}, kind = case when ${w.problem} = 'needs_copy' and kind = 'other' then 'pdf' else kind end, checked_at = now(),
      next_check_at = now() + make_interval(mins => ${mins}), last_error = null where id = ${doc.id}`;
    return { added: 0, outcome: { ...base, status: w.problem, message: w.problem === 'needs_copy' ? 'Inklein can\'t read this kind of file. Upload a PDF copy to read it.' : (['doc', 'sheet', 'slides'].includes(doc.kind) ? 'Your Google account can\'t open this file. Ask your teacher to share it, or upload a copy.' : 'Choose this file in Google\'s file picker so Inklein can open it.') } };
  }
  const text = w.text?.trim() ?? null;
  const isSheet = (w.kind ?? doc.kind) === 'sheet';
  // The reader's version is part of a sheet's hash, so sheets read as plain lines before are read again by column.
  const hash = await sha((isSheet ? 'columns:' : '') + (text ?? `pdf:${w.pdf?.length ?? 0}`));
  if (!force && doc.status !== 'new' && doc.status !== 'waiting' && hash === doc.text_hash) {
    const [{ used, graded }] = await sql`select used_for as used, grading is not null as graded from class_docs where id = ${doc.id}`;
    const mins = used.includes('work') ? CHECK_WORK_MIN : used.includes('grading') ? CHECK_GRADING_MIN : CHECK_OTHER_MIN;
    await sql`update class_docs set status = 'read', checked_at = now(), next_check_at = now() + make_interval(mins => ${mins}) where id = ${doc.id}`;
    if (graded) await settleGrading(sql, userId, c.id);   // cheap: follows a student's change to the setup, or a better document going away
    return { added: 0, outcome: { ...base, status: 'unchanged' } };
  }

  // A teacher's gradebook (a sheet of scores): read for the student's grades on every sync, never for work, and
  // never sent to the reading service (it may hold other students' grades).
  const tabs = !isSheet ? [] : w.tabs?.length ? w.tabs : text ? [{ title: '', text }] : [];
  if (isSheet) {
    if (tabs.some(t => looksLikeGradebook(t.text))) return { added: 0, outcome: await asGradebook(sql, doc, { id: c.id, name: c.name }, w.name, w.url, tabs, hash) };
  }

  // What the document is good for, from its words and its title.
  const sig = text ? signals(text) : { grading: 50, work: 50 };   // a scanned PDF: only the reading service can tell
  const wantGrading = sig.grading >= 16 || (doc.rank_grading >= 80 && sig.grading >= 6);
  const day = today(d);
  const name = keepTitle(doc.title, w.name) ?? 'Course document';
  const styleGuide = isStyleGuide(name);
  const wantWork = sig.work >= 12 && !styleGuide;
  const yearStart = schoolYearOf(name, text);
  const unit = unitOfTitle(name);
  const localG0 = text && wantGrading ? localGrading(text) : null;
  const localP = text && wantGrading ? periodsWith(localPeriods(text), quarterStyle(text)) : null;
  const localG = localG0 ? { ...localG0, periods: localP } : null;
  // Quarter and semester weighting the reader couldn't follow is worth a read by the reading service.
  const wantPeriods = !!text && wantGrading && !localP && mentionsPeriodWeights(text);
  // A sheet is read by its columns. One that lists several sections side by side is mostly other students' classes,
  // so only Inklein's reader, which knows whose column is whose, says what this student has to do.
  const sheet = isSheet && wantWork ? sheetWork(tabs, day, yearStart, unit, { names: (await whoIs(sql, userId)).names, className: c.name }) : null;
  const localW = sheet ? sheet.work : text && wantWork ? localWork(text, day, yearStart, unit) : [];
  const bySection = !!sheet?.sections;

  // The reading service, when Inklein's own readers can't settle it: grading it couldn't read exactly, or any dated work.
  let aiG: Grading | null = null, aiW: ReturnType<typeof normalizeWork> | null = null, aiOk = false, waiting = false;
  const needAi = (wantGrading && !localG) || wantPeriods || (wantWork && !bySection) || (!text && !!w.pdf && !styleGuide);
  if (needAi) {
    const [flags] = await sql`select value from app_settings where key = 'features'`;
    if (flags?.value?.syllabus_ai && !budget.aiDown && budget.ai > 0 && !(await aiCapped(sql, userId))) {
      budget.ai--;
      try {
        const r = await askAI(sql, userId, 'course-doc', { title: name, text: text ?? undefined, pdf: w.pdf }, c.name, d, { deadline: Date.now() + 50_000 });
        if (r.provider !== 'cache') await aiCount(sql, userId);
        aiOk = true;
        aiG = normalizeGrading(r.raw);
        aiW = normalizeWork(r.raw, day, yearStart).map(x => ({ ...x, unit: x.unit ?? unit }));
      } catch (e) {
        if (e instanceof GeminiBusy || (e instanceof HttpError && e.status === 503)) { budget.aiDown = true; waiting = true; }
        else if (!(e instanceof GeminiRejected)) throw e;
      }
    } else if (flags?.value?.syllabus_ai) waiting = true;   // capped for today or the service is down: what Inklein's readers found is used now, the rest later
  }
  let grading = combineGrading(aiG, localG);
  const byAi = !!aiG && grading?.categories === aiG.categories;
  // The work the document lists under each category ("formative assessments: almost all memos") sorts assignments by title.
  if (grading && text) grading = { ...grading, categories: withListedWork(text, grading.categories) };
  // How quarters and semesters combine, read by Inklein's own reader, is kept even when it couldn't read the
  // categories itself (a World Language class: "First Semester Grade = 45% 1st Quarter / 55% 2nd Quarter").
  if (grading && !grading.periods && localP) grading = { ...grading, periods: localP };
  // A department class (Biology, World Language) is graded on the department's standards, whatever its documents call the parts.
  const system = deptSystemOf(grading, text, c.name);
  if (system) grading = { ...(grading ?? { method: 'standards', categories: [], scale: null, missing: 'unknown', periods: localP, notes: [], evidence: [] }), confidence: Math.max(grading?.confidence ?? 0, 0.9), system };
  // Kinds of work the document says don't count ("homework assignments do not count toward your average").
  const uncounted = grading && text ? uncountedKinds(text) : [];
  if (grading && uncounted.length) grading = { ...grading, uncounted };
  const work = styleGuide ? [] : combineWork(aiOk && !bySection ? aiW : null, localW);
  const role: DocRole = grading && work.length ? 'both' : grading ? 'grading' : work.length ? 'work' : 'none';

  await sql`update class_docs set status = ${waiting ? 'waiting' : 'read'}, role = ${role}, text_hash = ${waiting ? doc.text_hash : hash}, read_at = now(), checked_at = now(),
    attempts = ${waiting ? doc.attempts + 1 : 0}, last_error = ${waiting ? 'The reading service is busy; Inklein will try again.' : null},
    title = ${name}, url = coalesce(${w.url}, url), kind = ${doc.kind === 'other' && w.kind ? w.kind : doc.kind},
    grading = ${grading ? sql.json(grading as never) : null}, grading_how = ${grading ? (byAi ? 'ai' : 'reader') : null}, work_count = ${waiting && !work.length ? doc.work_count : work.length},
    next_check_at = now() + make_interval(mins => ${waiting ? backoffMinutes(doc.attempts + 1) : work.length ? CHECK_WORK_MIN : grading ? CHECK_GRADING_MIN : CHECK_OTHER_MIN})
    where id = ${doc.id}`;

  // System B for this document, then System A for its class.
  let added = 0;
  if (work.length || (doc.work_count > 0 && !waiting) || styleGuide) added = await applyWork(sql, userId, { id: c.id, name: c.name }, doc, work, day, !doc.read_at, bySection || styleGuide);
  const settled = await settleGrading(sql, userId, c.id);
  const usedForGrading = settled.docId === doc.id;
  return { added, outcome: { status: waiting ? 'waiting' : 'read', role, grading: !!grading && grading.confidence >= APPLY_AT, usedForGrading, work: work.length, added, waiting, message: null } };
}

/**
 * A sheet of scores found among the class's documents: remembered as the class's gradebook (unless the student
 * linked one, or a readable one is already linked), so its grades are filled in on every sync.
 */
async function asGradebook(sql: Sql, doc: DocRow, c: { id: string; name: string }, name: string, url: string | null, tabs: { title: string; text: string }[], hash: string): Promise<ReadOutcome> {
  const link = url ?? doc.url ?? `https://docs.google.com/spreadsheets/d/${doc.file_id}/edit`;
  let mine = 0, problem: string | null = null;
  try { mine = gradesInSheet(tabs, await whoIs(sql, doc.user_id), await scaleOf(sql, c.id)).length; }
  catch (e) { problem = (e as Error).message.slice(0, 300); }
  await sql`update class_docs set status = 'read', role = 'gradebook', text_hash = ${hash}, read_at = now(), checked_at = now(), attempts = 0, last_error = ${problem},
    title = ${name}, url = ${link}, grading = null, work_count = 0, used_for = ${mine ? ['gradebook'] : []}, next_check_at = now() + interval '1 day' where id = ${doc.id}`;
  if (mine) {
    const [cur] = await sql`select gradebook_url, gradebook_source from courses where id = ${c.id}`;
    const readable = (u: string | null) => !!u && (!!googleFileOf(u) || !!publishedCsvOf(u));
    if (!cur?.gradebook_url || (cur.gradebook_source === 'found' && !readable(cur.gradebook_url))) {
      await sql`update courses set gradebook_url = ${link}, gradebook_source = 'found', gradebook_title = ${name.slice(0, 200)}, gradebook_checked_at = null where id = ${c.id}`;
      await notify(sql, doc.user_id, 'gradebook', `Found the gradebook for ${c.name}`, `"${name}" has your grades. Inklein checks it on every sync and fills in grades Classroom doesn't have.`,
        `/grades/${c.id}`, `gradebook:found:${c.id}:${link.slice(0, 200)}`);
    }
  }
  return { status: 'read', role: 'gradebook', grading: false, usedForGrading: false, work: 0, added: 0, waiting: false, message: problem };
}

// ---------------------------------------------------------------------------
// System B: dated work becomes assignments
// ---------------------------------------------------------------------------

async function applyWork(sql: Sql, userId: string, course: { id: string; name: string }, doc: DocRow, found: ReturnType<typeof localWork>, day: string, first: boolean, sure = false): Promise<number> {
  const [{ tz }] = await sql`select timezone as tz from profiles where id = ${userId}`;
  const prefix = doc.file_id + ':';
  const rows = await sql`select id, source_id, title, coalesce(due_date, (due_at at time zone ${tz})::date)::text as due, description, unit, student_edited, source_removed, hidden,
      case when due_at is null then null else to_char(due_at at time zone ${tz}, 'HH24:MI') end as time, due_time_source
    from assignments where user_id = ${userId} and course_id = ${course.id} and source = 'syllabus'`;
  const existing: ExistingWork[] = rows.map(r => ({
    id: r.id, sourceId: r.source_id ?? '', title: r.title, due: r.due, time: r.due_time_source === 'doc' ? r.time : null, note: noteOf(r.description), unit: r.unit,
    edited: r.student_edited || r.due_time_source === 'student', removed: r.source_removed, fromThisDoc: (r.source_id ?? '').startsWith(prefix),
  }));
  const classroom = (await sql`select title, coalesce(due_date, (due_at at time zone ${tz})::date)::text as due from assignments
    where user_id = ${userId} and course_id = ${course.id} and source = 'classroom'`).map(r => ({ title: r.title as string, due: r.due as string | null }));
  const plan = planWork(doc.file_id, found, existing, classroom, day, doc.work_count, sure);
  const from = `From "${doc.title ?? 'a course document'}".`;
  const cats = await sql`select id, name, weight, match_terms, is_extra_credit from grading_categories where course_id = ${course.id}`;
  const examples = categoryExamples(await sql`select title, category_id, category_source from assignments where course_id = ${course.id} and user_id = ${userId} and category_id is not null` as never);

  // New work, timed by the document or by class times.
  const times = await deadlinesFor(sql, userId, course.id, plan.create.map(x => ({ due: x.due, time: x.time })));
  let added = 0;
  for (const [i, x] of plan.create.entries()) {
    const dl = times[i];
    const k = guessKind(x.title).kind;
    const kind = k === 'assignment' && x.kind === 'assessment' ? 'test' : k;
    const catId = guessCategory(x.title, cats.map(c => ({ id: c.id, name: c.name, matchTerms: c.match_terms, extraCredit: c.is_extra_credit })), { examples });
    const cw = catId ? Number(cats.find(c => c.id === catId)?.weight ?? 0) : null;
    const diff = guessDifficulty({ kind });
    const [row] = await sql`insert into assignments (user_id, course_id, source, source_id, doc_id, title, description, unit, link, kind, due_date, due_at, due_time_source,
        category_id, category_source, difficulty, difficulty_source, importance, importance_source, est_minutes, est_source, status, last_synced_at)
      values (${userId}, ${course.id}, 'syllabus', ${x.key}, ${doc.id}, ${x.title}, ${(x.note ? x.note + '\n\n' : '') + from}, ${x.unit}, ${doc.url}, ${kind},
        ${dl.due_date}, ${dl.due_at}, ${dl.source}, ${catId}, ${catId ? 'auto' : null}, ${diff.value}, 'estimated',
        ${guessImportance({ title: x.title, kind, categoryWeight: cw }).value}, 'estimated', ${estimateMinutes({ title: x.title, courseId: course.id, kind, difficulty: diff.value }).minutes}, 'estimated', 'todo', now())
      on conflict (user_id, source, source_id) do nothing returning id`;
    if (!row) continue;
    added++;
    await sql`insert into changes (user_id, assignment_id, course_id, kind, new, source) values (${userId}, ${row.id}, ${course.id}, 'created', ${sql.json({ title: x.title, due_date: x.due } as never)}, 'extraction')`;
    if (!first) await notify(sql, userId, 'new_assignment', `New in ${course.name}: ${x.title}`, `${dayText(x.due)}. ${from}`, `/assignments/${row.id}`, `new:${row.id}`);
  }
  // Changed work: a new title, date, time, details or unit, or back after being retired.
  const moving = plan.update.filter(u => u.due != null || u.time != null);
  const retimed = moving.length ? await deadlinesFor(sql, userId, course.id, moving.map(u => ({ due: u.due ?? existing.find(e => e.id === u.id)!.due!, time: u.time ?? existing.find(e => e.id === u.id)!.time }))) : [];
  for (const u of plan.update) {
    const t = moving.indexOf(u) >= 0 ? retimed[moving.indexOf(u)] : null;
    await sql`update assignments set
        ${u.title != null ? sql`title = ${u.title},` : sql``}
        ${t ? sql`due_date = ${t.due_date}, due_at = ${t.due_at}, due_time_source = ${t.source},` : sql``}
        ${u.note != null ? sql`description = ${u.note + '\n\n' + from},` : sql``}
        ${u.unit != null ? sql`unit = ${u.unit},` : sql``}
        ${u.restore ? sql`source_removed = false,` : sql``}
        doc_id = ${doc.id}, last_synced_at = now()
      where id = ${u.id}`;
    if (u.moved) {
      await sql`insert into changes (user_id, assignment_id, course_id, kind, old, new, source) values (${userId}, ${u.id}, ${course.id}, 'due_changed',
        ${sql.json({ due_date: u.moved.from } as never)}, ${sql.json({ due_date: u.moved.to } as never)}, 'extraction')`;
      const ex = rows.find(r => r.id === u.id);
      if (!ex?.hidden) await notify(sql, userId, 'due_changed', `Date changed: ${u.title ?? ex?.title}`, `${course.name}. Now ${dayText(u.moved.to)}. ${from}`, `/assignments/${u.id}`, `due:${u.id}:${u.moved.to}`);
    }
  }
  // Upcoming work that left the document: kept, marked as no longer in it.
  for (const r of plan.retire) {
    await sql`update assignments set source_removed = true, last_synced_at = now() where id = ${r.id}`;
    await sql`insert into changes (user_id, assignment_id, course_id, kind, old, source) values (${userId}, ${r.id}, ${course.id}, 'removed', ${sql.json({ title: r.title } as never)}, 'extraction')`;
  }
  // Work already added from this document whose link was lost (from before the rebuild) is linked back.
  await sql`update assignments set doc_id = ${doc.id} where user_id = ${userId} and course_id = ${course.id} and source = 'syllabus' and doc_id is null and starts_with(source_id, ${prefix})`;
  const [{ n }] = await sql`select count(*)::int as n from assignments where doc_id = ${doc.id} and not source_removed`;
  await sql`update class_docs set work_added = ${n}, used_for = case when ${n > 0} then array(select distinct unnest(used_for || array['work'])) else array_remove(used_for, 'work') end where id = ${doc.id}`;
  if (first && added) await notify(sql, userId, 'new_assignment', `Added ${added} assignment${added === 1 ? '' : 's'} to ${course.name}`,
    `From "${doc.title ?? 'a course document'}". Inklein keeps checking it for new work.`, `/grades/${course.id}`, `doc:items:${doc.id}`);
  return added;
}

/** The file's own name, unless it says nothing ("Untitled document") and the post it came in had a better one. */
const keepTitle = (had: string | null, name: string | null | undefined) => !name || (had && /^(untitled|copy of untitled)/i.test(name)) ? had ?? name ?? null : name.slice(0, 300);

const noteOf = (description: string | null) => (description ?? '').replace(/\n*From "[^"]*"\.\s*$/, '').trim() || null;
const dayText = (day: string) => 'due ' + new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });

// ---------------------------------------------------------------------------
// System A: how the class is graded
// ---------------------------------------------------------------------------

/**
 * Set the class's grading from its best document, unless the student has made the setup their own.
 * Returns the document used (null when none has a complete answer or the student owns the setup).
 */
/**
 * Work of a kind the course document says doesn't count (homework in AT Spanish) is taken out of the grade, unless
 * the student said otherwise or it already has a grade. Runs on every check, so new work like it follows.
 */
async function applyUncounted(sql: Sql, userId: string, courseId: string, kinds: UncountedKind[]): Promise<void> {
  if (!kinds.length) return;
  const rows = await sql`select a.id, a.title, c.name as cat from assignments a left join grading_categories c on c.id = a.category_id
    left join grades g on g.assignment_id = a.id
    where a.course_id = ${courseId} and a.user_id = ${userId} and a.counts_for_grade and a.counts_source is null and (g.id is null or g.state <> 'graded')`;
  const assessment = /\b(tests?|quiz\w*|exams?|assessments?|examen\w*|pruebas?|evaluaci\w*)\b/i;
  const ids = rows.filter(r => !assessment.test(r.title) && kinds.some(k => UNCOUNTED_TITLE[k].test(r.title) || (!!r.cat && UNCOUNTED_TITLE[k].test(r.cat)))).map(r => r.id as string);
  if (ids.length) await sql`update assignments set counts_for_grade = false, counts_source = 'document' where id = any(${ids})`;
}

export async function settleGrading(sql: Sql, userId: string, courseId: string, o: { prefer?: string } = {}): Promise<{ docId: string | null; changed: boolean }> {
  const docs = await sql`select id, title, url, rank_grading, posted_at, grading from class_docs where course_id = ${courseId} and user_id = ${userId} and not ignored and grading is not null`;
  const pick = pickGrading(docs.map(x => ({ docId: x.id, title: x.title ?? '', rank: x.id === o.prefer ? 10_000 : x.rank_grading, postedAt: x.posted_at ? new Date(x.posted_at).toISOString() : null, grading: x.grading as Grading })));
  if (!pick) {
    await sql`update class_docs set used_for = array_remove(used_for, 'grading') where course_id = ${courseId} and 'grading' = any(used_for)`;
    return { docId: null, changed: false };
  }
  const doc = docs.find(x => x.id === pick.docId)!;
  await applyUncounted(sql, userId, courseId, (pick.grading as Grading).uncounted ?? []);
  const [course] = await sql`select name from courses where id = ${courseId}`;
  // Read before department systems were recognised: worked out again from what was stored.
  const g: Grading = pick.grading!.system !== undefined ? pick.grading! : { ...pick.grading!, system: deptSystemOf(pick.grading!, null, course?.name ?? '') };
  const method = g.method === 'unknown' ? 'weighted' : g.method;
  const want = gradingSig(g);
  const state = await sql.begin(async tx => {
    let [pol] = await tx`select method, source, auto_sig, doc_id, periods, skill_system from grading_policies where course_id = ${courseId} and user_id = ${userId} for update`;
    if (!pol) [pol] = await tx`insert into grading_policies (course_id, user_id) values (${courseId}, ${userId}) on conflict (course_id) do update set user_id = excluded.user_id returning method, source, auto_sig, doc_id, periods, skill_system`;
    const cur = await tx`select id, name, weight, multiplier, is_extra_credit, source_id, match_terms from grading_categories where course_id = ${courseId} order by sort`;
    const now = pol.method === 'skills' ? `skills:${pol.skill_system}` : policySig(pol.method, cur.map(x => ({ weight: x.weight == null ? null : Number(x.weight), multiplier: Number(x.multiplier ?? 1), isExtraCredit: x.is_extra_credit })));
    // Inklein's own setup: its fingerprint still matches (nobody changed it), or it's from before setups were fingerprinted.
    const inkleins = pol.auto_sig ? pol.auto_sig === now : true;
    // A department class (Bio, World Language) set to plain summative/formative is the wrong setup its system replaces.
    const sfTemplate = !!g.system && pol.source === 'template' && pol.method === 'standards';
    const free = o.prefer != null || (pol.method === 'unset' && !cur.length) || ((pol.source === 'classroom' || pol.source === 'document' || pol.source === 'extracted') && inkleins) || sfTemplate;
    if (!free) return 'blocked';
    // Grading periods, when the document describes them and the class's periods aren't the student's own. Parts
    // without dates yet (the school's quarters not entered) still set the class up: its grade stays whole-year until
    // the dates are there, and the periods page asks for them.
    const had = cleanTree(pol.periods);
    let periods: PeriodTree | null = null;
    if (g.periods && (!had || had.from === 'document' || (!had.from && pol.source === 'document'))) {
      // Dates the student typed for a quarter carry over to the document's new version.
      const dated = new Map(leaves(had).filter(l => l.start || l.end).map(l => [l.key, l]));
      const carry = (ns: PeriodNode[]): PeriodNode[] => ns.map(n => n.children?.length ? { ...n, children: carry(n.children) } : dated.has(n.key) ? { ...n, start: dated.get(n.key)!.start, end: dated.get(n.key)!.end } : n);
      const tree: PeriodTree = { preset: 'custom', primary: had?.primary ?? 'top', nodes: carry(g.periods), from: 'document' };
      if (cleanTree(tree)?.nodes.length) periods = tree;
    }
    const newPeriods = !!periods && JSON.stringify(periods.nodes) !== JSON.stringify(had?.nodes ?? null);
    if (pol.source === 'document' && pol.doc_id === pick.docId && now === want && !newPeriods) {   // already exactly this
      // Words the document lists for a category reach a class set up before they were read, unless its words were changed.
      for (const c of cur) {
        const cat = g.categories.find(x => x.name.toLowerCase() === c.name.toLowerCase());
        const had = [...(c.match_terms ?? [])].sort().join('|');
        if (cat?.terms.length && had === termsFor(c.name).sort().join('|') && had !== [...cat.terms].sort().join('|')) await tx`update grading_categories set match_terms = ${cat.terms} where id = ${c.id}`;
      }
      return 'same';
    }
    if (g.system) {
      // The department's standards: scores per standard, not categories. The categories stay, for sorting work.
      await tx`update grading_policies set method = 'skills', skill_system = ${g.system}, source = 'document', doc_id = ${pick.docId}, confidence = ${g.confidence},
          document_url = ${doc.url}, notes = ${`Set up from "${doc.title ?? 'a course document'}": graded on the department's standards.`}, auto_sig = ${want},
          ${periods ? tx`periods = ${tx.json(periods as never)},` : tx``} updated_at = now()
        where course_id = ${courseId}`;
      return 'changed';
    }

    // Categories: keep rows that match by name (so Classroom's category ids and sorted work stay put), add the rest, drop the others.
    const keep = new Set<string>();
    const made: { id: string; name: string; match_terms: string[]; is_extra_credit: boolean }[] = [];
    for (const [i, cat] of g.categories.entries()) {
      const ex = cur.find(x => !keep.has(x.id) && x.name.toLowerCase() === cat.name.toLowerCase())
        ?? cur.find(x => !keep.has(x.id) && (x.name.toLowerCase().replace(/s$/, '') === cat.name.toLowerCase().replace(/s$/, '')));
      const terms = cat.terms.length ? cat.terms : termsFor(cat.name);
      if (ex) {
        keep.add(ex.id);
        const [r] = await tx`update grading_categories set name = ${cat.name}, weight = ${method === 'weighted' ? cat.weight : null}, multiplier = ${cat.multiplier ?? 1},
            drop_lowest = ${cat.dropLowest}, is_extra_credit = ${cat.extraCredit}, match_terms = ${terms}, sort = ${i} where id = ${ex.id} returning id, name, match_terms, is_extra_credit`;
        made.push(r as never);
      } else {
        const [r] = await tx`insert into grading_categories (user_id, course_id, name, weight, multiplier, drop_lowest, is_extra_credit, match_terms, sort)
          values (${userId}, ${courseId}, ${cat.name}, ${method === 'weighted' ? cat.weight : null}, ${cat.multiplier ?? 1}, ${cat.dropLowest}, ${cat.extraCredit}, ${terms}, ${i})
          on conflict (course_id, name) do update set weight = excluded.weight, multiplier = excluded.multiplier, match_terms = excluded.match_terms, sort = excluded.sort
          returning id, name, match_terms, is_extra_credit`;
        keep.add(r.id);
        made.push(r as never);
      }
    }
    const gone = cur.filter(x => !keep.has(x.id)).map(x => x.id as string);
    if (gone.length) await tx`delete from grading_categories where id = any(${gone})`;
    const scale = g.scale?.map(s => ({ ...s, gpa: DEFAULT_SCALE.find(x => x.letter === s.letter)?.gpa ?? null })) ?? null;
    const notes = [`Set up from "${doc.title ?? 'a course document'}".`, ...g.notes].join('\n');
    await tx`update grading_policies set method = ${method}, source = 'document', doc_id = ${pick.docId}, confidence = ${g.confidence}, document_url = ${doc.url}, notes = ${notes},
        ${scale ? tx`scale = ${tx.json(scale as never)},` : tx``}
        ${g.missing !== 'unknown' ? tx`missing_policy = ${g.missing},` : tx``}
        category_average = ${method === 'standards' ? 'mean' : 'points'},
        ${periods ? tx`periods = ${tx.json(periods as never)},` : tx``}
        auto_sig = ${want}, updated_at = now()
      where course_id = ${courseId}`;
    // Work whose category was only guessed (or lost) is sorted into the new categories by its title.
    const work = await tx`select id, title, max_points, work_type from assignments where course_id = ${courseId} and user_id = ${userId} and counts_for_grade
      and (category_id is null or category_source = 'auto' or category_id = any(${gone}))`;
    const cats = made.map(m => ({ id: m.id, name: m.name, matchTerms: m.match_terms, extraCredit: m.is_extra_credit }));
    const examples = categoryExamples(await tx`select title, category_id, category_source from assignments where course_id = ${courseId} and user_id = ${userId} and category_id is not null and not (category_id = any(${gone}))` as never);
    for (const a of work) await tx`update assignments set category_id = ${guessCategory(a.title, cats, { maxPoints: a.max_points == null ? null : Number(a.max_points), workType: a.work_type, examples })}, category_source = 'auto' where id = ${a.id}`;
    return 'changed';
  }) as 'changed' | 'same' | 'blocked';
  // The student's own setup (or a template they picked) stands: no document is marked as setting the grading.
  await sql`update class_docs set used_for = array_remove(used_for, 'grading') where course_id = ${courseId} and 'grading' = any(used_for) and (${state === 'blocked'} or id <> ${pick.docId})`;
  if (state === 'blocked') return { docId: null, changed: false };
  const changed = state === 'changed';
  await sql`update class_docs set used_for = array(select distinct unnest(used_for || array['grading'])) where id = ${pick.docId}`;
  if (changed) {
    const c = course;
    const parts = g.system ? (g.system === 'bio' ? 'the Biology department\'s standards' : 'the World Language department\'s standards') : method === 'weighted' ? g.categories.filter(x => !x.extraCredit).map(x => `${x.name} ${x.weight}%`).join(', ') : method === 'points' ? 'total points' : g.categories.map(x => `${x.name} ×${x.multiplier ?? 1}`).join(', ');
    await notify(sql, userId, 'syllabus', `${c?.name ?? 'A class'} is set up`, `Graded the way "${doc.title ?? 'its course document'}" says: ${parts}.`, `/grades/${courseId}`, `grading:${courseId}:${want}`);
    await sql`insert into app_events (user_id, name, props) values (${userId}, 'grading.auto', ${sql.json({ method: g.system ? 'skills' : method, system: g.system ?? null, categories: g.categories.length, periods: !!g.periods } as never)})`;
  }
  return { docId: pick.docId, changed };
}

// ---------------------------------------------------------------------------
// The student's last-resort controls
// ---------------------------------------------------------------------------

async function own(sql: Sql, userId: string, courseId: string) {
  const [c] = await sql`select id, name from courses where id = ${courseId} and user_id = ${userId}`;
  if (!c) throw new HttpError(404, 'Class not found.');
  return c;
}

/** A Google Docs/Sheets/Slides link the student adds to a class: remembered, read now, used like any other. */
export async function addLink(sql: Sql, userId: string, courseId: string, url: string, d: Deps): Promise<ReadOutcome & { docId: string }> {
  await own(sql, userId, courseId);
  const g = googleFileOf(url);
  if (!g) throw new HttpError(400, 'Paste a link to a Google Doc, Sheet or Slides file.');
  const [i] = await sql`select status from integrations where user_id = ${userId} and service = 'drive'`;
  if (i?.status !== 'connected') throw new HttpError(409, 'Connect Google Docs so Inklein can open course documents.');
  const [row] = await sql`insert into class_docs (user_id, course_id, file_id, kind, title, url, found_in, rank_grading, rank_work, status)
    values (${userId}, ${courseId}, ${g.id}, ${g.kind === 'file' ? 'other' : g.kind}, ${'Added document'}, ${url.slice(0, 1000)}, 'student', 150, 150, 'new')
    on conflict (course_id, file_id) do update set ignored = false, rank_grading = greatest(class_docs.rank_grading, 150), rank_work = greatest(class_docs.rank_work, 150), status = 'new'
    returning id`;
  return { docId: row.id, ...(await readNow(sql, userId, row.id, d)) };
}

// ---------------------------------------------------------------------------
// Google's file picker (drive.file)
// ---------------------------------------------------------------------------

/**
 * Files Inklein found (in Classroom, or a linked gradebook) and can't open yet: PDF and Word files, which only
 * drive.file covers, and anything the student's Google account can't open. The picker opens showing just these.
 */
export async function needsPick(sql: Sql, userId: string, courseId?: string | null): Promise<{ id: string; title: string | null }[]> {
  const docs = await sql`select distinct on (file_id) file_id, title from class_docs
    where user_id = ${userId} and not ignored and status = 'no_access' and kind not in ('doc', 'sheet', 'slides') and not starts_with(file_id, 'upload:') ${courseId ? sql`and course_id = ${courseId}` : sql`and course_id in (select id from courses where user_id = ${userId} and not hidden)`}
    order by file_id, greatest(rank_grading, rank_work) desc`;
  const books = await sql`select gradebook_url, gradebook_title from courses where user_id = ${userId} and not archived and gradebook_url is not null
    and gradebook_checked_at is null ${courseId ? sql`and id = ${courseId}` : sql`and not hidden`}`;
  const out = new Map<string, string | null>(docs.map(r => [r.file_id as string, r.title as string | null]));
  // A Google Sheets gradebook is read with spreadsheets.readonly; only a Drive file (PDF, Word) needs choosing.
  for (const b of books) { const f = googleFileOf(b.gradebook_url); if (f && f.kind === 'file' && !out.has(f.id)) out.set(f.id, b.gradebook_title ?? 'Teacher\'s gradebook'); }
  return [...out].slice(0, 100).map(([id, title]) => ({ id, title }));
}

export interface PickedFile { id: string; name?: string; mimeType?: string; url?: string }
const KIND_OF_MIME: Record<string, string> = {
  'application/vnd.google-apps.document': 'doc', 'application/vnd.google-apps.spreadsheet': 'sheet', 'application/vnd.google-apps.presentation': 'slides',
  'application/pdf': 'pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'word',
};

/**
 * The student picked files in Google's picker, so Inklein may open them now. Documents it had found are read
 * again straight away; with a class, a picked file it didn't know about is added to that class like a pasted link.
 */
export async function picked(sql: Sql, userId: string, files: PickedFile[], courseId: string | null, d: Deps): Promise<{ matched: number; added: number; read: number; work: number }> {
  if (courseId) await own(sql, userId, courseId);
  const ids = [...new Set(files.map(f => f.id))];
  const hit = await sql`update class_docs set status = 'new', next_check_at = now(), attempts = 0, last_error = null
    where user_id = ${userId} and file_id = any(${ids}) and status <> 'reading' returning file_id`;
  const known = new Set(hit.map(r => r.file_id as string));
  let added = 0;
  if (courseId) for (const f of files.filter(x => !known.has(x.id))) {
    const kind = KIND_OF_MIME[f.mimeType ?? ''] ?? 'other';
    const url = f.url && /^https:\/\//.test(f.url) ? f.url.slice(0, 1000) : null;
    await sql`insert into class_docs (user_id, course_id, file_id, kind, title, url, found_in, rank_grading, rank_work, status)
      values (${userId}, ${courseId}, ${f.id}, ${kind}, ${(f.name || 'Added document').slice(0, 300)}, ${url}, 'student', 150, 150, 'new')
      on conflict (course_id, file_id) do update set ignored = false, status = 'new', next_check_at = now()`;
    added++;
  }
  // A picked gradebook (courses.gradebook_url) needs nothing here: it's read on the next sync.
  const r = ids.length ? await readClassDocs(sql, d, { userId, courseId: courseId ?? undefined, until: Date.now() + 45_000, maxAi: 4 }) : { read: 0, added: 0 };
  return { matched: known.size, added, read: r.read, work: r.added };
}

/** A file the student uploads (PDF, Word or text): kept, read now, used like any other. */
export async function addUpload(sql: Sql, userId: string, courseId: string, f: { name: string; mime: string; bytes: Uint8Array }, d: Deps, replaces?: string | null): Promise<ReadOutcome & { docId: string }> {
  await own(sql, userId, courseId);
  if (!f.bytes.length) throw new HttpError(400, 'That file is empty.');
  if (f.bytes.length > UPLOAD_MAX) throw new HttpError(413, 'That file is over 6 MB. Try a smaller copy, or add it as a Google Doc link.');
  const name = (f.name || 'Course document').replace(/[\u0000-\u001f]/g, '').slice(0, 300);
  const pdf = f.mime === 'application/pdf' || /\.pdf$/i.test(name) || (f.bytes[0] === 0x25 && f.bytes[1] === 0x50 && f.bytes[2] === 0x44 && f.bytes[3] === 0x46);
  const docx = /wordprocessingml/.test(f.mime) || /\.docx$/i.test(name);
  let text: string | null = null;
  if (docx) text = docxText(f.bytes);
  else if (pdf) text = await pdfText(f.bytes);
  else {
    if (!/^text\//.test(f.mime) && !/\.(txt|md|csv)$/i.test(name)) throw new HttpError(415, 'Upload a PDF, a Word file (.docx) or a text file.');
    text = new TextDecoder().decode(f.bytes);
  }
  if (!pdf && (text ?? '').trim().length < 40) throw new HttpError(422, 'That file has almost no text to read.');
  // A copy of a Classroom PDF stands in for it, with its ranks.
  const [orig] = replaces ? await sql`select id, rank_grading, rank_work, title from class_docs where id = ${replaces} and course_id = ${courseId} and user_id = ${userId}` : [];
  const [row] = await sql`insert into class_docs (user_id, course_id, file_id, kind, title, found_in, rank_grading, rank_work, status, upload_text, upload_pdf)
    values (${userId}, ${courseId}, ${'upload:' + crypto.randomUUID()}, ${pdf ? 'pdf' : docx ? 'word' : 'other'}, ${orig?.title ?? name}, 'student',
      ${Math.max(150, orig?.rank_grading ?? 0)}, ${Math.max(150, orig?.rank_work ?? 0)}, 'new', ${text}, ${pdf && !text ? f.bytes : null})
    returning id`;
  if (orig) await sql`update class_docs set ignored = true where id = ${orig.id}`;
  return { docId: row.id, ...(await readNow(sql, userId, row.id, d)) };
}

/** Read one document now (for the student watching), within about 45 seconds. */
export async function readNow(sql: Sql, userId: string, docId: string, d: Deps): Promise<ReadOutcome> {
  const [doc] = await sql`update class_docs set status = 'reading' where id = ${docId} and user_id = ${userId}
    returning id, user_id, course_id, file_id, kind, title, url, status, text_hash, rank_grading, rank_work, work_count, read_at, attempts, found_in`;
  if (!doc) throw new HttpError(404, 'That document is gone.');
  try { return (await readOne(sql, { ...(doc as unknown as DocRow), status: 'new' }, d, { ai: 2, aiDown: false }, true)).outcome; }
  catch (e) {
    await sql`update class_docs set status = 'waiting', attempts = attempts + 1, next_check_at = now() + interval '5 minutes', last_error = ${String((e as Error).message).slice(0, 500)} where id = ${docId}`;
    if (e instanceof GoogleError && e.kind === 'auth') throw new HttpError(409, 'Reconnect Google so Inklein can open course documents.');
    throw e;
  }
}

/** "Don't use this document" (or use it again). Its work leaves or returns; grading is settled again. */
export async function setIgnored(sql: Sql, userId: string, docId: string, ignored: boolean): Promise<void> {
  const [doc] = await sql`update class_docs set ignored = ${ignored}, next_check_at = now() where id = ${docId} and user_id = ${userId} returning course_id`;
  if (!doc) throw new HttpError(404, 'That document is gone.');
  await sql`update assignments set source_removed = ${ignored}, last_synced_at = now() where doc_id = ${docId} and user_id = ${userId}
    and (${!ignored} or coalesce(due_date, due_at::date) >= current_date)`;
  if (ignored) {
    await sql`update class_docs set used_for = '{}' where id = ${docId}`;
    // If this document set the grading and nobody changed it, the next-best document takes over (or the setup stays as is).
    const [pol] = await sql`select doc_id from grading_policies where course_id = ${doc.course_id}`;
    if (pol?.doc_id === docId) await sql`update grading_policies set doc_id = null where course_id = ${doc.course_id}`;
  }
  await settleGrading(sql, userId, doc.course_id);
}

/** "Use this document for grading": the student's pick beats the ranking, even over a setup they changed. */
export async function useForGrading(sql: Sql, userId: string, docId: string): Promise<{ applied: boolean }> {
  const [doc] = await sql`update class_docs set ignored = false, rank_grading = 10000 where id = ${docId} and user_id = ${userId} returning course_id, grading`;
  if (!doc) throw new HttpError(404, 'That document is gone.');
  if (!doc.grading || (doc.grading as Grading).confidence < APPLY_AT) throw new HttpError(422, 'Inklein couldn\'t read a complete grading setup from that document. Set the categories by hand instead.');
  const r = await settleGrading(sql, userId, doc.course_id, { prefer: docId });
  return { applied: r.docId === docId };
}

/**
 * Every sync looks at all of a student's course documents again: each one is due a check now (one checked in the
 * last minute aside), so an edit to the syllabus or the course expectations shows up on the next sync rather than
 * hours later. Checking an unchanged document is cheap (its words are compared, nothing is sent to the reading
 * service). Uploads can't change, and documents the student set aside stay aside. Returns how many are due.
 */
export async function recheckDocs(sql: Sql, userId: string): Promise<number> {
  const r = await sql`update class_docs set next_check_at = now()
    where user_id = ${userId} and not ignored and not starts_with(file_id, 'upload:') and kind in ('doc', 'sheet', 'slides', 'pdf', 'word', 'other')
      and status in ('read', 'no_access', 'unreadable', 'waiting') and next_check_at > now()
      and (checked_at is null or checked_at < now() - interval '1 minute')`;
  return r.count;
}

/** Everything the class page shows about its documents is read straight from class_docs by the app; this says what's still going on. */
export async function docsBusy(sql: Sql, userId: string): Promise<{ reading: number; waiting: number }> {
  const [r] = await sql`select count(*) filter (where status in ('new', 'reading'))::int as reading, count(*) filter (where status = 'waiting')::int as waiting
    from class_docs where user_id = ${userId} and not ignored and course_id in (select id from courses where user_id = ${userId} and not hidden)`;
  return { reading: r?.reading ?? 0, waiting: r?.waiting ?? 0 };
}

/** Put work with no category (including work the student added) into the class's categories, by its title. */
/**
 * A Biology class whose work is graded out of 4 is on the Bio department's standards, whether or not a course
 * document says so: set up that way when the class's setup is still Inklein's to change (nothing yet, one Inklein
 * made and nobody changed, or plain summative/formative). Returns how many classes changed.
 */
export async function settleDepartments(sql: Sql, userId: string): Promise<number> {
  const rows = await sql`select c.id, c.name, p.method, p.source, p.auto_sig, p.skill_system,
      count(a.id) filter (where a.max_points > 0)::int as pointed, count(a.id) filter (where a.max_points = 4)::int as fours
    from courses c left join grading_policies p on p.course_id = c.id
      left join assignments a on a.course_id = c.id and not a.hidden and a.counts_for_grade
    where c.user_id = ${userId} and not c.archived group by c.id, c.name, p.method, p.source, p.auto_sig, p.skill_system`;
  let n = 0;
  for (const r of rows) {
    if (r.method === 'skills' || suggestSystem(r.name) !== 'bio' || !/\bbio|\banatomy/i.test(r.name)) continue;
    if (r.pointed < 3 || r.fours / r.pointed < 0.6) continue;
    const cur = await sql`select weight, multiplier, is_extra_credit from grading_categories where course_id = ${r.id}`;
    const now = policySig(r.method ?? 'unset', cur.map(x => ({ weight: x.weight == null ? null : Number(x.weight), multiplier: Number(x.multiplier ?? 1), isExtraCredit: x.is_extra_credit })));
    const free = !r.method || (r.method === 'unset' && !cur.length) || (['classroom', 'document', 'extracted'].includes(r.source) && (!r.auto_sig || r.auto_sig === now))
      || (r.source === 'template' && r.method === 'standards');
    if (!free) continue;
    await sql`insert into grading_policies (course_id, user_id, method, skill_system, source, confidence, notes, auto_sig)
      values (${r.id}, ${userId}, 'skills', 'bio', 'classroom', 0.9, ${'Classroom grades this class out of 4: the Biology department\'s standards.'}, 'skills:bio')
      on conflict (course_id) do update set method = 'skills', skill_system = 'bio', source = 'classroom', confidence = 0.9, notes = excluded.notes, auto_sig = 'skills:bio', updated_at = now()`;
    await notify(sql, userId, 'syllabus', `${r.name} is set up`, 'Graded on the Biology department\'s standards: Classroom scores the work out of 4, and each score counts under its standard.',
      `/grades/${r.id}`, `dept:bio:${r.id}`);
    n++;
  }
  return n;
}

/**
 * Work with no category, and work Inklein only guessed into one (never the student's choice or Classroom's), sorted
 * again by its title, kind and points. A better guess replaces an older one; the student's own sorting is never touched.
 */
export async function sortUncategorized(sql: Sql, userId: string): Promise<number> {
  const cats = await sql`select id, course_id, name, match_terms, is_extra_credit from grading_categories where user_id = ${userId}`;
  if (!cats.length) return 0;
  const courses = [...new Set(cats.map(c => c.course_id as string))];
  const work = await sql`select id, course_id, title, category_id, max_points, work_type from assignments where user_id = ${userId} and not hidden
    and (category_source = 'auto' or category_id is null) and category_source is distinct from 'student' and category_source is distinct from 'classroom' and course_id = any(${courses})`;
  if (!work.length) return 0;
  // Work the teacher (in Classroom) or the student sorted: new work like it goes in the same category.
  const sorted = await sql`select title, course_id, category_id, category_source from assignments where user_id = ${userId} and category_id is not null
    and category_source in ('classroom', 'student') and course_id = any(${courses})`;
  let n = 0;
  for (const a of work) {
    const cid = guessCategory(a.title, cats.filter(c => c.course_id === a.course_id).map(c => ({ id: c.id, name: c.name, matchTerms: c.match_terms, extraCredit: c.is_extra_credit })),
      { maxPoints: a.max_points == null ? null : Number(a.max_points), workType: a.work_type, examples: categoryExamples(sorted as never, a.course_id) });
    if (cid && cid !== a.category_id) { await sql`update assignments set category_id = ${cid}, category_source = 'auto' where id = ${a.id} and category_source is distinct from 'student'`; n++; }
  }
  return n;
}
