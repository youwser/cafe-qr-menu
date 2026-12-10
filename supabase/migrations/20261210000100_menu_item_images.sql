-- =============================================================================
-- Optional item pictures.
--   menu_items.image_url: a public https URL (e.g. Supabase Storage) the customer menu
--   shows instead of the line-drawing icon. NULL = use the icon (the seed leaves every
--   item NULL; there is no upload UI yet, the owner sets it later).
-- Access is unchanged: anon/authenticated already have table-level SELECT on
-- menu_items (RLS: active items, or all for the owner), so the new column is readable
-- exactly like name/price/icon. Nobody but service_role can write it.
-- =============================================================================

alter table public.menu_items
  add column image_url text;

alter table public.menu_items
  add constraint menu_items_image_url_https check (
    image_url is null
    or (char_length(image_url) <= 500 and image_url ~ '^https://[^\s"''<>\\]+$')
  );

comment on column public.menu_items.image_url is
  'Optional public https picture of the item. NULL: the customer menu shows the icon.';
