-- A standards gradebook (Bio's sheet: a column per standard score, grouped under Skill 1-4) is read score by score.
-- Each score the teacher entered is a skill score from the gradebook, kept in step with the sheet on every sync;
-- the student's own scores stay theirs.
alter table public.skill_scores
  add column if not exists source text not null default 'student' check (source in ('student', 'gradebook')),
  add column if not exists source_key text;
create unique index if not exists skill_scores_source_key on public.skill_scores (course_id, source_key) where source_key is not null;

-- What the teacher's gradebook itself says each standard is, and the letter, when it says (Bio's "4443", "A").
-- The class's grade follows it.
alter table public.courses add column if not exists gradebook_summary jsonb;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'skill_scores') then
    alter publication supabase_realtime add table public.skill_scores;
  end if;
end $$;

notify pgrst, 'reload schema';
