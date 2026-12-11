-- Sync that feels live.
--  1. The app hears about changes the server makes in the background (a scheduled sync finishing, a course document
--     read, a gradebook filled in, a new notification) through Supabase Realtime, and reloads by itself. Row-level
--     security still applies: each student only hears about their own rows.
--  2. Background sync for every account every 10 minutes instead of every hour. The app keeps itself fresher still
--     while it's open (it syncs when opened, when it comes back online or into view, and every couple of minutes).
do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['integrations', 'class_docs', 'grading_policies', 'grades', 'notifications', 'courses'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

update app_settings set value = jsonb_set(value, '{interval_minutes}', '10'::jsonb)
  where key = 'sync' and coalesce((value->>'interval_minutes')::int, 60) > 10;
