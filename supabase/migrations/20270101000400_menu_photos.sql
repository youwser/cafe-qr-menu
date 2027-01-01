-- The owner adds menu photos from the iPad.
--   * bucket menu-photos: public to read (they are on the public menu), JPEG/WebP, 400 KB.
--     The app shrinks a photo before sending it, which also drops its location data.
--   * only the owner can list, add or remove photos; nobody replaces one (each upload has a
--     new name, so phones never show an old copy).
--   * save_menu_item accepts image_url.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('menu-photos', 'menu-photos', true, 409600, array['image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy menu_photos_owner_select on storage.objects for select to authenticated
  using (bucket_id = 'menu-photos'
         and (select auth.jwt()) -> 'app_metadata' ->> 'role' = 'owner');
create policy menu_photos_owner_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'menu-photos'
              and name ~ '^[a-z0-9_-]{1,80}\.(jpg|webp)$'
              and (select auth.jwt()) -> 'app_metadata' ->> 'role' = 'owner');
create policy menu_photos_owner_delete on storage.objects for delete to authenticated
  using (bucket_id = 'menu-photos'
         and (select auth.jwt()) -> 'app_metadata' ->> 'role' = 'owner');

CREATE OR REPLACE FUNCTION public.save_menu_item(p_item jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      when v_key = 'image_url' then
        -- NULL removes the photo. Otherwise only a photo in the shop's own folder; a link
        -- already there (typed in SQL) may stay as it is.
        if jsonb_typeof(v_val) not in ('string', 'null')
           or ((v_val #>> '{}') is distinct from v_old.image_url
               and (v_val #>> '{}') !~ '^https://[a-z0-9.-]+/storage/v1/object/public/menu-photos/[a-z0-9_-]{1,80}\.(jpg|webp)$')
        then
          perform private.order_error('invalid_menu_item', v_key);
        end if;
        v_new.image_url := v_val #>> '{}';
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
       has_sugar, has_extras, icon, sort, active, allergens, image_url)
    values
      (v_new.id, v_new.category_id, v_new.name, v_new.description, v_new.i18n, v_new.price_sen,
       v_new.has_temp, v_new.iced_only, v_new.has_size, v_new.has_sugar, v_new.has_extras,
       v_new.icon, v_new.sort, v_new.active, v_new.allergens, v_new.image_url);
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
         active = v_new.active, allergens = v_new.allergens,
         image_url = v_new.image_url, updated_at = now()
   where m.id = v_new.id;
  return v_new.id;
end;
$function$
;
