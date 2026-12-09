-- Work found only in a teacher's gradebook sheet becomes an assignment of its own (source 'gradebook'), graded.
alter table public.assignments drop constraint if exists assignments_source_check;
alter table public.assignments add constraint assignments_source_check check (source in ('classroom', 'syllabus', 'manual', 'gradebook'));
