import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { isDesktop, newBinding, onAppLink, openExternal, takeVerifier } from '../lib/desktop';
import { BackendError, friendly, type AuthUser, type Backend } from './backend';
import type { Snapshot, Table } from './types';

const PAGE = 1000;

export function supabaseBackend(url: string, anonKey: string): Backend {
  const sb: SupabaseClient = createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' } });
  let uid: string | null = null;

  // Back from Google (through Inklein's oauth.html and the server): trade the one-time handoff for the
  // Google ID token and sign in to Supabase with it, before anything asks who's signed in.
  const signingIn = (async () => {
    const m = /^#\/signin\?(.*)$/.exec(location.hash);
    if (!m) return;
    const q = new URLSearchParams(m[1]);
    const done = (to: string) => {
      history.replaceState(null, '', location.pathname + location.search + '#' + to);
      dispatchEvent(new HashChangeEvent('hashchange'));   // the router read #/signin when it loaded
    };
    try {
      if (q.get('error')) throw new Error(q.get('error') === 'denied' ? 'You chose not to sign in with Google.' : 'Signing in with Google didn\'t finish. Try again.');
      const r = await fetch(`${url}/functions/v1/google/signin/token`, { method: 'POST', headers: { apikey: anonKey, 'content-type': 'application/json' }, body: JSON.stringify({ handoff: q.get('handoff') }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.id_token) throw new Error(j.error ?? 'That sign-in expired. Try again.');
      const { error } = await sb.auth.signInWithIdToken({ provider: 'google', token: j.id_token });
      if (error) throw new Error(friendly(error));
      const to = q.get('to');
      done(to && /^\/[\w/-]*$/.test(to) ? to : '/');
    } catch (e) {
      done('/');
      try { sessionStorage.setItem('inklein.signinError', (e as Error).message); } catch { /* fine */ }
    }
  })();
  // The desktop app: the browser finished signing in and handed back inklein://signin?handoff=…
  if (isDesktop) onAppLink(async u => {
    if (u.host !== 'signin') return;
    try {
      if (u.searchParams.get('error')) throw new Error(u.searchParams.get('error') === 'denied' ? 'You chose not to sign in with Google.' : 'Signing in with Google didn\'t finish. Try again.');
      const r = await fetch(`${url}/functions/v1/google/signin/token`, { method: 'POST', headers: { apikey: anonKey, 'content-type': 'application/json' }, body: JSON.stringify({ handoff: u.searchParams.get('handoff'), verifier: takeVerifier() }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.id_token) throw new Error(j.error ?? 'That sign-in expired. Try again.');
      const { error } = await sb.auth.signInWithIdToken({ provider: 'google', token: j.id_token });
      if (error) throw new Error(friendly(error));
    } catch (e) {
      try { sessionStorage.setItem('inklein.signinError', (e as Error).message); } catch { /* fine */ }
    }
    location.replace(location.pathname + location.search + '#/'); location.reload();
  });
  const toUser = (u: { id: string; email?: string | null; user_metadata?: Record<string, string> } | null | undefined): AuthUser | null =>
    u ? { id: u.id, email: u.email ?? null, name: u.user_metadata?.full_name ?? u.user_metadata?.name ?? null } : null;

  /** Every row, past the 1000-row page limit. */
  // deno-lint-ignore no-explicit-any
  async function all<T>(table: string, build: (q: any) => any = q => q): Promise<T[]> {
    const out: T[] = [];
    for (let from = 0; ; from += PAGE) {
      const q = build(sb.from(table).select('*')).range(from, from + PAGE - 1);
      const { data, error } = await q;
      if (error) throw new BackendError(friendly(error), error.code);
      out.push(...(data as T[]));
      if (!data || data.length < PAGE) return out;
    }
  }

  const b: Backend = {
    kind: 'supabase',
    async currentUser() {
      await signingIn;
      const { data, error } = await sb.auth.getUser();
      let u = toUser(data.user);
      // Offline the check can't reach the server; the session saved on this device still says who's signed in.
      if (!u && error && /fetch|network|Load failed/i.test(error.message)) u = toUser((await sb.auth.getSession().catch(() => null))?.data.session?.user);
      uid = u?.id ?? null; return u;
    },
    onAuthChange(cb) {
      sb.auth.onAuthStateChange((e, s) => {
        // A refresh in flight can briefly report no session; only an actual sign-out signs you out here.
        if (!s?.user && e !== 'SIGNED_OUT') return;
        const u = toUser(s?.user); uid = u?.id ?? null; cb(u);
      });
    },
    async signInWithGoogle() {
      // Through Inklein's own address (not Supabase's), so Google's screen can say Inklein. In the desktop app
      // it happens in the browser, bound to a secret only this app holds (lib/desktop).
      const desk = isDesktop ? { desktop: true, bind: await newBinding() } : {};
      const r = await fetch(`${url}/functions/v1/google/signin`, { method: 'POST', headers: { apikey: anonKey, 'content-type': 'application/json' }, body: JSON.stringify(desk) })
        .catch(() => { throw new BackendError('Couldn\'t reach the server. Check your connection.'); });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.url) throw new BackendError(j.error ?? 'Couldn\'t start signing in. Try again.');
      if (isDesktop) await openExternal(j.url); else location.assign(j.url);
    },
    async signOut() { await sb.auth.signOut(); uid = null; },

    async load(): Promise<Snapshot> {
      if (!uid) await b.currentUser();
      const since = new Date(Date.now() - 60 * 864e5).toISOString();
      const [profile, courses, policies, categories, periods, assignments, grades, history, sessions, calendars, events, integrations, runs, changes, notifications, settings, folders, skillScores, notes, photos, meetings, docs] = await Promise.all([
        sb.from('profiles').select('*').eq('id', uid!).single().then(r => { if (r.error) throw new BackendError(friendly(r.error)); return r.data; }),
        all('courses'), all('grading_policies'), all('grading_categories'), all('grading_periods'),
        all('assignments'), all('grades'), all('grade_history', q => q.order('at')),
        all('study_sessions', q => q.gte('ends_at', since)),
        all('calendars'), all('calendar_events'), all('integrations'),
        sb.from('sync_runs').select('*').order('started_at', { ascending: false }).limit(20).then(r => r.data ?? []),
        sb.from('changes').select('*').order('at', { ascending: false }).limit(200).then(r => r.data ?? []),
        sb.from('notifications').select('*').order('created_at', { ascending: false }).limit(60).then(r => r.data ?? []),
        sb.from('app_settings').select('key, value').then(r => Object.fromEntries((r.data ?? []).map(x => [x.key, x.value]))),
        all('folders'),
        all('skill_scores'),
        all('notes'),
        sb.from('user_photos').select('id, user_id, label, thumb, created_at').order('created_at').then(r => r.data ?? []),
        all('class_meetings'),
        sb.from('class_docs').select('id, course_id, file_id, kind, title, url, found_in, posted_at, role, status, checked_at, read_at, last_error, attempts, grading, grading_how, work_count, work_added, used_for, ignored').then(r => r.data ?? []),
      ]);
      return { profile, courses, policies, categories, periods, assignments, grades, history, sessions, calendars, events, integrations, runs, changes, notifications, settings, folders, skillScores, notes, photos, meetings, docs } as Snapshot;
    },
    live(onChange) {
      let ch: ReturnType<typeof sb.channel> | null = null, stopped = false;
      (async () => {
        if (!uid) await b.currentUser().catch(() => null);
        if (stopped || !uid) return;
        // Only tables the server changes on its own; the app already knows about what it changes itself.
        let c = sb.channel(`inklein-live-${uid}`);
        for (const table of ['integrations', 'class_docs', 'grading_policies', 'grades', 'notifications', 'courses'])
          c = c.on('postgres_changes' as never, { event: '*', schema: 'public', table, filter: `user_id=eq.${uid}` } as never, () => onChange(table));
        ch = c.subscribe();
      })();
      return () => { stopped = true; if (ch) sb.removeChannel(ch).catch(() => {}); };
    },
    async insert(table, row) {
      const { data, error } = await sb.from(table).insert({ ...row, user_id: uid }).select().single();
      if (error) throw new BackendError(friendly(error), error.code);
      return data;
    },
    async insertMany(table, rows) {
      if (!rows.length) return [];
      const { data, error } = await sb.from(table).insert(rows.map(r => ({ ...r, user_id: uid }))).select();
      if (error) throw new BackendError(friendly(error), error.code);
      return data as never;
    },
    async update(table, match, patch) {
      let q = sb.from(table).update(patch as never);
      for (const [k, v] of Object.entries(match)) q = q.eq(k, v);
      const { data, error } = await q.select().single();
      if (error) throw new BackendError(friendly(error), error.code);
      return data;
    },
    async updateMany(table, ids, patch) {
      const out: unknown[] = [];
      for (let i = 0; i < ids.length; i += 100) {   // the ids travel in the address, which has a length limit
        const { data, error } = await sb.from(table).update(patch as never).in('id', ids.slice(i, i + 100)).select();
        if (error) throw new BackendError(friendly(error), error.code);
        out.push(...data);
      }
      return out as never;
    },
    async getOne(table, id, columns) {
      const { data, error } = await sb.from(table).select(columns).eq('id', id).maybeSingle();
      if (error) throw new BackendError(friendly(error), error.code);
      return data as never;
    },
    async remove(table: Table, match) {
      let q = sb.from(table).delete();
      for (const [k, v] of Object.entries(match)) q = q.eq(k, v);
      const { error } = await q;
      if (error) throw new BackendError(friendly(error), error.code);
    },
    async removeMany(table: Table, ids) {
      for (let i = 0; i < ids.length; i += 100) {
        const { error } = await sb.from(table).delete().in('id', ids.slice(i, i + 100));
        if (error) throw new BackendError(friendly(error), error.code);
      }
    },
    async removeWhere(table: Table, match, extra) {
      let q = sb.from(table).delete();
      for (const [k, v] of Object.entries(match)) q = q.eq(k, v);
      if (extra?.gte) q = q.gte(extra.gte[0], extra.gte[1]);
      const { error } = await q;
      if (error) throw new BackendError(friendly(error), error.code);
    },
    async fn(name, path, body, method = 'POST', opts) {
      const { data: s } = await sb.auth.getSession();
      if (opts?.onSent && method === 'POST') {
        // XHR, not fetch, so we know the moment the upload finishes and the server starts working on it.
        return await new Promise((ok, bad) => {
          const x = new XMLHttpRequest();
          x.open('POST', `${url}/functions/v1/${name}${path}`);
          x.setRequestHeader('authorization', `Bearer ${s.session?.access_token ?? ''}`); x.setRequestHeader('apikey', anonKey); x.setRequestHeader('content-type', 'application/json');
          x.upload.onload = () => opts.onSent!();
          x.onload = () => { let j: { error?: string } = {}; try { j = JSON.parse(x.responseText); } catch { /* keep {} */ } if (x.status >= 200 && x.status < 300) ok(j as never); else bad(new BackendError(j.error ?? `Request failed (${x.status})`)); };
          x.onerror = () => bad(new BackendError('Couldn\'t reach the server. Check your connection.'));
          x.send(JSON.stringify(body ?? {}));
        });
      }
      const r = await fetch(`${url}/functions/v1/${name}${path}`, {
        method, headers: { authorization: `Bearer ${s.session?.access_token ?? ''}`, apikey: anonKey, 'content-type': 'application/json' },
        body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
      }).catch(() => { throw new BackendError('Couldn\'t reach the server. Check your connection.'); });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new BackendError(j.error ?? `Request failed (${r.status})`);
      return j;
    },
    track(name, props = {}) { if (uid) sb.from('app_events').insert({ user_id: uid, name, props }).then(() => {}); },
    reportError(message, context = {}) {
      if (uid) sb.from('error_logs').insert({ user_id: uid, severity: 'error', category: 'frontend', message: message.slice(0, 2000), context }).then(() => {});
    },
  };
  return b;
}
