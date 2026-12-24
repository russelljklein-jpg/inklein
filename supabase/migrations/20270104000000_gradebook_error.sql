-- Why the class's gradebook couldn't be read last time (null once it reads), so the class page can say so.
alter table public.courses add column if not exists gradebook_error text;

notify pgrst, 'reload schema';
