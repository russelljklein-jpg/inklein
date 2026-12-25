-- "Semester I accounts for 50%, and Semester II accounts for 50%" is how the year adds up, not two kinds of work:
-- read those documents again on the next sync.
update public.class_docs set text_hash = null, next_check_at = now()
  where grading is not null and not ignored and (grading->'periods' is null or jsonb_typeof(grading->'periods') = 'null' or grading->>'categories' ~* 'semester|quarter');
