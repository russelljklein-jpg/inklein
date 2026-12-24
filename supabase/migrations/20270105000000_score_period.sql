-- The grading period a student picked for a score that isn't tied to an assignment (a leaf key such as q1).
-- A score on an assignment follows the assignment's own period_key. Null: placed by its date.
alter table public.skill_scores
  add column if not exists period_key text check (period_key is null or period_key ~ '^[a-z0-9_-]{1,24}$');

notify pgrst, 'reload schema';
