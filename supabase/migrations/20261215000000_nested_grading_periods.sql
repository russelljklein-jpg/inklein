-- Grading periods inside each class: quarters inside semesters inside the year, with optional weights
-- (core/periods.ts). Optional and per class: a class without a tree is graded over the whole year as before.
-- The school's own period dates stay in grading_periods (one calendar per student); a class's tree borrows them by name.
alter table public.grading_policies add column if not exists periods jsonb
  check (periods is null or (jsonb_typeof(periods) = 'object' and pg_column_size(periods) <= 8000));

-- Work placed in a period by hand (or by a course document). Null: placed by its date.
alter table public.assignments add column if not exists period_key text check (period_key is null or period_key ~ '^[a-z0-9_-]{1,24}$');

-- School grading periods can be named the same as the period they stand for (Q1, S1), so a class tree finds them.
comment on column public.grading_policies.periods is 'Nested grading periods for this class: {preset, primary, nodes:[{key,name,weight,ref,start,end,exam,children}]}';
