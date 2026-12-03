-- Teachers' gradebooks: Inklein finds the link in the class (materials, announcements, assignments) and reads a
-- Google Sheet one on every sync, filling in grades Classroom doesn't have. Those grades are marked 'gradebook':
-- a grade from Classroom replaces them, and a grade the student typed is never touched.
alter table public.grades drop constraint if exists grades_source_check;
alter table public.grades add constraint grades_source_check check (source in ('classroom', 'student', 'gradebook'));

alter table public.courses add column if not exists gradebook_source text check (gradebook_source in ('found', 'student'));
alter table public.courses add column if not exists gradebook_title text;
update public.courses set gradebook_source = 'student' where gradebook_url is not null and gradebook_source is null;

alter table public.changes drop constraint if exists changes_source_check;
alter table public.changes add constraint changes_source_check check (source in ('sync', 'extraction', 'student', 'gradebook'));
