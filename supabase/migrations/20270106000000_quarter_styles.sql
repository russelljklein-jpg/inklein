-- Course documents can say in words how quarters count ("Semester grades are cumulative", "the average of both
-- quarters"): read the grading ones without periods again on the next sync, so each class follows its own.
update public.class_docs set text_hash = null, next_check_at = now()
  where grading is not null and not ignored and (grading->'periods' is null or jsonb_typeof(grading->'periods') = 'null');
