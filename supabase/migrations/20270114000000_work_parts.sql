-- A long assignment split into smaller work times: [{"day": "2026-12-02", "minutes": 45, "done_on": null}, …].
-- Part of the student's plan, like planned_on: it never touches the official deadline, and sync never changes it.
alter table public.assignments add column work_parts jsonb
  check (case when jsonb_typeof(work_parts) = 'array' then jsonb_array_length(work_parts) between 1 and 40 else work_parts is null end);
