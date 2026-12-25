-- Course documents say what falls under each category ("Formative Assessments: almost all memos after field trips"),
-- which now sorts work by its title: read grading documents again on the next sync. Work a student sorted stays put.
update public.class_docs set text_hash = null, next_check_at = now() where grading is not null and not ignored;
