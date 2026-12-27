-- Hourly error counts copied out of Supabase's logs (which keep only ~24 hours on this plan).
-- Filled by the log-summary edge function every 6 hours. Service role only.
-- Applied as migration "log_summary".

create table if not exists public.log_summary (
  hour     timestamptz not null,           -- start of the UTC hour
  source   text not null,                  -- function_edge_logs, postgres_logs, function_logs, auth_logs, edge_logs
  what     text not null,                  -- e.g. "500 /functions/v1/send-reminders"; "(all events)" = total for the hour
  n        integer not null check (n >= 0),
  first_at timestamptz,
  last_at  timestamptz,
  primary key (hour, source, what)
);

create table if not exists public.log_summary_runs (
  id           bigint generated always as identity primary key,
  run_at       timestamptz not null default now(),
  ok           boolean not null,
  window_start timestamptz,
  window_end   timestamptz,
  rows_saved   integer not null default 0,
  note         text
);
create index if not exists log_summary_runs_run_at on public.log_summary_runs (run_at);

alter table public.log_summary enable row level security;
alter table public.log_summary_runs enable row level security;
revoke all on public.log_summary, public.log_summary_runs from anon, authenticated;

-- Upsert one batch. A count is only ever raised, so overlapping runs and a partial
-- current hour never lower a finished hour's number. Keeps 90 days.
create or replace function public.save_log_summary(p_rows jsonb)
returns integer
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare n int;
begin
  insert into public.log_summary as s (hour, source, what, n, first_at, last_at)
  select (r->>'hour')::timestamptz, left(r->>'source', 60), left(coalesce(r->>'what', ''), 300),
         greatest(0, (r->>'n')::int), (r->>'first_at')::timestamptz, (r->>'last_at')::timestamptz
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r
  where r->>'hour' is not null and r->>'source' is not null and r->>'n' is not null
  on conflict (hour, source, what) do update
    set n = greatest(s.n, excluded.n),
        first_at = least(s.first_at, excluded.first_at),
        last_at = greatest(s.last_at, excluded.last_at);
  get diagnostics n = row_count;
  delete from public.log_summary where hour < now() - interval '90 days';
  delete from public.log_summary_runs where run_at < now() - interval '90 days';
  return n;
end $$;

revoke all on function public.save_log_summary(jsonb) from public, anon, authenticated;
grant execute on function public.save_log_summary(jsonb) to service_role;

-- Schedule (applied separately): every 6 hours at :35, same secret header as send-reminders.
-- select cron.schedule('log-summary-6h', '35 */6 * * *', $c$
--   select net.http_post(url := 'https://xebaboioiydakvjbqvhq.supabase.co/functions/v1/log-summary',
--     headers := jsonb_build_object('x-cron-secret', (select cron_secret from public.push_config where id=1), 'content-type','application/json'),
--     body := '{}'::jsonb);
-- $c$);
