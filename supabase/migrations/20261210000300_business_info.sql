-- =============================================================================
-- Business info for the customer menu's "About" sheet (quality pass Q7).
--   halal_status   free text the owner chooses, e.g. "No pork, no lard. Not
--                  halal-certified." (a claim like "halal-certified" is the owner's to
--                  make; the app only shows what is stored)
--   opening_hours  free text, line breaks allowed ("Tue–Sun 7:30 am – 2 pm")
--   location       where the truck parks, as text
--   location_url   optional https map link
--   contact_phone  the BUSINESS phone (no customer data is stored, see CLAUDE.md §7)
-- All nullable: NULL = the customer app shows nothing for that field (the seed leaves
-- them NULL). Only service_role / the SQL editor writes settings.
-- Access: anon/authenticated already have table-level SELECT on public.settings and
-- the settings_public_read policy (20261208000400_rls_grants.sql); the grant is
-- repeated here so this migration states its own access. RLS stays enabled.
-- =============================================================================

alter table public.settings
  add column halal_status  text,
  add column opening_hours text,
  add column location      text,
  add column location_url  text,
  add column contact_phone text;

alter table public.settings
  add constraint settings_halal_status_len check (
    halal_status is null or char_length(halal_status) between 1 and 120),
  add constraint settings_opening_hours_len check (
    opening_hours is null or char_length(opening_hours) between 1 and 240),
  add constraint settings_location_len check (
    location is null or char_length(location) between 1 and 200),
  add constraint settings_location_url_https check (
    location_url is null
    or (char_length(location_url) <= 500 and location_url ~ '^https://[^\s"''<>\\]+$')),
  add constraint settings_contact_phone_format check (
    contact_phone is null or contact_phone ~ '^\+?[0-9][0-9 ()-]{5,22}$');

comment on column public.settings.halal_status is
  'Halal / dietary statement shown to customers as written. NULL: not shown.';
comment on column public.settings.opening_hours is 'Opening hours as text. NULL: not shown.';
comment on column public.settings.location is 'Where to find the truck. NULL: not shown.';
comment on column public.settings.location_url is 'Optional https map link. NULL: no link.';
comment on column public.settings.contact_phone is
  'Business phone (call / WhatsApp). Never a customer''s number. NULL: not shown.';

alter table public.settings enable row level security;
grant select on public.settings to anon, authenticated;
