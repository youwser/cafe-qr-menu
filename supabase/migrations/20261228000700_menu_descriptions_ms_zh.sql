-- =============================================================================
-- Malay and Chinese descriptions (and allergens of two extras) for a database that already
-- has the placeholder menu. seed.sql is insert-only, so it cannot add them there; on a new
-- database this file finds no rows and seed.sql brings the same text.
-- Only touches an item whose English description is still the placeholder one, and only
-- fills what is missing: nothing the owner wrote is changed.
-- NOT applied to the live project by this branch (the project manager applies it).
-- =============================================================================
update public.menu_items m
   set i18n = m.i18n
     || jsonb_build_object(
          'zh', jsonb_build_object('description', v.zh) || coalesce(m.i18n -> 'zh', '{}'::jsonb),
          'ms', jsonb_build_object('description', v.ms) || coalesce(m.i18n -> 'ms', '{}'::jsonb)),
       updated_at = now()
from (values
  ('espresso', 'A short, syrupy double shot.', 'Dua syot pekat, kaya rasa.', '双份浓缩，小杯浓郁。'),
  ('americano', 'Double shot and water. Clean and bright.', 'Dua syot espresso dan air. Ringan dan segar.', '双份浓缩加水，清爽明亮。'),
  ('latte', 'Double shot with silky steamed milk.', 'Dua syot espresso dengan susu panas yang lembut.', '双份浓缩加上绵滑热奶。'),
  ('cappuccino', 'Espresso, milk and a deep cap of foam.', 'Espresso, susu dan buih susu yang tebal.', '浓缩咖啡、牛奶和厚厚的奶泡。'),
  ('flatwhite', 'Ristretto with thin, velvety milk.', 'Ristretto dengan susu halus seperti baldu.', '短萃浓缩配上细滑薄奶泡。'),
  ('spanish', 'Latte sweetened with condensed milk.', 'Latte yang dimaniskan dengan susu pekat.', '加炼奶的香甜拿铁。'),
  ('mocha', 'Espresso, dark chocolate and milk.', 'Espresso, coklat gelap dan susu.', '浓缩咖啡、黑巧克力和牛奶。'),
  ('caramel', 'House caramel, double shot, milk.', 'Karamel buatan sendiri, dua syot espresso, susu.', '自制焦糖、双份浓缩和牛奶。'),
  ('kopio', 'Traditional black kopi, local roast.', 'Kopi hitam tradisional, biji sangai tempatan.', '传统黑咖啡，本地烘焙。'),
  ('kopipeng', 'Iced kopi with condensed milk.', 'Kopi ais dengan susu pekat.', '加炼奶的冰咖啡。'),
  ('coldbrew', 'Steeped 18 hours. Smooth, low acidity.', 'Direndam 18 jam. Lembut, kurang masam.', '冷泡18小时，顺口不酸。'),
  ('choc', 'Dark cocoa with steamed milk.', 'Koko pekat dengan susu panas.', '香浓可可加热牛奶。'),
  ('matcha', 'Stone-ground matcha whisked into milk.', 'Matcha kisaran batu, dipukul bersama susu.', '石磨抹茶，与牛奶一起打匀。'),
  ('hojicha', 'Roasted green tea. Nutty and gentle.', 'Teh hijau sangai. Rasa lembut seperti kekacang.', '烘焙绿茶，带坚果香，口感温和。'),
  ('milodino', 'Iced Milo under a heap of Milo powder.', 'Milo ais dengan timbunan serbuk Milo.', '冰美禄，上面加满美禄粉。'),
  ('strawberry', 'House strawberry compote, cold milk.', 'Kompot strawberi buatan sendiri, susu sejuk.', '自制草莓果酱加冰牛奶。'),
  ('yuzu', 'Yuzu, soda and a little honey.', 'Yuzu, soda dan sedikit madu.', '日本柚子、苏打水和少许蜂蜜。'),
  ('tehtarik', 'Pulled milk tea, frothy and strong.', 'Teh susu ditarik, berbuih dan kaw.', '手拉奶茶，泡沫多，茶味浓。'),
  ('tehlimau', 'Black tea with fresh lime.', 'Teh O dengan limau segar.', '红茶加新鲜青柠。'),
  ('earlgrey', 'Bergamot black tea, with or without milk.', 'Teh hitam bergamot, dengan atau tanpa susu.', '佛手柑红茶，可加奶或不加奶。'),
  ('jasmine', 'Light, floral green tea.', 'Teh hijau ringan dengan haruman bunga.', '清淡绿茶，带茉莉花香。'),
  ('peach', 'Oolong with white peach.', 'Teh oolong dengan pic putih.', '乌龙茶加白桃。'),
  ('tehc3', 'Gula melaka, evaporated milk and tea.', 'Gula melaka, susu cair dan teh.', '马六甲椰糖、淡奶和茶。'),
  ('gulamelaka', 'Melaka palm sugar, double shot, milk.', 'Gula melaka, dua syot espresso, susu.', '马六甲椰糖、双份浓缩和牛奶。'),
  ('pandan', 'Fresh pandan, coconut milk, espresso.', 'Pandan segar, santan, espresso.', '新鲜香兰、椰浆和浓缩咖啡。'),
  ('orangeamer', 'Fresh orange juice topped with espresso.', 'Jus oren segar dengan espresso di atas.', '鲜橙汁，上面加浓缩咖啡。'),
  ('coconutcb', 'Cold brew over young coconut water.', 'Cold brew dengan air kelapa muda.', '冷萃咖啡加嫩椰水。'),
  ('seasalt', 'December only. Salted cream on top.', 'Disember sahaja. Krim masin di atas.', '12月限定，上面加海盐奶盖。'),
  ('croissant', 'Baked every morning. Flaky, all butter.', 'Dibakar setiap pagi. Rangup, mentega tulen.', '每天早上新鲜烘烤，酥脆，全牛油制作。'),
  ('almond', 'Twice-baked with almond cream.', 'Dibakar dua kali dengan krim badam.', '加杏仁奶油，二次烘烤。'),
  ('painchoc', 'Two bars of dark chocolate inside.', 'Dua batang coklat gelap di dalam.', '里面有两条黑巧克力。'),
  ('banana', 'Pisang emas, brown sugar, walnut.', 'Pisang emas, gula perang, walnut.', '黄金蕉、黑糖和核桃。'),
  ('kaya', 'Grilled bread, kaya and cold butter.', 'Roti bakar, kaya dan mentega sejuk.', '烤面包配咖椰和冰牛油。'),
  ('currypuff', 'Spiral pastry, potato and chicken curry.', 'Karipap pusing, inti kari ayam dan kentang.', '螺旋酥皮，马铃薯咖喱鸡馅。'),
  ('cookie', 'Brown butter and sea salt.', 'Mentega perang dan garam laut.', '焦香牛油和海盐。'),
  ('basque', 'Caramelised top, soft centre.', 'Atas berkaramel, tengah lembut.', '表面焦香，中间软滑。'),
  ('xshot', 'For any drink. Say which one in Notes.', 'Untuk mana-mana minuman. Tulis yang mana di Nota.', '任何饮料都可加，请在备注写明加在哪一杯。'),
  ('oat', 'Swap in for any milk drink.', 'Ganti susu dalam mana-mana minuman bersusu.', '任何含奶饮料都可换成燕麦奶。'),
  ('vanilla', 'One pump, for any drink.', 'Satu pam, untuk mana-mana minuman.', '一泵，任何饮料都可加。'),
  ('hazel', 'One pump, for any drink.', 'Satu pam, untuk mana-mana minuman.', '一泵，任何饮料都可加。'),
  ('eggs', 'With soy sauce and white pepper.', 'Dengan kicap dan serbuk lada putih.', '配酱油和白胡椒粉。')
) as v(id, description, ms, zh)
where m.id = v.id and m.description = v.description;

-- PLACEHOLDER: the owner must check these against the carton / bottle.
update public.option_prices o set allergens = v.allergens
from (values ('oat_milk', 'Oat milk', 'Oats (gluten)'), ('hazelnut', 'Hazelnut', 'Nuts (hazelnut)'))
  as v(code, label, allergens)
where o.code = v.code and o.label = v.label and o.allergens is null;
