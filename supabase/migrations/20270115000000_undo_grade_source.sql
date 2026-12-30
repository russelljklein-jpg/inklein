-- Undoing a change to a grade hands it back to where it came from. Without this it would stay "yours" after an undo,
-- and later grades from Classroom or the teacher's gradebook would be ignored.
create or replace function public.protect_grade_fields() returns trigger language plpgsql as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'UPDATE' and (new.classroom_earned is distinct from old.classroom_earned
     or new.classroom_possible is distinct from old.classroom_possible or new.user_id is distinct from old.user_id) then
    raise exception 'These fields are set by the app' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then new.classroom_earned := null; new.classroom_possible := null; end if;
  if tg_op = 'UPDATE' and old.source = 'student' and new.source in ('classroom', 'gradebook') then return new; end if;
  new.source := 'student';
  return new;
end $$;
