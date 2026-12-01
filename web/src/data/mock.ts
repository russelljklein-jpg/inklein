/**
 * In-memory backend for automated UI tests and local design work only (VITE_MOCK=1).
 * Never included in a deployed build. It mirrors the database rules that matter to the UI,
 * such as imported deadlines being read-only.
 */
import type { AuthUser, Backend } from './backend';
import { BackendError } from './backend';
import type { Assignment, Category, Course, Grade, Policy, Prefs, Snapshot, Table } from './types';
import { DEFAULT_SCALE } from '@core/grades';

let n = 0;
const id = () => `m${++n}-${Math.random().toString(36).slice(2, 8)}`;
const iso = (ms: number) => new Date(ms).toISOString();

export function mockBackend(opts: { now: number; empty?: boolean; signedIn?: boolean }): Backend {
  const NOW = opts.now, D = 864e5, U = 'user-1';
  let signedIn = opts.signedIn ?? true;
  const authCbs: ((u: AuthUser | null) => void)[] = [];
  const snap: Snapshot = seed(NOW, U, !!opts.empty);
  const tableOf: Record<Table, keyof Snapshot> = {
    profiles: 'profile', courses: 'courses', grading_policies: 'policies', grading_categories: 'categories', grading_periods: 'periods',
    assignments: 'assignments', grades: 'grades', study_sessions: 'sessions', calendars: 'calendars', notifications: 'notifications', folders: 'folders',
  };
  const list = (t: Table) => snap[tableOf[t]] as unknown as Record<string, unknown>[];
  const matches = (row: Record<string, unknown>, m: Record<string, string>) => Object.entries(m).every(([k, v]) => row[k] === v);
  const delay = () => new Promise(r => setTimeout(r, 30));

  return {
    kind: 'mock',
    async currentUser() { return signedIn ? { id: U, email: 'alex@example.com', name: 'Alex Rivera' } : null; },
    onAuthChange(cb) { authCbs.push(cb); },
    async signInWithGoogle() { signedIn = true; authCbs.forEach(cb => cb({ id: U, email: 'alex@example.com', name: 'Alex Rivera' })); },
    async signOut() { signedIn = false; authCbs.forEach(cb => cb(null)); },
    async load() { await delay(); return structuredClone(snap); },
    async insert<T>(table: Table, row: Partial<T>) {
      await delay();
      const r = { id: id(), user_id: U, created_at: iso(Date.now()), updated_at: iso(Date.now()), ...row } as Record<string, unknown>;
      if (table === 'assignments' && r.source === 'classroom') throw new BackendError('Only sync can add imported rows', '42501');
      if (table === 'grades') { r.source = 'student'; r.history = undefined; snap.history.push({ id: Date.now(), course_id: r.course_id as string, assignment_id: r.assignment_id as string, change: 'created', old: null, new: { ...r }, actor: 'student', at: iso(Date.now()) }); }
      list(table).push(r);
      return structuredClone(r) as T;
    },
    async update<T>(table: Table, match: Record<string, string>, patch: Partial<T>) {
      await delay();
      if (table === 'profiles') { Object.assign(snap.profile, patch); try { localStorage.setItem('kestrel.mock.prefs', JSON.stringify(snap.profile.prefs)); } catch { /* fine */ } return structuredClone(snap.profile) as T; }
      const row = list(table).find(r => matches(r, match));
      if (!row) throw new BackendError('Not found');
      const p = patch as Record<string, unknown>;
      if (table === 'assignments' && row.source === 'classroom' && ['due_at', 'due_date', 'title'].some(k => k in p && p[k] !== row[k]))
        throw new BackendError('The official deadline and title of an imported assignment come from Google Classroom', '42501');
      if (table === 'grades') { const old = { ...row }; Object.assign(row, p, { source: 'student' }); snap.history.push({ id: Date.now(), course_id: row.course_id as string, assignment_id: row.assignment_id as string, change: 'updated', old, new: { ...row }, actor: 'student', at: iso(Date.now()) }); }
      else Object.assign(row, p, { updated_at: iso(Date.now()) });
      return structuredClone(row) as T;
    },
    async remove(table: Table, match: Record<string, string>) {
      await delay();
      const l = list(table), i = l.findIndex(r => matches(r, match));
      if (i >= 0) l.splice(i, 1);
      if (table === 'assignments') snap.grades = snap.grades.filter(g => g.assignment_id !== match.id);
    },
    async fn<T>(name: string, path: string, body?: unknown): Promise<T> {
      await delay();
      const b = (body ?? {}) as Record<string, string>;
      if (name === 'google' && path === '/connect') {
        const i = snap.integrations.find(x => x.service === b.service);
        const row = { service: b.service as 'classroom', status: 'connected' as const, scopes: [], google_email: 'alex@example.com', connected_at: iso(Date.now()), last_success_at: iso(Date.now()), last_error_at: null, last_error: null, error_kind: null, updated_at: iso(Date.now()) };
        if (i) Object.assign(i, row); else snap.integrations.push(row);
        if (opts.empty && b.service === 'classroom') Object.assign(snap, seed(NOW, U, false), { profile: snap.profile, integrations: snap.integrations });
        return { url: `#${b.returnTo ?? '/settings/connections'}?connected=${b.service}` } as T;
      }
      if (name === 'google' && path === '/disconnect') { const i = snap.integrations.find(x => x.service === b.service); if (i) i.status = 'disconnected'; return { ok: true } as T; }
      if (name === 'sync') { for (const i of snap.integrations) if (i.status === 'connected') i.last_success_at = iso(Date.now()); snap.runs.unshift({ id: id(), service: 'classroom', trigger: 'manual', status: 'ok', started_at: iso(Date.now()), finished_at: iso(Date.now()), stats: { created: 0 }, error: null }); return { classroom: { status: 'ok' } } as T; }
      if (name === 'calendar' && path === '/push') return { created: snap.sessions.length, updated: 0, deleted: 0 } as T;
      if (name === 'calendar' && path === '/refresh') return { calendars: snap.calendars.length, events: snap.events.length } as T;
      if (name === 'account' && path === '/export') return structuredClone(snap) as T;
      if (name === 'account' && path === '/delete') { signedIn = false; return { ok: true } as T; }
      throw new BackendError('Unknown function');
    },
    track() {}, reportError() {},
  };

  function seed(now: number, uid: string, empty: boolean): Snapshot {
    const day0 = new Date(now); day0.setHours(0, 0, 0, 0);
    const at = (days: number, h = 23, m = h === 23 ? 59 : 0) => { const d = new Date(+day0 + days * D); d.setHours(h, m, 0, 0); return iso(+d); };
    const dateOnly = (days: number) => { const d = new Date(+day0 + days * D); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const profile = { id: uid, email: 'alex@example.com', display_name: 'Alex Rivera', avatar_url: null, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, grad_year: 2028, school_name: null, role: 'student' as const, status: 'active' as const, prefs: mockPrefs(), onboarding: empty ? {} : { done: true }, tutorial_done_at: empty ? null : iso(now), created_at: iso(now - 40 * D), last_active_at: iso(now) };
    const s: Snapshot = { profile, courses: [], policies: [], categories: [], periods: [], assignments: [], grades: [], history: [], sessions: [], calendars: [], events: [], integrations: [], runs: [], changes: [], notifications: [], folders: [], settings: { features: { insights: true } } };
    if (empty) return s;
    const course = (name: string, color: string, extra: Partial<Course> = {}): Course => {
      const c: Course = { id: id(), user_id: uid, source: 'classroom', source_id: id(), name, nickname: null, section: null, teacher: null, link: 'https://classroom.google.com/', gradebook_url: null, color, term: null, hidden: false, archived: false, created_at: iso(now - 90 * D), updated_at: iso(now), last_seen_at: iso(now), ...extra };
      s.courses.push(c); return c;
    };
    const policy = (c: Course, p: Partial<Policy>) => s.policies.push({ course_id: c.id, user_id: uid, method: 'unset', category_average: 'points', missing_policy: 'unknown', scale: DEFAULT_SCALE, round_to: null, manual_percent: null, manual_letter: null, source: 'manual', confidence: null, document_url: null, notes: null, updated_at: iso(now), ...p });
    const cat = (c: Course, name: string, weight: number | null, terms: string[], drop = 0, multiplier = 1): Category => { const x: Category = { id: id(), user_id: uid, course_id: c.id, name, weight, multiplier, drop_lowest: drop, is_extra_credit: false, match_terms: terms, sort: s.categories.length }; s.categories.push(x); return x; };
    const work = (c: Course, title: string, due: { at?: string; date?: string } | null, more: Partial<Assignment> = {}, grade?: Partial<Grade>) => {
      const a: Assignment = { id: id(), user_id: uid, course_id: c.id, source: 'classroom', source_id: id(), title, description: null, link: 'https://classroom.google.com/', materials: [], work_type: 'ASSIGNMENT', kind: 'assignment', due_at: due?.at ?? null, due_date: due?.date ?? null, max_points: grade?.points_possible ?? null, category_id: null, category_source: 'auto', difficulty: 'moderate', difficulty_source: 'estimated', importance: 'normal', importance_source: 'estimated', est_minutes: 40, est_source: 'estimated', actual_minutes: null, planned_on: null, plan_order: null, folder_id: null, status: 'todo', completed_at: null, submission_state: 'CREATED', late: null, counts_for_grade: true, hidden: false, source_removed: false, created_at: iso(now - 20 * D), updated_at: iso(now), last_synced_at: iso(now - 25 * 6e4), source_updated_at: iso(now - 10 * D), ...more };
      s.assignments.push(a);
      if (grade) s.grades.push({ id: id(), user_id: uid, course_id: c.id, assignment_id: a.id, state: 'graded', points_earned: null, points_possible: null, letter: null, weight: 1, extra_credit: false, source: 'classroom', classroom_earned: grade.points_earned ?? null, classroom_possible: grade.points_possible ?? null, graded_at: due?.at ?? iso(now - 5 * D), note: null, created_at: iso(now), updated_at: iso(now), ...grade });
      return a;
    };
    const bio = course('Biology', '#2f7d4f', { term: 'Semester 1', teacher: 'Ms. Okafor' });
    const tests = cat(bio, 'Tests', 50, ['test', 'exam']), quizzes = cat(bio, 'Quizzes', 30, ['quiz', 'check']), labs = cat(bio, 'Labs', 20, ['lab']);
    policy(bio, { method: 'weighted', missing_policy: 'zero' });
    work(bio, 'Unit 2 Test', { at: at(-30, 9) }, { kind: 'test', category_id: tests.id, importance: 'high', status: 'done', submission_state: 'RETURNED' }, { points_earned: 88, points_possible: 100, graded_at: at(-27, 15) });
    work(bio, 'Quiz: photosynthesis', { at: at(-21, 9) }, { kind: 'quiz', category_id: quizzes.id, status: 'done' }, { points_earned: 9, points_possible: 10, graded_at: at(-20, 15) });
    work(bio, 'Lab: enzyme rates', { at: at(-14) }, { kind: 'lab', category_id: labs.id, status: 'done' }, { points_earned: 18, points_possible: 20, graded_at: at(-10, 15) });
    work(bio, 'Unit 3 Test', { at: at(-6, 9) }, { kind: 'test', category_id: tests.id, importance: 'high', status: 'done' }, { points_earned: 78, points_possible: 100, graded_at: at(-3, 15) });
    work(bio, 'Chapter 9 reading notes', { at: at(1, 8, 0) }, { kind: 'reading', est_minutes: 30, category_id: quizzes.id }, { state: 'ungraded', points_possible: 5 });
    work(bio, 'Lab report: osmosis', { at: at(2) }, { kind: 'lab', category_id: labs.id, est_minutes: 60, planned_on: dateOnly(1) }, { state: 'ungraded', points_possible: 20 });
    work(bio, 'Quiz: cell transport', { at: at(3, 9, 0) }, { kind: 'quiz', category_id: quizzes.id, est_minutes: 40 }, { state: 'ungraded', points_possible: 10 });
    work(bio, 'Unit 4 Test', { at: at(6, 9) }, { kind: 'test', category_id: tests.id, importance: 'high', difficulty: 'challenging', est_minutes: 120 }, { state: 'ungraded', points_possible: 100 });
    const eng = course('English 10', '#2b4f9e', { teacher: 'Mr. Hale' });
    policy(eng, { method: 'unset' });
    work(eng, 'Read Act III', { date: dateOnly(0) }, { kind: 'reading', est_minutes: 30, difficulty: 'easy' });
    work(eng, 'Essay draft: symbolism in Macbeth', { at: at(4) }, { kind: 'essay', importance: 'high', difficulty: 'challenging', est_minutes: 150 }, { state: 'ungraded', points_possible: 50 });
    work(eng, 'Vocabulary set 6', { at: at(-2) }, { status: 'done', completed_at: iso(now - 2 * D) }, { points_earned: 19, points_possible: 20 });
    work(eng, 'Vocabulary set 7', { at: at(7) }, { est_minutes: 20 }, { state: 'ungraded', points_possible: 20 });
    work(eng, 'Journal: Act IV response', { at: at(9) }, { est_minutes: 25, kind: 'essay' });
    const his = course('US History', '#a8780a', { teacher: 'Dr. Reyes' });
    const hm = cat(his, 'Major', 60, ['test', 'essay', 'dbq']), hn = cat(his, 'Minor', 40, ['reading', 'quiz']);
    policy(his, { method: 'weighted', missing_policy: 'unknown' });
    work(his, 'DBQ: Reconstruction', { at: at(-9) }, { kind: 'essay', category_id: hm.id, status: 'done' }, { points_earned: 45, points_possible: 50 });
    work(his, 'Reading questions ch. 14', { at: at(-4) }, { kind: 'reading', category_id: hn.id, late: true, submission_state: 'CREATED', est_minutes: 30 }, { state: 'missing', points_possible: 10 });
    work(his, 'Reading questions ch. 15', { at: at(1) }, { kind: 'reading', category_id: hn.id, est_minutes: 35 }, { state: 'ungraded', points_possible: 10 });
    const dbq = { id: id(), user_id: uid, name: 'Gilded Age DBQ', course_id: his.id, created_at: iso(now - 3 * D), updated_at: iso(now) };
    s.folders.push(dbq);
    work(his, 'DBQ: source notes', { at: at(3) }, { kind: 'reading', category_id: hn.id, est_minutes: 30, folder_id: dbq.id }, { state: 'ungraded', points_possible: 5 });
    work(his, 'DBQ outline: Gilded Age', { at: at(5) }, { kind: 'essay', category_id: hm.id, est_minutes: 60, importance: 'high', folder_id: dbq.id }, { state: 'ungraded', points_possible: 20 });
    work(his, 'DBQ: thesis paragraph', { at: at(6) }, { kind: 'essay', category_id: hm.id, est_minutes: 30, folder_id: dbq.id }, { state: 'ungraded', points_possible: 10 });
    work(his, 'DBQ: final essay', { at: at(12) }, { kind: 'essay', category_id: hm.id, est_minutes: 120, importance: 'high', folder_id: dbq.id }, { state: 'ungraded', points_possible: 50 });
    work(his, 'Unit quiz', { at: at(-1, 13) }, { kind: 'quiz', category_id: hn.id, status: 'done', completed_at: iso(now - D) }, { points_earned: 17, points_possible: 20 });
    work(his, 'Unit 6 quiz', { at: at(8, 10, 0) }, { kind: 'quiz', category_id: hn.id, est_minutes: 40 }, { state: 'ungraded', points_possible: 20 });
    const alg = course('Algebra II', '#6b3fa0', { teacher: 'Ms. Brandt' });
    policy(alg, { method: 'points' });
    work(alg, 'Problem set 7', { at: at(-8) }, { status: 'done' }, { points_earned: 23, points_possible: 25 });
    work(alg, 'Problem set 8', { at: at(-1) }, { status: 'done', completed_at: iso(now - D) }, { points_earned: 21, points_possible: 25 });
    work(alg, 'Problem set 9', { at: at(3) }, { est_minutes: 45, planned_on: dateOnly(0) }, { state: 'ungraded', points_possible: 25 });
    work(alg, 'Problem set 10', { at: at(8) }, { est_minutes: 45 }, { state: 'ungraded', points_possible: 25 });
    work(alg, 'Chapter 5 test', { at: at(10, 10, 0) }, { kind: 'test', est_minutes: 90, importance: 'high' }, { state: 'ungraded', points_possible: 100 });
    const art = course('Studio Art', '#008f9e', { teacher: 'Mx. Lind' });
    policy(art, { method: 'points' });
    work(art, 'Sketchbook: 3 studies', { at: at(6) }, { kind: 'project', est_minutes: 75 }, { state: 'ungraded', points_possible: 30 });
    work(art, 'Still life critique', { at: at(-5) }, { status: 'done' }, { points_earned: 27, points_possible: 30 });
    const spa = course('Spanish II', '#b3253b', { source: 'manual', source_id: null, link: null, teacher: 'Sra. Molina', gradebook_url: 'https://docs.google.com/spreadsheets/' });
    const sum = cat(spa, 'Summative', null, ['examen', 'test', 'proyecto', 'presentación'], 0, 2), form = cat(spa, 'Formative', null, ['quiz', 'tarea', 'práctica'], 0, 1);
    policy(spa, { method: 'standards', category_average: 'mean', missing_policy: 'exclude' });
    const mine = { source: 'manual' as const, source_id: null, link: null, submission_state: null };
    work(spa, 'Unidad 3: examen', { at: at(-12, 9, 0) }, { ...mine, kind: 'test', category_id: sum.id, status: 'done' }, { points_earned: 46, points_possible: 50, source: 'student' });
    work(spa, 'Vocab quiz: la familia', { at: at(-7, 9, 0) }, { ...mine, kind: 'quiz', category_id: form.id, status: 'done' }, { points_earned: 9, points_possible: 10, source: 'student' });
    work(spa, 'Tarea: verbos irregulares', { at: at(-3) }, { ...mine, category_id: form.id, status: 'done' }, { points_earned: 10, points_possible: 10, source: 'student' });
    work(spa, 'Practice dialogue', { date: dateOnly(5) }, { ...mine, category_id: form.id, est_minutes: 20 }, { state: 'ungraded', points_possible: 10, source: 'student' });
    work(spa, 'Vocab quiz: la comida', { date: dateOnly(2) }, { ...mine, kind: 'quiz', category_id: form.id, est_minutes: 25 }, { state: 'ungraded', points_possible: 10, source: 'student' });
    s.assignments.push({ ...s.assignments[0], id: id(), course_id: null, source: 'manual', source_id: null, title: 'College visit form', due_at: null, due_date: null, kind: 'other', category_id: null, status: 'todo', completed_at: null, link: null, est_minutes: 15, max_points: null, importance: 'normal', counts_for_grade: false, planned_on: null });
    s.integrations = [
      { service: 'classroom', status: 'connected', scopes: [], google_email: 'alex@example.com', connected_at: iso(now - 40 * D), last_success_at: iso(now - 25 * 6e4), last_error_at: null, last_error: null, error_kind: null, updated_at: iso(now) },
      { service: 'calendar', status: 'connected', scopes: [], google_email: 'alex@example.com', connected_at: iso(now - 40 * D), last_success_at: iso(now - 30 * 6e4), last_error_at: null, last_error: null, error_kind: null, updated_at: iso(now) },
    ];
    s.calendars = [{ calendar_id: 'primary', summary: 'Alex', color: '#64748b', is_primary: true, is_app: false, included: true, kind: 'personal' }];
    s.events = [
      { calendar_id: 'primary', event_id: 'e1', title: 'Soccer practice', starts_at: at(1, 16, 0), ends_at: at(1, 18, 0), all_day: false, starts_on: null, ends_on: null, location: null, html_link: null },
      { calendar_id: 'primary', event_id: 'e0', title: 'Soccer practice', starts_at: at(0, 16, 0), ends_at: at(0, 17, 30), all_day: false, starts_on: null, ends_on: null, location: null, html_link: null },
      { calendar_id: 'primary', event_id: 'e2', title: 'Dentist', starts_at: at(3, 15, 30), ends_at: at(3, 16, 30), all_day: false, starts_on: null, ends_on: null, location: null, html_link: null },
      { calendar_id: 'primary', event_id: 'e3', title: 'Soccer practice', starts_at: at(3, 16, 45), ends_at: at(3, 18, 30), all_day: false, starts_on: null, ends_on: null, location: null, html_link: null },
    ];
    const essay = s.assignments.find(a => a.title.startsWith('Essay'))!;
    s.sessions = [{ id: id(), user_id: uid, assignment_id: essay.id, title: null, starts_at: at(2, 19, 0), ends_at: at(2, 20, 30), source: 'student', gcal_event_id: null, gcal_synced_at: null, created_at: iso(now), updated_at: iso(now) }];
    s.runs = [{ id: id(), service: 'classroom', trigger: 'scheduled', status: 'ok', started_at: iso(now - 26 * 6e4), finished_at: iso(now - 25 * 6e4), stats: { created: 1 }, error: null }];
    const t4 = s.assignments.find(a => a.title === 'Unit 3 Test')!;
    s.notifications = [
      { id: id(), kind: 'graded', title: 'Graded: Unit 3 Test', body: 'Biology: 78/100', url: `/grades/${bio.id}`, created_at: at(-3, 15), read_at: null },
      { id: id(), kind: 'due_changed', title: 'Deadline changed: Lab report: osmosis', body: 'Biology. Was due Wed, now due in 2 days.', url: '/assignments', created_at: at(-1, 10), read_at: null },
    ];
    s.changes = [{ id: 1, assignment_id: t4.id, course_id: bio.id, kind: 'graded', old: null, new: { earned: 78, possible: 100 }, source: 'sync', at: at(-3, 15) }];
    return s;
  }
}

/** The preview keeps your choices (terms, look, tips) on this device, so a reload doesn't start over. */
function mockPrefs(): Prefs {
  let p: Prefs = {};
  try { p = JSON.parse(localStorage.getItem('kestrel.mock.prefs') ?? '{}') ?? {}; } catch { /* fine */ }
  const q = new URLSearchParams(location.search);
  if (q.has('agreed')) p.agreed = { version: 1, at: new Date().toISOString() };
  if (q.has('notips')) p.tips = { ...(p.tips ?? {}), off: true };
  if (!p.gpaHistory) p.gpaHistory = [{ label: 'Freshman', gpa: 3.58 }, { label: 'Sophomore', gpa: 3.71 }];
  return p;
}
