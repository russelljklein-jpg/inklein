-- World Language scores are written as the department's codes (EE+, EE, ME, AE+, AE, DS+, DS, IE), the way the
-- course expectations and teachers write them, not as Inklein's old wording.
update public.skill_scores s set level = case s.level
    when 'Exceeding+' then 'EE+' when 'Exceeding' then 'EE' when 'Meeting' then 'ME' when 'Meeting/Approaches' then 'AE+'
    when 'Approaches' then 'AE' when 'Approaches/Developing' then 'DS+' when 'Developing' then 'DS'
    when 'Insufficient Evidence' then 'IE' when 'Not turned in' then 'NTI' else s.level end
  from public.grading_policies p
  where p.course_id = s.course_id and p.skill_system = 'language'
    and s.level in ('Exceeding+', 'Exceeding', 'Meeting', 'Meeting/Approaches', 'Approaches', 'Approaches/Developing', 'Developing', 'Insufficient Evidence', 'Not turned in');

-- Who decided whether an assignment counts: a course document ("homework does not count toward your average") or
-- the student. Null: nobody yet. A document never overrides the student.
alter table public.assignments add column if not exists counts_source text check (counts_source in ('document', 'student'));

-- Course documents read before Inklein looked for work that doesn't count: read again on the next sync.
update public.class_docs set text_hash = null, next_check_at = now()
  where grading is not null and not ignored and not (grading ? 'uncounted');

-- The API sees the new column right away.
notify pgrst, 'reload schema';
