-- =============================================================================
-- Realtime + scheduled jobs.
-- =============================================================================

-- Staff board subscribes to postgres_changes on public.orders. Realtime applies the
-- orders_owner_read RLS policy per subscriber, so only the owner receives events and
-- only for PAID orders.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.orders;
  else
    raise notice 'publication supabase_realtime not found; skipping (not a Supabase database?)';
  end if;
end;
$$;

-- pg_cron is available on Supabase (also on the free tier). If it is not available
-- (plain Postgres test harness), the jobs are skipped; run the same SQL from any
-- scheduler instead:
--   every minute : select private.expire_unpaid_orders();
--   hourly       : select private.cleanup_rate_limits();
--   daily        : select private.keepalive();
-- NOTE: the keepalive job only proves cron runs. Supabase pauses free projects after
-- a period without API traffic, which in-database jobs may not count as; see
-- .github/workflows/keepalive.yml for the external ping.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('expire-unpaid-orders', '* * * * *', 'select private.expire_unpaid_orders()');
    perform cron.schedule('cleanup-rate-limits', '17 * * * *', 'select private.cleanup_rate_limits()');
    perform cron.schedule('keepalive', '23 3 * * *', 'select private.keepalive()');
  else
    raise notice 'pg_cron not available; schedule private.expire_unpaid_orders() externally';
  end if;
end;
$$;
