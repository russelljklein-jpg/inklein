-- Where the student put an item within a day's list (drag to reorder). Part of their plan, like planned_on:
-- it never touches the official deadline, and sync never writes it.
alter table public.assignments add column plan_order int check (plan_order between 0 and 100000);
