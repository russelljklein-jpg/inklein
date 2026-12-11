-- Standards a student picked for an assignment in a standards class (Bio's four skills, World Language's four):
-- null means "from its name", the way Inklein reads it.
alter table public.assignments add column if not exists standards text[];

-- Course documents read before Inklein understood "45% 1st Quarter / 55% 2nd Quarter" and one rule per semester:
-- read again on the next sync so their grading periods get set up.
update public.class_docs set text_hash = null, next_check_at = now()
  where grading is not null and not ignored and (grading->'periods' is null or jsonb_typeof(grading->'periods') = 'null');
