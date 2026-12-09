-- A course document can be the teacher's gradebook (a sheet of scores), read for grades instead of work.
alter table public.class_docs drop constraint if exists class_docs_role_check;
alter table public.class_docs add constraint class_docs_role_check check (role in ('unknown', 'grading', 'work', 'both', 'none', 'gradebook'));
