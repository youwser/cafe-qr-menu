-- =============================================================================
-- Core schema: menu, settings, orders, payments.
--
-- Rules (see CLAUDE.md):
--   * Money is ALWAYS integer sen (RM 1.00 = 100). No numeric/float money columns.
--   * Every table has RLS enabled (see 20261208000400_rls_grants.sql).
--   * We store no customer personal data except the pickup name (no phone, no email).
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

-- Internal helpers & bookkeeping live in `private`, which PostgREST does not expose.
create schema if not exists private;
revoke all on schema private from public;

-- Secure-by-default: Supabase grants anon/authenticated ALL on new objects in `public`
-- via default privileges. Remove that for objects created by this role so every
-- grant below (and in future migrations) must be explicit.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;
-- PUBLIC's EXECUTE on functions is a global default; it can only be revoked globally.
alter default privileges revoke execute on functions from public;
-- (20261208000400_rls_grants.sql additionally revokes everything explicitly, so the
-- security of existing objects never depends on these defaults.)

-- -----------------------------------------------------------------------------
-- Enums
-- -----------------------------------------------------------------------------
create type public.order_status as enum (
  'awaiting_payment', -- created online, waiting for gateway webhook (never shown to staff)
  'received',         -- paid (webhook verified) or cash order created by owner
  'preparing',
  'ready',
  'collected',        -- terminal
  'expired',          -- terminal: unpaid after expires_at
  'cancelled'         -- terminal: owner cancelled a paid order (refund handled outside app)
);

create type public.payment_method as enum ('tng', 'fpx', 'cash');

-- -----------------------------------------------------------------------------
-- Settings (single row)
-- -----------------------------------------------------------------------------
create table public.settings (
  id             boolean primary key default true check (id),
  business_name  text not null check (char_length(business_name) between 1 and 80),
  online_paused  boolean not null default false,
  timezone       text not null default 'Asia/Kuala_Lumpur',
  order_prefix   text not null default 'A' check (order_prefix ~ '^[A-Z]$'),
  updated_at     timestamptz not null default now()
);
comment on table public.settings is 'Single-row business settings. Public read (no secrets here, ever).';

-- -----------------------------------------------------------------------------
-- Menu
-- -----------------------------------------------------------------------------
create table public.categories (
  id      text primary key check (id ~ '^[a-z0-9_]{1,32}$'),
  name    text not null check (char_length(name) between 1 and 60),
  -- future translations, e.g. {"zh": "咖啡", "ms": "Kopi"}
  name_i18n jsonb not null default '{}'::jsonb check (jsonb_typeof(name_i18n) = 'object'),
  sort    integer not null default 0,
  active  boolean not null default true
);

create table public.menu_items (
  id           text primary key check (id ~ '^[a-z0-9_]{1,40}$'),
  category_id  text not null references public.categories (id) on update cascade,
  name         text not null check (char_length(name) between 1 and 60),
  description  text not null default '' check (char_length(description) <= 200),
  -- future translations, e.g. {"zh": {"name": "拿铁", "description": "..."}}
  i18n         jsonb not null default '{}'::jsonb check (jsonb_typeof(i18n) = 'object'),
  price_sen    integer not null check (price_sen > 0 and price_sen <= 100000),
  -- option flags (what the customer may choose)
  has_temp     boolean not null default false, -- hot / iced (iced adds option_prices.iced)
  iced_only    boolean not null default false, -- served iced, no choice, no surcharge
  has_size     boolean not null default false, -- regular / large (large adds option_prices.large)
  has_sugar    boolean not null default false, -- 100 / 50 / 0 %
  has_extras   boolean not null default false, -- extra shot, oat milk, syrups
  icon         text not null default 'cup' check (icon ~ '^[a-z0-9_]{1,24}$'),
  sold_out     boolean not null default false,
  sort         integer not null default 0,
  active       boolean not null default true,
  updated_at   timestamptz not null default now(),
  constraint menu_items_temp_flags check (not (has_temp and iced_only))
);
create index menu_items_category_idx on public.menu_items (category_id, sort);

-- Option surcharges. One clear table instead of magic numbers in code.
create table public.option_prices (
  code       text primary key check (code ~ '^[a-z0-9_]{1,32}$'),
  kind       text not null check (kind in ('temp', 'size', 'extra')),
  label      text not null check (char_length(label) between 1 and 40),
  price_sen  integer not null check (price_sen >= 0 and price_sen <= 10000),
  sort       integer not null default 0,
  active     boolean not null default true,
  -- temp/size codes are fixed because pricing logic refers to them by name
  constraint option_prices_fixed_codes check (
    (kind = 'temp' and code = 'iced') or (kind = 'size' and code = 'large') or kind = 'extra'
  )
);

-- -----------------------------------------------------------------------------
-- Orders
-- -----------------------------------------------------------------------------
create table public.orders (
  id                 uuid primary key default gen_random_uuid(),
  -- 192-bit random, used in the customer's status URL. Never expose order ids instead.
  public_token       text not null unique
                     default encode(extensions.gen_random_bytes(24), 'hex')
                     check (char_length(public_token) >= 32),
  -- assigned only when the order becomes paid (cash: at creation), per business day
  order_no           text,
  business_date      date,
  status             public.order_status not null default 'awaiting_payment',
  payment_method     public.payment_method not null,
  gateway            text check (gateway in ('mock', 'chip', 'hitpay')),
  gateway_ref        text check (char_length(gateway_ref) <= 128),
  total_sen          integer not null check (total_sen > 0),
  pickup_name        text not null check (char_length(pickup_name) between 1 and 30),
  note               text check (char_length(note) between 1 and 80),
  created_at         timestamptz not null default now(),
  expires_at         timestamptz,
  paid_at            timestamptz,
  status_updated_at  timestamptz not null default now(),
  cancelled_at       timestamptz,

  constraint orders_order_no_unique unique (business_date, order_no),
  constraint orders_gateway_ref_unique unique (gateway, gateway_ref),
  constraint orders_paid_has_number check ((paid_at is null) = (order_no is null)),
  constraint orders_number_has_date check ((order_no is null) = (business_date is null)),
  constraint orders_cash_no_gateway check ((payment_method = 'cash') = (gateway is null)),
  constraint orders_online_expires check (payment_method = 'cash' or expires_at is not null),
  constraint orders_status_paid check (
    case status
      when 'awaiting_payment' then paid_at is null
      when 'expired' then paid_at is null
      else paid_at is not null
    end
  )
);
create index orders_board_idx on public.orders (business_date, status) where paid_at is not null;
create index orders_expiry_idx on public.orders (expires_at) where status = 'awaiting_payment';

create table public.order_items (
  id              bigint generated always as identity primary key,
  order_id        uuid not null references public.orders (id) on delete cascade,
  line_no         smallint not null check (line_no between 1 and 30),
  -- snapshot at order time; menu edits never change historical orders
  item_id         text references public.menu_items (id) on update cascade on delete set null,
  name            text not null,
  unit_price_sen  integer not null check (unit_price_sen > 0),
  qty             smallint not null check (qty between 1 and 20),
  options         jsonb not null default '{}'::jsonb check (jsonb_typeof(options) = 'object'),
  note            text check (char_length(note) between 1 and 80),
  line_total_sen  integer generated always as (unit_price_sen * qty) stored,
  unique (order_id, line_no)
);
create index order_items_order_idx on public.order_items (order_id);

-- -----------------------------------------------------------------------------
-- Payment webhook log. unique(provider, event_id) makes webhooks idempotent.
-- -----------------------------------------------------------------------------
create table public.payment_events (
  id            bigint generated always as identity primary key,
  provider      text not null check (provider in ('mock', 'chip', 'hitpay')),
  event_id      text not null check (char_length(event_id) between 1 and 200),
  event_type    text not null,
  gateway_ref   text,
  amount_sen    integer,
  currency      text,
  order_id      uuid references public.orders (id) on delete set null,
  raw           jsonb not null,
  received_at   timestamptz not null default now(),
  processed_at  timestamptz,
  outcome       text,
  constraint payment_events_idempotency unique (provider, event_id)
);

-- -----------------------------------------------------------------------------
-- Private bookkeeping
-- -----------------------------------------------------------------------------
create table private.order_counters (
  business_date  date primary key,
  last_no        integer not null check (last_no > 0)
);

create table private.rate_limits (
  bucket        text not null,
  window_start  timestamptz not null,
  hits          integer not null default 1,
  primary key (bucket, window_start)
);
