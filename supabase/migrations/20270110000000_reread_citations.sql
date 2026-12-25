-- Documents that gave a citation, a historical date or a cut-off sentence as work ("Pollan, Michael. The…",
-- "On , 1917, lawmakers…", "The forms are all") are read again with the reader that leaves those out. A few minutes
-- from now, so the new reader is in place first.
update class_docs d set text_hash = null, next_check_at = now() + interval '8 minutes'
  where d.status = 'read' and not d.ignored and exists (
    select 1 from assignments a where a.doc_id = d.id and a.source = 'syllabus' and not a.source_removed and not a.student_edited
      and (a.title ~ '^[A-Z][[:alpha:]''’-]+, [A-Z][[:alpha:].]*( [A-Z][[:alpha:].]*){0,2}\. ' or a.title ~ ', 1[0-9]{3}\M' or a.title ~* '\m(is|are|will be)( all)?$' or a.title ~* '\m(by|on|before) \('));
