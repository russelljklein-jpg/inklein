-- Department standards-based grading (Bio department, World Language department).
-- A class with method 'skills' is graded from scores on named standards (e.g. Investigation: 3),
-- not from points. skill_system says which department's rules apply.
alter table public.grading_policies drop constraint if exists grading_policies_method_check;
alter table public.grading_policies add constraint grading_policies_method_check
  check (method in ('unset', 'weighted', 'points', 'standards', 'skills', 'manual'));
alter table public.grading_policies add column skill_system text check (skill_system in ('bio', 'language'));

create table public.skill_scores (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  course_id     uuid not null references public.courses (id) on delete cascade,
  assignment_id uuid references public.assignments (id) on delete set null,
  title         text not null check (length(title) between 1 and 200),
  standard      text not null check (length(standard) between 1 and 80),
  level         text not null check (length(level) between 1 and 40),
  scored_on     date,
  created_at    timestamptz not null default now()
);
create index on public.skill_scores (user_id, course_id);
alter table public.skill_scores enable row level security;
create policy "own rows" on public.skill_scores for all using (user_id = auth.uid() and public.is_active_user())
  with check (user_id = auth.uid() and public.is_active_user());

-- Scores must belong to the student's own class (and assignment, if linked).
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
  elsif tg_table_name = 'skill_scores' then
    if not exists (select 1 from public.courses where id = new.course_id and user_id = new.user_id) then
      raise exception 'Unknown class' using errcode = '42501'; end if;
    if new.assignment_id is not null then
      if not exists (select 1 from public.assignments where id = new.assignment_id and user_id = new.user_id and course_id = new.course_id) then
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
create trigger t_skill_scores_owner before insert or update on public.skill_scores for each row execute function public.check_same_owner();
