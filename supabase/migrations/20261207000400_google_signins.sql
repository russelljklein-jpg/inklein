-- Signing in with Google through Inklein's own address, so Google can show Inklein's name instead of the
-- Supabase project address. The state is checked when Google comes back; the Google ID token is then kept,
-- sealed, for at most two minutes until the app trades its one-time handoff key for it. Server only.
create table public.google_signins (
  state        text primary key,
  return_to    text,
  handoff      text unique,
  id_token_enc text,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default now() + interval '15 minutes'
);
alter table public.google_signins enable row level security;
revoke all on public.google_signins from anon, authenticated;
