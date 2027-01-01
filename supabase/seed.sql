-- Placeholder seed menu copied from the clickable prototype (41 items).
-- Money is integer sen: RM 12.00 = 1200. Prices are read from the DB at order time.
--
-- INSERT ONLY. Each table is filled only while it is still EMPTY, so running this file
-- again never changes, resets or re-adds anything: not prices, names, allergens, Popular
-- picks or settings the owner has edited, and no placeholder item comes back into a real
-- menu. To start over, empty the tables yourself first.

insert into public.settings (id, business_name, online_paused, timezone, order_prefix)
values (true, 'Kopi Kinari (placeholder)', false, 'Asia/Kuala_Lumpur', 'A')
on conflict (id) do nothing;

insert into public.categories (id, name, name_i18n, sort)
select v.* from (values
  ('coffee', 'Coffee', '{"zh": "咖啡", "ms": "Kopi"}'::jsonb, 10),
  ('noncoffee', 'Non-coffee', '{"zh": "非咖啡", "ms": "Bukan kopi"}'::jsonb, 20),
  ('tea', 'Tea', '{"zh": "茶", "ms": "Teh"}'::jsonb, 30),
  ('special', 'Specials & Seasonal', '{"zh": "特饮与季节限定", "ms": "Istimewa & Bermusim"}'::jsonb, 40),
  ('pastry', 'Pastry & Snacks', '{"zh": "糕点小吃", "ms": "Pastri & Snek"}'::jsonb, 50),
  ('addon', 'Add-ons', '{"zh": "加料", "ms": "Tambahan"}'::jsonb, 60)
) as v(id, name, name_i18n, sort)
where not exists (select 1 from public.categories);

-- Option surcharges (iced +RM1, large +RM2, extras).
-- PLACEHOLDER allergens for the two extras that obviously have one: the owner must check
-- them against the bottle / carton.
insert into public.option_prices (code, kind, label, price_sen, sort, allergens)
select v.*, a.allergens from (values
  ('iced',       'temp',  'Iced',        100, 10),
  ('large',      'size',  'Large',       200, 20),
  ('extra_shot', 'extra', 'Extra shot',  200, 30),
  ('oat_milk',   'extra', 'Oat milk',    200, 40),
  ('vanilla',    'extra', 'Vanilla',     150, 50),
  ('hazelnut',   'extra', 'Hazelnut',    150, 60)
) as v(code, kind, label, price_sen, sort)
left join (values
  ('oat_milk', 'Oats (gluten)'),
  ('hazelnut', 'Nuts (hazelnut)')
) as a(code, allergens) on a.code = v.code
where not exists (select 1 from public.option_prices);

-- The menu. Three lists joined by id: the items (last column: the everyday picks for the
-- "Popular" row), their Malay / Chinese descriptions, and placeholder allergens.
insert into public.menu_items
  (id, category_id, name, description, i18n, price_sen, has_temp, iced_only, has_size, has_sugar, has_extras, icon, sold_out, sort, featured, allergens)
select v.id, v.category_id, v.name, v.description,
       jsonb_build_object(
         'zh', (v.i18n -> 'zh') || jsonb_build_object('description', t.zh),
         'ms', jsonb_build_object('description', t.ms)),
       v.price_sen, v.has_temp, v.iced_only, v.has_size, v.has_sugar, v.has_extras,
       v.icon, v.sold_out, v.sort, v.featured,
       a.allergens || ' (placeholder)'
from (values
  ('espresso', 'coffee', 'Espresso', 'A short, syrupy double shot.', '{"zh": {"name": "意式浓缩"}}'::jsonb, 700, false, false, false, false, true, 'shot', false, 10, false),
  ('americano', 'coffee', 'Americano', 'Double shot and water. Clean and bright.', '{"zh": {"name": "美式咖啡"}}'::jsonb, 900, true, false, true, true, true, 'cup', false, 20, true),
  ('latte', 'coffee', 'Latte', 'Double shot with silky steamed milk.', '{"zh": {"name": "拿铁"}}'::jsonb, 1200, true, false, true, true, true, 'latte', false, 30, true),
  ('cappuccino', 'coffee', 'Cappuccino', 'Espresso, milk and a deep cap of foam.', '{"zh": {"name": "卡布奇诺"}}'::jsonb, 1100, true, false, true, true, true, 'latte', false, 40, false),
  ('flatwhite', 'coffee', 'Flat White', 'Ristretto with thin, velvety milk.', '{"zh": {"name": "澳白"}}'::jsonb, 1200, true, false, false, true, true, 'latte', false, 50, false),
  ('spanish', 'coffee', 'Spanish Latte', 'Latte sweetened with condensed milk.', '{"zh": {"name": "西班牙拿铁"}}'::jsonb, 1300, true, false, true, true, true, 'latte', false, 60, false),
  ('mocha', 'coffee', 'Mocha', 'Espresso, dark chocolate and milk.', '{"zh": {"name": "摩卡"}}'::jsonb, 1300, true, false, true, true, true, 'latte', false, 70, false),
  ('caramel', 'coffee', 'Caramel Latte', 'House caramel, double shot, milk.', '{"zh": {"name": "焦糖拿铁"}}'::jsonb, 1300, true, false, true, true, true, 'latte', false, 80, false),
  ('kopio', 'coffee', 'Kopi-O', 'Traditional black kopi, local roast.', '{"zh": {"name": "咖啡乌"}}'::jsonb, 500, true, false, true, true, false, 'kopi', false, 90, true),
  ('kopipeng', 'coffee', 'Kopi Peng', 'Iced kopi with condensed milk.', '{"zh": {"name": "咖啡冰"}}'::jsonb, 650, false, true, true, true, false, 'glass', false, 100, false),
  ('coldbrew', 'coffee', 'Cold Brew', 'Steeped 18 hours. Smooth, low acidity.', '{"zh": {"name": "冷萃咖啡"}}'::jsonb, 1200, false, true, true, true, false, 'glass', false, 110, false),
  ('choc', 'noncoffee', 'Chocolate', 'Dark cocoa with steamed milk.', '{"zh": {"name": "巧克力"}}'::jsonb, 1100, true, false, true, true, false, 'choc', false, 10, false),
  ('matcha', 'noncoffee', 'Matcha Latte', 'Stone-ground matcha whisked into milk.', '{"zh": {"name": "抹茶拿铁"}}'::jsonb, 1400, true, false, true, true, true, 'leaf', false, 20, false),
  ('hojicha', 'noncoffee', 'Hojicha Latte', 'Roasted green tea. Nutty and gentle.', '{"zh": {"name": "焙茶拿铁"}}'::jsonb, 1400, true, false, true, true, true, 'leaf', false, 30, false),
  ('milodino', 'noncoffee', 'Milo Dinosaur', 'Iced Milo under a heap of Milo powder.', '{"zh": {"name": "美禄恐龙"}}'::jsonb, 900, false, true, true, true, false, 'glass', false, 40, false),
  ('strawberry', 'noncoffee', 'Strawberry Milk', 'House strawberry compote, cold milk.', '{"zh": {"name": "草莓牛奶"}}'::jsonb, 1200, false, true, true, true, false, 'glass', false, 50, false),
  ('yuzu', 'noncoffee', 'Yuzu Sparkling', 'Yuzu, soda and a little honey.', '{"zh": {"name": "柚子气泡饮"}}'::jsonb, 1100, false, true, true, false, false, 'sparkle', false, 60, false),
  ('tehtarik', 'tea', 'Teh Tarik', 'Pulled milk tea, frothy and strong.', '{"zh": {"name": "拉茶"}}'::jsonb, 500, true, false, true, true, false, 'kopi', false, 10, true),
  ('tehlimau', 'tea', 'Teh-O Limau', 'Black tea with fresh lime.', '{"zh": {"name": "青柠乌茶"}}'::jsonb, 600, true, false, true, true, false, 'lemon', false, 20, false),
  ('earlgrey', 'tea', 'Earl Grey', 'Bergamot black tea, with or without milk.', '{"zh": {"name": "伯爵茶"}}'::jsonb, 800, true, false, false, true, false, 'pot', false, 30, false),
  ('jasmine', 'tea', 'Jasmine Green Tea', 'Light, floral green tea.', '{"zh": {"name": "茉莉绿茶"}}'::jsonb, 800, true, false, false, true, false, 'teacup', false, 40, false),
  ('peach', 'tea', 'Peach Oolong', 'Oolong with white peach.', '{"zh": {"name": "蜜桃乌龙"}}'::jsonb, 1000, false, true, true, true, false, 'glass', false, 50, false),
  ('tehc3', 'tea', 'Teh C Peng Special', 'Gula melaka, evaporated milk and tea.', '{"zh": {"name": "三层茶"}}'::jsonb, 800, false, true, false, true, false, 'layers', false, 60, false),
  ('gulamelaka', 'special', 'Gula Melaka Latte', 'Melaka palm sugar, double shot, milk.', '{"zh": {"name": "椰糖拿铁"}}'::jsonb, 1400, true, false, true, true, true, 'latte', false, 10, false),
  ('pandan', 'special', 'Pandan Coconut Latte', 'Fresh pandan, coconut milk, espresso.', '{"zh": {"name": "香兰椰子拿铁"}}'::jsonb, 1400, true, false, true, true, true, 'latte', false, 20, false),
  ('orangeamer', 'special', 'Orange Americano', 'Fresh orange juice topped with espresso.', '{"zh": {"name": "橙子美式"}}'::jsonb, 1300, false, true, true, true, false, 'glass', false, 30, false),
  ('coconutcb', 'special', 'Coconut Cold Brew', 'Cold brew over young coconut water.', '{"zh": {"name": "椰子冷萃"}}'::jsonb, 1400, false, true, true, false, false, 'glass', false, 40, false),
  ('seasalt', 'special', 'Sea Salt Caramel Latte', 'December only. Salted cream on top.', '{"zh": {"name": "海盐焦糖拿铁"}}'::jsonb, 1500, true, false, true, true, true, 'latte', false, 50, false),
  ('croissant', 'pastry', 'Butter Croissant', 'Baked every morning. Flaky, all butter.', '{"zh": {"name": "牛油可颂"}}'::jsonb, 800, false, false, false, false, false, 'croissant', false, 10, true),
  ('almond', 'pastry', 'Almond Croissant', 'Twice-baked with almond cream.', '{"zh": {"name": "杏仁可颂"}}'::jsonb, 1100, false, false, false, false, false, 'croissant', true, 20, false),
  ('painchoc', 'pastry', 'Pain au Chocolat', 'Two bars of dark chocolate inside.', '{"zh": {"name": "巧克力面包"}}'::jsonb, 1000, false, false, false, false, false, 'croissant', false, 30, false),
  ('banana', 'pastry', 'Banana Bread', 'Pisang emas, brown sugar, walnut.', '{"zh": {"name": "香蕉蛋糕"}}'::jsonb, 700, false, false, false, false, false, 'loaf', false, 40, false),
  ('kaya', 'pastry', 'Kaya Butter Toast', 'Grilled bread, kaya and cold butter.', '{"zh": {"name": "咖椰牛油吐司"}}'::jsonb, 600, false, false, false, false, false, 'toast', false, 50, false),
  ('currypuff', 'pastry', 'Curry Puff', 'Spiral pastry, potato and chicken curry.', '{"zh": {"name": "咖喱角"}}'::jsonb, 400, false, false, false, false, false, 'puff', false, 60, false),
  ('cookie', 'pastry', 'Chocolate Chip Cookie', 'Brown butter and sea salt.', '{"zh": {"name": "巧克力曲奇"}}'::jsonb, 600, false, false, false, false, false, 'cookie', false, 70, false),
  ('basque', 'pastry', 'Basque Burnt Cheesecake', 'Caramelised top, soft centre.', '{"zh": {"name": "巴斯克芝士蛋糕"}}'::jsonb, 1400, false, false, false, false, false, 'cake', false, 80, false),
  ('xshot', 'addon', 'Extra espresso shot', 'For any drink. Say which one in Notes.', '{"zh": {"name": "加一份浓缩"}}'::jsonb, 200, false, false, false, false, false, 'shot', false, 10, false),
  ('oat', 'addon', 'Oat milk', 'Swap in for any milk drink.', '{"zh": {"name": "燕麦奶"}}'::jsonb, 200, false, false, false, false, false, 'bottle', false, 20, false),
  ('vanilla', 'addon', 'Vanilla syrup', 'One pump, for any drink.', '{"zh": {"name": "香草糖浆"}}'::jsonb, 150, false, false, false, false, false, 'bottle', false, 30, false),
  ('hazel', 'addon', 'Hazelnut syrup', 'One pump, for any drink.', '{"zh": {"name": "榛果糖浆"}}'::jsonb, 150, false, false, false, false, false, 'bottle', false, 40, false),
  ('eggs', 'pastry', 'Soft-boiled eggs (2)', 'With soy sauce and white pepper.', '{"zh": {"name": "半生熟蛋（2颗）"}}'::jsonb, 300, false, false, false, false, false, 'egg', false, 90, false)
) as v(id, category_id, name, description, i18n, price_sen, has_temp, iced_only, has_size, has_sugar, has_extras, icon, sold_out, sort, featured)
join (values
  ('espresso', 'Dua syot pekat, kaya rasa.', '双份浓缩，小杯浓郁。'),
  ('americano', 'Dua syot espresso dan air. Ringan dan segar.', '双份浓缩加水，清爽明亮。'),
  ('latte', 'Dua syot espresso dengan susu panas yang lembut.', '双份浓缩加上绵滑热奶。'),
  ('cappuccino', 'Espresso, susu dan buih susu yang tebal.', '浓缩咖啡、牛奶和厚厚的奶泡。'),
  ('flatwhite', 'Ristretto dengan susu halus seperti baldu.', '短萃浓缩配上细滑薄奶泡。'),
  ('spanish', 'Latte yang dimaniskan dengan susu pekat.', '加炼奶的香甜拿铁。'),
  ('mocha', 'Espresso, coklat gelap dan susu.', '浓缩咖啡、黑巧克力和牛奶。'),
  ('caramel', 'Karamel buatan sendiri, dua syot espresso, susu.', '自制焦糖、双份浓缩和牛奶。'),
  ('kopio', 'Kopi hitam tradisional, biji sangai tempatan.', '传统黑咖啡，本地烘焙。'),
  ('kopipeng', 'Kopi ais dengan susu pekat.', '加炼奶的冰咖啡。'),
  ('coldbrew', 'Direndam 18 jam. Lembut, kurang masam.', '冷泡18小时，顺口不酸。'),
  ('choc', 'Koko pekat dengan susu panas.', '香浓可可加热牛奶。'),
  ('matcha', 'Matcha kisaran batu, dipukul bersama susu.', '石磨抹茶，与牛奶一起打匀。'),
  ('hojicha', 'Teh hijau sangai. Rasa lembut seperti kekacang.', '烘焙绿茶，带坚果香，口感温和。'),
  ('milodino', 'Milo ais dengan timbunan serbuk Milo.', '冰美禄，上面加满美禄粉。'),
  ('strawberry', 'Kompot strawberi buatan sendiri, susu sejuk.', '自制草莓果酱加冰牛奶。'),
  ('yuzu', 'Yuzu, soda dan sedikit madu.', '日本柚子、苏打水和少许蜂蜜。'),
  ('tehtarik', 'Teh susu ditarik, berbuih dan kaw.', '手拉奶茶，泡沫多，茶味浓。'),
  ('tehlimau', 'Teh O dengan limau segar.', '红茶加新鲜青柠。'),
  ('earlgrey', 'Teh hitam bergamot, dengan atau tanpa susu.', '佛手柑红茶，可加奶或不加奶。'),
  ('jasmine', 'Teh hijau ringan dengan haruman bunga.', '清淡绿茶，带茉莉花香。'),
  ('peach', 'Teh oolong dengan pic putih.', '乌龙茶加白桃。'),
  ('tehc3', 'Gula melaka, susu cair dan teh.', '马六甲椰糖、淡奶和茶。'),
  ('gulamelaka', 'Gula melaka, dua syot espresso, susu.', '马六甲椰糖、双份浓缩和牛奶。'),
  ('pandan', 'Pandan segar, santan, espresso.', '新鲜香兰、椰浆和浓缩咖啡。'),
  ('orangeamer', 'Jus oren segar dengan espresso di atas.', '鲜橙汁，上面加浓缩咖啡。'),
  ('coconutcb', 'Cold brew dengan air kelapa muda.', '冷萃咖啡加嫩椰水。'),
  ('seasalt', 'Disember sahaja. Krim masin di atas.', '12月限定，上面加海盐奶盖。'),
  ('croissant', 'Dibakar setiap pagi. Rangup, mentega tulen.', '每天早上新鲜烘烤，酥脆，全牛油制作。'),
  ('almond', 'Dibakar dua kali dengan krim badam.', '加杏仁奶油，二次烘烤。'),
  ('painchoc', 'Dua batang coklat gelap di dalam.', '里面有两条黑巧克力。'),
  ('banana', 'Pisang emas, gula perang, walnut.', '黄金蕉、黑糖和核桃。'),
  ('kaya', 'Roti bakar, kaya dan mentega sejuk.', '烤面包配咖椰和冰牛油。'),
  ('currypuff', 'Karipap pusing, inti kari ayam dan kentang.', '螺旋酥皮，马铃薯咖喱鸡馅。'),
  ('cookie', 'Mentega perang dan garam laut.', '焦香牛油和海盐。'),
  ('basque', 'Atas berkaramel, tengah lembut.', '表面焦香，中间软滑。'),
  ('xshot', 'Untuk mana-mana minuman. Tulis yang mana di Nota.', '任何饮料都可加，请在备注写明加在哪一杯。'),
  ('oat', 'Ganti susu dalam mana-mana minuman bersusu.', '任何含奶饮料都可换成燕麦奶。'),
  ('vanilla', 'Satu pam, untuk mana-mana minuman.', '一泵，任何饮料都可加。'),
  ('hazel', 'Satu pam, untuk mana-mana minuman.', '一泵，任何饮料都可加。'),
  ('eggs', 'Dengan kicap dan serbuk lada putih.', '配酱油和白胡椒粉。')
) as t(id, ms, zh) on t.id = v.id
-- PLACEHOLDER allergens: only the obvious ones from each item's name / description. The
-- owner must check every item against supplier labels and then edit the text. Items not
-- listed stay NULL and show no "Contains" line.
left join (values
  ('latte', 'Milk'), ('cappuccino', 'Milk'), ('flatwhite', 'Milk'), ('spanish', 'Milk'),
  ('mocha', 'Milk'), ('caramel', 'Milk'), ('kopipeng', 'Milk'), ('choc', 'Milk'),
  ('matcha', 'Milk'), ('hojicha', 'Milk'), ('strawberry', 'Milk'), ('tehtarik', 'Milk'),
  ('tehc3', 'Milk'), ('gulamelaka', 'Milk'), ('seasalt', 'Milk'),
  ('croissant', 'Wheat, milk'), ('almond', 'Almond, wheat, milk, egg'),
  ('painchoc', 'Wheat, milk'), ('banana', 'Wheat, egg, walnut'), ('kaya', 'Wheat, egg, milk'),
  ('currypuff', 'Wheat'), ('cookie', 'Wheat, egg, milk'), ('basque', 'Milk, egg'),
  ('oat', 'Oats (gluten)'), ('hazel', 'Nuts (hazelnut)'), ('eggs', 'Egg, soy')
) as a(id, allergens) on a.id = v.id
where not exists (select 1 from public.menu_items);
