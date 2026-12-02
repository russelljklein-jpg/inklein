-- One AI answer per exact document. Students in the same class usually have the same syllabus file;
-- the first read is saved under a hash of what was sent (instructions, class name, title and the
-- document itself), so classmates with an identical copy get it instantly with no second AI call.
-- Holds only what the AI extracted from a course document: nothing about any student.
create table public.ai_answer_cache (
  key         text primary key,
  raw         jsonb not null,
  provider    text not null,
  model       text not null,
  created_at  timestamptz not null default now()
);
create index on public.ai_answer_cache (created_at);
alter table public.ai_answer_cache enable row level security;
revoke all on public.ai_answer_cache from anon, authenticated;
