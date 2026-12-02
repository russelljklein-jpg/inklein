-- The people who run Inklein. An account with one of these emails is an admin as soon as it exists,
-- so deleting and re-creating an account (or signing in with a second address) never loses admin access.
create table public.admin_emails (
  email text primary key check (email = lower(email))
);
alter table public.admin_emails enable row level security;
revoke all on public.admin_emails from anon, authenticated;

insert into public.admin_emails (email) values ('russelljklein@gmail.com'), ('ruklein@packer.edu') on conflict do nothing;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, display_name, avatar_url, role)
  values (new.id, new.email,
          coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
          new.raw_user_meta_data ->> 'avatar_url',
          case when exists (select 1 from public.admin_emails a where a.email = lower(new.email)) then 'admin' else 'student' end)
  on conflict (id) do nothing;
  return new;
end $$;

update public.profiles p set role = 'admin'
where p.role <> 'admin' and exists (select 1 from public.admin_emails a where a.email = lower(p.email));
