-- Placeholder seed menu copied from the clickable prototype (41 items).
-- Money is integer sen: RM 12.00 = 1200. Regenerate/edit freely; prices are read from the DB at order time.
-- Safe to re-run: upserts by id.

insert into public.settings (id, business_name, online_paused, timezone, order_prefix)
values (true, 'Kopi Kinari (placeholder)', false, 'Asia/Kuala_Lumpur', 'A')
on conflict (id) do update set business_name = excluded.business_name, timezone = excluded.timezone;

insert into public.categories (id, name, name_i18n, sort) values
  ('coffee', 'Coffee', '{"zh": "咖啡", "ms": "Kopi"}'::jsonb, 10),
  ('noncoffee', 'Non-coffee', '{"zh": "非咖啡", "ms": "Bukan kopi"}'::jsonb, 20),
  ('tea', 'Tea', '{"zh": "茶", "ms": "Teh"}'::jsonb, 30),
  ('special', 'Specials & Seasonal', '{"zh": "特饮与季节限定", "ms": "Istimewa & Bermusim"}'::jsonb, 40),
  ('pastry', 'Pastry & Snacks', '{"zh": "糕点小吃", "ms": "Pastri & Snek"}'::jsonb, 50),
  ('addon', 'Add-ons', '{"zh": "加料", "ms": "Tambahan"}'::jsonb, 60)
on conflict (id) do update set name = excluded.name, name_i18n = excluded.name_i18n, sort = excluded.sort;

-- Option surcharges (iced +RM1, large +RM2, extras).
insert into public.option_prices (code, kind, label, price_sen, sort) values
  ('iced',       'temp',  'Iced',        100, 10),
  ('large',      'size',  'Large',       200, 20),
  ('extra_shot', 'extra', 'Extra shot',  200, 30),
  ('oat_milk',   'extra', 'Oat milk',    200, 40),
  ('vanilla',    'extra', 'Vanilla',     150, 50),
  ('hazelnut',   'extra', 'Hazelnut',    150, 60)
on conflict (code) do update set kind = excluded.kind, label = excluded.label, price_sen = excluded.price_sen, sort = excluded.sort;

insert into public.menu_items
  (id, category_id, name, description, i18n, price_sen, has_temp, iced_only, has_size, has_sugar, has_extras, icon, sold_out, sort)
values
  ('espresso', 'coffee', 'Espresso', 'A short, syrupy double shot.', '{"zh": {"name": "意式浓缩"}}'::jsonb, 700, false, false, false, false, true, 'shot', false, 10),
  ('americano', 'coffee', 'Americano', 'Double shot and water. Clean and bright.', '{"zh": {"name": "美式咖啡"}}'::jsonb, 900, true, false, true, true, true, 'cup', false, 20),
  ('latte', 'coffee', 'Latte', 'Double shot with silky steamed milk.', '{"zh": {"name": "拿铁"}}'::jsonb, 1200, true, false, true, true, true, 'latte', false, 30),
  ('cappuccino', 'coffee', 'Cappuccino', 'Espresso, milk and a deep cap of foam.', '{"zh": {"name": "卡布奇诺"}}'::jsonb, 1100, true, false, true, true, true, 'latte', false, 40),
  ('flatwhite', 'coffee', 'Flat White', 'Ristretto with thin, velvety milk.', '{"zh": {"name": "澳白"}}'::jsonb, 1200, true, false, false, true, true, 'latte', false, 50),
  ('spanish', 'coffee', 'Spanish Latte', 'Latte sweetened with condensed milk.', '{"zh": {"name": "西班牙拿铁"}}'::jsonb, 1300, true, false, true, true, true, 'latte', false, 60),
  ('mocha', 'coffee', 'Mocha', 'Espresso, dark chocolate and milk.', '{"zh": {"name": "摩卡"}}'::jsonb, 1300, true, false, true, true, true, 'latte', false, 70),
  ('caramel', 'coffee', 'Caramel Latte', 'House caramel, double shot, milk.', '{"zh": {"name": "焦糖拿铁"}}'::jsonb, 1300, true, false, true, true, true, 'latte', false, 80),
  ('kopio', 'coffee', 'Kopi-O', 'Traditional black kopi, local roast.', '{"zh": {"name": "咖啡乌"}}'::jsonb, 500, true, false, true, true, false, 'kopi', false, 90),
  ('kopipeng', 'coffee', 'Kopi Peng', 'Iced kopi with condensed milk.', '{"zh": {"name": "咖啡冰"}}'::jsonb, 650, false, true, true, true, false, 'glass', false, 100),
  ('coldbrew', 'coffee', 'Cold Brew', 'Steeped 18 hours. Smooth, low acidity.', '{"zh": {"name": "冷萃咖啡"}}'::jsonb, 1200, false, true, true, true, false, 'glass', false, 110),
  ('choc', 'noncoffee', 'Chocolate', 'Dark cocoa with steamed milk.', '{"zh": {"name": "巧克力"}}'::jsonb, 1100, true, false, true, true, false, 'choc', false, 10),
  ('matcha', 'noncoffee', 'Matcha Latte', 'Stone-ground matcha whisked into milk.', '{"zh": {"name": "抹茶拿铁"}}'::jsonb, 1400, true, false, true, true, true, 'leaf', false, 20),
  ('hojicha', 'noncoffee', 'Hojicha Latte', 'Roasted green tea. Nutty and gentle.', '{"zh": {"name": "焙茶拿铁"}}'::jsonb, 1400, true, false, true, true, true, 'leaf', false, 30),
  ('milodino', 'noncoffee', 'Milo Dinosaur', 'Iced Milo under a heap of Milo powder.', '{"zh": {"name": "美禄恐龙"}}'::jsonb, 900, false, true, true, true, false, 'glass', false, 40),
  ('strawberry', 'noncoffee', 'Strawberry Milk', 'House strawberry compote, cold milk.', '{"zh": {"name": "草莓牛奶"}}'::jsonb, 1200, false, true, true, true, false, 'glass', false, 50),
  ('yuzu', 'noncoffee', 'Yuzu Sparkling', 'Yuzu, soda and a little honey.', '{"zh": {"name": "柚子气泡饮"}}'::jsonb, 1100, false, true, true, false, false, 'sparkle', false, 60),
  ('tehtarik', 'tea', 'Teh Tarik', 'Pulled milk tea, frothy and strong.', '{"zh": {"name": "拉茶"}}'::jsonb, 500, true, false, true, true, false, 'kopi', false, 10),
  ('tehlimau', 'tea', 'Teh-O Limau', 'Black tea with fresh lime.', '{"zh": {"name": "青柠乌茶"}}'::jsonb, 600, true, false, true, true, false, 'lemon', false, 20),
  ('earlgrey', 'tea', 'Earl Grey', 'Bergamot black tea, with or without milk.', '{"zh": {"name": "伯爵茶"}}'::jsonb, 800, true, false, false, true, false, 'pot', false, 30),
  ('jasmine', 'tea', 'Jasmine Green Tea', 'Light, floral green tea.', '{"zh": {"name": "茉莉绿茶"}}'::jsonb, 800, true, false, false, true, false, 'teacup', false, 40),
  ('peach', 'tea', 'Peach Oolong', 'Oolong with white peach.', '{"zh": {"name": "蜜桃乌龙"}}'::jsonb, 1000, false, true, true, true, false, 'glass', false, 50),
  ('tehc3', 'tea', 'Teh C Peng Special', 'Gula melaka, evaporated milk and tea.', '{"zh": {"name": "三层茶"}}'::jsonb, 800, false, true, false, true, false, 'layers', false, 60),
  ('gulamelaka', 'special', 'Gula Melaka Latte', 'Melaka palm sugar, double shot, milk.', '{"zh": {"name": "椰糖拿铁"}}'::jsonb, 1400, true, false, true, true, true, 'latte', false, 10),
  ('pandan', 'special', 'Pandan Coconut Latte', 'Fresh pandan, coconut milk, espresso.', '{"zh": {"name": "香兰椰子拿铁"}}'::jsonb, 1400, true, false, true, true, true, 'latte', false, 20),
  ('orangeamer', 'special', 'Orange Americano', 'Fresh orange juice topped with espresso.', '{"zh": {"name": "橙子美式"}}'::jsonb, 1300, false, true, true, true, false, 'glass', false, 30),
  ('coconutcb', 'special', 'Coconut Cold Brew', 'Cold brew over young coconut water.', '{"zh": {"name": "椰子冷萃"}}'::jsonb, 1400, false, true, true, false, false, 'glass', false, 40),
  ('seasalt', 'special', 'Sea Salt Caramel Latte', 'December only. Salted cream on top.', '{"zh": {"name": "海盐焦糖拿铁"}}'::jsonb, 1500, true, false, true, true, true, 'latte', false, 50),
  ('croissant', 'pastry', 'Butter Croissant', 'Baked every morning. Flaky, all butter.', '{"zh": {"name": "牛油可颂"}}'::jsonb, 800, false, false, false, false, false, 'croissant', false, 10),
  ('almond', 'pastry', 'Almond Croissant', 'Twice-baked with almond cream.', '{"zh": {"name": "杏仁可颂"}}'::jsonb, 1100, false, false, false, false, false, 'croissant', true, 20),
  ('painchoc', 'pastry', 'Pain au Chocolat', 'Two bars of dark chocolate inside.', '{"zh": {"name": "巧克力面包"}}'::jsonb, 1000, false, false, false, false, false, 'croissant', false, 30),
  ('banana', 'pastry', 'Banana Bread', 'Pisang emas, brown sugar, walnut.', '{"zh": {"name": "香蕉蛋糕"}}'::jsonb, 700, false, false, false, false, false, 'loaf', false, 40),
  ('kaya', 'pastry', 'Kaya Butter Toast', 'Grilled bread, kaya and cold butter.', '{"zh": {"name": "咖椰牛油吐司"}}'::jsonb, 600, false, false, false, false, false, 'toast', false, 50),
  ('currypuff', 'pastry', 'Curry Puff', 'Spiral pastry, potato and chicken curry.', '{"zh": {"name": "咖喱角"}}'::jsonb, 400, false, false, false, false, false, 'puff', false, 60),
  ('cookie', 'pastry', 'Chocolate Chip Cookie', 'Brown butter and sea salt.', '{"zh": {"name": "巧克力曲奇"}}'::jsonb, 600, false, false, false, false, false, 'cookie', false, 70),
  ('basque', 'pastry', 'Basque Burnt Cheesecake', 'Caramelised top, soft centre.', '{"zh": {"name": "巴斯克芝士蛋糕"}}'::jsonb, 1400, false, false, false, false, false, 'cake', false, 80),
  ('xshot', 'addon', 'Extra espresso shot', 'For any drink. Say which one in Notes.', '{"zh": {"name": "加一份浓缩"}}'::jsonb, 200, false, false, false, false, false, 'shot', false, 10),
  ('oat', 'addon', 'Oat milk', 'Swap in for any milk drink.', '{"zh": {"name": "燕麦奶"}}'::jsonb, 200, false, false, false, false, false, 'bottle', false, 20),
  ('vanilla', 'addon', 'Vanilla syrup', 'One pump, for any drink.', '{"zh": {"name": "香草糖浆"}}'::jsonb, 150, false, false, false, false, false, 'bottle', false, 30),
  ('hazel', 'addon', 'Hazelnut syrup', 'One pump, for any drink.', '{"zh": {"name": "榛果糖浆"}}'::jsonb, 150, false, false, false, false, false, 'bottle', false, 40),
  ('eggs', 'addon', 'Soft-boiled eggs (2)', 'With soy sauce and white pepper.', '{"zh": {"name": "半生熟蛋（2颗）"}}'::jsonb, 300, false, false, false, false, false, 'egg', false, 50)
on conflict (id) do update set
  category_id = excluded.category_id, name = excluded.name, description = excluded.description,
  i18n = excluded.i18n, price_sen = excluded.price_sen, has_temp = excluded.has_temp,
  iced_only = excluded.iced_only, has_size = excluded.has_size, has_sugar = excluded.has_sugar,
  has_extras = excluded.has_extras, icon = excluded.icon, sort = excluded.sort, updated_at = now();

-- "Popular" row at the top of the menu: a handful of everyday picks (owner can change it
-- in the staff Menu tab). Kept as its own statement so re-running the seed resets it.
update public.menu_items
   set featured = (id in ('kopio', 'latte', 'americano', 'tehtarik', 'croissant'));
