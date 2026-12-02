-- Automatic syllabus reading. Every Classroom class without a grading setup gets a job. The server
-- works through jobs right after a sync and on every background tick, and keeps retrying (with
-- backoff) when Gemini is busy, until the class is set up, the student sets it up themselves,
-- or no syllabus turns up after a few weeks of checking.
create table public.syllabus_jobs (
  course_id    uuid primary key references public.courses (id) on delete cascade,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  status       text not null default 'pending' check (status in ('pending', 'running', 'done', 'none', 'skipped')),
  attempts     int not null default 0,              -- times Gemini was busy and the job was put off
  searches     int not null default 0,              -- times the class was searched and no new file turned up
  tried        text[] not null default '{}',        -- Drive file ids already read, so a file is never sent twice
  prefer_file  text,                                -- a file the student picked by hand while Gemini was busy
  next_at      timestamptz not null default now(),
  locked_until timestamptz,
  last_error   text check (length(last_error) <= 500),
  result       text check (length(result) <= 300),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index on public.syllabus_jobs (status, next_at);
create index on public.syllabus_jobs (user_id);
alter table public.syllabus_jobs enable row level security;
create policy "own syllabus jobs: read" on public.syllabus_jobs for select using (user_id = auth.uid() and public.is_active_user());
revoke insert, update, delete on public.syllabus_jobs from anon, authenticated;
revoke all on public.syllabus_jobs from anon;
