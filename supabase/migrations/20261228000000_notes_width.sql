-- Lets a student drag a note wider or narrower (views/notes.tsx). Null means the note takes its share of the
-- row like the others; a number is the width in pixels the student chose, and the notes beside it fill the rest.
alter table public.notes add column if not exists width integer check (width is null or width between 120 and 4000);
