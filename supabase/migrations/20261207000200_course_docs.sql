-- Course documents Kestrel reads and watches: syllabi, course expectations, calendars and schedules found
-- in each Classroom class (class materials, announcements, assignment attachments). Each is read once for
-- the grading policy and for dated work, then checked for edits every 15 minutes and read again when the
-- teacher changes it. Replaces syllabus_jobs, which only handled grading.
create table public.course_docs (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles (id) on delete cascade,
  course_id      uuid not null references public.courses (id) on delete cascade,
  file_id        text not null,
  title          text check (length(title) <= 300),
  url            text check (url is null or url ~* '^https?://'),
  score          int not null default 0,                -- how likely it is to be a syllabus or schedule (from its title)
  status         text not null default 'pending' check (status in ('pending', 'reading', 'read', 'skip')),
  modified_at    timestamptz,                           -- Drive's last-edited time, as last seen
  read_modified  timestamptz,                           -- Drive's last-edited time when it was last read
  read_at        timestamptz,
  next_at        timestamptz not null default now(),    -- pending: when to read it
  check_at       timestamptz,                           -- read/skip: when to check for edits
  locked_until   timestamptz,
  attempts       int not null default 0,                -- reads put off because Gemini was busy
  policy_sig     text,                                  -- the grading setup Kestrel applied from this file, to tell if the student changed it
  items          int not null default 0,                -- dated work found in it last time
  last_error     text check (length(last_error) <= 500),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (course_id, file_id)
);
create index on public.course_docs (status, next_at);
create index on public.course_docs (status, check_at);
create index on public.course_docs (user_id);
alter table public.course_docs enable row level security;
create policy "own course docs: read" on public.course_docs for select using (user_id = auth.uid() and public.is_active_user());
revoke insert, update, delete on public.course_docs from anon, authenticated;
revoke all on public.course_docs from anon;

drop table if exists public.syllabus_jobs;
