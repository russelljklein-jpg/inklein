-- People invited to an event or study time, by email. Google Calendar sends the invitation (calendar.ts syncInvites).
-- Every occurrence of a series carries the same list, like recurrence_rule.
alter table public.study_sessions add column if not exists guests text[]
  check (guests is null or cardinality(guests) between 1 and 20);
comment on column public.study_sessions.guests is 'Emails invited through Google Calendar, lower case. Null for none.';
