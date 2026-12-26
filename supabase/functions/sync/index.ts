// POST /sync        {services?: ['classroom','calendar'], auto?}  sync now for the signed-in student (the app also calls
//                   this by itself: when it opens, comes back online or into view, and every couple of minutes while open)
// POST /sync/tick   scheduled background sync (called by pg_cron). Safe to call by anyone:
//                   it only syncs accounts that are due, so extra calls do no harm.
import { serve, requireUser, json, body } from '../_shared/http.ts';
import { defaultDeps } from '../_shared/google.ts';
import { syncClassroom } from '../_shared/classroom.ts';
import { refreshCalendar, syncInvites } from '../_shared/calendar.ts';
import { connect, logError } from '../_shared/db.ts';
import { checkGradebooks } from '../_shared/sheets.ts';
import { docsBusy, findClassDocs, readClassDocs, recheckDocs, settleDepartments, sortUncategorized } from '../_shared/coursedocs.ts';
import { background } from '../_shared/env.ts';
import { mailRecaps, sendRecaps } from '../_shared/weekly.ts';
import { refreshClassTimes } from '../_shared/classtimes.ts';

const windowOf = () => [new Date(Date.now() - 7 * 864e5), new Date(Date.now() + 35 * 864e5)] as const;

serve('sync', async (req, sql, path) => {
  const d = defaultDeps();
  if (path === '/tick') {
    const started = Date.now();
    const [cfg] = await sql`select value from app_settings where key = 'sync'`;
    if (cfg?.value?.paused) return json({ paused: true });
    const minutes = Number(cfg?.value?.interval_minutes ?? 10);
    await sql`delete from oauth_states where expires_at < now()`;
    await sql`delete from ai_answer_cache where created_at < now() - interval '180 days'`.catch(() => {});
    // Retention, as the privacy policy says: activity and error logs for 90 days, finished sync records for 90 days.
    await sql`delete from app_events where at < now() - interval '90 days'`.catch(() => {});
    await sql`delete from error_logs where at < now() - interval '90 days'`.catch(() => {});
    await sql`delete from sync_runs where started_at < now() - interval '90 days'`.catch(() => {});
    // Sunday evening's recap, before the slow work so it goes out on time.
    const recaps = await sendRecaps(sql, { until: started + 20_000 }).catch(async e => { await logError(sql, { category: 'job', service: 'recap', message: (e as Error).message }); return 0; });
    const mailed = await mailRecaps(sql, { until: started + 20_000 }).catch(async e => { await logError(sql, { category: 'job', service: 'recap', message: (e as Error).message }); return 0; });
    const due = await sql`select i.user_id, i.service from integrations i join profiles p on p.id = i.user_id
      where i.status = 'connected' and p.status = 'active' and i.service in ('classroom', 'calendar')
        and (i.last_success_at is null or i.last_success_at < now() - make_interval(mins => ${minutes}))
      order by i.last_success_at nulls first limit 40`;
    const done: unknown[] = [];
    for (const r of due) {
      if (Date.now() - started > 100_000) break;   // stay well inside the function time limit; the next tick continues
      try {
        if (r.service === 'classroom') {
          done.push({ user: r.user_id, ...(await syncClassroom(sql, r.user_id, 'scheduled', d)), stats: undefined });
          await findClassDocs(sql, r.user_id, d);
          await settleDepartments(sql, r.user_id).catch(() => 0);
          await sortUncategorized(sql, r.user_id).catch(() => 0);
          // Every sync looks at all the student's course documents again; they're read below with the time left.
          await recheckDocs(sql, r.user_id).catch(() => 0);
        }
        else {
          const [a, b] = windowOf(); await refreshCalendar(sql, r.user_id, d, a, b); done.push({ user: r.user_id, service: 'calendar', status: 'ok' });
          // Catches any the app closed too soon to send.
          await syncInvites(sql, r.user_id, d).catch(e => logError(sql, { category: 'job', service: 'calendar', userId: r.user_id, message: 'invitations: ' + (e as Error).message }));
          await refreshClassTimes(sql, r.user_id).catch(e => logError(sql, { category: 'job', service: 'calendar', userId: r.user_id, message: 'class times: ' + (e as Error).message }));
        }
      } catch (e) {
        await logError(sql, { category: 'job', service: r.service, userId: r.user_id, message: (e as Error).message });
      }
    }
    // Teachers' gradebook sheets: every 30 minutes per class, with whatever time is left.
    let sheets = 0;
    if (Date.now() - started < 80_000) {
      const owners = await sql`select distinct c.user_id from courses c join integrations i on i.user_id = c.user_id and i.service = 'drive' and i.status = 'connected'
        join profiles p on p.id = c.user_id and p.status = 'active'
        where c.gradebook_url ~* 'docs\\.google\\.com/(spreadsheets|document)/d/' and not c.archived
          and (c.gradebook_checked_at is null or c.gradebook_checked_at < now() - interval '9 minutes') limit 10`;
      for (const o of owners) {
        if (Date.now() - started > 100_000) break;
        try { sheets += await checkGradebooks(sql, o.user_id, d); } catch (e) { await logError(sql, { category: 'job', service: 'drive', userId: o.user_id, message: (e as Error).message }); }
      }
    }
    // Course documents (grading and dated work): new ones, ones the reading service put off, and ones due a check for edits.
    let docs = 0;
    if (Date.now() - started < 105_000) {
      try { docs = (await readClassDocs(sql, d, { until: started + 140_000 })).read; }
      catch (e) { await logError(sql, { category: 'job', service: 'gemini', message: `Course documents: ${(e as Error).message}` }); }
    }
    return json({ ran: done.length, due: due.length, sheets, docs, recaps });
  }
  const user = await requireUser(req, sql);
  // auto: the app opened, came back, or is open and keeping itself fresh. Same work either way.
  const b = await body<{ services?: string[]; auto?: boolean }>(req);
  const want = b.services?.length ? b.services : ['classroom', 'calendar'];
  const conns = await sql`select service from integrations where user_id = ${user.id} and status in ('connected', 'failing')`;
  const has = new Set(conns.map(c => c.service));
  const out: Record<string, unknown> = {};
  // Classroom and Calendar at the same time: the answer comes as soon as the slower one is done.
  const [a, z] = windowOf();
  await Promise.all([
    want.includes('classroom') && has.has('classroom') ? syncClassroom(sql, user.id, 'manual', d).then(r => { out.classroom = r; }) : null,
    want.includes('calendar') && has.has('calendar') ? (async () => {
      out.calendar = await refreshCalendar(sql, user.id, d, a, z).then(r => ({ status: 'ok', ...r }), e => ({ status: 'error', error: (e as Error).message }));
      out.classTimes = await refreshClassTimes(sql, user.id).catch(() => null);
    })() : null,
  ]);
  await sql`insert into app_events (user_id, name) values (${user.id}, ${b.auto ? 'sync.auto' : 'sync.manual'})`.catch(() => {});
  await settleDepartments(sql, user.id).catch(() => 0);
  await sortUncategorized(sql, user.id).catch(() => 0);
  // Course documents and gradebooks: every one is looked at again on every sync. That runs in the background so this
  // answers right away; the app hears about anything it changes as it lands.
  await recheckDocs(sql, user.id).catch(() => 0);
  out.docs = await docsBusy(sql, user.id).catch(() => ({ reading: 0, waiting: 0 }));
  if (has.has('drive') || has.has('classroom')) {
    const until = Date.now() + 140_000, uid = user.id;
    background((async () => {
      const s = connect();
      // Gradebooks first: reading documents can use up the time this has, and grades shouldn't wait on it.
      try { await checkGradebooks(s, uid, d, { all: true }); }
      catch (e) { await logError(s, { category: 'job', service: 'drive', userId: uid, message: `Gradebooks: ${(e as Error).message}` }); }
      try {
        // New documents posted since the last sync first, then every document (new, edited or not) is checked.
        if (has.has('classroom')) await findClassDocs(s, uid, d);
        await readClassDocs(s, d, { until, userId: uid });
      } catch (e) { await logError(s, { category: 'job', service: 'gemini', userId: uid, message: `Course documents: ${(e as Error).message}` }); }
      // A gradebook found just now among them fills in grades and work on this same sync.
      try { await checkGradebooks(s, uid, d); }
      catch (e) { await logError(s, { category: 'job', service: 'drive', userId: uid, message: `Gradebooks: ${(e as Error).message}` }); }
      // Work the documents and gradebooks added gets its standards and categories too.
      try { await settleDepartments(s, uid); await sortUncategorized(s, uid); } catch { /* the next sync tries again */ }
      finally { await s.end({ timeout: 5 }); }
    })());
  }
  return json(out);
});
