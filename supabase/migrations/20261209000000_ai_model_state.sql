-- Which Gemini models are resting (busy, out of quota) and which one last worked, shared by every
-- edge function run so a sync doesn't spend its time re-asking models that just said no.
create table public.ai_model_state (
  model       text primary key,
  cool_until  timestamptz,
  last_ok_at  timestamptz,
  updated_at  timestamptz not null default now()
);
alter table public.ai_model_state enable row level security;
revoke all on public.ai_model_state from anon, authenticated;
