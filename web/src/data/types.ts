/** Rows as they come from the database (see supabase/migrations). */

export type Source = 'classroom' | 'syllabus' | 'manual' | 'gradebook';
export type Kind = 'assignment' | 'test' | 'quiz' | 'project' | 'essay' | 'reading' | 'lab' | 'other';
export type Difficulty = 'easy' | 'moderate' | 'challenging';
export type Importance = 'normal' | 'high' | 'critical';
export type Status = 'todo' | 'in_progress' | 'done';
export type GradeState = 'graded' | 'missing' | 'exempt' | 'ungraded';
export type Service = 'classroom' | 'calendar' | 'drive';
export type IntegrationStatus = 'connected' | 'awaiting' | 'expired' | 'restricted' | 'failing' | 'disconnected';

export interface Profile {
  id: string; email: string | null; display_name: string | null; avatar_url: string | null; timezone: string;
  grad_year: number | null; school_name: string | null; role: 'student' | 'admin'; status: 'active' | 'disabled';
  prefs: Prefs; onboarding: Record<string, unknown>; tutorial_done_at: string | null; created_at: string; last_active_at: string | null;
}

export interface Prefs {
  theme?: 'auto' | 'light' | 'dark';
  notifications?: Record<string, boolean>;
  planning?: { windows?: ([number, number] | null)[]; dailyBudget?: number[]; breakMin?: number };
  /** Agreed to the terms (version). */
  agreed?: { version: number; at: string };
  showGpa?: boolean;
  /** The school's grading periods (a period tree), used by every class without its own. */
  periods?: unknown;
  /** Past years' GPA, for the cumulative figure. Current year is computed live. */
  gpaHistory?: { label: string; gpa: number }[];
  /** What each letter counts as in the GPA, when it isn't the usual (lib/gpapoints). */
  gpaPoints?: Record<string, number>;
  dashboard?: { on?: boolean; widgets?: string[] };
  tips?: Record<string, boolean>;
  dismissed?: Record<string, boolean>;
  /** The Monday of the last week whose recap was opened or closed. */
  recapSeen?: string;
  look?: Partial<import('../lib/look').LookPrefs>;
  /** Looks the student saved by name, to switch between. */
  themes?: { id: string; name: string; look: import('../lib/look').LookPrefs }[];
  /** What each task row shows. */
  show?: { priority?: boolean; time?: boolean; worth?: boolean };
  /** Phone vibration on taps (default on). */
  haptics?: boolean;
  /** The day work shows up on when the student hasn't picked one: the day it's due (the default) or the day before. */
  listDay?: 'due' | 'before';
  /** How a finished task leaves the list (lib/finish). */
  doneStyle?: import('../lib/finish').DoneStyle;
  /** After finishing a task, ask how long it took, to learn time estimates (default on). */
  askTime?: boolean;
  /** The school's rotating schedule: typed in when the calendar has no "Day 3" labels, and the days repeating events were last placed on. */
  schoolDays?: { typed?: import('@core/schooldays').TypedSchoolDays; placed?: Record<string, number> };
}

export interface Course {
  id: string; user_id: string; source: 'classroom' | 'manual'; source_id: string | null; name: string; nickname: string | null;
  section: string | null; teacher: string | null; link: string | null; gradebook_url: string | null; color: string; term: string | null;
  /** 'found': Inklein found it in the class; 'student': set by the student. */
  gradebook_source?: 'found' | 'student' | null; gradebook_title?: string | null; gradebook_checked_at?: string | null;
  /** Why the gradebook couldn't be read last time; null once it reads. */
  gradebook_error?: string | null;
  /** What the teacher's gradebook says each standard is, and the letter (Bio's "4443" and "A"). The grade follows it. */
  gradebook_summary?: { levels: Record<string, string>; letter: string | null; from: string } | null;
  hidden: boolean; archived: boolean; created_at: string; updated_at: string; last_seen_at: string | null;
}

export interface Policy {
  course_id: string; user_id: string; method: 'unset' | 'weighted' | 'points' | 'standards' | 'skills' | 'manual'; category_average: 'points' | 'mean';
  missing_policy: 'unknown' | 'zero' | 'exclude'; scale: { letter: string; min: number; gpa?: number | null }[]; round_to: number | null;
  manual_percent: number | null; manual_letter: string | null; source: 'manual' | 'template' | 'extracted' | 'classroom' | 'document'; confidence: number | null; auto_sig?: string | null; doc_id?: string | null;
  document_url: string | null; notes: string | null; updated_at: string;
  /** Department standards system, when method is 'skills'. */
  skill_system?: 'bio' | 'language' | null;
  /** The class's own grading periods (core/periods.ts PeriodTree). Null: graded over the whole year. */
  periods?: unknown;
}

export interface Category {
  id: string; user_id: string; course_id: string; name: string; weight: number | null; multiplier: number; drop_lowest: number;
  is_extra_credit: boolean; match_terms: string[]; sort: number; source_id?: string | null;
}

export interface Period { id: string; user_id: string; name: string; starts_on: string; ends_on: string }

/** One smaller work time of a split assignment. done_on: the day it was finished. */
export interface WorkPart { day: string; minutes: number; done_on: string | null }

export interface Assignment {
  id: string; user_id: string; course_id: string | null; source: Source; source_id: string | null; title: string;
  description: string | null; link: string | null; materials: { type: string; title: string; url: string | null }[];
  work_type: string | null; kind: Kind; due_at: string | null; due_date: string | null; max_points: number | null;
  category_id: string | null; category_source: 'auto' | 'student' | 'classroom' | null;
  /** Standards the student picked, in a standards class (Bio, World Language). Null: read from its numbers and name. */
  standards?: string[] | null;
  /** Who decided whether it counts: a course document ("homework doesn't count") or the student. */
  counts_source?: 'document' | 'student' | null;
  difficulty: Difficulty | null; difficulty_source: 'estimated' | 'student' | null;
  importance: Importance | null; importance_source: 'estimated' | 'student' | null;
  est_minutes: number | null; est_source: 'estimated' | 'student' | null; actual_minutes: number | null;
  /** Split into smaller work times. Null: done in one go. */
  work_parts?: WorkPart[] | null;
  planned_on: string | null; plan_order: number | null; status: Status; completed_at: string | null; submission_state: string | null; late: boolean | null;
  counts_for_grade: boolean; hidden: boolean; source_removed: boolean; folder_id: string | null; created_at: string; updated_at: string;
  last_synced_at: string | null; source_updated_at: string | null;
  /** For work read from a document: where the deadline's time came from. 'unknown' means the date only, and the student is asked. */
  due_time_source?: 'doc' | 'class' | 'unknown' | 'student' | null; reviewed_at?: string | null;
  /** The grading period (a leaf key in the class's tree) chosen for this work. Null: placed by its date. */
  period_key?: string | null;
  /** Work from a course document: which one, the unit it's under, and whether the student changed it. */
  doc_id?: string | null; unit?: string | null; student_edited?: boolean;
}

export interface Grade {
  id: string; user_id: string; course_id: string; assignment_id: string; state: GradeState;
  points_earned: number | null; points_possible: number | null; letter: string | null; weight: number; extra_credit: boolean;
  source: 'classroom' | 'student' | 'gradebook'; classroom_earned: number | null; classroom_possible: number | null; graded_at: string | null;
  note: string | null; created_at: string; updated_at: string;
}

export interface GradeHistory { id: number; course_id: string | null; assignment_id: string | null; change: string; old: Partial<Grade> | null; new: Partial<Grade> | null; actor: string; at: string }

export interface RecurrenceRule { weekdays: number[]; interval_weeks: number; start_date: string; end_date: string | null;
  /** Repeats on these days of the school's rotating schedule instead of on weekdays, at this time. */
  cycle_days?: number[]; /** Every this many times through the schedule. */ interval_cycles?: number; start_min?: number; len_min?: number;
  /** The time zone it was made in, so its time of day stays put. */
  tz?: string }

export interface Session {
  id: string; user_id: string; assignment_id: string | null; title: string | null; starts_at: string; ends_at: string;
  source: 'student' | 'suggested' | 'balance' | 'event'; gcal_event_id: string | null; gcal_synced_at: string | null; created_at: string; updated_at: string;
  recurrence_id: string | null; recurrence_rule: RecurrenceRule | null;
  /** Emails invited through Google Calendar. */
  guests?: string[] | null;
}

export interface CalendarRow { calendar_id: string; summary: string | null; color: string | null; is_primary: boolean; is_app: boolean; included: boolean; kind: 'personal' | 'school' }
export interface CalEvent { calendar_id: string; event_id: string; title: string | null; starts_at: string | null; ends_at: string | null; all_day: boolean; starts_on: string | null; ends_on: string | null; location: string | null; html_link: string | null }

export interface Integration {
  service: Service; status: IntegrationStatus; scopes: string[]; google_email: string | null; connected_at: string | null;
  last_success_at: string | null; last_error_at: string | null; last_error: string | null; error_kind: string | null; updated_at: string;
}

export interface SyncRun { id: string; service: string; trigger: string; status: 'running' | 'ok' | 'partial' | 'error'; started_at: string; finished_at: string | null; stats: Record<string, unknown>; error: string | null }
export interface Change { id: number; assignment_id: string | null; course_id: string | null; kind: string; old: Record<string, unknown> | null; new: Record<string, unknown> | null; source: string; at: string }
/** A problem, idea or question sent from the app. Only admins read these. */
export interface Feedback { id: string; kind: 'problem' | 'idea' | 'question'; message: string; page: string | null; context: { app?: string; browser?: string; screen?: string }; created_at: string }
export interface Notification { id: string; kind: string; title: string; body: string | null; url: string | null; created_at: string; read_at: string | null }

/**
 * A course document Inklein found in a class (course expectations, a syllabus, a unit calendar…) or the student
 * added, and what Inklein took from it: the class's grading, dated work, or nothing. Read-only for the student.
 */
export interface ClassDoc {
  id: string; course_id: string; file_id: string; kind: 'doc' | 'sheet' | 'slides' | 'pdf' | 'word' | 'other';
  title: string | null; url: string | null; found_in: 'material' | 'announcement' | 'assignment' | 'student'; posted_at: string | null;
  role: 'unknown' | 'grading' | 'work' | 'both' | 'none' | 'gradebook';
  status: 'new' | 'reading' | 'read' | 'waiting' | 'needs_copy' | 'no_access' | 'unreadable';
  checked_at: string | null; read_at: string | null; last_error: string | null; attempts: number;
  /** What it says about grading (core/coursedocs Grading). */
  grading: import('@core/coursedocs').Grading | null; grading_how: 'ai' | 'reader' | null;
  work_count: number; work_added: number;
  /** What Inklein actually took from it. */
  used_for: ('grading' | 'work' | 'gradebook')[];
  ignored: boolean;
}

export interface Snapshot {
  profile: Profile;
  courses: Course[]; policies: Policy[]; categories: Category[]; periods: Period[];
  assignments: Assignment[]; grades: Grade[]; history: GradeHistory[]; sessions: Session[];
  calendars: CalendarRow[]; events: CalEvent[]; integrations: Integration[]; runs: SyncRun[]; changes: Change[]; notifications: Notification[]; folders: Folder[]; skillScores?: SkillScoreRow[]; notes?: Note[]; photos?: UserPhoto[]; meetings?: ClassMeeting[]; docs?: ClassDoc[];
  settings: Record<string, unknown>;
  /** Mock only: syllabus and sheet reads (the real app gets these from the docs function). */
  docReads?: Record<string, unknown>[];
}

export type Table = 'profiles' | 'courses' | 'grading_policies' | 'grading_categories' | 'grading_periods' | 'assignments' | 'grades' | 'study_sessions' | 'calendars' | 'notifications' | 'folders' | 'doc_reads' | 'skill_scores' | 'notes' | 'user_photos' | 'class_meetings' | 'feedback';
export interface Folder { id: string; user_id: string; name: string; course_id: string | null; created_at: string; updated_at: string }
/** A class's weekly meeting. weekday 0 = Monday; minutes after midnight, local. */
export interface ClassMeeting { id: string; user_id: string; course_id: string; weekday: number; start_min: number; end_min: number; source: 'calendar' | 'student'; created_at: string }
export type NoteColor = 'yellow' | 'green' | 'blue' | 'pink' | 'purple' | 'orange' | 'gray';
export interface Note { id: string; user_id: string; title: string; body: string; color: NoteColor | null; folder_id: string | null; course_id: string | null; pinned: boolean; collapsed: boolean;
  /** The width the student dragged the note to, in pixels; null takes its share of the row. */
  width?: number | null;
  /** Where the student dragged the note to: lower comes first; null (never placed) comes before placed notes. */
  position?: number | null; created_at: string; updated_at: string }
/** A student's own background photo. The snapshot carries only the small preview; the full photo loads when it's used. */
export interface UserPhoto { id: string; user_id: string; label: string; thumb: string; data?: string; created_at: string }

/** One score on one standard (e.g. Lab 3, Investigation: 3) in a department standards-based class. */
export interface SkillScoreRow { id: string; user_id: string; course_id: string; assignment_id: string | null; title: string; standard: string; level: string; scored_on: string | null; created_at: string;
  /** 'gradebook': the teacher entered it in the class's gradebook sheet, and Inklein keeps it in step. */
  source?: 'student' | 'gradebook'; source_key?: string | null;
  /** The standard's code ("1.4") and the score's place in the gradebook, left to right. */
  code?: string | null; position?: number | null;
  /** The grading period the student picked for a score with no assignment (one with an assignment follows it). */
  period_key?: string | null }
