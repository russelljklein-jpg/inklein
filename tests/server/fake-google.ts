/** A stand-in for Google's token, Classroom and Calendar APIs, so sync can be tested end to end without real accounts. */
import type { Deps } from '../../supabase/functions/_shared/google';
import type { GCourse, GSub, GWork } from '../../supabase/functions/_shared/classroom';
import { parseCsv } from '../../supabase/functions/_shared/core/paste';

export interface FakeEvent { id: string; summary?: string; start: { dateTime?: string; date?: string }; end: { dateTime?: string; date?: string }; status?: string; htmlLink?: string; extendedProperties?: { private?: Record<string, string> } }

export class FakeGoogle {
  courses: GCourse[] = [];
  works = new Map<string, GWork[]>();
  subs = new Map<string, GSub[]>();
  /** Calendars this connection may see but not touch. */
  locked = new Set<string>();
  calendars: { id: string; summary: string; primary?: boolean; backgroundColor?: string; accessRole?: string }[] = [{ id: 'primary@example.com', summary: 'Me', primary: true, accessRole: 'owner' }];
  events = new Map<string, FakeEvent[]>();
  refreshOk = true;
  failNext: { match: RegExp; status: number; times: number; body?: unknown }[] = [];
  calls: string[] = [];
  /** The scope each refresh asked for (null when it asked for the whole grant). */
  refreshScopes: (string | null)[] = [];
  pageSize = 2;
  now = Date.parse('2026-12-01T17:00:00Z');
  private seq = 0;

  deps(): Deps {
    return { fetch: this.fetch, sleep: async () => {}, clientId: 'cid', clientSecret: 'secret', now: () => this.now };
  }

  fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    this.calls.push(`${method} ${url.pathname}${url.search}`);
    const f = this.failNext.find(x => x.match.test(url.toString()) && x.times > 0);
    if (f) { f.times--; return json(f.body ?? { error: { message: 'fail', status: 'UNAVAILABLE' } }, f.status); }
    if (url.host === 'oauth2.googleapis.com') {
      if (url.pathname === '/token') {
        const body = new URLSearchParams(String(init.body));
        if (body.get('grant_type') === 'refresh_token') this.refreshScopes.push(body.get('scope'));
        if (body.get('grant_type') === 'refresh_token') return this.refreshOk ? json({ access_token: 'at-' + ++this.seq, expires_in: 3600, scope: 'x' }) : json({ error: 'invalid_grant' }, 400);
        return json({ access_token: 'at-new', refresh_token: 'rt-new', expires_in: 3600, scope: body.get('code') === 'partial' ? 'openid email' : body.get('code') === 'oldcal' ? 'openid email https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.app.created' : body.get('code') === 'alias' ? 'openid email https://www.googleapis.com/auth/classroom.courses.readonly https://www.googleapis.com/auth/classroom.student-submissions.me.readonly https://www.googleapis.com/auth/classroom.courseworkmaterials.readonly https://www.googleapis.com/auth/classroom.announcements.readonly' : 'openid email https://www.googleapis.com/auth/classroom.courses.readonly https://www.googleapis.com/auth/classroom.coursework.me.readonly https://www.googleapis.com/auth/classroom.courseworkmaterials.readonly https://www.googleapis.com/auth/classroom.topics.readonly https://www.googleapis.com/auth/classroom.announcements.readonly',
          id_token: 'x.' + btoa(JSON.stringify({ sub: 'g-123', email: 'student@school.edu' })) + '.y' });
      }
      if (url.pathname === '/revoke') return json({});
    }
    const p = url.pathname;
    let m: RegExpExecArray | null;
    if (p === '/v1/courses') return this.page(url, 'courses', this.courses);
    if ((m = /^\/v1\/courses\/([^/]+)\/courseWork$/.exec(p))) return this.page(url, 'courseWork', this.works.get(m[1]) ?? []);
    if ((m = /^\/v1\/courses\/([^/]+)\/courseWork\/-\/studentSubmissions$/.exec(p))) return this.page(url, 'studentSubmissions', this.subs.get(m[1]) ?? []);
    if (p === '/calendar/v3/users/me/calendarList') return this.page(url, 'items', this.calendars);
    if (p === '/calendar/v3/calendars' && method === 'POST') {
      const body = JSON.parse(String(init.body)); const id = 'app-' + ++this.seq + '@group.calendar.google.com';
      this.calendars.push({ id, summary: body.summary, accessRole: 'owner' }); return json({ id, summary: body.summary });
    }
    if ((m = /^\/calendar\/v3\/calendars\/([^/]+)/.exec(p)) && this.locked.has(decodeURIComponent(m[1]))) return json({ error: { code: 403, message: 'Forbidden', errors: [{ reason: 'forbidden' }] } }, 403);
    if ((m = /^\/calendar\/v3\/calendars\/([^/]+)$/.exec(p))) {
      const c = this.calendars.find(x => x.id === decodeURIComponent(m![1]));
      return c ? json(c) : json({ error: { message: 'Not Found' } }, 404);
    }
    if ((m = /^\/calendar\/v3\/calendars\/([^/]+)\/events$/.exec(p))) {
      const cal = decodeURIComponent(m[1]);
      if (method === 'POST') { const b = JSON.parse(String(init.body)); if (b.id && this.events.get(cal)?.some(e => e.id === b.id)) return json({ error: { message: 'The requested identifier already exists.' } }, 409);
        const ev = { ...b, id: b.id ?? 'ev' + ++this.seq }; this.events.set(cal, [...(this.events.get(cal) ?? []), ev]); return json(ev); }
      let list = this.events.get(cal) ?? [];
      const pk = url.searchParams.get('privateExtendedProperty');
      if (pk) { const [k, v] = pk.split('='); list = list.filter(e => e.extendedProperties?.private?.[k] === v); }
      return this.page(url, 'items', list);
    }
    if ((m = /^\/calendar\/v3\/calendars\/([^/]+)\/events\/([^/]+)$/.exec(p))) {
      const cal = decodeURIComponent(m[1]), id = m[2], list = this.events.get(cal) ?? [];
      const i = list.findIndex(e => e.id === id);
      if (i < 0) return json({ error: { message: 'Not Found' } }, 404);
      if (method === 'DELETE') { list.splice(i, 1); return new Response(null, { status: 204 }); }
      if (method === 'PATCH') { list[i] = { ...list[i], ...JSON.parse(String(init.body)) }; return json(list[i]); }
      return json(list[i]);
    }
    return json({ error: { message: 'Unknown fake endpoint ' + p } }, 404);
  };

  private page(url: URL, key: string, all: unknown[]) {
    const start = Number(url.searchParams.get('pageToken') || 0);
    const slice = all.slice(start, start + this.pageSize);
    return json({ [key]: slice, ...(start + this.pageSize < all.length ? { nextPageToken: String(start + this.pageSize) } : {}) });
  }
}

function json(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }); }

export const work = (courseId: string, id: string, title: string, more: Partial<GWork> = {}): GWork =>
  ({ id, courseId, title, alternateLink: `https://classroom.google.com/c/${courseId}/a/${id}`, workType: 'ASSIGNMENT', updateTime: '2026-11-20T00:00:00Z', ...more });

/** A fake file a teacher shared: a Google Doc, Sheet or Slides file (read by those APIs) or anything else (a PDF). */
export interface FakeFile { name: string; mimeType: string; text?: string; bytes?: Uint8Array; modifiedTime: string }

/**
 * Google's Docs, Sheets and Slides APIs over a set of fake files. Returns a Response for their hosts, or null for
 * any other URL. Asking the wrong API for a file answers 400, the way Google does.
 */
export function fakeDocsApis(files: Record<string, FakeFile>, input: RequestInfo | URL): Response | null {
  const url = new URL(String(input)), p = url.pathname;
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
  const wrong = () => json({ error: { code: 400, message: 'This operation is not supported for this document', status: 'FAILED_PRECONDITION' } }, 400);
  const missing = () => json({ error: { code: 404, message: 'Requested entity was not found.', status: 'NOT_FOUND' } }, 404);
  let m: RegExpExecArray | null;
  if (url.host === 'docs.googleapis.com' && (m = /^\/v1\/documents\/([^/]+)$/.exec(p))) {
    const f = files[decodeURIComponent(m[1])];
    if (!f) return missing();
    if (f.mimeType !== 'application/vnd.google-apps.document') return wrong();
    if (url.searchParams.get('fields') === 'revisionId') return json({ revisionId: f.modifiedTime });
    return json({ title: f.name, revisionId: f.modifiedTime, body: { content: (f.text ?? '').split('\n').map(l => ({ paragraph: { elements: [{ textRun: { content: l + '\n' } }] } })) } });
  }
  if (url.host === 'slides.googleapis.com' && (m = /^\/v1\/presentations\/([^/]+)$/.exec(p))) {
    const f = files[decodeURIComponent(m[1])];
    if (!f) return missing();
    if (f.mimeType !== 'application/vnd.google-apps.presentation') return wrong();
    if (url.searchParams.get('fields') === 'revisionId') return json({ revisionId: f.modifiedTime });
    return json({ title: f.name, revisionId: f.modifiedTime, slides: [{ pageElements: [{ shape: { text: { textElements: [{ textRun: { content: f.text ?? '' } }] } } }] }] });
  }
  if (url.host === 'sheets.googleapis.com' && (m = /^\/v4\/spreadsheets\/([^/]+)(\/values\/.+)?$/.exec(p))) {
    const f = files[decodeURIComponent(m[1])];
    if (!f) return missing();
    if (f.mimeType !== 'application/vnd.google-apps.spreadsheet') return wrong();
    if (!m[2]) return json({ properties: { title: f.name }, sheets: [{ properties: { sheetId: 0, title: 'Sheet1' } }] });
    return json({ values: parseCsv((f.text ?? '').trim()) });   // a real sheet's cells, quoted commas and line breaks included
  }
  if (url.host === 'www.googleapis.com' && (m = /^\/drive\/v3\/files\/([^/]+)$/.exec(p))) {
    const f = files[decodeURIComponent(m[1])];
    // A PDF or Word file with no bytes stands for one the student hasn't picked: drive.file can't see it.
    if (!f || (!f.bytes && !f.mimeType.startsWith('application/vnd.google-apps.'))) return missing();
    if (url.searchParams.get('alt') === 'media') return new Response((f.bytes ?? new TextEncoder().encode(f.text ?? '')) as unknown as BodyInit, { status: 200 });
    return json({ name: f.name, mimeType: f.mimeType, modifiedTime: f.modifiedTime, md5Checksum: f.modifiedTime });
  }
  return null;
}
