// POST /google/connect {service, returnTo}  → { url } to send the browser to Google
// GET  /google/callback?code&state          → back to the app (Google redirects here)
// POST /google/disconnect {service}
import { serve, requireUser, json, body, HttpError } from '../_shared/http.ts';
import { env, background, SERVICES, type Service } from '../_shared/env.ts';
import { defaultDeps } from '../_shared/google.ts';
import { startConnect, finishConnect, disconnect } from '../_shared/oauth.ts';
import { syncClassroom } from '../_shared/classroom.ts';
import { refreshCalendar } from '../_shared/calendar.ts';
import { connect } from '../_shared/db.ts';
import { enqueueSyllabi, runSyllabusJobs } from '../_shared/docs.ts';

const cfg = () => ({ redirectUri: `${env('SUPABASE_URL')}/functions/v1/google/callback`, appUrl: env('APP_URL') });

serve('google', async (req, sql, path) => {
  if (path === '/callback' && req.method === 'GET') {
    const d = defaultDeps();
    const r = await finishConnect(sql, new URL(req.url).searchParams, d, cfg());
    if (r.ok && r.userId) {
      // First import starts now, in the background, so the student lands on a page that's already filling in.
      const uid = r.userId, svc = r.service;
      background((async () => {
        const s = connect();
        try {
          const until = Date.now() + 140_000;
          if (svc === 'classroom') await syncClassroom(s, uid, 'connect', d);
          if (svc === 'calendar') await refreshCalendar(s, uid, d, new Date(Date.now() - 7 * 864e5), new Date(Date.now() + 35 * 864e5));
          // Classroom or Drive just connected: read syllabi for classes that have no grading setup yet.
          if (svc === 'classroom' || svc === 'drive') {
            await enqueueSyllabi(s, uid).catch(() => {});
            await runSyllabusJobs(s, d, { until, userId: uid }).catch(() => {});
          }
        } finally { await s.end({ timeout: 5 }); }
      })());
    }
    return new Response(null, { status: 302, headers: { location: r.redirect } });
  }
  const user = await requireUser(req, sql);
  const b = await body<{ service?: Service; returnTo?: string }>(req);
  if (!b.service || !SERVICES.includes(b.service)) throw new HttpError(400, 'Unknown service.');
  if (path === '/connect') return json({ url: await startConnect(sql, user, b.service, b.returnTo ?? null, cfg(), env('GOOGLE_CLIENT_ID')) });
  if (path === '/disconnect') { await disconnect(sql, user.id, b.service, defaultDeps()); return json({ ok: true }); }
  throw new HttpError(404, 'Not found');
});
