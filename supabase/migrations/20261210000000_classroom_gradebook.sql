-- Grading set up from Google Classroom's own gradebook settings (grade categories and weights), and each
-- assignment's category taken from Classroom, so a class is graded the way the teacher's gradebook adds it up
-- without the student doing anything.

alter table public.grading_policies drop constraint if exists grading_policies_source_check;
alter table public.grading_policies add constraint grading_policies_source_check
  check (source in ('manual', 'template', 'extracted', 'classroom'));
-- The shape of the setup Inklein last made by itself (from Classroom or a syllabus). When the live setup no
-- longer matches it, the student has changed something, and Inklein leaves the class alone from then on.
alter table public.grading_policies add column if not exists auto_sig text;

alter table public.assignments drop constraint if exists assignments_category_source_check;
alter table public.assignments add constraint assignments_category_source_check
  check (category_source in ('auto', 'student', 'classroom'));

-- The Classroom grade category a category came from.
alter table public.grading_categories add column if not exists source_id text;
create index if not exists grading_categories_source_idx on public.grading_categories (course_id, source_id) where source_id is not null;
