-- Course documents, rebuilt (see _shared/coursedocs.ts):
--  System A: how each class is graded, from its course expectations / syllabus / grading policy.
--  System B: dated work (nightly homework, papers, tests) from unit syllabi, calendars and schedules,
--            kept in step with the document on every sync.
-- One table replaces course_docs, course_uploads and syllabus_jobs. Everything runs in the background; the
-- student only ever sees what was found and, as a last resort, can add a document or say "don't use this".

create table public.class_docs (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles (id) on delete cascade,
  course_id      uuid not null references public.courses (id) on delete cascade,
  file_id        text not null check (length(file_id) <= 200),           -- a Google file id, or 'upload:<uuid>'
  kind           text not null default 'other' check (kind in ('doc', 'sheet', 'slides', 'pdf', 'word', 'other')),
  title          text check (length(title) <= 300),
  url            text check (url is null or url ~* '^https?://'),
  found_in       text not null check (found_in in ('material', 'announcement', 'assignment', 'student')),
  posted_at      timestamptz,
  rank_grading   int not null default 0,                                  -- from the title: course expectations first
  rank_work      int not null default 0,
  role           text not null default 'unknown' check (role in ('unknown', 'grading', 'work', 'both', 'none')),
  status         text not null default 'new' check (status in ('new', 'reading', 'read', 'waiting', 'needs_copy', 'no_access', 'unreadable')),
  text_hash      text,                                                    -- the words last read; a change means read again
  checked_at     timestamptz,
  read_at        timestamptz,
  next_check_at  timestamptz not null default now(),
  attempts       int not null default 0,
  last_error     text check (length(last_error) <= 500),
  grading        jsonb,                                                   -- System A's answer for this document (core/coursedocs Grading)
  grading_how    text check (grading_how in ('ai', 'reader')),
  work_count     int not null default 0,                                  -- System B: dated work found last time
  work_added     int not null default 0,                                  -- of which became assignments (the rest Classroom or another document has)
  used_for       text[] not null default '{}',                            -- 'grading' and/or 'work': what Inklein actually took from it
  ignored        boolean not null default false,                          -- the student said not to use it
  upload_text    text,                                                    -- an uploaded file's words (PDF text, Word text)
  upload_pdf     bytea,                                                   -- a scanned PDF, kept for the reading service
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (course_id, file_id)
);
create index on public.class_docs (status, next_check_at);
create index on public.class_docs (user_id, course_id);
alter table public.class_docs enable row level security;
create policy "own class docs: read" on public.class_docs for select using (user_id = auth.uid() and public.is_active_user());
revoke insert, update, delete on public.class_docs from anon, authenticated;
revoke all on public.class_docs from anon;
-- The browser never needs an upload's bytes or words.
revoke select on public.class_docs from authenticated;
grant select (id, user_id, course_id, file_id, kind, title, url, found_in, posted_at, rank_grading, rank_work, role, status, checked_at, read_at,
  attempts, last_error, grading, grading_how, work_count, work_added, used_for, ignored, created_at, updated_at) on public.class_docs to authenticated;
create trigger t_class_docs_touch before update on public.class_docs for each row execute function public.touch_updated_at();

-- Work from a document: which document, the unit it's under, and whether the student changed it (a later
-- read of the document never undoes a student's edit).
alter table public.assignments add column if not exists doc_id uuid references public.class_docs (id) on delete set null;
alter table public.assignments add column if not exists unit text check (unit is null or length(unit) <= 80);
alter table public.assignments add column if not exists student_edited boolean not null default false;
create index if not exists assignments_doc_idx on public.assignments (doc_id) where doc_id is not null;

-- A student editing the title or date of document work makes it theirs.
create or replace function public.mark_doc_work_edited() returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') and old.source = 'syllabus'
     and (new.title is distinct from old.title or new.due_date is distinct from old.due_date or new.due_at is distinct from old.due_at) then
    new.student_edited := true;
  end if;
  return new;
end $$;
drop trigger if exists t_assign_doc_edited on public.assignments;
create trigger t_assign_doc_edited before update on public.assignments for each row execute function public.mark_doc_work_edited();

-- Which document set a class's grading.
alter table public.grading_policies add column if not exists doc_id uuid references public.class_docs (id) on delete set null;
alter table public.grading_policies drop constraint if exists grading_policies_source_check;
alter table public.grading_policies add constraint grading_policies_source_check
  check (source in ('manual', 'template', 'extracted', 'classroom', 'document'));

-- Carry over: uploads become student-added documents; the old tables go.
insert into public.class_docs (user_id, course_id, file_id, kind, title, found_in, status, upload_text, upload_pdf, rank_grading, rank_work, created_at)
  select u.user_id, u.course_id, 'upload:' || u.id, case when u.mime = 'application/pdf' then 'pdf' when u.mime ilike '%word%' then 'word' else 'other' end,
    left(u.name, 300), 'student', 'new', u.text, u.pdf, 50, 50, u.created_at
  from public.course_uploads u
  on conflict (course_id, file_id) do nothing;
-- Document work already added keeps its id; the rebuild links it back to its document on the next read
-- (source_id stays '<file id>:<title>').
drop table if exists public.course_docs cascade;
drop table if exists public.course_uploads cascade;
drop table if exists public.syllabus_jobs cascade;
-- What earlier reads of syllabi found (grading suggestions to review) is replaced by class_docs.grading.
delete from public.doc_reads where kind = 'syllabus';
