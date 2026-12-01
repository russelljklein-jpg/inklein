-- Folders: group the parts of one big assignment (or anything) so the list shows one row instead of eight.
create table public.folders (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name        text not null check (length(name) between 1 and 120),
  course_id   uuid references public.courses (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index on public.folders (user_id);
create trigger t_folders_touch before update on public.folders for each row execute function public.touch_updated_at();
alter table public.folders enable row level security;
create policy "own rows" on public.folders for all using (user_id = auth.uid() and public.is_active_user())
  with check (user_id = auth.uid() and public.is_active_user());

alter table public.assignments add column folder_id uuid references public.folders (id) on delete set null;

-- A folder (and its class) must be the same student's.
create or replace function public.check_same_owner() returns trigger language plpgsql as $$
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
    if new.folder_id is not null then
      if not exists (select 1 from public.folders where id = new.folder_id and user_id = new.user_id) then
        raise exception 'Unknown folder' using errcode = '42501'; end if;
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
  elsif tg_table_name = 'folders' then
    if new.course_id is not null then
      if not exists (select 1 from public.courses where id = new.course_id and user_id = new.user_id) then
        raise exception 'Unknown class' using errcode = '42501'; end if;
    end if;
  end if;
  return new;
end $$;
create trigger t_folders_owner before insert or update on public.folders for each row execute function public.check_same_owner();

-- Your own calendar blocks that aren't study time (practice, a club, a shift).
alter table public.study_sessions drop constraint if exists study_sessions_source_check;
alter table public.study_sessions add constraint study_sessions_source_check check (source in ('student', 'suggested', 'balance', 'event'));
