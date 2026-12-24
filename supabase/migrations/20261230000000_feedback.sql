-- Problem reports, ideas and questions students send from inside Inklein. Admins read them on the Admin page.
create table public.feedback (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  kind         text not null check (kind in ('problem', 'idea', 'question')),
  message      text not null check (length(btrim(message)) > 0 and length(message) <= 4000),
  page         text check (length(page) <= 60),
  context      jsonb not null default '{}'::jsonb check (pg_column_size(context) <= 2000),
  created_at   timestamptz not null default now(),
  resolved_at  timestamptz,
  resolved_by  uuid references public.profiles (id) on delete set null
);
create index on public.feedback (created_at desc) where resolved_at is null;
create index on public.feedback (user_id, created_at desc);

alter table public.feedback enable row level security;
create policy "send own feedback" on public.feedback for insert with check (user_id = auth.uid() and public.is_active_user());
create policy "own feedback: read" on public.feedback for select using (user_id = auth.uid() and public.is_active_user());
-- Students write the report itself; when it was sent and whether it's resolved are the server's.
revoke all on public.feedback from anon, authenticated;
grant select on public.feedback to authenticated;
grant insert (user_id, kind, message, page, context) on public.feedback to authenticated;

-- At most 20 a day per account, so a stuck button or a bored student can't flood the inbox.
create function public.feedback_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.feedback where user_id = new.user_id and created_at > now() - interval '1 day') >= 20 then
    raise exception 'That''s a lot of reports for one day. Email support@inklein.app instead.';
  end if;
  return new;
end $$;
create trigger feedback_limit before insert on public.feedback for each row execute function public.feedback_limit();

-- Every admin hears about it in Updates.
create function public.feedback_notify() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, kind, title, body, url, dedupe_key)
  select a.id, 'feedback',
         case new.kind when 'problem' then 'Problem reported' when 'idea' then 'New idea' else 'New question' end
           || coalesce(' by ' || left(coalesce(s.display_name, s.email), 80), ''),
         left(new.message, 300), '/admin/reports', 'feedback:' || new.id
  from public.profiles a left join public.profiles s on s.id = new.user_id
  where a.role = 'admin' and a.status = 'active'
  on conflict (user_id, dedupe_key) do nothing;
  return new;
end $$;
create trigger feedback_notify after insert on public.feedback for each row execute function public.feedback_notify();
revoke execute on function public.feedback_limit(), public.feedback_notify() from public, anon, authenticated;
