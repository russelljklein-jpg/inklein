-- Each standard score's code ("1.4") and its place in the teacher's gradebook, left to right: shown beside the score,
-- and the order a tied standard's recent trend is read in.
alter table public.skill_scores
  add column if not exists code text check (code is null or length(code) <= 10),
  add column if not exists position int;

notify pgrst, 'reload schema';
