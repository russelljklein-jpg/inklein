-- The first automatic setup applied policies whose weights didn't add up to 100%. Undo those (only
-- ones the server set up automatically and nobody changed since) and read the class again.
with bad as (
  select j.course_id from public.syllabus_jobs j join public.grading_policies g on g.course_id = j.course_id
  where j.status = 'done' and j.result like 'Set up from%' and g.source = 'extracted' and coalesce(g.confidence, 0) < 0.8
),
cats as (delete from public.grading_categories where course_id in (select course_id from bad)),
pol as (update public.grading_policies set method = 'unset', source = 'manual', confidence = null, document_url = null, notes = null, updated_at = now()
  where course_id in (select course_id from bad)),
note as (delete from public.notifications where dedupe_key in (select 'syllabus:set:' || course_id from bad))
update public.syllabus_jobs set status = 'pending', next_at = now(), tried = '{}', result = null, updated_at = now()
where course_id in (select course_id from bad);
