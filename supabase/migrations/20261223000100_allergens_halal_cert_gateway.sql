-- =============================================================================
-- Legal quick wins: facts shown to customers before they pay.
--   menu_items.allergens      "Contains: ..." on the item sheet. NULL: nothing shown.
--   settings.halal_cert_no    halal certificate number. The customer app shows NOTHING
--                             about halal while this is NULL, whatever halal_status says.
--   settings.payment_gateway  gateway name for "You'll pay RM x to <business> via <name>".
--                             NULL: "our payment provider".
-- Written by service_role / the SQL editor only (no new write grants).
-- =============================================================================

alter table public.menu_items
  add column allergens text
  constraint menu_items_allergens_len check (
    allergens is null or char_length(allergens) between 1 and 120);

alter table public.settings
  add column halal_cert_no text
  constraint settings_halal_cert_no_len check (
    halal_cert_no is null or char_length(halal_cert_no) between 1 and 60),
  add column payment_gateway text
  constraint settings_payment_gateway_len check (
    payment_gateway is null or char_length(payment_gateway) between 1 and 60);

comment on column public.menu_items.allergens is 'Allergens in this item. NULL: nothing shown.';
comment on column public.settings.halal_cert_no is
  'Halal certificate number. NULL: no halal statement is shown.';
comment on column public.settings.payment_gateway is
  'Payment gateway name shown before redirect. NULL: a generic wording.';
comment on column public.settings.halal_status is
  'Halal statement, shown only when halal_cert_no is set.';

-- menu_items is granted column by column; settings already has table-level SELECT.
grant select (allergens) on public.menu_items to anon, authenticated;
