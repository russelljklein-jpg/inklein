-- Background sync every 2 minutes instead of 15. Each tick still only syncs accounts that are due
-- (app_settings.sync.interval_minutes) and stops after ~100 s, so this raises how many students can
-- be kept fresh (about 600 syncs an hour instead of 48) without syncing anyone more often.
create or replace function public.schedule_sync(project_url text) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return 'pg_cron is not available here; background sync not scheduled';
  end if;
  if exists (select 1 from cron.job where jobname = 'kestrel-sync' and schedule = '*/2 * * * *'
             and command like '%' || rtrim(project_url, '/') || '/functions/v1/sync/tick%') then
    return 'already scheduled';
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'kestrel-sync';
  perform cron.schedule('kestrel-sync', '*/2 * * * *',
    format($c$select net.http_post(url := %L, body := '{}'::jsonb, headers := '{"content-type":"application/json"}'::jsonb, timeout_milliseconds := 120000)$c$,
           rtrim(project_url, '/') || '/functions/v1/sync/tick'));
  return 'scheduled';
end $$;
revoke all on function public.schedule_sync(text) from public, anon, authenticated;
