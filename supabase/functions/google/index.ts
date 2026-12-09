// POST /google/signin  {returnTo, desktop?, bind?} → { url }: sign in with Google, through Inklein's own address
//                      (desktop: the result is bound to sha256(verifier), which only the desktop app holds)
// POST /google/signin/token {handoff}       → { id_token }, once, for the app to sign in to Supabase with
// POST /google/connect {service, returnTo}  → { url } to send the browser to Google
// GET  /google/callback?code&state          → back to the app (Google redirects to Inklein's oauth.html, which forwards here)
// POST /google/disconnect {service}
import { serve, requireUser, json, body, HttpError } from '../_shared/http.ts';
import { env, background, SERVICES, type Service } from '../_shared/env.ts';
import { defaultDeps } from '../_shared/google.ts';
import { startConnect, finishConnect, disconnect, finishSignin, startSignin, takeSignin } from '../_shared/oauth.ts';
import { syncClassroom } from '../_shared/classroom.ts';
import { refreshCalendar } from '../_shared/calendar.ts';
import { connect } from '../_shared/db.ts';
import { refreshClassTimes } from '../_shared/classtimes.ts';
import { findClassDocs, readClassDocs } from '../_shared/coursedocs.ts';
import { checkGradebooks } from '../_shared/sheets.ts';

// Google sends people back to Inklein's own address (so its screens can name Inklein), which forwards here.
const cfg = () => ({ redirectUri: new URL('oauth.html', env('APP_URL')).toString(), appUrl: env('APP_URL') });

serve('google', async (req, sql, path) => {
  if (path === '/signin' && req.method === 'POST') {
    const b = await body<{ returnTo?: string; desktop?: boolean; bind?: string }>(req);
    if (b.desktop && !/^[0-9a-f]{64}$/.test(String(b.bind ?? ''))) throw new HttpError(400, 'Sign-in from the app needs its key.');
    return json({ url: await startSignin(sql, cfg(), env('GOOGLE_CLIENT_ID'), b.returnTo ?? null, { desktop: !!b.desktop, bind: b.bind }) });
  }
  if (path === '/signin/token' && req.method === 'POST') {
    const b = await body<{ handoff?: string; verifier?: string }>(req);
    const token = await takeSignin(sql, String(b.handoff ?? ''), defaultDeps(), typeof b.verifier === 'string' ? b.verifier : undefined);
    if (!token) throw new HttpError(410, 'That sign-in expired. Try again.');
    return json({ id_token: token });
  }
  if (path === '/callback' && req.method === 'GET') {
    const d = defaultDeps();
    const params = new URL(req.url).searchParams;
    const signin = await finishSignin(sql, params, d, cfg());
    if (signin) return new Response(null, { status: 302, headers: { location: signin.redirect } });
    const r = await finishConnect(sql, params, d, cfg());
    if (r.ok && r.userId) {
      // First import starts now, in the background, so the student lands on a page that's already filling in.
      const uid = r.userId, svcs = r.services ?? [];
      background((async () => {
        const s = connect();
        try {
          const until = Date.now() + 140_000;
          if (svcs.includes('classroom')) await syncClassroom(s, uid, 'connect', d);
          if (svcs.includes('calendar')) { await refreshCalendar(s, uid, d, new Date(Date.now() - 7 * 864e5), new Date(Date.now() + 35 * 864e5)); await refreshClassTimes(s, uid).catch(() => {}); }
          // Classroom or Docs just connected: find every class's course expectations, syllabi and calendars, and read them.
          if (svcs.includes('classroom') || svcs.includes('drive')) {
            await findClassDocs(s, uid, d);
            await readClassDocs(s, d, { until, userId: uid, maxAi: 20 }).catch(() => {});
            await checkGradebooks(s, uid, d).catch(() => 0);   // teacher gradebooks found among them: grades and work in right away
          }
        } finally { await s.end({ timeout: 5 }); }
      })());
    }
    return new Response(null, { status: 302, headers: { location: r.redirect } });
  }
  const user = await requireUser(req, sql);
  const b = await body<{ service?: Service | 'all'; returnTo?: string }>(req);
  if (path === '/connect' && b.service === 'all') return json({ url: await startConnect(sql, user, 'all', b.returnTo ?? null, cfg(), env('GOOGLE_CLIENT_ID')) });
  if (!b.service || b.service === 'all' || !SERVICES.includes(b.service)) throw new HttpError(400, 'Unknown service.');
  if (path === '/connect') return json({ url: await startConnect(sql, user, b.service, b.returnTo ?? null, cfg(), env('GOOGLE_CLIENT_ID')) });
  if (path === '/disconnect') { await disconnect(sql, user.id, b.service, defaultDeps()); return json({ ok: true }); }
  throw new HttpError(404, 'Not found');
});
