-- =============================================================================
-- Private helper functions (schema `private` is not exposed through the API).
--
-- private.price_lines() is the AUTHORITATIVE pricing implementation.
-- supabase/functions/_shared/pricing.ts mirrors it for the UI and is
-- parity-tested against it (supabase/tests/pricing-parity.test.ts).
-- If you change one, change the other and run `npm run test:db`.
-- =============================================================================

-- Raise a client-facing order error. Edge Functions map hint='order_error' to HTTP 4xx
-- and expose only the code (message) to the client.
create function private.order_error(p_code text, p_detail text default null)
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception using
    errcode = 'P0001',
    message = p_code,
    detail  = coalesce(p_detail, ''),
    hint    = 'order_error';
end;
$$;

-- Normalise free text exactly like cleanText() in _shared/validation.ts:
-- control chars -> space, collapse runs of spaces, trim spaces, '' -> null.
create function private.clean_text(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(
    btrim(regexp_replace(regexp_replace(p_text, '[\u0001-\u001f\u007f-\u009f]', ' ', 'g'), ' {2,}', ' ', 'g'), ' '),
    ''
  );
$$;

-- Owner = authenticated user whose JWT app_metadata.role is 'owner'.
-- app_metadata can only be written with the service role (not by the user).
create function private.is_owner()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((auth.jwt() -> 'app_metadata' ->> 'role') = 'owner', false);
$$;

create function private.require_owner()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not private.is_owner() then
    raise exception using errcode = '42501', message = 'forbidden', hint = 'owner_only';
  end if;
end;
$$;

-- Business day in the configured timezone (default Asia/Kuala_Lumpur).
create function private.business_date(p_at timestamptz)
returns date
language sql
stable
set search_path = ''
as $$
  select (p_at at time zone coalesce(
    (select s.timezone from public.settings s where s.id),
    'Asia/Kuala_Lumpur'
  ))::date;
$$;

-- Atomically take the next order number for the business day of p_at.
-- Runs inside the caller's transaction: if the caller rolls back, the number is not used.
create function private.assign_order_no(
  p_at timestamptz,
  out o_business_date date,
  out o_order_no text
)
language plpgsql
set search_path = ''
as $$
declare
  v_n integer;
  v_prefix text;
begin
  o_business_date := private.business_date(p_at);

  insert into private.order_counters as c (business_date, last_no)
  values (o_business_date, 1)
  on conflict (business_date) do update set last_no = c.last_no + 1
  returning c.last_no into v_n;

  select s.order_prefix into v_prefix from public.settings s where s.id;
  o_order_no := coalesce(v_prefix, 'A')
    || case when v_n < 1000 then lpad(v_n::text, 3, '0') else v_n::text end;
end;
$$;

-- -----------------------------------------------------------------------------
-- AUTHORITATIVE PRICING
-- Input  p_lines: [{ "item_id": text, "qty": int, "options"?: {...}, "note"?: text }]
--   options: temp 'hot'|'iced' (has_temp), size 'regular'|'large' (has_size),
--            sugar 100|50|0 (has_sugar), extras [codes] (has_extras).
--   Options not allowed for the item are rejected (no silent dropping).
-- Output { "lines": [ {line_no,item_id,name,unit_price_sen,qty,options,note,line_total_sen} ],
--          "total_sen": int }
-- -----------------------------------------------------------------------------
create function private.price_lines(p_lines jsonb, p_allow_sold_out boolean default false)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  c_max_lines constant integer := 30;
  c_max_qty   constant integer := 20;
  c_max_note  constant integer := 80;
  v_line   jsonb;
  v_idx    bigint;
  v_ctx    text;
  v_item   public.menu_items%rowtype;
  v_cat_ok boolean;
  v_opts   jsonb;
  v_norm   jsonb;
  v_qty    integer;
  v_note   text;
  v_temp   text;
  v_size   text;
  v_sugar  integer;
  v_extras jsonb;
  v_codes  text[];
  v_price  integer;
  v_unit   integer;
  v_total  integer := 0;
  v_out    jsonb := '[]'::jsonb;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    perform private.order_error('invalid_cart');
  end if;
  if jsonb_array_length(p_lines) = 0 then
    perform private.order_error('empty_cart');
  end if;
  if jsonb_array_length(p_lines) > c_max_lines then
    perform private.order_error('too_many_lines');
  end if;

  for v_line, v_idx in
    select e.value, e.ordinality from jsonb_array_elements(p_lines) with ordinality as e(value, ordinality)
  loop
    v_ctx := 'line ' || v_idx;

    if jsonb_typeof(v_line) <> 'object'
       or exists (select 1 from jsonb_object_keys(v_line) k where k not in ('item_id', 'qty', 'options', 'note'))
    then
      perform private.order_error('invalid_line', v_ctx);
    end if;

    -- qty: integer 1..20
    if jsonb_typeof(v_line -> 'qty') is distinct from 'number'
       or (v_line ->> 'qty') !~ '^[0-9]{1,6}$'
    then
      perform private.order_error('invalid_qty', v_ctx);
    end if;
    v_qty := (v_line ->> 'qty')::integer;
    if v_qty < 1 or v_qty > c_max_qty then
      perform private.order_error('invalid_qty', v_ctx);
    end if;

    -- item
    if jsonb_typeof(v_line -> 'item_id') is distinct from 'string' then
      perform private.order_error('unknown_item', v_ctx);
    end if;
    select * into v_item from public.menu_items m where m.id = v_line ->> 'item_id';
    if not found then
      perform private.order_error('unknown_item', v_ctx);
    end if;
    select c.active into v_cat_ok from public.categories c where c.id = v_item.category_id;
    if not v_item.active or not coalesce(v_cat_ok, false) then
      perform private.order_error('item_unavailable', v_item.id);
    end if;
    if v_item.sold_out and not p_allow_sold_out then
      perform private.order_error('item_sold_out', v_item.id);
    end if;

    -- options
    v_opts := coalesce(v_line -> 'options', '{}'::jsonb);
    if jsonb_typeof(v_opts) = 'null' then
      v_opts := '{}'::jsonb;
    end if;
    if jsonb_typeof(v_opts) <> 'object'
       or exists (select 1 from jsonb_object_keys(v_opts) k where k not in ('temp', 'size', 'sugar', 'extras'))
    then
      perform private.order_error('invalid_option', v_ctx);
    end if;

    v_norm := '{}'::jsonb;
    v_unit := v_item.price_sen;

    -- temperature
    v_temp := null;
    if v_opts ? 'temp' then
      if not v_item.has_temp
         or jsonb_typeof(v_opts -> 'temp') <> 'string'
         or (v_opts ->> 'temp') not in ('hot', 'iced')
      then
        perform private.order_error('invalid_option', v_ctx || ': temp');
      end if;
      v_temp := v_opts ->> 'temp';
    elsif v_item.has_temp then
      v_temp := 'hot';
    end if;
    if v_temp is not null then
      v_norm := v_norm || jsonb_build_object('temp', v_temp);
    end if;
    if v_temp = 'iced' then
      select op.price_sen into v_price from public.option_prices op
       where op.code = 'iced' and op.kind = 'temp' and op.active;
      if not found then
        perform private.order_error('invalid_option', v_ctx || ': temp');
      end if;
      v_unit := v_unit + v_price;
    end if;

    -- size
    v_size := null;
    if v_opts ? 'size' then
      if not v_item.has_size
         or jsonb_typeof(v_opts -> 'size') <> 'string'
         or (v_opts ->> 'size') not in ('regular', 'large')
      then
        perform private.order_error('invalid_option', v_ctx || ': size');
      end if;
      v_size := v_opts ->> 'size';
    elsif v_item.has_size then
      v_size := 'regular';
    end if;
    if v_size is not null then
      v_norm := v_norm || jsonb_build_object('size', v_size);
    end if;
    if v_size = 'large' then
      select op.price_sen into v_price from public.option_prices op
       where op.code = 'large' and op.kind = 'size' and op.active;
      if not found then
        perform private.order_error('invalid_option', v_ctx || ': size');
      end if;
      v_unit := v_unit + v_price;
    end if;

    -- sugar
    v_sugar := null;
    if v_opts ? 'sugar' then
      if not v_item.has_sugar
         or jsonb_typeof(v_opts -> 'sugar') <> 'number'
         or (v_opts ->> 'sugar') not in ('100', '50', '0')
      then
        perform private.order_error('invalid_option', v_ctx || ': sugar');
      end if;
      v_sugar := (v_opts ->> 'sugar')::integer;
    elsif v_item.has_sugar then
      v_sugar := 100;
    end if;
    if v_sugar is not null then
      v_norm := v_norm || jsonb_build_object('sugar', v_sugar);
    end if;

    -- extras
    if v_opts ? 'extras' then
      v_extras := v_opts -> 'extras';
      if not v_item.has_extras
         or jsonb_typeof(v_extras) <> 'array'
         or jsonb_array_length(v_extras) > 10
         or exists (select 1 from jsonb_array_elements(v_extras) x where jsonb_typeof(x) <> 'string')
      then
        perform private.order_error('invalid_option', v_ctx || ': extras');
      end if;
      select array_agg(x) into v_codes from jsonb_array_elements_text(v_extras) x;
      if v_codes is not null then
        if (select count(distinct c) from unnest(v_codes) c) <> cardinality(v_codes)
           or exists (
             select 1 from unnest(v_codes) c
              where not exists (
                select 1 from public.option_prices op
                 where op.code = c and op.kind = 'extra' and op.active
              )
           )
        then
          perform private.order_error('invalid_option', v_ctx || ': extras');
        end if;
        select coalesce(sum(op.price_sen), 0)::integer,
               jsonb_agg(op.code order by op.sort, op.code)
          into v_price, v_extras
          from public.option_prices op
         where op.kind = 'extra' and op.code = any (v_codes);
        v_unit := v_unit + v_price;
        v_norm := v_norm || jsonb_build_object('extras', v_extras);
      end if;
    end if;

    -- line note
    if v_line ? 'note' and jsonb_typeof(v_line -> 'note') not in ('string', 'null') then
      perform private.order_error('invalid_note', v_ctx);
    end if;
    v_note := private.clean_text(v_line ->> 'note');
    if char_length(v_note) > c_max_note then
      perform private.order_error('invalid_note', v_ctx);
    end if;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'line_no', v_idx,
      'item_id', v_item.id,
      'name', v_item.name,
      'unit_price_sen', v_unit,
      'qty', v_qty,
      'options', v_norm,
      'note', v_note,
      'line_total_sen', v_unit * v_qty
    ));
    v_total := v_total + v_unit * v_qty;
  end loop;

  return jsonb_build_object('lines', v_out, 'total_sen', v_total);
end;
$$;

-- Insert priced lines for an order (used by online and cash order creation).
create function private.insert_order_items(p_order_id uuid, p_lines jsonb)
returns void
language sql
set search_path = ''
as $$
  insert into public.order_items (order_id, line_no, item_id, name, unit_price_sen, qty, options, note)
  select p_order_id,
         (l ->> 'line_no')::smallint,
         l ->> 'item_id',
         l ->> 'name',
         (l ->> 'unit_price_sen')::integer,
         (l ->> 'qty')::smallint,
         l -> 'options',
         l ->> 'note'
    from jsonb_array_elements(p_lines) l;
$$;

-- Fixed-window rate limiter. Returns true if the call is allowed.
-- NOTE: if the caller's transaction rolls back, the hit is not counted.
create function private.hit_rate_limit(p_bucket text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_window timestamptz;
  v_hits integer;
begin
  v_window := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  insert into private.rate_limits as r (bucket, window_start, hits)
  values (p_bucket, v_window, 1)
  on conflict (bucket, window_start) do update set hits = r.hits + 1
  returning r.hits into v_hits;
  return v_hits <= p_limit;
end;
$$;

-- Mark unpaid online orders past expires_at as expired. Scheduled by pg_cron.
create function private.expire_unpaid_orders()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.orders
     set status = 'expired', status_updated_at = now()
   where status = 'awaiting_payment' and expires_at < now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create function private.cleanup_rate_limits()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from private.rate_limits where window_start < now() - interval '1 day';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Heartbeat so you can see that scheduled jobs run (select * from private.heartbeat).
create table private.heartbeat (
  id      boolean primary key default true check (id),
  last_at timestamptz not null
);

create function private.keepalive()
returns void
language sql
set search_path = ''
as $$
  insert into private.heartbeat (id, last_at) values (true, now())
  on conflict (id) do update set last_at = excluded.last_at;
$$;
