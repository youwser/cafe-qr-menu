-- =============================================================================
-- The owner edits her own shop: items, option prices and shop details.
--
-- Every write goes through a SECURITY DEFINER RPC with the owner check, an allowlist of
-- keys, strict types, integer sen and text cleaned with private.clean_text. Order lines keep
-- their own copy of name and price, so an edit never changes an old order.
--   * option_prices.allergens: "Contains ..." for an extra (oat milk, hazelnut).
--   * save_menu_item(jsonb) -> id     errors: invalid_menu_item (detail = field), unknown_item
--   * save_option_price(code, price_sen, allergens, active)          invalid_menu_item
--   * save_shop_settings(jsonb), only the keys sent                    invalid_settings
-- NOT applied to the live project by this branch (the project manager applies it).
-- =============================================================================

alter table public.option_prices
  add column allergens text
    constraint option_prices_allergens_len check (
      allergens is null or char_length(allergens) between 1 and 120);
comment on column public.option_prices.allergens is 'Allergens in this extra. NULL: nothing shown.';
grant select (allergens) on public.option_prices to anon, authenticated;

-- ---- save_menu_item --------------------------------------------------------------------
-- Without id: a new item (category_id, name and price_sen required). With id: an existing
-- one; keys that are not sent keep their value.
create function public.save_menu_item(p_item jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_max_items constant integer := 300;
  v_new   public.menu_items%rowtype;
  v_old   public.menu_items%rowtype;
  v_key   text;
  v_val   jsonb;
  v_lang  text;
  v_texts jsonb;
  v_is_new boolean;
begin
  perform private.require_owner();

  if p_item is null or jsonb_typeof(p_item) <> 'object' then
    perform private.order_error('invalid_menu_item');
  end if;

  v_is_new := coalesce(jsonb_typeof(p_item -> 'id'), 'null') = 'null';
  if v_is_new then
    if not (p_item ? 'category_id' and p_item ? 'name' and p_item ? 'price_sen') then
      perform private.order_error('invalid_menu_item', 'required');
    end if;
    if (select count(*) from public.menu_items) >= c_max_items then
      perform private.order_error('invalid_menu_item', 'too_many');
    end if;
    v_new.id := 'item_' || encode(extensions.gen_random_bytes(8), 'hex');
    v_new.description := '';
    v_new.i18n := '{}'::jsonb;
    v_new.has_temp := false;
    v_new.iced_only := false;
    v_new.has_size := false;
    v_new.has_sugar := false;
    v_new.has_extras := false;
    v_new.icon := 'cup';
    v_new.active := true;
  else
    select * into v_old from public.menu_items m where m.id = p_item ->> 'id' for update;
    if not found then
      perform private.order_error('unknown_item');
    end if;
    v_new := v_old;
  end if;

  for v_key, v_val in select e.key, e.value from jsonb_each(p_item) e loop
    case
      when v_key = 'id' then
        null;
      when v_key = 'category_id' then
        if jsonb_typeof(v_val) <> 'string'
           or not exists (select 1 from public.categories c where c.id = v_val #>> '{}')
        then
          perform private.order_error('invalid_menu_item', v_key);
        end if;
        v_new.category_id := v_val #>> '{}';
      when v_key = 'name' then
        v_new.name := private.clean_text(v_val #>> '{}');
        if jsonb_typeof(v_val) <> 'string' or v_new.name is null or char_length(v_new.name) > 60 then
          perform private.order_error('invalid_menu_item', v_key);
        end if;
      when v_key = 'description' then
        v_new.description := coalesce(private.clean_text(v_val #>> '{}'), '');
        if jsonb_typeof(v_val) not in ('string', 'null') or char_length(v_new.description) > 200 then
          perform private.order_error('invalid_menu_item', v_key);
        end if;
      when v_key = 'allergens' then
        v_new.allergens := private.clean_text(v_val #>> '{}');
        if jsonb_typeof(v_val) not in ('string', 'null') or char_length(v_new.allergens) > 120 then
          perform private.order_error('invalid_menu_item', v_key);
        end if;
      when v_key = 'price_sen' then
        -- whole sen only: 12.5 or "1250" is refused, never rounded
        if jsonb_typeof(v_val) <> 'number' or (v_val #>> '{}') !~ '^[0-9]{1,6}$'
           or (v_val #>> '{}')::integer not between 1 and 100000
        then
          perform private.order_error('invalid_menu_item', v_key);
        end if;
        v_new.price_sen := (v_val #>> '{}')::integer;
      when v_key = 'sort' then
        if jsonb_typeof(v_val) = 'number' and (v_val #>> '{}') ~ '^[0-9]{1,6}$' then
          v_new.sort := (v_val #>> '{}')::integer;
        elsif jsonb_typeof(v_val) <> 'null' then
          perform private.order_error('invalid_menu_item', v_key);
        end if;
      when v_key = 'icon' then
        if jsonb_typeof(v_val) = 'string' and (v_val #>> '{}') ~ '^[a-z0-9_]{1,24}$' then
          v_new.icon := v_val #>> '{}';
        elsif jsonb_typeof(v_val) <> 'null' then
          perform private.order_error('invalid_menu_item', v_key);
        end if;
      when v_key in ('active', 'has_temp', 'iced_only', 'has_size', 'has_sugar', 'has_extras') then
        if jsonb_typeof(v_val) <> 'boolean' then
          perform private.order_error('invalid_menu_item', v_key);
        end if;
        case v_key
          when 'active'     then v_new.active     := (v_val #>> '{}')::boolean;
          when 'has_temp'   then v_new.has_temp   := (v_val #>> '{}')::boolean;
          when 'iced_only'  then v_new.iced_only  := (v_val #>> '{}')::boolean;
          when 'has_size'   then v_new.has_size   := (v_val #>> '{}')::boolean;
          when 'has_sugar'  then v_new.has_sugar  := (v_val #>> '{}')::boolean;
          when 'has_extras' then v_new.has_extras := (v_val #>> '{}')::boolean;
        end case;
      else
        perform private.order_error('invalid_menu_item', 'unexpected field');
    end case;
  end loop;

  if v_new.has_temp and v_new.iced_only then
    perform private.order_error('invalid_menu_item', 'iced_only');
  end if;

  if v_is_new then
    v_new.sort := coalesce(v_new.sort, (
      select coalesce(max(m.sort), 0) + 10 from public.menu_items m
       where m.category_id = v_new.category_id));
    insert into public.menu_items
      (id, category_id, name, description, i18n, price_sen, has_temp, iced_only, has_size,
       has_sugar, has_extras, icon, sort, active, allergens)
    values
      (v_new.id, v_new.category_id, v_new.name, v_new.description, v_new.i18n, v_new.price_sen,
       v_new.has_temp, v_new.iced_only, v_new.has_size, v_new.has_sugar, v_new.has_extras,
       v_new.icon, v_new.sort, v_new.active, v_new.allergens);
    return v_new.id;
  end if;

  -- A changed text makes its old translation wrong: customers then see the owner's words.
  for v_lang, v_texts in select e.key, e.value from jsonb_each(v_old.i18n) e
                          where jsonb_typeof(e.value) = 'object' loop
    if v_new.name is distinct from v_old.name then
      v_texts := v_texts - 'name';
    end if;
    if v_new.description is distinct from v_old.description then
      v_texts := v_texts - 'description';
    end if;
    v_new.i18n := case when v_texts = '{}'::jsonb then v_new.i18n - v_lang
                       else v_new.i18n || jsonb_build_object(v_lang, v_texts) end;
  end loop;

  update public.menu_items m
     set category_id = v_new.category_id, name = v_new.name, description = v_new.description,
         i18n = v_new.i18n, price_sen = v_new.price_sen, has_temp = v_new.has_temp,
         iced_only = v_new.iced_only, has_size = v_new.has_size, has_sugar = v_new.has_sugar,
         has_extras = v_new.has_extras, icon = v_new.icon, sort = v_new.sort,
         active = v_new.active, allergens = v_new.allergens, updated_at = now()
   where m.id = v_new.id;
  return v_new.id;
end;
$$;

-- ---- save_option_price -------------------------------------------------------------------
create function public.save_option_price(
  p_code      text,
  p_price_sen integer,
  p_allergens text,
  p_active    boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_allergens text := private.clean_text(p_allergens);
begin
  perform private.require_owner();
  if p_price_sen is null or p_price_sen not between 0 and 10000 then
    perform private.order_error('invalid_menu_item', 'price_sen');
  end if;
  if char_length(v_allergens) > 120 then
    perform private.order_error('invalid_menu_item', 'allergens');
  end if;
  if p_active is null then
    perform private.order_error('invalid_menu_item', 'active');
  end if;
  update public.option_prices
     set price_sen = p_price_sen, allergens = v_allergens, active = p_active
   where code = p_code;
  if not found then
    perform private.order_error('invalid_menu_item', 'code');
  end if;
end;
$$;

-- ---- save_shop_settings --------------------------------------------------------------------
-- Not here on purpose: halal text and certificate number (a legal claim), timezone, order
-- prefix, retention, gateway name.
create function public.save_shop_settings(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_set  public.settings%rowtype;
  v_key  text;
  v_val  jsonb;
  v_text text;
begin
  perform private.require_owner();
  if p is null or jsonb_typeof(p) <> 'object' then
    perform private.order_error('invalid_settings');
  end if;

  select * into v_set from public.settings s where s.id for update;
  if not found then
    perform private.order_error('invalid_settings', 'missing');
  end if;

  for v_key, v_val in select e.key, e.value from jsonb_each(p) e loop
    if v_key = 'online_hours' then
      if jsonb_typeof(v_val) = 'null' then
        v_set.online_hours := null;
        continue;
      end if;
      if jsonb_typeof(v_val) <> 'object' then
        perform private.order_error('invalid_settings', v_key);
      end if;
      -- a day that is not sent is a closed day; stored with all seven keys
      v_val := '{"1":null,"2":null,"3":null,"4":null,"5":null,"6":null,"7":null}'::jsonb || v_val;
      if not private.valid_online_hours(v_val) then
        perform private.order_error('invalid_settings', v_key);
      end if;
      v_set.online_hours := v_val;
      continue;
    end if;

    if v_key not in ('business_name', 'opening_hours', 'location', 'location_url', 'contact_phone') then
      perform private.order_error('invalid_settings', 'unexpected field');
    end if;
    if jsonb_typeof(v_val) not in ('string', 'null') then
      perform private.order_error('invalid_settings', v_key);
    end if;

    if v_key = 'opening_hours' then
      -- the one text that may have line breaks: clean each line, drop empty ones
      select string_agg(l.t, E'\n' order by l.n) into v_text
        from (select private.clean_text(x.t) as t, x.n
                from regexp_split_to_table(v_val #>> '{}', E'\r\n|\r|\n') with ordinality x(t, n)) l
       where l.t is not null;
    else
      v_text := private.clean_text(v_val #>> '{}');
    end if;

    if (v_key = 'business_name' and (v_text is null or char_length(v_text) > 80))
       or (v_key = 'opening_hours' and char_length(v_text) > 240)
       or (v_key = 'location' and char_length(v_text) > 200)
       or (v_key = 'location_url'
           and (char_length(v_text) > 500 or v_text !~ '^https://[^\s"''<>\\]+$'))
       or (v_key = 'contact_phone' and v_text !~ '^\+?[0-9][0-9 ()-]{5,22}$')
    then
      perform private.order_error('invalid_settings', v_key);
    end if;

    case v_key
      when 'business_name' then v_set.business_name := v_text;
      when 'opening_hours' then v_set.opening_hours := v_text;
      when 'location'      then v_set.location      := v_text;
      when 'location_url'  then v_set.location_url  := v_text;
      when 'contact_phone' then v_set.contact_phone := v_text;
    end case;
  end loop;

  update public.settings s
     set business_name = v_set.business_name, online_hours = v_set.online_hours,
         opening_hours = v_set.opening_hours, location = v_set.location,
         location_url = v_set.location_url, contact_phone = v_set.contact_phone,
         updated_at = now()
   where s.id;
end;
$$;

-- ---- grants (explicit; default privileges were revoked) --------------------------------
revoke all on function public.save_menu_item(jsonb) from public, anon;
revoke all on function public.save_option_price(text, integer, text, boolean) from public, anon;
revoke all on function public.save_shop_settings(jsonb) from public, anon;
grant execute on function public.save_menu_item(jsonb) to authenticated;
grant execute on function public.save_option_price(text, integer, text, boolean) to authenticated;
grant execute on function public.save_shop_settings(jsonb) to authenticated;
