/** Environment for edge functions (Deno on Supabase) and for tests (Node). */
// deno-lint-ignore no-explicit-any
const g = globalThis as any;
export function env(name: string, fallback?: string): string {
  const v = g.Deno?.env?.get?.(name) ?? g.process?.env?.[name];
  if (v == null || v === '') { if (fallback !== undefined) return fallback; throw new Error(`Missing setting ${name}`); }
  return v;
}
export const optEnv = (name: string): string | undefined => { try { return env(name); } catch { return undefined; } };

/** Run work after the response is sent, when the platform allows it. */
export function background(p: Promise<unknown>): void {
  const er = g.EdgeRuntime;
  if (er?.waitUntil) er.waitUntil(p.catch(() => {}));
  else p.catch(() => {});
}

export const SCOPES = {
  base: ['openid', 'email'],
  classroom: [
    'https://www.googleapis.com/auth/classroom.courses.readonly',
    // Google may report this one back as its older name, classroom.student-submissions.me.readonly; oauth.ts accepts either.
    'https://www.googleapis.com/auth/classroom.coursework.me.readonly',
    'https://www.googleapis.com/auth/classroom.courseworkmaterials.readonly',
    'https://www.googleapis.com/auth/classroom.announcements.readonly',
  ],
  // The narrowest Calendar permissions for what Inklein does: list the student's calendars, read events on the ones they
  // choose, and write only to the one calendar Inklein creates. (Older connections granted calendar.readonly, which covers
  // the first two; oauth.ts accepts it.)
  calendar: [
    'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
    'https://www.googleapis.com/auth/calendar.events.readonly',
    'https://www.googleapis.com/auth/calendar.app.created',
  ],
  // Course documents (named 'drive' for history): drive.file, Google's narrowest Drive permission. Inklein can open
  // only the files the student picks for it in Google's file picker (web/src/lib/picker.ts), which opens with the
  // class files Inklein found already selected. Docs, Sheets and Slides are read through their own APIs; a PDF or
  // Word file is downloaded through Drive. No other file in the student's Drive is reachable.
  drive: [
    'https://www.googleapis.com/auth/drive.file',
  ],
} as const;
export type Service = 'classroom' | 'calendar' | 'drive';
export const SERVICES: Service[] = ['classroom', 'calendar', 'drive'];
