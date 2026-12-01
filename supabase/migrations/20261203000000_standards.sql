-- Standards-based grading: every assessment's percentage is averaged, and a category can make each of
-- its assessments count more (summatives 2x, formatives 1x).
alter table public.grading_policies drop constraint if exists grading_policies_method_check;
alter table public.grading_policies add constraint grading_policies_method_check check (method in ('unset', 'weighted', 'points', 'standards', 'manual'));
alter table public.grading_categories add column multiplier numeric not null default 1 check (multiplier > 0 and multiplier <= 20);

-- A teacher's own gradebook (a Google Sheet or a school website) for classes graded outside Classroom.
alter table public.courses add column gradebook_url text check (gradebook_url is null or gradebook_url ~* '^https?://');
