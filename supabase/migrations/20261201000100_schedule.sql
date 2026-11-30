-- Background sync: pg_cron calls the sync function's /tick endpoint every 15 minutes.
-- /tick only syncs accounts whose last sync is older than app_settings.sync.interval_minutes,
-- so calling it often is cheap and a missed call is caught up on the next one.
--
-- The edge functions call schedule_sync() with their own project URL the first time they run,
-- so nothing needs to be set up by hand. It's safe to call repeatedly.

create or replace function public.schedule_sync(project_url text) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return 'pg_cron is not available here; background sync not scheduled';
  end if;
  if exists (select 1 from cron.job where jobname = 'kestrel-sync' and command like '%' || rtrim(project_url, '/') || '/functions/v1/sync/tick%') then
    return 'already scheduled';
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'kestrel-sync';
  perform cron.schedule('kestrel-sync', '*/15 * * * *',
    format($c$select net.http_post(url := %L, body := '{}'::jsonb, headers := '{"content-type":"application/json"}'::jsonb, timeout_milliseconds := 120000)$c$,
           rtrim(project_url, '/') || '/functions/v1/sync/tick'));
  return 'scheduled';
end $$;
revoke all on function public.schedule_sync(text) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net with schema extensions;
  end if;
exception when others then
  raise notice 'Scheduling extensions not installed: %', sqlerrm;
end $$;
