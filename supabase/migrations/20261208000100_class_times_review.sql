-- Class times, deadline times from documents, reviewing what was read, and an AI usage log.

-- When each class meets, weekly. Found in the student's calendar or typed in by them; theirs win.
create table public.class_meetings (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  course_id   uuid not null references public.courses (id) on delete cascade,
  weekday     smallint not null check (weekday between 0 and 6),   -- 0 = Monday
  start_min   smallint not null check (start_min between 0 and 1439),
  end_min     smallint not null check (end_min between 1 and 1440),
  source      text not null default 'student' check (source in ('calendar', 'student')),
  created_at  timestamptz not null default now(),
  check (end_min > start_min)
);
create index on public.class_meetings (user_id);
create index on public.class_meetings (course_id);
alter table public.class_meetings enable row level security;
create policy "own rows" on public.class_meetings for all using (user_id = auth.uid() and public.is_active_user())
  with check (user_id = auth.uid() and public.is_active_user());
create function public.check_meeting_owner() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from public.courses where id = new.course_id and user_id = new.user_id) then
    raise exception 'Unknown class' using errcode = '42501'; end if;
  return new;
end $$;
create trigger t_class_meetings_owner before insert or update on public.class_meetings for each row execute function public.check_meeting_owner();

-- Where a document item's deadline time came from: the document itself, the start of that day's class,
-- unknown (the date only; the student is asked), or the student (their edit; later reads leave it alone).
alter table public.assignments add column due_time_source text check (due_time_source in ('doc', 'class', 'unknown', 'student'));
-- When the student looked over work Inklein read from a document and said it was right.
alter table public.assignments add column reviewed_at timestamptz;
alter table public.course_docs add column reviewed_at timestamptz;

-- Every AI call: which provider and model, what for, how long, whether it worked, and a cost estimate.
-- Written by the server only; admins read it. No document text is stored here.
create table public.ai_calls (
  id          bigint generated always as identity primary key,
  user_id     uuid references public.profiles (id) on delete set null,
  provider    text not null,
  model       text not null,
  task        text not null,
  ok          boolean not null,
  ms          int not null,
  input_chars int not null default 0,
  output_chars int not null default 0,
  est_cost_usd numeric(10, 6) not null default 0,
  error       text,
  at          timestamptz not null default now()
);
create index on public.ai_calls (at desc);
create index on public.ai_calls (user_id, at desc);
alter table public.ai_calls enable row level security;
create policy "admins read" on public.ai_calls for select using (exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'));
revoke insert, update, delete on public.ai_calls from anon, authenticated;
