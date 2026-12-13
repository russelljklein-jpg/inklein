-- Recurring events (Calendar tools): a rule is expanded client-side into one row per occurrence, all sharing
-- recurrence_id, so every other part of the app (Google sync, drag/resize, the day grid) keeps working on plain
-- rows unchanged. recurrence_rule is kept on every occurrence of a series (small, and simplest for "edit the
-- series" to find and redraw all of them without a second table).
alter table public.study_sessions
  add column if not exists recurrence_id uuid,
  add column if not exists recurrence_rule jsonb;

create index if not exists study_sessions_recurrence_id_idx on public.study_sessions (recurrence_id) where recurrence_id is not null;

comment on column public.study_sessions.recurrence_id is
  'Shared by every occurrence generated from one recurrence rule. Null for a one-off session or event.';
comment on column public.study_sessions.recurrence_rule is
  '{weekdays: number[] (0=Sun), interval_weeks: number, start_date, end_date: string|null, start_min, end_min: number}, kept on every occurrence of the series it belongs to.';
