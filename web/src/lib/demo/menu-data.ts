/**
 * Demo-mode copy of the placeholder menu in supabase/seed.sql (DEMO BUILDS ONLY).
 * `menu-data.test.ts` fails if this drifts from seed.sql. Money is integer sen.
 */
import type { StaffCategory as DemoCategory, StaffMenuItem as DemoItem } from '#lib/staff/types.ts';
import type { PricingOption } from '#lib/shared.ts';

type DemoOption = PricingOption & { label: string; allergens?: string };

export const DEMO_CATEGORIES: DemoCategory[] = [
  { id: 'coffee', name: 'Coffee', sort: 10, active: true },
  { id: 'noncoffee', name: 'Non-coffee', sort: 20, active: true },
  { id: 'tea', name: 'Tea', sort: 30, active: true },
  { id: 'special', name: 'Specials & Seasonal', sort: 40, active: true },
  { id: 'pastry', name: 'Pastry & Snacks', sort: 50, active: true },
  { id: 'addon', name: 'Add-ons', sort: 60, active: true }
];

export const DEMO_OPTIONS: DemoOption[] = [
  { code: 'iced', kind: 'temp', label: 'Iced', price_sen: 100, sort: 10, active: true },
  { code: 'large', kind: 'size', label: 'Large', price_sen: 200, sort: 20, active: true },
  {
    code: 'extra_shot',
    kind: 'extra',
    label: 'Extra shot',
    price_sen: 200,
    sort: 30,
    active: true
  },
  {
    code: 'oat_milk',
    kind: 'extra',
    label: 'Oat milk',
    price_sen: 200,
    sort: 40,
    active: true,
    allergens: 'Oats (gluten)'
  },
  { code: 'vanilla', kind: 'extra', label: 'Vanilla', price_sen: 150, sort: 50, active: true },
  {
    code: 'hazelnut',
    kind: 'extra',
    label: 'Hazelnut',
    price_sen: 150,
    sort: 60,
    active: true,
    allergens: 'Nuts (hazelnut)'
  }
];

// prettier-ignore
const ITEMS: Omit<DemoItem, 'featured'>[] = [
  { id: 'espresso', category_id: 'coffee', name: "Espresso", description: "A short, syrupy double shot.", price_sen: 700, has_temp: false, iced_only: false, has_size: false, has_sugar: false, has_extras: true, icon: 'shot', sold_out: false, sort: 10, active: true },
  { id: 'americano', category_id: 'coffee', name: "Americano", description: "Double shot and water. Clean and bright.", price_sen: 900, has_temp: true, iced_only: false, has_size: true, has_sugar: true, has_extras: true, icon: 'cup', sold_out: false, sort: 20, active: true },
  { id: 'latte', category_id: 'coffee', name: "Latte", description: "Double shot with silky steamed milk.", price_sen: 1200, has_temp: true, iced_only: false, has_size: true, has_sugar: true, has_extras: true, icon: 'latte', sold_out: false, sort: 30, active: true },
  { id: 'cappuccino', category_id: 'coffee', name: "Cappuccino", description: "Espresso, milk and a deep cap of foam.", price_sen: 1100, has_temp: true, iced_only: false, has_size: true, has_sugar: true, has_extras: true, icon: 'latte', sold_out: false, sort: 40, active: true },
  { id: 'flatwhite', category_id: 'coffee', name: "Flat White", description: "Ristretto with thin, velvety milk.", price_sen: 1200, has_temp: true, iced_only: false, has_size: false, has_sugar: true, has_extras: true, icon: 'latte', sold_out: false, sort: 50, active: true },
  { id: 'spanish', category_id: 'coffee', name: "Spanish Latte", description: "Latte sweetened with condensed milk.", price_sen: 1300, has_temp: true, iced_only: false, has_size: true, has_sugar: true, has_extras: true, icon: 'latte', sold_out: false, sort: 60, active: true },
  { id: 'mocha', category_id: 'coffee', name: "Mocha", description: "Espresso, dark chocolate and milk.", price_sen: 1300, has_temp: true, iced_only: false, has_size: true, has_sugar: true, has_extras: true, icon: 'latte', sold_out: false, sort: 70, active: true },
  { id: 'caramel', category_id: 'coffee', name: "Caramel Latte", description: "House caramel, double shot, milk.", price_sen: 1300, has_temp: true, iced_only: false, has_size: true, has_sugar: true, has_extras: true, icon: 'latte', sold_out: false, sort: 80, active: true },
  { id: 'kopio', category_id: 'coffee', name: "Kopi-O", description: "Traditional black kopi, local roast.", price_sen: 500, has_temp: true, iced_only: false, has_size: true, has_sugar: true, has_extras: false, icon: 'kopi', sold_out: false, sort: 90, active: true },
  { id: 'kopipeng', category_id: 'coffee', name: "Kopi Peng", description: "Iced kopi with condensed milk.", price_sen: 650, has_temp: false, iced_only: true, has_size: true, has_sugar: true, has_extras: false, icon: 'glass', sold_out: false, sort: 100, active: true },
  { id: 'coldbrew', category_id: 'coffee', name: "Cold Brew", description: "Steeped 18 hours. Smooth, low acidity.", price_sen: 1200, has_temp: false, iced_only: true, has_size: true, has_sugar: true, has_extras: false, icon: 'glass', sold_out: false, sort: 110, active: true },
  { id: 'choc', category_id: 'noncoffee', name: "Chocolate", description: "Dark cocoa with steamed milk.", price_sen: 1100, has_temp: true, iced_only: false, has_size: true, has_sugar: true, has_extras: false, icon: 'choc', sold_out: false, sort: 10, active: true },
  { id: 'matcha', category_id: 'noncoffee', name: "Matcha Latte", description: "Stone-ground matcha whisked into milk.", price_sen: 1400, has_temp: true, iced_only: false, has_size: true, has_sugar: true, has_extras: true, icon: 'leaf', sold_out: false, sort: 20, active: true },
  { id: 'hojicha', category_id: 'noncoffee', name: "Hojicha Latte", description: "Roasted green tea. Nutty and gentle.", price_sen: 1400, has_temp: true, iced_only: false, has_size: true, has_sugar: true, has_extras: true, icon: 'leaf', sold_out: false, sort: 30, active: true },
  { id: 'milodino', category_id: 'noncoffee', name: "Milo Dinosaur", description: "Iced Milo under a heap of Milo powder.", price_sen: 900, has_temp: false, iced_only: true, has_size: true, has_sugar: true, has_extras: false, icon: 'glass', sold_out: false, sort: 40, active: true },
  { id: 'strawberry', category_id: 'noncoffee', name: "Strawberry Milk", description: "House strawberry compote, cold milk.", price_sen: 1200, has_temp: false, iced_only: true, has_size: true, has_sugar: true, has_extras: false, icon: 'glass', sold_out: false, sort: 50, active: true },
  { id: 'yuzu', category_id: 'noncoffee', name: "Yuzu Sparkling", description: "Yuzu, soda and a little honey.", price_sen: 1100, has_temp: false, iced_only: true, has_size: true, has_sugar: false, has_extras: false, icon: 'sparkle', sold_out: false, sort: 60, active: true },
  { id: 'tehtarik', category_id: 'tea', name: "Teh Tarik", description: "Pulled milk tea, frothy and strong.", price_sen: 500, has_temp: true, iced_only: false, has_size: true, has_sugar: true, has_extras: false, icon: 'kopi', sold_out: false, sort: 10, active: true },
  { id: 'tehlimau', category_id: 'tea', name: "Teh-O Limau", description: "Black tea with fresh lime.", price_sen: 600, has_temp: true, iced_only: false, has_size: true, has_sugar: true, has_extras: false, icon: 'lemon', sold_out: false, sort: 20, active: true },
  { id: 'earlgrey', category_id: 'tea', name: "Earl Grey", description: "Bergamot black tea, with or without milk.", price_sen: 800, has_temp: true, iced_only: false, has_size: false, has_sugar: true, has_extras: false, icon: 'pot', sold_out: false, sort: 30, active: true },
  { id: 'jasmine', category_id: 'tea', name: "Jasmine Green Tea", description: "Light, floral green tea.", price_sen: 800, has_temp: true, iced_only: false, has_size: false, has_sugar: true, has_extras: false, icon: 'teacup', sold_out: false, sort: 40, active: true },
  { id: 'peach', category_id: 'tea', name: "Peach Oolong", description: "Oolong with white peach.", price_sen: 1000, has_temp: false, iced_only: true, has_size: true, has_sugar: true, has_extras: false, icon: 'glass', sold_out: false, sort: 50, active: true },
  { id: 'tehc3', category_id: 'tea', name: "Teh C Peng Special", description: "Gula melaka, evaporated milk and tea.", price_sen: 800, has_temp: false, iced_only: true, has_size: false, has_sugar: true, has_extras: false, icon: 'layers', sold_out: false, sort: 60, active: true },
  { id: 'gulamelaka', category_id: 'special', name: "Gula Melaka Latte", description: "Melaka palm sugar, double shot, milk.", price_sen: 1400, has_temp: true, iced_only: false, has_size: true, has_sugar: true, has_extras: true, icon: 'latte', sold_out: false, sort: 10, active: true },
  { id: 'pandan', category_id: 'special', name: "Pandan Coconut Latte", description: "Fresh pandan, coconut milk, espresso.", price_sen: 1400, has_temp: true, iced_only: false, has_size: true, has_sugar: true, has_extras: true, icon: 'latte', sold_out: false, sort: 20, active: true },
  { id: 'orangeamer', category_id: 'special', name: "Orange Americano", description: "Fresh orange juice topped with espresso.", price_sen: 1300, has_temp: false, iced_only: true, has_size: true, has_sugar: true, has_extras: false, icon: 'glass', sold_out: false, sort: 30, active: true },
  { id: 'coconutcb', category_id: 'special', name: "Coconut Cold Brew", description: "Cold brew over young coconut water.", price_sen: 1400, has_temp: false, iced_only: true, has_size: true, has_sugar: false, has_extras: false, icon: 'glass', sold_out: false, sort: 40, active: true },
  { id: 'seasalt', category_id: 'special', name: "Sea Salt Caramel Latte", description: "December only. Salted cream on top.", price_sen: 1500, has_temp: true, iced_only: false, has_size: true, has_sugar: true, has_extras: true, icon: 'latte', sold_out: false, sort: 50, active: true },
  { id: 'croissant', category_id: 'pastry', name: "Butter Croissant", description: "Baked every morning. Flaky, all butter.", price_sen: 800, has_temp: false, iced_only: false, has_size: false, has_sugar: false, has_extras: false, icon: 'croissant', sold_out: false, sort: 10, active: true },
  { id: 'almond', category_id: 'pastry', name: "Almond Croissant", description: "Twice-baked with almond cream.", price_sen: 1100, has_temp: false, iced_only: false, has_size: false, has_sugar: false, has_extras: false, icon: 'croissant', sold_out: true, sort: 20, active: true },
  { id: 'painchoc', category_id: 'pastry', name: "Pain au Chocolat", description: "Two bars of dark chocolate inside.", price_sen: 1000, has_temp: false, iced_only: false, has_size: false, has_sugar: false, has_extras: false, icon: 'croissant', sold_out: false, sort: 30, active: true },
  { id: 'banana', category_id: 'pastry', name: "Banana Bread", description: "Pisang emas, brown sugar, walnut.", price_sen: 700, has_temp: false, iced_only: false, has_size: false, has_sugar: false, has_extras: false, icon: 'loaf', sold_out: false, sort: 40, active: true },
  { id: 'kaya', category_id: 'pastry', name: "Kaya Butter Toast", description: "Grilled bread, kaya and cold butter.", price_sen: 600, has_temp: false, iced_only: false, has_size: false, has_sugar: false, has_extras: false, icon: 'toast', sold_out: false, sort: 50, active: true },
  { id: 'currypuff', category_id: 'pastry', name: "Curry Puff", description: "Spiral pastry, potato and chicken curry.", price_sen: 400, has_temp: false, iced_only: false, has_size: false, has_sugar: false, has_extras: false, icon: 'puff', sold_out: false, sort: 60, active: true },
  { id: 'cookie', category_id: 'pastry', name: "Chocolate Chip Cookie", description: "Brown butter and sea salt.", price_sen: 600, has_temp: false, iced_only: false, has_size: false, has_sugar: false, has_extras: false, icon: 'cookie', sold_out: false, sort: 70, active: true },
  { id: 'basque', category_id: 'pastry', name: "Basque Burnt Cheesecake", description: "Caramelised top, soft centre.", price_sen: 1400, has_temp: false, iced_only: false, has_size: false, has_sugar: false, has_extras: false, icon: 'cake', sold_out: false, sort: 80, active: true },
  { id: 'xshot', category_id: 'addon', name: "Extra espresso shot", description: "For any drink. Say which one in Notes.", price_sen: 200, has_temp: false, iced_only: false, has_size: false, has_sugar: false, has_extras: false, icon: 'shot', sold_out: false, sort: 10, active: true },
  { id: 'oat', category_id: 'addon', name: "Oat milk", description: "Swap in for any milk drink.", price_sen: 200, has_temp: false, iced_only: false, has_size: false, has_sugar: false, has_extras: false, icon: 'bottle', sold_out: false, sort: 20, active: true },
  { id: 'vanilla', category_id: 'addon', name: "Vanilla syrup", description: "One pump, for any drink.", price_sen: 150, has_temp: false, iced_only: false, has_size: false, has_sugar: false, has_extras: false, icon: 'bottle', sold_out: false, sort: 30, active: true },
  { id: 'hazel', category_id: 'addon', name: "Hazelnut syrup", description: "One pump, for any drink.", price_sen: 150, has_temp: false, iced_only: false, has_size: false, has_sugar: false, has_extras: false, icon: 'bottle', sold_out: false, sort: 40, active: true },
  { id: 'eggs', category_id: 'pastry', name: "Soft-boiled eggs (2)", description: "With soy sauce and white pepper.", price_sen: 300, has_temp: false, iced_only: false, has_size: false, has_sugar: false, has_extras: false, icon: 'egg', sold_out: false, sort: 90, active: true },
];

/** The "Recommended" row: same five picks as the `featured` update at the end of seed.sql. */
export const DEMO_FEATURED = ['kopio', 'latte', 'americano', 'tehtarik', 'croissant'];

/** Sample "Contains: …" text for the demo (not a real ingredient sheet). */
const MILK = [
  'latte',
  'cappuccino',
  'flatwhite',
  'spanish',
  'mocha',
  'caramel',
  'kopipeng',
  'choc',
  'matcha',
  'hojicha',
  'strawberry',
  'tehtarik',
  'tehc3',
  'gulamelaka',
  'seasalt'
];
const DEMO_ALLERGENS: Record<string, string> = {
  ...Object.fromEntries(MILK.map((id) => [id, 'Milk'])),
  croissant: 'Wheat, milk',
  almond: 'Almond, wheat, milk, egg',
  painchoc: 'Wheat, milk',
  banana: 'Wheat, egg, walnut',
  kaya: 'Wheat, egg, milk',
  currypuff: 'Wheat',
  cookie: 'Wheat, egg, milk',
  basque: 'Milk, egg',
  oat: 'Oats (gluten)',
  hazel: 'Nuts (hazelnut)',
  eggs: 'Egg, soy'
};

export const DEMO_ITEMS: DemoItem[] = ITEMS.map((i) => ({
  ...i,
  featured: DEMO_FEATURED.includes(i.id),
  allergens: DEMO_ALLERGENS[i.id] ?? null
}));

/** The seed's translations (menu_items.i18n.zh.name and categories.name_i18n). */
export const DEMO_NAMES_ZH: Record<string, string> = {
  espresso: '意式浓缩',
  americano: '美式咖啡',
  latte: '拿铁',
  cappuccino: '卡布奇诺',
  flatwhite: '澳白',
  spanish: '西班牙拿铁',
  mocha: '摩卡',
  caramel: '焦糖拿铁',
  kopio: '咖啡乌',
  kopipeng: '咖啡冰',
  coldbrew: '冷萃咖啡',
  choc: '巧克力',
  matcha: '抹茶拿铁',
  hojicha: '焙茶拿铁',
  milodino: '美禄恐龙',
  strawberry: '草莓牛奶',
  yuzu: '柚子气泡饮',
  tehtarik: '拉茶',
  tehlimau: '青柠乌茶',
  earlgrey: '伯爵茶',
  jasmine: '茉莉绿茶',
  peach: '蜜桃乌龙',
  tehc3: '三层茶',
  gulamelaka: '椰糖拿铁',
  pandan: '香兰椰子拿铁',
  orangeamer: '橙子美式',
  coconutcb: '椰子冷萃',
  seasalt: '海盐焦糖拿铁',
  croissant: '牛油可颂',
  almond: '杏仁可颂',
  painchoc: '巧克力面包',
  banana: '香蕉蛋糕',
  kaya: '咖椰牛油吐司',
  currypuff: '咖喱角',
  cookie: '巧克力曲奇',
  basque: '巴斯克芝士蛋糕',
  xshot: '加一份浓缩',
  oat: '燕麦奶',
  vanilla: '香草糖浆',
  hazel: '榛果糖浆',
  eggs: '半生熟蛋（2颗）'
};

export const DEMO_CATEGORY_NAMES: Record<string, { zh: string; ms: string }> = {
  coffee: { zh: '咖啡', ms: 'Kopi' },
  noncoffee: { zh: '非咖啡', ms: 'Bukan kopi' },
  tea: { zh: '茶', ms: 'Teh' },
  special: { zh: '特饮与季节限定', ms: 'Istimewa & Bermusim' },
  pastry: { zh: '糕点小吃', ms: 'Pastri & Snek' },
  addon: { zh: '加料', ms: 'Tambahan' }
};

/** The seed's translated descriptions (menu_items.i18n.<lang>.description). */
// prettier-ignore
export const DEMO_DESCRIPTIONS: Record<string, { ms: string; zh: string }> = {
  espresso: { ms: 'Dua syot pekat, kaya rasa.', zh: '双份浓缩，小杯浓郁。' },
  americano: { ms: 'Dua syot espresso dan air. Ringan dan segar.', zh: '双份浓缩加水，清爽明亮。' },
  latte: { ms: 'Dua syot espresso dengan susu panas yang lembut.', zh: '双份浓缩加上绵滑热奶。' },
  cappuccino: { ms: 'Espresso, susu dan buih susu yang tebal.', zh: '浓缩咖啡、牛奶和厚厚的奶泡。' },
  flatwhite: { ms: 'Ristretto dengan susu halus seperti baldu.', zh: '短萃浓缩配上细滑薄奶泡。' },
  spanish: { ms: 'Latte yang dimaniskan dengan susu pekat.', zh: '加炼奶的香甜拿铁。' },
  mocha: { ms: 'Espresso, coklat gelap dan susu.', zh: '浓缩咖啡、黑巧克力和牛奶。' },
  caramel: { ms: 'Karamel buatan sendiri, dua syot espresso, susu.', zh: '自制焦糖、双份浓缩和牛奶。' },
  kopio: { ms: 'Kopi hitam tradisional, biji sangai tempatan.', zh: '传统黑咖啡，本地烘焙。' },
  kopipeng: { ms: 'Kopi ais dengan susu pekat.', zh: '加炼奶的冰咖啡。' },
  coldbrew: { ms: 'Direndam 18 jam. Lembut, kurang masam.', zh: '冷泡18小时，顺口不酸。' },
  choc: { ms: 'Koko pekat dengan susu panas.', zh: '香浓可可加热牛奶。' },
  matcha: { ms: 'Matcha kisaran batu, dipukul bersama susu.', zh: '石磨抹茶，与牛奶一起打匀。' },
  hojicha: { ms: 'Teh hijau sangai. Rasa lembut seperti kekacang.', zh: '烘焙绿茶，带坚果香，口感温和。' },
  milodino: { ms: 'Milo ais dengan timbunan serbuk Milo.', zh: '冰美禄，上面加满美禄粉。' },
  strawberry: { ms: 'Kompot strawberi buatan sendiri, susu sejuk.', zh: '自制草莓果酱加冰牛奶。' },
  yuzu: { ms: 'Yuzu, soda dan sedikit madu.', zh: '日本柚子、苏打水和少许蜂蜜。' },
  tehtarik: { ms: 'Teh susu ditarik, berbuih dan kaw.', zh: '手拉奶茶，泡沫多，茶味浓。' },
  tehlimau: { ms: 'Teh O dengan limau segar.', zh: '红茶加新鲜青柠。' },
  earlgrey: { ms: 'Teh hitam bergamot, dengan atau tanpa susu.', zh: '佛手柑红茶，可加奶或不加奶。' },
  jasmine: { ms: 'Teh hijau ringan dengan haruman bunga.', zh: '清淡绿茶，带茉莉花香。' },
  peach: { ms: 'Teh oolong dengan pic putih.', zh: '乌龙茶加白桃。' },
  tehc3: { ms: 'Gula melaka, susu cair dan teh.', zh: '马六甲椰糖、淡奶和茶。' },
  gulamelaka: { ms: 'Gula melaka, dua syot espresso, susu.', zh: '马六甲椰糖、双份浓缩和牛奶。' },
  pandan: { ms: 'Pandan segar, santan, espresso.', zh: '新鲜香兰、椰浆和浓缩咖啡。' },
  orangeamer: { ms: 'Jus oren segar dengan espresso di atas.', zh: '鲜橙汁，上面加浓缩咖啡。' },
  coconutcb: { ms: 'Cold brew dengan air kelapa muda.', zh: '冷萃咖啡加嫩椰水。' },
  seasalt: { ms: 'Disember sahaja. Krim masin di atas.', zh: '12月限定，上面加海盐奶盖。' },
  croissant: { ms: 'Dibakar setiap pagi. Rangup, mentega tulen.', zh: '每天早上新鲜烘烤，酥脆，全牛油制作。' },
  almond: { ms: 'Dibakar dua kali dengan krim badam.', zh: '加杏仁奶油，二次烘烤。' },
  painchoc: { ms: 'Dua batang coklat gelap di dalam.', zh: '里面有两条黑巧克力。' },
  banana: { ms: 'Pisang emas, gula perang, walnut.', zh: '黄金蕉、黑糖和核桃。' },
  kaya: { ms: 'Roti bakar, kaya dan mentega sejuk.', zh: '烤面包配咖椰和冰牛油。' },
  currypuff: { ms: 'Karipap pusing, inti kari ayam dan kentang.', zh: '螺旋酥皮，马铃薯咖喱鸡馅。' },
  cookie: { ms: 'Mentega perang dan garam laut.', zh: '焦香牛油和海盐。' },
  basque: { ms: 'Atas berkaramel, tengah lembut.', zh: '表面焦香，中间软滑。' },
  xshot: { ms: 'Untuk mana-mana minuman. Tulis yang mana di Nota.', zh: '任何饮料都可加，请在备注写明加在哪一杯。' },
  oat: { ms: 'Ganti susu dalam mana-mana minuman bersusu.', zh: '任何含奶饮料都可换成燕麦奶。' },
  vanilla: { ms: 'Satu pam, untuk mana-mana minuman.', zh: '一泵，任何饮料都可加。' },
  hazel: { ms: 'Satu pam, untuk mana-mana minuman.', zh: '一泵，任何饮料都可加。' },
  eggs: { ms: 'Dengan kicap dan serbuk lada putih.', zh: '配酱油和白胡椒粉。' },
};

/** What the shop says about itself until the demo owner edits it (Menu > Shop). */
export const DEMO_SHOP = {
  opening_hours: 'Sample: Tue–Sun, 7:30 am – 2 pm\nClosed on Mondays',
  location: 'Sample: Jalan Kinari, outside Block C (blue truck)',
  location_url: 'https://www.google.com/maps/search/?api=1&query=Kuala+Lumpur',
  contact_phone: '+60 12-345 6789'
};
