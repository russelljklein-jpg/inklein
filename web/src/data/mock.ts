/**
 * In-memory backend for automated UI tests and local design work only (VITE_MOCK=1).
 * Never included in a deployed build. It mirrors the database rules that matter to the UI,
 * such as imported deadlines being read-only.
 */
import type { AuthUser, Backend } from './backend';
import { BackendError } from './backend';
import type { Assignment, Category, ClassDoc, Course, Grade, Note, Policy, Prefs, Snapshot, Table } from './types';
import { DEFAULT_SCALE } from '@core/grades';

let n = 0;
const id = () => `m${++n}-${Math.random().toString(36).slice(2, 8)}`;
const iso = (ms: number) => new Date(ms).toISOString();

export function mockBackend(opts: { now: number; empty?: boolean; signedIn?: boolean }): Backend {
  const NOW = opts.now, D = 864e5, U = 'user-1';
  let signedIn = opts.signedIn ?? true;
  const authCbs: ((u: AuthUser | null) => void)[] = [];
  const snap: Snapshot = seed(NOW, U, !!opts.empty);
  const tableOf: Record<Exclude<Table, 'feedback'>, keyof Snapshot> = {
    profiles: 'profile', courses: 'courses', grading_policies: 'policies', grading_categories: 'categories', grading_periods: 'periods',
    assignments: 'assignments', grades: 'grades', study_sessions: 'sessions', calendars: 'calendars', notifications: 'notifications', folders: 'folders', doc_reads: 'docReads', skill_scores: 'skillScores', notes: 'notes', user_photos: 'photos', class_meetings: 'meetings',
  };
  if (!snap.docReads) snap.docReads = [];
  if (!snap.skillScores) snap.skillScores = [];
  if (!snap.notes) snap.notes = [];
  if (!snap.photos) snap.photos = [];
  if (!snap.meetings) snap.meetings = [];
  let invited = new Set<string>();
  const reports: Record<string, unknown>[] = [];   // sent from the form; the app never loads these back
  const list = (t: Table) => t === 'feedback' ? reports : snap[tableOf[t]] as unknown as Record<string, unknown>[];
  const matches = (row: Record<string, unknown>, m: Record<string, string>) => Object.entries(m).every(([k, v]) => row[k] === v);
  const delay = () => new Promise(r => setTimeout(r, 30));

  return {
    kind: 'mock',
    async currentUser() { return signedIn ? { id: U, email: 'alex@example.com', name: 'Alex Rivera' } : null; },
    onAuthChange(cb) { authCbs.push(cb); },
    async signInWithGoogle() { signedIn = true; authCbs.forEach(cb => cb({ id: U, email: 'alex@example.com', name: 'Alex Rivera' })); },
    async signOut() {
      signedIn = false;
      if (import.meta.env.BASE_URL.endsWith('/demo/')) { location.replace(import.meta.env.BASE_URL.replace(/demo\/$/, '')); return; }
      authCbs.forEach(cb => cb(null));
    },
    async load() { await delay(); return structuredClone(snap); },
    async insert<T>(table: Table, row: Partial<T>) {
      await delay();
      const r = { id: id(), user_id: U, created_at: iso(Date.now()), updated_at: iso(Date.now()),
        ...(table === 'assignments' ? { materials: [], my_files: [], hidden: false, source_removed: false, description: null, link: null, planned_on: null, folder_id: null } : {}), ...row } as Record<string, unknown>;
      if (table === 'assignments' && r.source === 'classroom') throw new BackendError('Only sync can add imported rows', '42501');
      if (table === 'grades') { r.source = 'student'; r.history = undefined; snap.history.push({ id: Date.now(), course_id: r.course_id as string, assignment_id: r.assignment_id as string, change: 'created', old: null, new: { ...r }, actor: 'student', at: iso(Date.now()) }); }
      list(table).push(r);
      return structuredClone(r) as T;
    },
    async insertMany<T>(table: Table, rows: Partial<T>[]) {
      await delay();
      const out = rows.map(row => {
        const r = { id: id(), user_id: U, created_at: iso(Date.now()), updated_at: iso(Date.now()), ...row } as Record<string, unknown>;
        list(table).push(r);
        return r;
      });
      return structuredClone(out) as T[];
    },
    async update<T>(table: Table, match: Record<string, string>, patch: Partial<T>) {
      await delay();
      if (table === 'profiles') { Object.assign(snap.profile, patch); try { localStorage.setItem('inklein.mock.prefs', JSON.stringify(snap.profile.prefs)); } catch { /* fine */ } return structuredClone(snap.profile) as T; }
      const row = list(table).find(r => matches(r, match));
      if (!row) throw new BackendError('Not found');
      const p = patch as Record<string, unknown>;
      if (table === 'assignments' && row.source === 'classroom' && ['due_at', 'due_date', 'title'].some(k => k in p && p[k] !== row[k]))
        throw new BackendError('The official deadline and title of an imported assignment come from Google Classroom', '42501');
      if (table === 'grades') { const old = { ...row }; Object.assign(row, p, { source: old.source === 'student' && p.source ? p.source : 'student' }); snap.history.push({ id: Date.now(), course_id: row.course_id as string, assignment_id: row.assignment_id as string, change: 'updated', old, new: { ...row }, actor: 'student', at: iso(Date.now()) }); }
      else Object.assign(row, p, { updated_at: iso(Date.now()) });
      return structuredClone(row) as T;
    },
    async updateMany<T>(table: Table, ids: string[], patch: Partial<T>) {
      await delay();
      const out = list(table).filter(r => ids.includes(r.id as string));
      for (const r of out) Object.assign(r, patch, { updated_at: iso(Date.now()) });
      return structuredClone(out) as T[];
    },
    async getOne<T>(table: Table, id: string) {
      await delay();
      const r = list(table).find(x => x.id === id);
      return r ? structuredClone(r) as T : null;
    },
    async remove(table: Table, match: Record<string, string>) {
      await delay();
      const l = list(table), i = l.findIndex(r => matches(r, match));
      if (i >= 0) l.splice(i, 1);
      if (table === 'assignments') snap.grades = snap.grades.filter(g => g.assignment_id !== match.id);
    },
    async removeMany(table: Table, ids: string[]) {
      await delay();
      const l = list(table), keep = l.filter(r => !ids.includes(r.id as string));
      l.length = 0; l.push(...keep);
    },
    async removeWhere(table: Table, match: Record<string, string>, extra?: { gte?: [string, string] }) {
      await delay();
      const l = list(table);
      const keep = l.filter(r => !(matches(r, match) && (!extra?.gte || (r[extra.gte[0]] as string) >= extra.gte[1])));
      l.length = 0; l.push(...keep);
    },
    async fn<T>(name: string, path: string, body?: unknown, _method?: 'GET' | 'POST', send?: { onSent?: () => void }): Promise<T> {
      await delay();
      if (send?.onSent) setTimeout(send.onSent, 250);
      const b = (body ?? {}) as Record<string, string>;
      if (name === 'google' && path === '/connect') {
        for (const svc of b.service === 'all' ? ['classroom', 'calendar', 'drive'] : [b.service]) {
          const i = snap.integrations.find(x => x.service === svc);
          const row = { service: svc as 'classroom', status: 'connected' as const, scopes: [], google_email: 'alex@example.com', connected_at: iso(Date.now()), last_success_at: iso(Date.now()), last_error_at: null, last_error: null, error_kind: null, updated_at: iso(Date.now()) };
          if (i) Object.assign(i, row); else snap.integrations.push(row);
        }
        if (opts.empty && (b.service === 'classroom' || b.service === 'all')) stagedImport();
        const back = b.returnTo ?? '/settings/connections';
        return { url: `#${back}${back.includes('?') ? '&' : '?'}connected=${b.service}` } as T;
      }
      if (name === 'google' && path === '/disconnect') { const i = snap.integrations.find(x => x.service === b.service); if (i) i.status = 'disconnected'; return { ok: true } as T; }
      if (name === 'sync') { for (const i of snap.integrations) if (i.status === 'connected') i.last_success_at = iso(Date.now());
        // Every linked Google Sheet gradebook is read on every sync.
        for (const c of snap.courses) if (c.gradebook_url && /docs\.google\.com/.test(c.gradebook_url)) c.gradebook_checked_at = iso(Date.now()); snap.runs.unshift({ id: id(), service: 'classroom', trigger: 'manual', status: 'ok', started_at: iso(Date.now()), finished_at: iso(Date.now()), stats: { created: 0 }, error: null }); return { classroom: { status: 'ok' } } as T; }
      if (name === 'calendar' && path === '/push') return { created: snap.sessions.length, updated: 0, deleted: 0 } as T;
      if (name === 'calendar' && path === '/invites') {
        const now = new Set(snap.sessions.filter(s => s.guests?.length).map(s => s.recurrence_id ?? s.id)), before = invited;
        invited = now;
        return { sent: [...now].filter(k => !before.has(k)).length, updated: 0, cancelled: [...before].filter(k => !now.has(k)).length, failed: 0 } as T;
      }
      if (name === 'calendar' && path === '/refresh') return { calendars: snap.calendars.length, events: snap.events.length } as T;
      if (name === 'account' && path === '/recap-email') return { ok: true } as T;
      if (name === 'account' && path === '/alerts') return { key: '', email: new URLSearchParams(location.search).has('email') } as T;
      if (name === 'account' && path === '/export') return structuredClone(snap) as T;
      if (name === 'account' && path === '/delete') { signedIn = false; return { ok: true } as T; }
      if (name === 'docs') return mockDocs(snap, path, b) as T;
      if (name === 'admin') return mockAdmin(snap, path, body as Record<string, unknown>, reports) as T;
      throw new BackendError('Unknown function');
    },
    track() {}, reportError() {},
  };

  /** The demo's first import arrives in stages, the way a real one does, so onboarding can show it filling in. */
  function stagedImport() {
    const full = seed(NOW, U, false);
    const runId = id();
    snap.runs = [{ id: runId, service: 'classroom', trigger: 'connect', status: 'running', started_at: iso(Date.now()), finished_at: null, stats: {}, error: null }];
    const fromDocs = new Set(full.policies.filter(p => p.source === 'extracted').map(p => p.course_id));
    const later = (ms: number, f: () => void) => setTimeout(f, ms);
    later(900, () => { snap.courses = full.courses.slice(0, Math.ceil(full.courses.length / 2)); });
    later(1500, () => { snap.courses = full.courses; });
    later(2300, () => { snap.assignments = full.assignments.filter(a => a.source !== 'syllabus'); snap.categories = full.categories; snap.periods = full.periods; });
    later(3200, () => { snap.grades = full.grades; snap.history = full.history; snap.policies = full.policies.filter(p => !fromDocs.has(p.course_id)); });
    later(3900, () => {
      snap.runs[0] = { ...snap.runs[0], status: 'ok', finished_at: iso(Date.now()), stats: { created: full.assignments.length } };
      snap.docs = (full.docs ?? []).map(d => ({ ...d, status: 'reading' as const, read_at: null }));
    });
    later(4800, () => { snap.calendars = full.calendars; snap.events = full.events; snap.meetings = full.meetings; snap.sessions = full.sessions; });
    later(6800, () => { snap.policies = full.policies; snap.assignments = full.assignments; snap.docs = full.docs; Object.assign(snap, { folders: full.folders, notes: full.notes, notifications: full.notifications, changes: full.changes, skillScores: full.skillScores, photos: full.photos }); });
  }

  function seed(now: number, uid: string, empty: boolean): Snapshot {
    const day0 = new Date(now); day0.setHours(0, 0, 0, 0);
    const at = (days: number, h = 23, m = h === 23 ? 59 : 0) => { const d = new Date(+day0 + days * D); d.setHours(h, m, 0, 0); return iso(+d); };
    const dateOnly = (days: number) => { const d = new Date(+day0 + days * D); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const profile = { id: uid, email: 'alex@example.com', display_name: 'Alex Rivera', avatar_url: null, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, grad_year: empty ? null : 2028, school_name: null, role: (new URLSearchParams(location.search).has('admin') ? 'admin' : 'student') as 'student' | 'admin', status: 'active' as const, prefs: mockPrefs(), onboarding: empty ? {} : { done: true }, tutorial_done_at: empty ? null : iso(now), created_at: iso(now - 40 * D), last_active_at: iso(now) };
    const s: Snapshot = { profile, courses: [], policies: [], categories: [], periods: [], assignments: [], grades: [], history: [], sessions: [], calendars: [], events: [], integrations: [], runs: [], changes: [], notifications: [], folders: [], settings: { features: { insights: true, syllabus_ai: true, calendar_push: true }, sync: { interval_minutes: 60, paused: false }, maintenance: { on: false, message: '' } } };
    if (empty) return s;
    const course = (name: string, color: string, extra: Partial<Course> = {}): Course => {
      const c: Course = { id: id(), user_id: uid, source: 'classroom', source_id: id(), name, nickname: null, section: null, teacher: null, link: 'https://classroom.google.com/', gradebook_url: null, color, term: null, hidden: false, archived: false, created_at: iso(now - 9 * D), updated_at: iso(now), last_seen_at: iso(now), ...extra };
      s.courses.push(c); return c;
    };
    const policy = (c: Course, p: Partial<Policy>) => s.policies.push({ course_id: c.id, user_id: uid, method: 'unset', category_average: 'points', missing_policy: 'unknown', scale: DEFAULT_SCALE, round_to: null, manual_percent: null, manual_letter: null, source: 'manual', confidence: null, document_url: null, notes: null, updated_at: iso(now), ...p });
    const cat = (c: Course, name: string, weight: number | null, terms: string[], drop = 0, multiplier = 1): Category => { const x: Category = { id: id(), user_id: uid, course_id: c.id, name, weight, multiplier, drop_lowest: drop, is_extra_credit: false, match_terms: terms, sort: s.categories.length }; s.categories.push(x); return x; };
    const work = (c: Course, title: string, due: { at?: string; date?: string } | null, more: Partial<Assignment> = {}, grade?: Partial<Grade>) => {
      const a: Assignment = { id: id(), user_id: uid, course_id: c.id, source: 'classroom', source_id: id(), title, description: null, link: 'https://classroom.google.com/', materials: [], work_type: 'ASSIGNMENT', kind: 'assignment', due_at: due?.at ?? null, due_date: due?.date ?? null, max_points: grade?.points_possible ?? null, category_id: null, category_source: 'auto', difficulty: 'moderate', difficulty_source: 'estimated', importance: 'normal', importance_source: 'estimated', est_minutes: 40, est_source: 'estimated', actual_minutes: null, planned_on: null, plan_order: null, folder_id: null, status: 'todo', completed_at: null, submission_state: 'CREATED', late: null, counts_for_grade: true, hidden: false, source_removed: false, created_at: iso(now - 20 * D), updated_at: iso(now), last_synced_at: iso(now - 25 * 6e4), source_updated_at: iso(now - 10 * D), ...more };
      s.assignments.push(a);
      if (grade) s.grades.push({ id: id(), user_id: uid, course_id: c.id, assignment_id: a.id, state: 'graded', points_earned: null, points_possible: null, letter: null, weight: 1, extra_credit: false, source: 'classroom', classroom_earned: grade.points_earned ?? null, classroom_possible: grade.points_possible ?? null, graded_at: due?.at ?? iso(now - 5 * D), note: null, created_at: grade.graded_at ?? due?.at ?? iso(now), updated_at: iso(now), ...grade });
      return a;
    };
    const bio = course('Biology', '#2f7d4f', { term: 'Semester 1', teacher: 'Ms. Okafor' });
    const tests = cat(bio, 'Tests', 50, ['test', 'exam']), quizzes = cat(bio, 'Quizzes', 30, ['quiz', 'check']), labs = cat(bio, 'Labs', 20, ['lab']);
    policy(bio, { method: 'weighted', missing_policy: 'exclude', source: 'classroom', confidence: 1 });
    work(bio, 'Unit 2 Test', { at: at(-30, 9) }, { kind: 'test', category_id: tests.id, importance: 'high', status: 'done', submission_state: 'RETURNED' }, { points_earned: 88, points_possible: 100, graded_at: at(-27, 15) });
    work(bio, 'Quiz: photosynthesis', { at: at(-21, 9) }, { kind: 'quiz', category_id: quizzes.id, status: 'done' }, { points_earned: 9, points_possible: 10, graded_at: at(-20, 15) });
    work(bio, 'Lab: enzyme rates', { at: at(-14) }, { kind: 'lab', category_id: labs.id, status: 'done' }, { points_earned: 18, points_possible: 20, graded_at: at(-10, 15) });
    work(bio, 'Unit 3 Test', { at: at(-6, 9) }, { kind: 'test', category_id: tests.id, importance: 'high', status: 'done' }, { points_earned: 78, points_possible: 100, graded_at: at(-3, 15) });
    work(bio, 'Chapter 9 reading notes', { at: at(1, 8, 0) }, { kind: 'reading', est_minutes: 30, category_id: quizzes.id }, { state: 'ungraded', points_possible: 5 });
    work(bio, 'Lab report: osmosis', { at: at(2) }, { kind: 'lab', category_id: labs.id, est_minutes: 60, planned_on: dateOnly(1),
      description: 'Write up the potato-core osmosis lab using the template below.\n\nInclude: a hypothesis, your data table (mass change for each sucrose concentration), a graph, and a conclusion that explains the water potential at the point of no change.\n\nRubric: https://example.com/osmosis-rubric',
      materials: [{ type: 'drive', title: 'Lab report template', url: 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit' }, { type: 'video', title: 'Osmosis in potato cells (4 min)', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }, { type: 'link', title: 'Water potential practice problems', url: 'https://example.com/practice' }] },
      { state: 'ungraded', points_possible: 20 });
    work(bio, 'Quiz: cell transport', { at: at(3, 9, 0) }, { kind: 'quiz', category_id: quizzes.id, est_minutes: 40 }, { state: 'ungraded', points_possible: 10 });
    work(bio, 'Unit 4 Test', { at: at(6, 9) }, { kind: 'test', category_id: tests.id, importance: 'high', difficulty: 'challenging', est_minutes: 120 }, { state: 'ungraded', points_possible: 100 });
    const eng = course('English 10', '#2b4f9e', { teacher: 'Mr. Hale', gradebook_url: 'https://portals.veracross.com/school/student/grades', gradebook_source: 'found', gradebook_title: 'Check your grades on Veracross' });
    policy(eng, { method: 'unset' });
    work(eng, 'Read Act III', { date: dateOnly(0) }, { kind: 'reading', est_minutes: 30, difficulty: 'easy' });
    work(eng, 'Essay draft: symbolism in Macbeth', { at: at(4) }, { kind: 'essay', importance: 'high', difficulty: 'challenging', est_minutes: 150 }, { state: 'ungraded', points_possible: 50 });
    work(eng, 'Vocabulary set 6', { at: at(-2) }, { status: 'done', completed_at: iso(now - 2 * D) }, { points_earned: 19, points_possible: 20 });
    work(eng, 'Vocabulary set 7', { at: at(7) }, { est_minutes: 20 }, { state: 'ungraded', points_possible: 20 });
    work(eng, 'Journal: Act IV response', { at: at(9) }, { est_minutes: 25, kind: 'essay' });
    const his = course('US History', '#a8780a', { teacher: 'Dr. Reyes' });
    const hm = cat(his, 'Major', 60, ['test', 'essay', 'dbq']), hn = cat(his, 'Minor', 40, ['reading', 'quiz']);
    const hisExp = id();
    policy(his, { method: 'weighted', missing_policy: 'unknown', source: 'document', doc_id: hisExp, confidence: 0.92, document_url: 'https://docs.google.com/document/d/example' });
    s.docs = [
      mockDoc({ id: hisExp, course_id: his.id, title: 'Course Expectations 2026-27', url: 'https://docs.google.com/document/d/example', role: 'both', used_for: ['grading', 'work'], work_count: 3, work_added: 3, read_at: iso(now - 3 * D), checked_at: iso(now - 12 * 60_000),
        grading: { method: 'weighted', categories: [{ name: 'Major', weight: 60, multiplier: null, dropLowest: 0, extraCredit: false, terms: ['test', 'essay', 'dbq'] }, { name: 'Minor', weight: 40, multiplier: null, dropLowest: 0, extraCredit: false, terms: ['reading', 'quiz'] }], scale: null, missing: 'unknown',
          periods: ['1', '2'].map(n => ({ key: 's' + n, name: 'Semester ' + n, weight: 50, children: [...(n === '1' ? [1, 2] : [3, 4]).map(q => ({ key: 'q' + q, name: 'Quarter ' + q, weight: 40, ref: 'Q' + q })), { key: `s${n}x`, name: 'Semester exam', weight: 20, exam: true }] })),
          notes: [], confidence: 0.92, evidence: ['Major assessments 60%'] } }),
      mockDoc({ course_id: his.id, title: 'Unit 6 Syllabus: The Gilded Age', url: 'https://docs.google.com/document/d/unit6', role: 'work', used_for: ['work'], work_count: 9, work_added: 7, read_at: iso(now - D), checked_at: iso(now - 12 * 60_000) }),
      mockDoc({ course_id: his.id, title: 'Primary source packet', url: 'https://docs.google.com/document/d/packet', role: 'none', read_at: iso(now - D), checked_at: iso(now - 5 * 36e5) }),
      mockDoc({ course_id: eng.id, title: 'English 10 course expectations', url: 'https://docs.google.com/document/d/eng', status: 'reading' })];
    work(his, 'DBQ: Reconstruction', { at: at(-9) }, { kind: 'essay', category_id: hm.id, status: 'done' }, { points_earned: 45, points_possible: 50 });
    work(his, 'Reading questions ch. 14', { at: at(-4) }, { kind: 'reading', category_id: hn.id, late: true, submission_state: 'CREATED', est_minutes: 30 }, { state: 'missing', points_possible: 10 });
    work(his, 'Reading questions ch. 15', { at: at(1) }, { kind: 'reading', category_id: hn.id, est_minutes: 35 }, { state: 'ungraded', points_possible: 10 });
    const dbq = { id: id(), user_id: uid, name: 'Gilded Age DBQ', course_id: his.id, created_at: iso(now - 3 * D), updated_at: iso(now) };
    s.folders.push(dbq);
    const note = (title: string, body: string, more: Partial<Note> = {}) => { s.notes!.push({ id: id(), user_id: uid, title, body, color: null, folder_id: null, course_id: null, pinned: false, collapsed: false, width: null, position: null, created_at: iso(now - 2 * D), updated_at: iso(now - 2 * D), ...more }); };
    s.notes = [];
    note('Thesis ideas', 'Railroads as the engine of consolidation\nLabor unrest vs. "self-made" myth\nAsk Dr. Reyes if political cartoons count as a source', { folder_id: dbq.id, course_id: his.id, color: 'yellow', updated_at: iso(now - 3 * 36e5) });
    note('Sources to find', 'Carnegie, "Wealth" (1889)\nHow the Other Half Lives photos\nPullman strike coverage', { folder_id: dbq.id, course_id: his.id });
    note('Bio test topics', 'Cell transport: diffusion, osmosis, active transport\nMembrane structure\nTonicity problems from the lab', { color: 'green', pinned: true });
    note('Spanish: la comida', 'el almuerzo, la cena, el desayuno\nme gusta / me gustan\npedir: pido, pides, pide');
    note('Club meeting', 'Robotics: bring the laptop Thursday', { color: 'blue', updated_at: iso(now - 26 * 36e5) });
    work(his, 'DBQ: source notes', { at: at(3) }, { kind: 'reading', category_id: hn.id, est_minutes: 30, folder_id: dbq.id }, { state: 'ungraded', points_possible: 5 });
    work(his, 'DBQ outline: Gilded Age', { at: at(5) }, { kind: 'essay', category_id: hm.id, est_minutes: 60, importance: 'high', folder_id: dbq.id }, { state: 'ungraded', points_possible: 20 });
    work(his, 'DBQ: thesis paragraph', { at: at(6) }, { kind: 'essay', category_id: hm.id, est_minutes: 30, folder_id: dbq.id }, { state: 'ungraded', points_possible: 10 });
    work(his, 'DBQ: final essay', { at: at(12) }, { kind: 'essay', category_id: hm.id, est_minutes: 120, importance: 'high', folder_id: dbq.id }, { state: 'ungraded', points_possible: 50 });
    // Work read from the class's Course Expectations: one with the document's time, one at the start of class, one with no time known.
    const syl = { source: 'syllabus' as const, link: 'https://docs.google.com/document/d/example', description: 'From "Course Expectations 2026-27".', reviewed_at: null, doc_id: hisExp, unit: 'Unit 6: The Gilded Age' };
    work(his, 'Walking tour reflection', { at: at(4, 23, 59) }, { ...syl, source_id: 'doc:walking', due_time_source: 'doc', kind: 'essay', est_minutes: 45 });
    work(his, 'Film memo', { at: at(8, 10, 15) }, { ...syl, source_id: 'doc:film', due_time_source: 'class', est_minutes: 40 });
    work(his, 'Source Paper #4', { date: dateOnly(11) }, { ...syl, source_id: 'doc:sp4', due_time_source: 'unknown', kind: 'essay', importance: 'high', est_minutes: 120 });
    s.meetings = [0, 2, 4].map(w => ({ id: id(), user_id: uid, course_id: bio.id, weekday: w, start_min: 8 * 60, end_min: 8 * 60 + 50, source: 'calendar' as const, created_at: iso(now) }));
    work(his, 'Unit quiz', { at: at(-1, 13) }, { kind: 'quiz', category_id: hn.id, status: 'done', completed_at: iso(now - D) }, { points_earned: 17, points_possible: 20 });
    work(his, 'Unit 6 quiz', { at: at(8, 10, 0) }, { kind: 'quiz', category_id: hn.id, est_minutes: 40 }, { state: 'ungraded', points_possible: 20 });
    const alg = course('Algebra II', '#6b3fa0', { teacher: 'Ms. Brandt' });
    policy(alg, { method: 'unset' });
    // A Word file in Classroom: Docs can't open it, so a copy is needed to read it.
    s.docs!.push(mockDoc({ course_id: alg.id, kind: 'word', title: 'Algebra II, Spring 2026.docx', url: 'https://drive.google.com/file/d/example-docx/view', status: 'needs_copy', checked_at: iso(now - D) }));
    work(alg, 'Problem set 7', { at: at(-8) }, { status: 'done' }, { points_earned: 23, points_possible: 25 });
    work(alg, 'Problem set 8', { at: at(-1) }, { status: 'done', completed_at: iso(now - D) }, { points_earned: 21, points_possible: 25 });
    work(alg, 'Problem set 9', { at: at(3) }, { est_minutes: 45, planned_on: dateOnly(0) }, { state: 'ungraded', points_possible: 25 });
    work(alg, 'Problem set 10', { at: at(8) }, { est_minutes: 45 }, { state: 'ungraded', points_possible: 25 });
    work(alg, 'Chapter 5 test', { at: at(10, 10, 0) }, { kind: 'test', est_minutes: 90, importance: 'high' }, { state: 'ungraded', points_possible: 100 });
    const art = course('Studio Art', '#008f9e', { teacher: 'Mx. Lind' });
    policy(art, { method: 'points' });
    work(art, 'Sketchbook: 3 studies', { at: at(6) }, { kind: 'project', est_minutes: 75 }, { state: 'ungraded', points_possible: 30 });
    work(art, 'Still life critique', { at: at(-5) }, { status: 'done' }, { points_earned: 27, points_possible: 30 });
    const spa = course('Spanish II', '#b3253b', { source: 'manual', source_id: null, link: null, teacher: 'Sra. Molina', gradebook_url: 'https://docs.google.com/spreadsheets/d/1Kx7SpanishIIGradesExample000000000/edit#gid=0' });
    const sum = cat(spa, 'Summative', null, ['examen', 'test', 'proyecto', 'presentación'], 0, 2), form = cat(spa, 'Formative', null, ['quiz', 'tarea', 'práctica'], 0, 1);
    policy(spa, { method: 'standards', category_average: 'mean', missing_policy: 'exclude' });
    const mine = { source: 'manual' as const, source_id: null, link: null, submission_state: null };
    work(spa, 'Unidad 3: examen', { at: at(-12, 9, 0) }, { ...mine, kind: 'test', category_id: sum.id, status: 'done' }, { points_earned: 46, points_possible: 50, source: 'student' });
    work(spa, 'Vocab quiz: la familia', { at: at(-7, 9, 0) }, { ...mine, kind: 'quiz', category_id: form.id, status: 'done' }, { points_earned: 9, points_possible: 10, source: 'student' });
    work(spa, 'Tarea: verbos irregulares', { at: at(-3) }, { ...mine, category_id: form.id, status: 'done' }, { points_earned: 10, points_possible: 10, source: 'student' });
    work(spa, 'Practice dialogue', { date: dateOnly(5) }, { ...mine, category_id: form.id, est_minutes: 20 }, { state: 'ungraded', points_possible: 10, source: 'student' });
    work(spa, 'Vocab quiz: la comida', { date: dateOnly(2) }, { ...mine, kind: 'quiz', category_id: form.id, est_minutes: 25 }, { state: 'ungraded', points_possible: 10, source: 'student' });
    const chem = course('Chemistry', '#c2571a', { teacher: 'Mr. Adeyemi' });
    policy(chem, { method: 'skills', skill_system: 'bio' });
    const sc: NonNullable<Snapshot['skillScores']> = [];
    const scored = (title: string, days: number, levels: Record<string, string>, more: Partial<Assignment> = {}) => {
      const w = work(chem, title, { at: at(days) }, { kind: 'lab', status: 'done', counts_for_grade: false, ...more });
      for (const [standard, level] of Object.entries(levels)) sc.push({ id: id(), user_id: uid, course_id: chem.id, assignment_id: w.id, title, standard, level, scored_on: dateOnly(days), created_at: at(days, 15) });
    };
    scored('Lab: density of metals', -26, { Collaboration: '4', Investigation: '3', 'Data Analysis': '3' });
    scored('Problem set: moles', -19, { 'Problem Solving': '3' }, { kind: 'assignment' });
    scored('Lab: reaction rates', -12, { Collaboration: '4', Investigation: '4', 'Data Analysis': '2' });
    scored('Quiz: stoichiometry', -5, { 'Problem Solving': '4', 'Data Analysis': '3' }, { kind: 'quiz' });
    work(chem, 'Lab: titration', { at: at(4) }, { kind: 'lab', est_minutes: 50, counts_for_grade: false });
    // Scored out of 4 in Classroom: read as standards levels (the graph is Data Analysis; nothing says which standard the other is).
    work(chem, 'Graphing gas laws', { at: at(-8) }, { kind: 'assignment', status: 'done', max_points: 4 }, { state: 'graded', points_earned: 3, points_possible: 4, source: 'classroom' });
    work(chem, 'Ionic bonding', { at: at(-3) }, { kind: 'assignment', status: 'done', max_points: 4 }, { state: 'graded', points_earned: 4, points_possible: 4, source: 'classroom' });
    // Tagged with the department's standard numbers: one grade counts for each standard it names; work not graded yet waits under its standards.
    work(chem, 'Molar mass lab [3.4, 4.3]', { at: at(-1) }, { kind: 'lab', status: 'done', max_points: 4 }, { state: 'graded', points_earned: 4, points_possible: 4, source: 'classroom' });
    work(chem, 'Model and explanation [2.1]', { at: at(6) }, { kind: 'assignment', max_points: 4, est_minutes: 35 });
    s.skillScores = sc;
    s.assignments.push({ ...s.assignments[0], id: id(), course_id: null, source: 'manual', source_id: null, title: 'College visit form', due_at: null, due_date: null, kind: 'other', category_id: null, status: 'todo', completed_at: null, link: null, est_minutes: 15, max_points: null, importance: 'normal', counts_for_grade: false, planned_on: null });
    s.integrations = [
      { service: 'classroom', status: 'connected', scopes: [], google_email: 'alex@example.com', connected_at: iso(now - 9 * D), last_success_at: iso(now - 25 * 6e4), last_error_at: null, last_error: null, error_kind: null, updated_at: iso(now) },
      { service: 'calendar', status: 'connected', scopes: [], google_email: 'alex@example.com', connected_at: iso(now - 40 * D), last_success_at: iso(now - 30 * 6e4), last_error_at: null, last_error: null, error_kind: null, updated_at: iso(now) },
    ];
    s.calendars = [{ calendar_id: 'primary', summary: 'Alex', color: '#64748b', is_primary: true, is_app: false, included: true, kind: 'personal' }];
    s.events = [
      { calendar_id: 'primary', event_id: 'e1', title: 'Soccer practice', starts_at: at(1, 16, 0), ends_at: at(1, 18, 0), all_day: false, starts_on: null, ends_on: null, location: null, html_link: null },
      { calendar_id: 'primary', event_id: 'e0', title: 'Soccer practice', starts_at: at(0, 16, 0), ends_at: at(0, 17, 30), all_day: false, starts_on: null, ends_on: null, location: null, html_link: null },
      { calendar_id: 'primary', event_id: 'e2', title: 'Dentist', starts_at: at(3, 15, 30), ends_at: at(3, 16, 30), all_day: false, starts_on: null, ends_on: null, location: null, html_link: null },
      { calendar_id: 'primary', event_id: 'e3', title: 'Soccer practice', starts_at: at(3, 16, 45), ends_at: at(3, 18, 30), all_day: false, starts_on: null, ends_on: null, location: null, html_link: null },
    ];
    // The school's 7-day schedule, labeled on weekdays the way school calendars do it. ?nodays leaves it out.
    if (!new URLSearchParams(location.search).has('nodays'))
      for (let i = -14, n = 1; i < 180; i++) {
        const wd = new Date(+day0 + i * D).getDay();
        if (wd === 0 || wd === 6) continue;
        s.events.push({ calendar_id: 'primary', event_id: 'day' + i, title: `Day ${n}`, starts_at: null, ends_at: null, all_day: true, starts_on: dateOnly(i), ends_on: dateOnly(i + 1), location: null, html_link: null });
        n = (n % 7) + 1;
      }
    const essay = s.assignments.find(a => a.title.startsWith('Essay'))!;
    s.sessions = [{ id: id(), user_id: uid, assignment_id: essay.id, title: null, starts_at: at(2, 19, 0), ends_at: at(2, 20, 30), source: 'student', gcal_event_id: null, gcal_synced_at: null, created_at: iso(now), updated_at: iso(now), recurrence_id: null, recurrence_rule: null }];
    s.runs = [{ id: id(), service: 'classroom', trigger: 'scheduled', status: 'ok', started_at: iso(now - 26 * 6e4), finished_at: iso(now - 25 * 6e4), stats: { created: 1 }, error: null }];
    const t4 = s.assignments.find(a => a.title === 'Unit 3 Test')!;
    s.notifications = [
      { id: id(), kind: 'graded', title: 'Graded: Unit 3 Test', body: 'Biology: 78/100', url: `/grades/${bio.id}`, created_at: at(-3, 15), read_at: null },
      { id: id(), kind: 'due_changed', title: 'Deadline changed: Lab report: osmosis', body: 'Biology. Was due Wed, now due in 2 days.', url: '/assignments', created_at: at(-1, 10), read_at: null },
    ];
    s.changes = [{ id: 1, assignment_id: t4.id, course_id: bio.id, kind: 'graded', old: null, new: { earned: 78, possible: 100 }, source: 'sync', at: at(-3, 15) }];
    // ?semester in the address: a semester of Biology and History grades, to see the charts with real amounts of work
    if (new URLSearchParams(location.search).has('semester')) {
      ([['Lab: microscopes', -96, 17, 20, labs], ['Quiz: cell parts', -88, 8, 10, quizzes], ['Unit 1 Test', -79, 84, 100, tests], ['Lab: diffusion', -68, 19, 20, labs], ['Quiz: enzymes', -60, 7, 10, quizzes], ['Quiz: membranes', -49, 10, 10, quizzes], ['Lab: osmosis', -41, 20, 20, labs]] as const)
        .forEach(([title, d, earned, of, k]) => work(bio, title, { at: at(d, 9) }, { category_id: k.id, status: 'done' }, { points_earned: earned, points_possible: of, graded_at: at(d + 2, 15) }));
      // Lots of small homework with a few essays among it.
      for (let i = 0; i < 34; i++) work(his, `Reading questions ch. ${i + 1}`, { at: at(-96 + Math.floor(i * 2.6), 9) }, { kind: 'reading', category_id: hn.id, status: 'done' }, { points_earned: i % 11 === 7 ? 7 : 10, points_possible: 10, graded_at: at(-95 + Math.floor(i * 2.6), 15) });
      ([['Essay: causes of the Revolution', -70, 41], ['DBQ: the Constitution', -46, 44], ['Essay: Jacksonian democracy', -24, 39]] as const)
        .forEach(([title, d, earned]) => work(his, title, { at: at(d, 9) }, { kind: 'essay', category_id: hm.id, status: 'done' }, { points_earned: earned, points_possible: 50, graded_at: at(d + 2, 15) }));
    }
    // ?behind in the address: a pile of missing work, for tests and screenshots
    if (new URLSearchParams(location.search).has('behind'))
      ['Map quiz corrections', 'Vocab list 6', 'Reading log', 'Cell diagram', 'Verb chart', 'Primary source notes', 'Exit ticket', 'Practice set 4']
        .forEach((title, i) => work([his, spa, bio][i % 3], title, { at: at(-2 - i) }, { late: true, est_minutes: 20 }));
    // ?quiet in the address: a school break, with one thing left today and nothing for a week, to see how empty pages look
    if (new URLSearchParams(location.search).has('quiet')) {
      const open = s.assignments.filter(a => a.status !== 'done');
      open.forEach((a, i) => { a.planned_on = null; if (i) { a.due_at = at(9 + (i % 8), 23, 59); a.due_date = null; } });
    }
    return s;
  }
}

/** The preview keeps your choices (terms, look, tips) on this device, so a reload doesn't start over. */
function mockPrefs(): Prefs {
  let p: Prefs = {};
  try { p = JSON.parse(localStorage.getItem('inklein.mock.prefs') ?? '{}') ?? {}; } catch { /* fine */ }
  const q = new URLSearchParams(location.search);
  if (q.has('agreed')) p.agreed = { version: 1, at: new Date().toISOString() };
  if (q.has('notips')) p.tips = { ...(p.tips ?? {}), off: true };
  if (!p.gpaHistory) p.gpaHistory = [{ label: 'Freshman', gpa: 3.58 }, { label: 'Sophomore', gpa: 3.71 }];
  return p;
}

/** A course document row for the preview. */
function mockDoc(o: Partial<ClassDoc> & { course_id: string }): ClassDoc {
  return { id: id(), file_id: 'f-' + Math.random().toString(36).slice(2), kind: 'doc', title: null, url: null, found_in: 'material', posted_at: null, role: 'unknown', status: 'read',
    checked_at: null, read_at: null, last_error: null, attempts: 0, grading: null, grading_how: 'ai', work_count: 0, work_added: 0, used_for: [], ignored: false, ...o };
}

// ---------------------------------------------------------------------------
// Stage 2 and 3 in the preview: fake syllabus reads, teacher sheets and an admin overview.
function mockDocs(snap: Snapshot, path: string, b: Record<string, string>): unknown {
  // Google's file picker: the demo has no Google token, so the app treats every waiting file as picked.
  if (path === '/picker') return { token: null, apiKey: null, appId: null, files: (snap.docs ?? []).filter(d => d.status === 'no_access' && !d.ignored && (!b.courseId || d.course_id === b.courseId)).map(d => ({ id: d.file_id, title: d.title })) };
  if (path === '/picked') {
    const ids = new Set(((b as unknown as { files: { id: string }[] }).files ?? []).map(f => f.id));
    let n = 0;
    for (const d of snap.docs ?? []) if (ids.has(d.file_id)) { d.status = 'read'; d.read_at = d.checked_at = iso(Date.now()); n++; }
    return { matched: n, added: 0, read: n, work: 0 };
  }
  const c = snap.courses.find(x => x.id === b.courseId);
  if (!c) throw new BackendError('Class not found.');
  const docs = snap.docs ?? (snap.docs = []);
  const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const addWork = (docId: string, title: string, list: [string, number][]) => {
    for (const [t, n] of list) snap.assignments.push({ ...snap.assignments.find(a => a.course_id === c.id)!, id: id(), source: 'syllabus', source_id: docId + ':' + t, doc_id: docId, title: t,
      description: `From "${title}".`, due_at: null, due_date: day(n), due_time_source: 'class', reviewed_at: null, status: 'todo', completed_at: null, planned_on: null, hidden: false, source_removed: false, category_id: null });
  };
  if (path === '/retime') return { retimed: 0 };
  if (path === '/add' || path === '/upload') return new Promise(r => setTimeout(() => {
    const title = path === '/add' ? 'Unit 3 Syllabus' : (b.name || 'Uploaded document').replace(/\.(pdf|docx|txt)$/i, '');
    const d = mockDoc({ course_id: c.id, kind: path === '/add' ? 'doc' : 'pdf', found_in: 'student', title, url: path === '/add' ? b.url : null, role: 'work', used_for: ['work'], work_count: 2, work_added: 2, read_at: iso(Date.now()), checked_at: iso(Date.now()) });
    if (b.replaces) { const o = docs.find(x => x.id === b.replaces); if (o) o.ignored = true; }
    docs.push(d);
    addWork(d.id, title, [['Unit 3 problem set', 6], ['Unit 3 test', 13]]);
    r({ docId: d.id, status: 'read', role: 'work', grading: false, usedForGrading: false, work: 2, added: 2, waiting: false, message: null });
  }, 1400));
  if (path === '/ignore') { const d = docs.find(x => x.id === b.docId); if (d) { d.ignored = !!b.ignored; d.used_for = d.ignored ? [] : d.used_for; } return { ok: true }; }
  if (path === '/grading') { for (const d of docs.filter(x => x.course_id === c.id)) d.used_for = d.id === b.docId ? [...new Set([...d.used_for, 'grading' as const])] : d.used_for.filter(u => u !== 'grading'); return { applied: true }; }
  if (path === '/recheck') return new Promise(r => setTimeout(() => { for (const d of docs.filter(x => x.course_id === c.id)) d.checked_at = iso(Date.now()); r({ read: docs.length, added: 0 }); }, 900));
  if (!snap.integrations.some(i => i.service === 'drive' && i.status === 'connected')) throw new BackendError('Connect Google Docs and Sheets so Inklein can open course files.');
  // The demo has no AI key, so it answers the way Inklein does without one.
  if (path === '/paste') throw new BackendError('Inklein couldn\'t find scores in that. Copy the rows that show each assignment with its score.');
  if (path === '/linked') {
    if (!c.gradebook_url || !/docs\.google\.com/.test(c.gradebook_url)) return { status: 'problem', grades: 0, message: 'That link isn\'t a Google Sheet or Doc.' };
    c.gradebook_checked_at = iso(Date.now());
    return { status: 'read', grades: snap.grades.filter(g => g.course_id === c.id && g.state === 'graded').length, message: null };
  }
  if (path === '/gradebook') {
    if (!c.gradebook_url || !/docs\.google\.com/.test(c.gradebook_url)) throw new BackendError('Inklein can only read a Google Sheet or Doc. For other gradebook sites, copy the grades and use Paste grades.');
    const work = snap.assignments.filter(a => a.course_id === c.id);
    const rows = work.slice(0, 4).map((a, i) => {
      const g = snap.grades.find(x => x.assignment_id === a.id);
      const poss = g?.points_possible ?? a.max_points ?? 20, cur = g?.points_earned ?? null;
      const earned = i === 0 && cur != null ? cur : i === 1 && cur != null ? Math.max(0, cur - 1) : Math.round(poss * 0.9);
      const change = cur == null ? 'new' : cur === earned ? 'same' : 'changed';
      return { title: a.title, earned, possible: poss, line: `${a.title}: ${earned}/${poss}`, match: { id: a.id, title: a.title }, current: { earned: cur, possible: g?.points_possible ?? null }, change };
    });
    rows.push({ title: 'Oral presentation', earned: 18, possible: 20, line: 'Oral presentation: 18/20', match: null as never, current: null as never, change: 'new' });
    return { rows, title: `${c.name}: grades (${c.teacher ?? 'teacher'})` };
  }
  throw new BackendError('Not found');
}

function mockAdmin(snap: Snapshot, path: string, b: Record<string, unknown>, sent: Record<string, unknown>[]): unknown {
  const now = Date.now(), ago = (h: number) => iso(now - h * 36e5);
  if (path === '/overview') return {
    counts: { users: 7, active7d: 5, new7d: 2, classroom: 6, calendar: 4, drive: 3, broken: 1, errors7d: 2 },
    sync: { ok: 61, partial: 2, error: 1 },
    users: [
      { id: 'user-1', email: 'alex@example.com', display_name: 'Alex Rivera', role: 'admin', status: 'active', created_at: ago(960), last_active_at: ago(0.1), classes: 6, services: { classroom: { status: 'connected', last_success_at: ago(0.4) }, calendar: { status: 'connected', last_success_at: ago(0.5) }, drive: { status: 'connected', last_success_at: ago(2) } } },
      { id: 'u2', email: 'sam.k@example.com', display_name: 'Sam K.', role: 'student', status: 'active', created_at: ago(400), last_active_at: ago(5), classes: 7, services: { classroom: { status: 'connected', last_success_at: ago(0.8) }, calendar: { status: 'connected', last_success_at: ago(1) } } },
      { id: 'u3', email: 'jordan@example.com', display_name: 'Jordan Lee', role: 'student', status: 'active', created_at: ago(300), last_active_at: ago(30), classes: 5, services: { classroom: { status: 'expired', last_success_at: ago(170), last_error: 'Google access expired or was removed. Reconnect to keep syncing.' } } },
      { id: 'u4', email: 'maya.p@example.com', display_name: 'Maya P.', role: 'student', status: 'active', created_at: ago(90), last_active_at: ago(50), classes: 6, services: { classroom: { status: 'connected', last_success_at: ago(0.9) }, drive: { status: 'connected', last_success_at: ago(4) } } },
      { id: 'u5', email: 'chris@example.com', display_name: null, role: 'student', status: 'disabled', created_at: ago(700), last_active_at: ago(600), classes: 0, services: {} },
    ],
    runs: [
      { id: 'r1', email: 'alex@example.com', service: 'classroom', trigger: 'scheduled', status: 'ok', started_at: ago(0.4), finished_at: ago(0.39), error: null },
      { id: 'r2', email: 'sam.k@example.com', service: 'classroom', trigger: 'scheduled', status: 'partial', started_at: ago(0.8), finished_at: ago(0.79), error: 'AP Chem: Permission denied: The caller does not have permission' },
      { id: 'r3', email: 'jordan@example.com', service: 'classroom', trigger: 'scheduled', status: 'error', started_at: ago(3), finished_at: ago(3), error: 'Google access expired or was removed. Reconnect to keep syncing.' },
      { id: 'r4', email: 'maya.p@example.com', service: 'classroom', trigger: 'manual', status: 'ok', started_at: ago(5), finished_at: ago(5), error: null },
    ],
    errors: [
      { id: 11, at: ago(3), severity: 'error', category: 'sync', service: 'classroom', email: 'jordan@example.com', message: 'Google access expired or was removed. Reconnect to keep syncing.' },
      { id: 12, at: ago(20), severity: 'warning', category: 'import', service: 'drive', email: 'maya.p@example.com', message: 'Gradebook sheet: Inklein can\'t open that sheet. Your teacher may not have shared it with your account.' },
    ],
    settings: snap.settings,
    audit: [{ at: ago(26), action: 'settings.features', actor: 'alex@example.com', target: null, detail: { syllabus_ai: true } }],
    aiCalls7d: 9,
    reports: sent.filter(r => !r.resolved_at).map(r => ({ ...r, at: r.created_at, email: 'alex@example.com', name: 'Alex Rivera' })).reverse(),
  };
  if (path === '/settings') { snap.settings[b.key as string] = b.value; return { key: b.key, value: b.value }; }
  if (path === '/report') { const r = sent.find(x => x.id === b.reportId); if (r) r.resolved_at = iso(now); return { ok: true }; }
  if (path === '/user' || path === '/resolve' || path === '/sync') return { ok: true, status: 'ok' };
  throw new BackendError('Not found');
}
