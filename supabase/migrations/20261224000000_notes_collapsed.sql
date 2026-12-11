-- Lets a note be collapsed to just its title (views/notes.tsx), so a long note doesn't crowd out the rest
-- of the window. Saved per-note so it survives a reload, not just a session.
alter table public.notes add column collapsed boolean not null default false;
