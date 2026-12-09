-- The student's own files on a Classroom assignment (a copy the teacher made for each student, such as a
-- personal grade sheet), so course documents can find a gradebook posted as an assignment.
alter table public.assignments add column if not exists my_files jsonb not null default '[]'::jsonb;
