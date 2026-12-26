-- The Monday morning email: who stopped it, the private link that stops it, and the last week sent.
-- Kept out of profiles.prefs, which the app saves whole, so an open page can never undo an unsubscribe.
create table public.recap_mail (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  token      uuid not null unique default gen_random_uuid(),
  off        boolean not null default false,
  last_week  date
);
alter table public.recap_mail enable row level security;
revoke all on public.recap_mail from anon, authenticated;
