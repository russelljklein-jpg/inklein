-- Kestrel: initial schema.
--
-- Every table that holds a student's data carries user_id and has row-level security
-- that only lets the signed-in owner (auth.uid()) see or change their own rows, and only
-- while their account is active. Server-only tables (tokens, OAuth states, audit and error
-- logs) have RLS on and no policies, so only the service role (edge functions) can touch them.
--
-- Official deadlines on imported assignments can only be changed by the server (sync),
-- never by the student: see protect_official_fields().

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Profiles and roles
-- ---------------------------------------------------------------------------
create table public.profiles (
  id               uuid primary key references auth.users (id) on delete cascade,
  email            text,
  display_name     text,
  avatar_url       text,
  timezone         text not null default 'America/New_York',
  grad_year        int check (grad_year between 1990 and 2100),
  school_name      text,
  role             text not null default 'student' check (role in ('student', 'admin')),
  status           text not null default 'active' check (status in ('active', 'disabled')),
  prefs            jsonb not null default '{}'::jsonb,
  onboarding       jsonb not null default '{}'::jsonb,
  tutorial_done_at timestamptz,
  created_at       timestamptz not null default now(),
  last_active_at   timestamptz
);

-- A new auth user gets a profile automatically.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, display_name, avatar_url)
  values (new.id, new.email,
          coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
          new.raw_user_meta_data ->> 'avatar_url')
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- True when the caller is signed in and their account is not disabled.
create function public.is_active_user() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and status = 'active')
$$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin' and status = 'active')
$$;

-- ---------------------------------------------------------------------------
-- Courses and grading policy
-- ---------------------------------------------------------------------------
create table public.courses (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles (id) on delete cascade,
  source        text not null check (source in ('classroom', 'manual')),
  source_id     text,                       -- Classroom course id; null for manual classes
  name          text not null,              -- name as the source gives it
  nickname      text,                       -- the student's own name for it (never overwritten by sync)
  section       text,
  teacher       text,
  link          text,
  color         text not null default '#64748b',
  term          text,                       -- e.g. "Semester 1", from the name or set by the student
  hidden        boolean not null default false,
  archived      boolean not null default false,   -- archived or removed in the source
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  last_seen_at  timestamptz,
  unique (user_id, source, source_id)
);
create index on public.courses (user_id);

create table public.grading_policies (
  course_id        uuid primary key references public.courses (id) on delete cascade,
  user_id          uuid not null references public.profiles (id) on delete cascade,
  method           text not null default 'unset' check (method in ('unset', 'weighted', 'points', 'manual')),
  category_average text not null default 'points' check (category_average in ('points', 'mean')),
  missing_policy   text not null default 'unknown' check (missing_policy in ('unknown', 'zero', 'exclude')),
  scale            jsonb not null default '[
     {"letter":"A","min":93,"gpa":4.0},{"letter":"A-","min":90,"gpa":3.7},
     {"letter":"B+","min":87,"gpa":3.3},{"letter":"B","min":83,"gpa":3.0},{"letter":"B-","min":80,"gpa":2.7},
     {"letter":"C+","min":77,"gpa":2.3},{"letter":"C","min":73,"gpa":2.0},{"letter":"C-","min":70,"gpa":1.7},
     {"letter":"D+","min":67,"gpa":1.3},{"letter":"D","min":63,"gpa":1.0},{"letter":"D-","min":60,"gpa":0.7},
     {"letter":"F","min":0,"gpa":0}]'::jsonb,
  round_to         int check (round_to between 0 and 2),     -- decimals used before picking a letter; null = no rounding
  manual_percent   numeric check (manual_percent between 0 and 200),
  manual_letter    text,
  source           text not null default 'manual' check (source in ('manual', 'template', 'extracted')),
  confidence       numeric check (confidence between 0 and 1),
  document_url     text,
  notes            text,
  updated_at       timestamptz not null default now()
);
create index on public.grading_policies (user_id);

create table public.grading_categories (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles (id) on delete cascade,
  course_id      uuid not null references public.courses (id) on delete cascade,
  name           text not null,
  weight         numeric check (weight >= 0 and weight <= 100),  -- percent of the final grade (weighted method)
  drop_lowest    int not null default 0 check (drop_lowest >= 0),
  is_extra_credit boolean not null default false,               -- counts on top of 100%
  match_terms    text[] not null default '{}',                  -- words that sort new work into this category
  sort           int not null default 0,
  unique (course_id, name)
);
create index on public.grading_categories (user_id);

create table public.grading_periods (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  name       text not null,
  starts_on  date not null,
  ends_on    date not null,
  check (ends_on >= starts_on),
  unique (user_id, name)
);

-- ---------------------------------------------------------------------------
-- Assignments (also every gradebook item)
-- ---------------------------------------------------------------------------
create table public.assignments (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles (id) on delete cascade,
  course_id          uuid references public.courses (id) on delete cascade,
  source             text not null check (source in ('classroom', 'syllabus', 'manual')),
  source_id          text,                     -- stable id in the source (Classroom courseWork id)
  title              text not null check (length(title) between 1 and 500),
  description        text,
  link               text,
  materials          jsonb not null default '[]'::jsonb,
  work_type          text,                     -- Classroom workType
  kind               text not null default 'assignment'
                       check (kind in ('assignment', 'test', 'quiz', 'project', 'essay', 'reading', 'lab', 'other')),
  -- Official deadline. Exactly one form or none: a moment, or a whole day with no time.
  due_at             timestamptz,
  due_date           date,
  max_points         numeric check (max_points >= 0),
  category_id        uuid references public.grading_categories (id) on delete set null,
  category_source    text check (category_source in ('auto', 'student')),
  difficulty         text check (difficulty in ('easy', 'moderate', 'challenging')),
  difficulty_source  text check (difficulty_source in ('estimated', 'student')),
  importance         text check (importance in ('normal', 'high', 'critical')),
  importance_source  text check (importance_source in ('estimated', 'student')),
  est_minutes        int check (est_minutes between 1 and 6000),
  est_source         text check (est_source in ('estimated', 'student')),
  actual_minutes     int check (actual_minutes between 1 and 6000),
  -- The student's own plan. Never touches the official deadline.
  planned_on         date,
  status             text not null default 'todo' check (status in ('todo', 'in_progress', 'done')),
  completed_at       timestamptz,
  submission_state   text,                     -- Classroom: NEW, CREATED, TURNED_IN, RETURNED, RECLAIMED_BY_STUDENT
  late               boolean,
  counts_for_grade   boolean not null default true,
  hidden             boolean not null default false,  -- the student removed an imported item (kept so sync won't re-add it)
  source_removed     boolean not null default false,  -- gone from the source on the last complete sync
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  last_synced_at     timestamptz,
  source_updated_at  timestamptz,
  check (not (due_at is not null and due_date is not null)),
  unique (user_id, source, source_id)
);
create index on public.assignments (user_id, due_at);
create index on public.assignments (user_id, due_date);
create index on public.assignments (course_id);

-- ---------------------------------------------------------------------------
-- Grades: one per gradebook item. Missing, exempt, ungraded and a zero are different states.
-- ---------------------------------------------------------------------------
create table public.grades (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles (id) on delete cascade,
  course_id        uuid not null references public.courses (id) on delete cascade,
  assignment_id    uuid not null unique references public.assignments (id) on delete cascade,
  state            text not null default 'ungraded' check (state in ('graded', 'missing', 'exempt', 'ungraded')),
  points_earned    numeric check (points_earned >= 0),
  points_possible  numeric check (points_possible >= 0),
  letter           text,                      -- a letter-only grade from the teacher
  weight           numeric not null default 1 check (weight >= 0),
  extra_credit     boolean not null default false,
  source           text not null default 'student' check (source in ('classroom', 'student')),
  classroom_earned numeric,                   -- what Classroom last said, kept even when the student overrides it
  classroom_possible numeric,
  graded_at        timestamptz,
  note             text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (state <> 'graded' or letter is not null or (points_earned is not null and points_possible is not null))
);
create index on public.grades (user_id);
create index on public.grades (course_id);

create table public.grade_history (
  id            bigint generated always as identity primary key,
  user_id       uuid not null references public.profiles (id) on delete cascade,
  course_id     uuid,
  assignment_id uuid,
  grade_id      uuid,
  change        text not null check (change in ('created', 'updated', 'deleted')),
  old           jsonb,
  new           jsonb,
  actor         text not null,                -- 'student' or 'sync'
  at            timestamptz not null default now()
);
create index on public.grade_history (user_id, at);

-- ---------------------------------------------------------------------------
-- Planning and calendar
-- ---------------------------------------------------------------------------
create table public.study_sessions (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles (id) on delete cascade,
  assignment_id  uuid references public.assignments (id) on delete cascade,
  title          text,
  starts_at      timestamptz not null,
  ends_at        timestamptz not null,
  source         text not null default 'student' check (source in ('student', 'suggested', 'balance')),
  gcal_event_id  text,
  gcal_synced_at timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (ends_at > starts_at and ends_at - starts_at <= interval '12 hours')
);
create index on public.study_sessions (user_id, starts_at);

create table public.calendars (
  user_id       uuid not null references public.profiles (id) on delete cascade,
  calendar_id   text not null,
  summary       text,
  color         text,
  is_primary    boolean not null default false,
  is_app        boolean not null default false,   -- the calendar Kestrel created for study sessions
  included      boolean not null default true,    -- the student's choice
  kind          text not null default 'personal' check (kind in ('personal', 'school')),
  updated_at    timestamptz not null default now(),
  primary key (user_id, calendar_id)
);

create table public.calendar_events (
  user_id      uuid not null references public.profiles (id) on delete cascade,
  calendar_id  text not null,
  event_id     text not null,
  title        text,
  starts_at    timestamptz,
  ends_at      timestamptz,
  all_day      boolean not null default false,
  starts_on    date,
  ends_on      date,
  location     text,
  html_link    text,
  updated_at   timestamptz not null default now(),
  primary key (user_id, calendar_id, event_id)
);
create index on public.calendar_events (user_id, starts_at);

-- ---------------------------------------------------------------------------
-- Integrations and sync
-- ---------------------------------------------------------------------------
create table public.integrations (
  user_id          uuid not null references public.profiles (id) on delete cascade,
  service          text not null check (service in ('classroom', 'calendar', 'drive')),
  status           text not null check (status in ('connected', 'awaiting', 'expired', 'restricted', 'failing', 'disconnected')),
  scopes           text[] not null default '{}',
  google_email     text,
  connected_at     timestamptz,
  last_success_at  timestamptz,
  last_error_at    timestamptz,
  last_error       text,
  error_kind       text check (error_kind in ('auth', 'permission', 'admin_blocked', 'rate_limit', 'api', 'network')),
  updated_at       timestamptz not null default now(),
  primary key (user_id, service)
);

-- Server only. Refresh tokens are encrypted by the edge functions before they get here.
create table public.google_tokens (
  user_id            uuid primary key references public.profiles (id) on delete cascade,
  google_sub         text,
  google_email       text,
  refresh_token_enc  text not null,
  access_token_enc   text,
  access_expires_at  timestamptz,
  scopes             text[] not null default '{}',
  updated_at         timestamptz not null default now()
);

create table public.oauth_states (
  state       text primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  service     text not null,
  return_to   text,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '15 minutes'
);

create table public.sync_runs (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  service      text not null,
  trigger      text not null check (trigger in ('manual', 'scheduled', 'connect')),
  status       text not null default 'running' check (status in ('running', 'ok', 'partial', 'error')),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  stats        jsonb not null default '{}'::jsonb,
  checkpoint   jsonb not null default '{}'::jsonb,
  error        text
);
create index on public.sync_runs (user_id, started_at desc);
create index on public.sync_runs (status, started_at desc);

-- What changed and who changed it (sync, extraction, student). Feeds notifications and insights.
create table public.changes (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  assignment_id  uuid references public.assignments (id) on delete cascade,
  course_id      uuid references public.courses (id) on delete cascade,
  kind           text not null,      -- created, due_changed, title_changed, removed, restored, graded, regraded, returned
  old            jsonb,
  new            jsonb,
  source         text not null check (source in ('sync', 'extraction', 'student')),
  at             timestamptz not null default now()
);
create index on public.changes (user_id, at desc);

create table public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  kind        text not null,
  title       text not null,
  body        text,
  url         text,
  dedupe_key  text not null,
  created_at  timestamptz not null default now(),
  read_at     timestamptz,
  unique (user_id, dedupe_key)
);
create index on public.notifications (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Operations (admin dashboard data)
-- ---------------------------------------------------------------------------
create table public.app_events (
  id       bigint generated always as identity primary key,
  user_id  uuid references public.profiles (id) on delete set null,
  name     text not null check (name ~ '^[a-z][a-z0-9_.]{1,60}$'),
  props    jsonb not null default '{}'::jsonb,
  at       timestamptz not null default now()
);
create index on public.app_events (at);
create index on public.app_events (name, at);

create table public.error_logs (
  id           bigint generated always as identity primary key,
  at           timestamptz not null default now(),
  severity     text not null check (severity in ('info', 'warning', 'error', 'critical')),
  category     text not null check (category in ('frontend', 'backend', 'api', 'database', 'import', 'sync', 'grades', 'job')),
  service      text,
  user_id      uuid references public.profiles (id) on delete set null,
  message      text not null check (length(message) <= 2000),
  context      jsonb not null default '{}'::jsonb,
  resolved_at  timestamptz,
  resolved_by  uuid references public.profiles (id) on delete set null
);
create index on public.error_logs (at desc);

create table public.audit_logs (
  id              bigint generated always as identity primary key,
  at              timestamptz not null default now(),
  actor_id        uuid references public.profiles (id) on delete set null,
  action          text not null,
  target_user_id  uuid,
  detail          jsonb not null default '{}'::jsonb
);

create table public.app_settings (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references public.profiles (id) on delete set null
);
insert into public.app_settings (key, value) values
  ('maintenance', '{"on": false, "message": ""}'),
  ('features', '{"syllabus_ai": false, "insights": true, "calendar_push": true}'),
  ('sync', '{"interval_minutes": 60, "paused": false}');

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
create function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

create trigger t_courses_touch before update on public.courses for each row execute function public.touch_updated_at();
create trigger t_assign_touch before update on public.assignments for each row execute function public.touch_updated_at();
create trigger t_grades_touch before update on public.grades for each row execute function public.touch_updated_at();
create trigger t_sessions_touch before update on public.study_sessions for each row execute function public.touch_updated_at();
create trigger t_policy_touch before update on public.grading_policies for each row execute function public.touch_updated_at();

-- Students can't move an imported deadline, re-point a row at another user, or fake where it came from.
create function public.protect_official_fields() returns trigger language plpgsql as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'INSERT' then
    if new.source = 'classroom' then
      raise exception 'Only sync can add imported rows' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.user_id is distinct from old.user_id or new.source is distinct from old.source
     or new.source_id is distinct from old.source_id then
    raise exception 'These fields are set by the app' using errcode = '42501';
  end if;
  if old.source = 'classroom' then
    -- nested IFs: each table's fields are only looked at for that table
    if tg_table_name = 'assignments' then
      if new.due_at is distinct from old.due_at or new.due_date is distinct from old.due_date
         or new.title is distinct from old.title or new.max_points is distinct from old.max_points
         or new.submission_state is distinct from old.submission_state or new.source_removed is distinct from old.source_removed then
        raise exception 'The official deadline and title of an imported assignment come from Google Classroom' using errcode = '42501';
      end if;
    elsif tg_table_name = 'courses' then
      if new.name is distinct from old.name or new.archived is distinct from old.archived then
        raise exception 'Rename an imported class with a nickname instead' using errcode = '42501';
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger t_assign_protect before insert or update on public.assignments for each row execute function public.protect_official_fields();
create trigger t_course_protect before insert or update on public.courses for each row execute function public.protect_official_fields();

-- A student editing a grade makes it their own; what Classroom said is kept beside it.
create function public.protect_grade_fields() returns trigger language plpgsql as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'UPDATE' and (new.classroom_earned is distinct from old.classroom_earned
     or new.classroom_possible is distinct from old.classroom_possible or new.user_id is distinct from old.user_id) then
    raise exception 'These fields are set by the app' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then new.classroom_earned := null; new.classroom_possible := null; end if;
  new.source := 'student';
  return new;
end $$;
create trigger t_grades_protect before insert or update on public.grades for each row execute function public.protect_grade_fields();

-- Rows that point at other rows must point at the same user's rows.
create function public.check_same_owner() returns trigger language plpgsql as $$
begin
  if tg_table_name = 'assignments' then
    if new.course_id is not null then
      if not exists (select 1 from public.courses where id = new.course_id and user_id = new.user_id) then
        raise exception 'Unknown class' using errcode = '42501'; end if;
    end if;
    if new.category_id is not null then
      if not exists (select 1 from public.grading_categories where id = new.category_id and course_id is not distinct from new.course_id) then
        raise exception 'That category belongs to another class' using errcode = '42501'; end if;
    end if;
  elsif tg_table_name = 'grades' then
    if not exists (select 1 from public.assignments where id = new.assignment_id and user_id = new.user_id and course_id = new.course_id) then
      raise exception 'Unknown assignment' using errcode = '42501'; end if;
  elsif tg_table_name in ('grading_categories', 'grading_policies') then
    if not exists (select 1 from public.courses where id = new.course_id and user_id = new.user_id) then
      raise exception 'Unknown class' using errcode = '42501'; end if;
  elsif tg_table_name = 'study_sessions' then
    if new.assignment_id is not null then
      if not exists (select 1 from public.assignments where id = new.assignment_id and user_id = new.user_id) then
        raise exception 'Unknown assignment' using errcode = '42501'; end if;
    end if;
  end if;
  return new;
end $$;
create trigger t_assign_owner before insert or update on public.assignments for each row execute function public.check_same_owner();
create trigger t_grades_owner before insert or update on public.grades for each row execute function public.check_same_owner();
create trigger t_cat_owner before insert or update on public.grading_categories for each row execute function public.check_same_owner();
create trigger t_policy_owner before insert or update on public.grading_policies for each row execute function public.check_same_owner();
create trigger t_sessions_owner before insert or update on public.study_sessions for each row execute function public.check_same_owner();

-- Every grade change is kept.
create function public.log_grade_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare actor text := case when current_setting('role', true) in ('authenticated', 'anon') then 'student' else 'sync' end;  -- the caller's role (current_user is the definer here)
begin
  if tg_op = 'INSERT' then
    insert into grade_history (user_id, course_id, assignment_id, grade_id, change, new, actor)
    values (new.user_id, new.course_id, new.assignment_id, new.id, 'created', to_jsonb(new) - 'updated_at' - 'created_at', actor);
  elsif tg_op = 'UPDATE' then
    if (to_jsonb(new) - 'updated_at') is distinct from (to_jsonb(old) - 'updated_at') then
      insert into grade_history (user_id, course_id, assignment_id, grade_id, change, old, new, actor)
      values (new.user_id, new.course_id, new.assignment_id, new.id, 'updated',
              to_jsonb(old) - 'updated_at' - 'created_at', to_jsonb(new) - 'updated_at' - 'created_at', actor);
    end if;
  elsif exists (select 1 from profiles where id = old.user_id) then   -- skip when the whole account is being deleted
    insert into grade_history (user_id, course_id, assignment_id, grade_id, change, old, actor)
    values (old.user_id, old.course_id, old.assignment_id, old.id, 'deleted', to_jsonb(old) - 'updated_at' - 'created_at', actor);
  end if;
  return coalesce(new, old);
end $$;
create trigger t_grades_history after insert or update or delete on public.grades
  for each row execute function public.log_grade_change();

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
create policy "own profile: read" on public.profiles for select using (id = auth.uid());
create policy "own profile: update" on public.profiles for update using (id = auth.uid() and public.is_active_user())
  with check (id = auth.uid());

-- Owner-only tables: read and write your own rows while your account is active.
do $$
declare t text;
begin
  foreach t in array array['courses', 'grading_policies', 'grading_categories', 'grading_periods', 'assignments',
                           'grades', 'study_sessions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "own rows" on public.%I for all using (user_id = auth.uid() and public.is_active_user())
                    with check (user_id = auth.uid() and public.is_active_user())', t);
  end loop;
  -- Read-only to the owner; written by the server.
  foreach t in array array['grade_history', 'calendar_events', 'integrations', 'sync_runs', 'changes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "own rows: read" on public.%I for select using (user_id = auth.uid() and public.is_active_user())', t);
  end loop;
  -- Server only.
  foreach t in array array['google_tokens', 'oauth_states', 'audit_logs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

alter table public.calendars enable row level security;
create policy "own calendars: read" on public.calendars for select using (user_id = auth.uid() and public.is_active_user());
create policy "own calendars: choose" on public.calendars for update using (user_id = auth.uid() and public.is_active_user())
  with check (user_id = auth.uid());

alter table public.notifications enable row level security;
create policy "own notifications: read" on public.notifications for select using (user_id = auth.uid() and public.is_active_user());
create policy "own notifications: mark read" on public.notifications for update using (user_id = auth.uid() and public.is_active_user())
  with check (user_id = auth.uid());

alter table public.app_events enable row level security;
create policy "log own events" on public.app_events for insert with check (user_id = auth.uid());

alter table public.error_logs enable row level security;
create policy "report own frontend errors" on public.error_logs for insert
  with check (user_id = auth.uid() and category = 'frontend' and resolved_at is null and resolved_by is null);

alter table public.app_settings enable row level security;
create policy "everyone signed in reads settings" on public.app_settings for select using (auth.uid() is not null);

-- Column-level limits on top of RLS.
revoke update on public.profiles from anon, authenticated;
grant update (display_name, timezone, grad_year, school_name, prefs, onboarding, tutorial_done_at, last_active_at)
  on public.profiles to authenticated;
revoke update on public.calendars from anon, authenticated;
grant update (included, kind) on public.calendars to authenticated;
revoke update on public.notifications from anon, authenticated;
grant update (read_at) on public.notifications to authenticated;
revoke insert, update, delete on public.app_settings from anon, authenticated;
revoke insert, update, delete on public.grade_history, public.calendar_events, public.integrations, public.sync_runs, public.changes from anon, authenticated;
revoke select, update, delete on public.app_events, public.error_logs from anon, authenticated;
revoke all on public.profiles, public.courses, public.assignments, public.grades from anon;
