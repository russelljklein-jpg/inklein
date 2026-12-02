-- Syllabi a student uploads by hand (PDF, Word or text), for classes whose documents aren't in Classroom.
-- They go through the same reading as Classroom documents (course_docs, file_id 'upload:<id>'), so a busy
-- Gemini just means a later try. Word and text files are kept as text; PDFs as the file, for Gemini to read.
create table public.course_uploads (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  course_id   uuid not null references public.courses (id) on delete cascade,
  name        text not null check (length(name) <= 300),
  mime        text not null,
  size        int not null check (size > 0 and size <= 8000000),
  text        text,
  pdf         bytea,
  created_at  timestamptz not null default now(),
  check (text is not null or pdf is not null)
);
create index on public.course_uploads (user_id);
create index on public.course_uploads (course_id);
alter table public.course_uploads enable row level security;
create policy "own uploads: read" on public.course_uploads for select using (user_id = auth.uid() and public.is_active_user());
create policy "own uploads: delete" on public.course_uploads for delete using (user_id = auth.uid() and public.is_active_user());
revoke insert, update on public.course_uploads from anon, authenticated;
revoke all on public.course_uploads from anon;
