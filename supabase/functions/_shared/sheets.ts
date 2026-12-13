/**
 * The teacher's gradebook: a Google Sheet (or Doc) linked from the class, read on every sync and matched to the
 * class's work, plus grades pasted in a layout the app couldn't read itself. Separate from course documents.
 */
import { logError, type Sql } from './db.ts';
import { accessToken, GoogleError, type Deps } from './google.ts';
import { readGoogle, kindOfUrl, NotGoogleFile } from './gdocs.ts';
import { AiBusy, AiRejected, askOther, logCall, providers, type Provider } from './ai.ts';
import { aiCapped } from './reader.ts';
import { redact } from './core/coursedocs.ts';
import { HttpError } from './http.ts';
import { googleFileOf, gradebookScore, looksLikeGradebook, parseGrades, parseSheet, publishedCsvOf, SheetError, whoForms, type Pasted, type SheetScale, type Who } from './core/paste.ts';
import { SAME_WORK, guessKind, sameWork } from './core/work.ts';
import { mergeTwins } from './twins.ts';
import { categoryExamples, guessCategory } from './core/grades.ts';
import { notify, scoreFor } from './classroom.ts';

async function course(sql: Sql, userId: string, courseId: string) {
  const [c] = await sql`select id, name, source, source_id, gradebook_url, gradebook_title, gradebook_source from courses where id = ${courseId} and user_id = ${userId}`;
  if (!c) throw new HttpError(404, 'Class not found.');
  return c;
}

async function needDrive(sql: Sql, userId: string) {
  const [i] = await sql`select status from integrations where user_id = ${userId} and service = 'drive'`;
  if (!i || i.status !== 'connected') throw new HttpError(409, 'Connect Google Docs and Sheets so Inklein can open course files.');
}

/**
 * The teacher's gradebook, found among the class's links: kept on the class so it shows as a link and (for a
 * Google Sheet) is read on every sync. A link the student set is never replaced; one Inklein found is replaced
 * only by a likelier one.
 */
export async function adoptGradebook(sql: Sql, userId: string, c: { id: string; gradebook_url: string | null }, links: { title: string; url: string }[]) {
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

export interface GradebookRow extends Pasted {
  match: { id: string; title: string; categoryId?: string | null; categorySource?: string | null } | null;
  current: { earned: number | null; possible: number | null } | null;
  change: 'new' | 'changed' | 'same';
}

/** Who the student is, as a teacher's sheet would write them: their names in Inklein and Google, and their emails. */
export async function whoIs(sql: Sql, userId: string): Promise<Who> {
  const [p] = await sql`select p.display_name, p.email, u.raw_user_meta_data as meta, (select google_email from google_tokens where user_id = p.id) as google
    from profiles p left join auth.users u on u.id = p.id where p.id = ${userId}`;
  const meta = (p?.meta ?? {}) as Record<string, unknown>;
  const names = [p?.display_name, meta.full_name, meta.name].filter((x): x is string => typeof x === 'string' && x.trim().length > 2);
  const emails = [p?.email, p?.google].filter((x): x is string => typeof x === 'string' && x.includes('@'));
  return { names: [...new Set(names)], emails: [...new Set(emails)] };
}

/** The student's grades in a sheet: each tab read on its own (their own tab first), and only their own row or column. */
export function gradesInSheet(tabs: { title: string; text: string }[], who: Who, scale: SheetScale = {}): Pasted[] {
  const out: Pasted[] = [];
  let refused: SheetError | null = null;
  for (const t of tabs) {
    try { out.push(...parseSheet(t.text, who, undefined, scale)); }
    catch (e) { if (e instanceof SheetError) refused = e; else throw e; }
  }
  if (!out.length && refused) throw refused;
  const seen = new Set<string>();
  return out.filter(p => { const k = p.title.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

/**
 * What a bare score in this class's gradebook is out of: 4 in a Bio standards class (whose sheets may also write
 * levels as ME or EE), 100 in a World Language one (whose sheets write EE+, ME, AE+), otherwise the points most of the class's work is worth, and 100
 * when nothing says.
 */
export async function scaleOf(sql: Sql, courseId: string): Promise<SheetScale> {
  const [p] = await sql`select method, skill_system from grading_policies where course_id = ${courseId}`;
  if (p?.method === 'skills' && p.skill_system === 'bio') return { outOf: 4, codes: 'bio' };
  if (p?.method === 'skills') return { outOf: 100, codes: 'language' };
  const pts = await sql`select max_points::float as m, count(*)::int as n from assignments where course_id = ${courseId} and max_points > 0 and not hidden group by 1 order by 2 desc`;
  const total = pts.reduce((t, r) => t + r.n, 0);
  return pts[0] && total >= 3 && pts[0].n / total >= 0.6 ? { outOf: Number(pts[0].m) } : {};
}

/** Read the teacher's linked Google Sheet (or Doc, or a sheet published to the web) and line its rows up with this class's work. */
export async function readGradebook(sql: Sql, userId: string, courseId: string, d: Deps): Promise<{ rows: GradebookRow[]; title: string }> {
  const c = await course(sql, userId, courseId);
  const f = googleFileOf(c.gradebook_url), pub = publishedCsvOf(c.gradebook_url);
  if (!f && !pub) throw new HttpError(422, 'Inklein can only read a Google Sheet or Doc. For other gradebook sites, copy the grades and use Paste grades.');
  const who = await whoIs(sql, userId);
  const forms = whoForms(who);
  let text: string, tabs: { title: string; text: string }[] | undefined, title = c.gradebook_title ?? 'Teacher\'s gradebook', kind: 'sheet' | 'doc' = 'sheet';
  if (pub) {
    // Published to the web: anyone with the link can read it, no Google sign-in needed.
    const r = await d.fetch(pub, { redirect: 'follow' });
    if (!r.ok) throw new HttpError(404, 'Inklein can\'t open that published sheet. It may have been unpublished.');
    text = await r.text();
    if (/^\s*<(!doctype|html)/i.test(text)) throw new HttpError(404, 'Inklein can\'t open that published sheet. It may have been unpublished.');
    tabs = [{ title, text }];
  } else {
    await needDrive(sql, userId);
    const token = await accessToken(sql, userId, d);
    try {
      if (f!.kind !== 'sheet' && f!.kind !== 'doc') throw new HttpError(422, 'That link isn\'t a Google Sheet or Doc.');
      const g = await readGoogle(f!.id, f!.kind, token, d, f!.gid, tab => forms.has(tab.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9@.]+/g, ' ').trim()));
      title = g.name; text = g.text; tabs = g.tabs; kind = f!.kind;
    } catch (e) {
      if (e instanceof GoogleError && (e.status === 404 || e.kind === 'permission')) throw new HttpError(404, 'Inklein can\'t open that sheet. Your teacher may not have shared it with your account.');
      throw e;
    }
  }
  let parsed: Pasted[];
  const scale = await scaleOf(sql, courseId);
  try { parsed = kind === 'sheet' ? gradesInSheet(tabs ?? [{ title, text }], who, scale) : parseGrades(text); }
  catch (e) { if (e instanceof SheetError) throw new HttpError(422, e.message); throw e; }
  // A Doc in a layout the reader can't follow goes to the reading service (never a Sheet: it may hold other students' grades).
  if (!parsed.length && kind === 'doc' && text.trim().length > 20) parsed = await aiGrades(sql, userId, text, d).catch(() => []);
  const work = await sql`select a.id, a.title, a.category_id, a.category_source, a.source, coalesce(a.due_date, a.due_at::date)::text as due, g.points_earned, g.points_possible from assignments a
    left join grades g on g.assignment_id = a.id where a.course_id = ${courseId} and a.user_id = ${userId} and not a.hidden`;
  // Each gradebook row goes with at most one assignment and each assignment with at most one row, best pairs first.
  // Numbers must agree ("Essay 2" is never "Essay 1"); standard codes and dates in a title don't count; then the
  // closest title, where one title with more said ("Microscope Lab- Classifying Cells [3.4, 4.3]") still matches.
  // Classroom's copy wins a tie with the gradebook's own.
  const pairs = parsed.flatMap((p, i) => work.map(w => ({ i, w, s: sameWork({ title: w.title, date: w.due }, { title: p.title, date: p.date }) + (w.source === 'classroom' ? 0.001 : 0) })))
    .filter(x => x.s >= SAME_WORK).sort((a, b) => b.s - a.s);
  const pick = new Map<number, typeof work[number]>(), taken = new Set<string>();
  for (const x of pairs) if (!pick.has(x.i) && !taken.has(x.w.id)) { pick.set(x.i, x.w); taken.add(x.w.id); }
  const rows: GradebookRow[] = parsed.map((p, i) => {
    const m = pick.get(i) ?? null;
    const cur = m ? { earned: m.points_earned == null ? null : Number(m.points_earned), possible: m.points_possible == null ? null : Number(m.points_possible) } : null;
    const change = !m || cur!.earned == null ? 'new' : cur!.earned === p.earned && (cur!.possible == null || cur!.possible === p.possible) ? 'same' : 'changed';
    return { ...p, match: m ? { id: m.id, title: m.title, categoryId: m.category_id, categorySource: m.category_source } : null, current: cur, change };
  });
  await sql`update courses set gradebook_checked_at = now() where id = ${courseId}`;
  return { rows, title };
}

/**
 * On sync: read each class's teacher sheet and fill in grades Classroom doesn't have. Classroom's own grade always
 * wins, and a grade the student typed is never touched. Work that's only in the gradebook (not in Classroom or
 * Inklein yet) is added to the class, graded, with the sheet's category and date when it gives them; when
 * Classroom later posts the same work, Classroom's copy takes over. Checked at most every 30 minutes per class.
 */
export async function checkGradebooks(sql: Sql, userId: string, d: Deps, o: { all?: boolean } = {}): Promise<number> {
  // On a sync the student (or their open app) asked for, every gradebook is read again, one read in the last minute
  // aside; the background schedule keeps to every 30 minutes.
  const due = await sql`select c.id, c.name from courses c join integrations i on i.user_id = c.user_id and i.service = 'drive' and i.status = 'connected'
    where c.user_id = ${userId} and c.gradebook_url ~* 'docs\\.google\\.com/(spreadsheets|document)/d/' and not c.archived
      and (c.gradebook_checked_at is null or c.gradebook_checked_at < now() - (case when ${!!o.all} then interval '1 minute' else interval '30 minutes' end)) limit 12`;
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
        applied.push(`${r.match.title} ${await scoreFor(sql, c.id, r.earned, r.possible)}`);
      }
      if (applied.length) {
        n++;
        await notify(sql, userId, 'graded', `${applied.length === 1 ? 'New grade' : `${applied.length} new grades`} from the gradebook: ${c.name}`,
          applied.slice(0, 4).join(', ') + (applied.length > 4 ? ', and more' : ''), '/grades/' + c.id, `gradebook:applied:${c.id}:${applied.join('|').slice(0, 300)}`);
      }
      // A grade the teacher took out of the sheet comes out of Inklein too. Only grades the sheet gave: never one the
      // student typed or Classroom's own. A sheet Inklein can't read any grades from removes nothing.
      if (rows.length) {
        const kept = new Set(rows.filter(r => r.match).map(r => r.match!.id));
        const had = await sql`select g.id, g.assignment_id, g.points_earned, g.points_possible, a.title from grades g join assignments a on a.id = g.assignment_id
          where g.course_id = ${c.id} and a.user_id = ${userId} and g.source = 'gradebook' and g.state = 'graded' and g.classroom_earned is null and not a.hidden`;
        const removed: string[] = [];
        for (const x of had) {
          if (kept.has(x.assignment_id)) continue;
          await sql`update grades set state = 'ungraded', points_earned = null, updated_at = now() where id = ${x.id}`;
          await sql`insert into changes (user_id, assignment_id, course_id, kind, old, source) values (${userId}, ${x.assignment_id}, ${c.id}, 'grade_removed',
            ${sql.json({ earned: x.points_earned == null ? null : Number(x.points_earned), possible: x.points_possible == null ? null : Number(x.points_possible), from: title } as never)}, 'gradebook')`;
          removed.push(x.title as string);
        }
        if (removed.length) {
          n++;
          await notify(sql, userId, 'graded', `${removed.length === 1 ? 'A grade was' : `${removed.length} grades were`} taken out of the gradebook: ${c.name}`,
            removed.slice(0, 4).join(', ') + (removed.length > 4 ? ', and more' : '') + (removed.length === 1 ? '. Inklein took it out too.' : '. Inklein took them out too.'), '/grades/' + c.id,
            `gradebook:removed:${c.id}:${removed.join('|').slice(0, 300)}:${new Date().toISOString().slice(0, 13)}`);
        }
      }
      const added = await importLoose(sql, userId, c.id, rows, title);
      if (added.length) {
        n++;
        await notify(sql, userId, 'gradebook', `Added ${added.length} assignment${added.length === 1 ? '' : 's'} from the gradebook: ${c.name}`,
          `${added.slice(0, 3).join(', ')}${added.length > 3 ? ', and more' : ''}. They're in the class with their grades.`, '/grades/' + c.id,
          `gradebook:added:${c.id}:${added.join('|').slice(0, 300)}`);
      }
    } catch (e) {
      await sql`update courses set gradebook_checked_at = now() where id = ${c.id}`;
      await sql`insert into error_logs (severity, category, service, user_id, message) values ('warning', 'import', 'drive', ${userId}, ${('Gradebook sheet: ' + (e as Error).message).slice(0, 2000)})`;
    }
  }
  // Work added from a gradebook that Classroom also lists (posted later, or under a longer title): one copy.
  await mergeTwins(sql, userId);
  return n;
}

const slugOf = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'item';

/**
 * Gradebook rows with no assignment in the class become assignments, graded and done (they're past work), sorted
 * by the sheet's category (or the title) and dated by the sheet when it has dates. Rows that match get the
 * sheet's category when Inklein had only guessed one. Returns the titles added.
 */
async function importLoose(sql: Sql, userId: string, courseId: string, rows: GradebookRow[], from: string): Promise<string[]> {
  const cats = await sql`select id, name, match_terms, is_extra_credit from grading_categories where course_id = ${courseId}`;
  const catList = cats.map(x => ({ id: x.id as string, name: x.name as string, matchTerms: x.match_terms as string[], extraCredit: x.is_extra_credit as boolean }));
  const examples = categoryExamples(await sql`select title, category_id, category_source from assignments where course_id = ${courseId} and user_id = ${userId} and category_id is not null` as never);
  const catFor = (r: GradebookRow) => catList.length ? guessCategory(r.category ? `${r.category}: ${r.title}` : r.title, catList, { maxPoints: r.possible, examples: r.category ? [] : examples }) : null;
  for (const r of rows) {
    if (!r.match || !r.category || r.match.categorySource === 'student' || r.match.categorySource === 'classroom') continue;
    const cid = catFor(r);
    if (cid && cid !== r.match.categoryId) await sql`update assignments set category_id = ${cid}, category_source = 'auto' where id = ${r.match.id} and category_source is distinct from 'student'`;
  }
  const added: string[] = [];
  for (const r of rows.filter(x => !x.match && x.possible > 0).slice(0, 150)) {
    const cid = catFor(r);
    const [a] = await sql`insert into assignments (user_id, course_id, source, source_id, title, description, status, completed_at, counts_for_grade, max_points, due_date, kind,
        category_id, category_source)
      values (${userId}, ${courseId}, 'gradebook', ${'gb:' + slugOf(r.title)}, ${r.title.slice(0, 500)}, ${`From the teacher's gradebook "${from}".`}, 'done', now(), true, ${r.possible},
        ${r.date ?? null}, ${guessKind(r.title).kind}, ${cid}, ${cid ? 'auto' : null})
      on conflict (user_id, source, source_id) do nothing returning id`;
    if (!a) continue;   // added before (and since hidden or removed by the student): left alone
    await sql`insert into grades (user_id, course_id, assignment_id, state, points_earned, points_possible, source, graded_at)
      values (${userId}, ${courseId}, ${a.id}, 'graded', ${r.earned}, ${r.possible}, 'gradebook', now()) on conflict (assignment_id) do nothing`;
    await sql`insert into changes (user_id, assignment_id, course_id, kind, new, source) values (${userId}, ${a.id}, ${courseId}, 'created', ${sql.json({ title: r.title, from } as never)}, 'gradebook')`;
    added.push(`${r.title} ${await scoreFor(sql, courseId, r.earned, r.possible)}`);
  }
  return added;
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
