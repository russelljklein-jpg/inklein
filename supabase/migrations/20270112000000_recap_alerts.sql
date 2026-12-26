-- Notifications on the student's phone and computer (Web Push), first used for the end-of-week recap.
-- Both tables are the server's only: the app adds and removes a device through the account function.
create table public.push_devices (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  endpoint    text not null unique check (length(endpoint) <= 1000),
  p256dh      text not null check (length(p256dh) <= 200),
  auth        text not null check (length(auth) <= 100),
  created_at  timestamptz not null default now(),
  last_ok_at  timestamptz
);
create index on public.push_devices (user_id);
alter table public.push_devices enable row level security;
revoke all on public.push_devices from anon, authenticated;

-- The key pair that proves to push services a message is Inklein's. Made by the server the first time it's needed;
-- the private half is encrypted like Google tokens are.
create table public.push_key (
  one          boolean primary key default true check (one),
  public_key   text not null,
  private_enc  text not null,
  created_at   timestamptz not null default now()
);
alter table public.push_key enable row level security;
revoke all on public.push_key from anon, authenticated;
