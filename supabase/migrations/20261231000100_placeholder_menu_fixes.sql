-- Placeholder menu, databases seeded before 31 Dec 2026 (seed.sql only fills empty tables):
--  * hazelnut syrup sold on its own had no nut warning, unlike the hazelnut extra;
--  * soft-boiled eggs are a snack, not a drink add-on.
-- "(placeholder)" as in the seed: the release check blocks launch until the owner confirms.
-- Only touches rows still as they were seeded, so nothing the owner typed is changed.
update public.menu_items
   set allergens = 'Nuts (hazelnut) (placeholder)', updated_at = now()
 where id = 'hazel' and name = 'Hazelnut syrup' and allergens is null;

update public.menu_items
   set allergens = 'Oats (gluten) (placeholder)', updated_at = now()
 where id = 'oat' and name = 'Oat milk' and (allergens is null or allergens = 'Oats (placeholder)');

update public.menu_items m
   set category_id = 'pastry', sort = 90, updated_at = now()
 where m.id = 'eggs' and m.name = 'Soft-boiled eggs (2)' and m.category_id = 'addon'
   and exists (select 1 from public.categories c where c.id = 'pastry');
