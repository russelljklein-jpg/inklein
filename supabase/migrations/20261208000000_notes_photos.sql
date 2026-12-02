-- Notes: quick notes and sticky notes. A note can sit in a folder (next to that folder's tasks) and
-- belong to a class. Saved as the student types; only the student can read or change them.
create table public.notes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title       text not null default '' check (length(title) <= 200),
  body        text not null default '' check (length(body) <= 100000),
  color       text check (color is null or color ~ '^[a-z]{1,16}$'),
  folder_id   uuid references public.folders (id) on delete set null,
  course_id   uuid references public.courses (id) on delete set null,
  pinned      boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index on public.notes (user_id, updated_at desc);
create index on public.notes (folder_id);
create trigger t_notes_touch before update on public.notes for each row execute function public.touch_updated_at();
alter table public.notes enable row level security;
create policy "own rows" on public.notes for all using (user_id = auth.uid() and public.is_active_user())
  with check (user_id = auth.uid() and public.is_active_user());

-- A note's folder and class must be the same student's.
create function public.check_note_owner() returns trigger language plpgsql as $$
begin
  if new.folder_id is not null and not exists (select 1 from public.folders where id = new.folder_id and user_id = new.user_id) then
    raise exception 'Unknown folder' using errcode = '42501'; end if;
  if new.course_id is not null and not exists (select 1 from public.courses where id = new.course_id and user_id = new.user_id) then
    raise exception 'Unknown class' using errcode = '42501'; end if;
  return new;
end $$;
create trigger t_notes_owner before insert or update on public.notes for each row execute function public.check_note_owner();

-- Background photos a student adds, kept with the account so every device has them. A small preview
-- loads with everything else; the full photo only when it's used.
create table public.user_photos (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  label       text not null default '' check (length(label) <= 80),
  thumb       text not null check (length(thumb) <= 60000 and thumb like 'data:image/%'),
  data        text not null check (length(data) <= 1200000 and data like 'data:image/%'),
  created_at  timestamptz not null default now()
);
create index on public.user_photos (user_id);
alter table public.user_photos enable row level security;
create policy "own rows" on public.user_photos for all using (user_id = auth.uid() and public.is_active_user())
  with check (user_id = auth.uid() and public.is_active_user());

-- Twelve is plenty, and keeps one account from filling the database.
create function public.limit_user_photos() returns trigger language plpgsql as $$
begin
  if (select count(*) from public.user_photos where user_id = new.user_id) >= 12 then
    raise exception 'You can keep up to 12 photos. Remove one to add another.' using errcode = '42501'; end if;
  return new;
end $$;
create trigger t_user_photos_limit before insert on public.user_photos for each row execute function public.limit_user_photos();
