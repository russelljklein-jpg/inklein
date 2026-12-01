-- Stage 2: reading course documents.
--  doc_reads: each time Kestrel read a syllabus (via Gemini) or a teacher's Google Sheet for a class,
--  what it found. Written only by the server; the student can see, dismiss or delete their own.
create table public.doc_reads (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  course_id   uuid not null references public.courses (id) on delete cascade,
  kind        text not null check (kind in ('syllabus', 'gradebook')),
  file_id     text,
  file_title  text check (length(file_title) <= 300),
  file_url    text check (file_url is null or file_url ~* '^https?://'),
  status      text not null default 'ok' check (status in ('ok', 'not_found', 'error', 'applied', 'dismissed')),
  result      jsonb not null default '{}'::jsonb,
  error       text check (length(error) <= 1000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index on public.doc_reads (user_id, course_id, created_at desc);
alter table public.doc_reads enable row level security;
create policy "own doc reads: read" on public.doc_reads for select using (user_id = auth.uid() and public.is_active_user());
create policy "own doc reads: mark" on public.doc_reads for update using (user_id = auth.uid() and public.is_active_user()) with check (user_id = auth.uid());
create policy "own doc reads: delete" on public.doc_reads for delete using (user_id = auth.uid() and public.is_active_user());
revoke insert on public.doc_reads from anon, authenticated;
revoke update on public.doc_reads from anon, authenticated;
grant update (status) on public.doc_reads to authenticated;
revoke all on public.doc_reads from anon;
create trigger t_doc_reads_touch before update on public.doc_reads for each row execute function public.touch_updated_at();

-- A daily cap per student on documents sent to Gemini, so the free tier can't be run through by one account.
create table public.ai_usage (
  user_id  uuid not null references public.profiles (id) on delete cascade,
  day      date not null default current_date,
  calls    int not null default 0,
  primary key (user_id, day)
);
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from anon, authenticated;

-- When the scheduled check last read a class's linked teacher sheet (it reads at most every 6 hours).
alter table public.courses add column gradebook_checked_at timestamptz;

-- Admins: the dashboard reads through the admin edge function with the service key after checking
-- is_admin(), so no extra table policies are needed here.
