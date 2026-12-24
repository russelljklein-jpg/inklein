-- Lets a student drag notes into their own order (views/notes.tsx). Lower comes first. Null means the student
-- hasn't placed the note yet: those come first, newest edit on top, so a new note shows up at the top.
alter table public.notes add column if not exists position double precision;
