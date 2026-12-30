// Mom & Dad's diets: switches for diets with published evidence behind them.
// While one is on, Fill plans a separate plate for the grown-ups on it, picked
// from the menu by what the recipes are made of. Like Balance Check, it reads
// ingredient lists: it can't count calories or grams, and says so.
// Pure functions, so the unit tests can run them in Node.
import { parseIngredient, keyIngredients } from "./recipe.js";
import { dishFacts } from "./balance.js";
import { dinnerTraits, hasOwnStarch, vegetableCount, weightFor, pick, shoppingCart } from "./planner.js";

// ---------- The evidence ----------

export const DIET_SOURCES = {
  predimed: { label: "Estruch et al., the PREDIMED trial (New England Journal of Medicine, 2018)", url: "https://pubmed.ncbi.nlm.nih.gov/29897866/" },
  ahaMed: { label: "American Heart Association, What is the Mediterranean Diet?", url: "https://www.heart.org/en/healthy-living/healthy-eating/eat-smart/nutrition-basics/mediterranean-diet" },
  dash: { label: "Appel et al., the DASH trial (New England Journal of Medicine, 1997)", url: "https://pubmed.ncbi.nlm.nih.gov/9099655/" },
  nhlbi: { label: "NIH (NHLBI), DASH Eating Plan", url: "https://www.nhlbi.nih.gov/education/dash-eating-plan" },
  aha2021: { label: "American Heart Association, 2021 Dietary Guidance (Circulation, 2021)", url: "https://pubmed.ncbi.nlm.nih.gov/34724806/" },
  koreaCarb: { label: "Korean obesity, diabetes and hypertension societies, carbohydrate-restricted diets (2022)", url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC9284571/" },
  ksso2022: { label: "Korean Society for the Study of Obesity guidelines, 2022 update", url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC10088549/" },
  ksso2020: { label: "Korean Society for the Study of Obesity guidelines, 2020", url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC8277596/" },
  dietfits: { label: "Gardner et al., the DIETFITS trial (JAMA, 2018)", url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC5839290/" },
  protein: { label: "Wycherley et al., high-protein diets meta-analysis (American Journal of Clinical Nutrition, 2012)", url: "https://pubmed.ncbi.nlm.nih.gov/23097268/" },
  vegetarian: { label: "Academy of Nutrition and Dietetics, position on vegetarian diets (2016)", url: "https://pubmed.ncbi.nlm.nih.gov/27886704/" },
  portfolio: { label: "Jenkins et al., dietary portfolio vs a statin (JAMA, 2003)", url: "https://pubmed.ncbi.nlm.nih.gov/12876093/" },
  direct: { label: "Lean et al., the DiRECT trial (The Lancet, 2018)", url: "https://pubmed.ncbi.nlm.nih.gov/29221645/" },
  tre: { label: "Liu et al., time-restricted eating trial (New England Journal of Medicine, 2022)", url: "https://pubmed.ncbi.nlm.nih.gov/35443107/" },
  mind: { label: "Barnes et al., the MIND diet trial (New England Journal of Medicine, 2023)", url: "https://pubmed.ncbi.nlm.nih.gov/37466280/" },
  military: { label: "Cleveland Clinic, 10 reasons to avoid the military diet", url: "https://health.clevelandclinic.org/military-diet" },
};

// ---------- What a dish is made of, for diets ----------

const EXTRA = /\boptional\b|\bfor (serving|garnish|topping|dipping|the top)\b|\bto taste\b/i;
const SPOON = /^(tsp|teaspoons?|tbsp|tablespoons?)$/i;
const RED_MEAT = /\b(beef|ribeye|sirloin|brisket|short ribs?|galbi|steak|chuck|flank|pork|lamb|veal|ground meat|meatballs?)\b/;
const PROCESSED = /\b(bacon|ham|spam|sausages?|hot dogs?|pepperoni|salami|prosciutto|chorizo|pastrami|luncheon meat|deli meat)\b/;
const POULTRY = /\b(chicken|turkey|duck)\b/;
const NOT_MEAT = /\b(broth|stock|bouillon|dashida)\b/;
// Anything a vegetarian doesn't eat, broths and fish sauce included.
const NOT_VEGETARIAN = /\b(beef|ribeye|sirloin|brisket|short ribs?|galbi|steak|chuck|flank|pork|lamb|veal|ground meat|meatballs?|bacon|ham|spam|sausages?|hot dogs?|pepperoni|salami|prosciutto|chorizo|pastrami|chicken|turkey|duck|fish|salmon|cod|mackerel|tuna|pollock|tilapia|halibut|trout|sardines?|anchov(?:y|ies)|shrimp|prawns?|squid|octopus|clams?|mussels?|oysters?|scallops?|crab|seafood|lox|bonito|dashi|gelatin|lard|eomuk|surimi|saeujeot|jeotgal)\b/;
const LEGUME = /\b(beans?|lentils?|chickpeas?|garbanzo|edamame|tofu|dubu|tempeh|soybeans?|natto|split peas|hummus)\b/;
const NOT_LEGUME = /\b(green beans?|string beans?|coffee beans?|vanilla beans?|bean sprouts?|jelly beans?|bean paste|black bean sauce|chunjang)\b/;
const SOY = /\b(tofu|dubu|edamame|soy ?milk|soybeans?|tempeh|natto)\b/;
const NUTS = /\b(almonds?|walnuts?|pecans?|pistachios?|cashews?|peanuts?|hazelnuts?|pine nuts|mixed nuts|peanut butter|almond butter)\b/;
const OLIVE_OIL = /\bolive oil\b/;
const FATTY = /\b(butter|heavy cream|whipping cream|sour cream|cream cheese|cheese|mozzarella|cheddar|parmesan|mayonnaise|mayo|pork belly|samgyeopsal|coconut milk|coconut cream|ghee|lard|shortening|bacon|sausages?|salami|pepperoni|chorizo)\b/;
const NOT_FATTY = /\b(peanut butter|almond butter|apple butter|butter lettuce|buttermilk|butternut|butter beans|cocoa butter)\b/;
const LOW_FAT_DAIRY = /\b(low-fat|lowfat|nonfat|non-fat|fat-free|skim|1%)\b.*\b(milk|yogurt|cottage cheese)\b|\b(greek|plain) yogurt\b/;
const OATS_BARLEY = /\b(oats|oatmeal|barley|psyllium)\b/;
const STARCHY = /\b(potato(?:es)?|sweet potato(?:es)?|flour|tortillas?|bread|bagels?|buns?|pancake mix|biscuit|granola|cereal|oats|oatmeal|crackers|pasta|noodles?|rice cakes?|tteok|pita|naan|corn)\b/;
// Added sugar, in teaspoons a serving: a little in a sauce for four is fine, a sweet dish isn't.
const SWEETENER = /\b(sugar|honey|syrup|oligo|jocheong|molasses|agave|jam)\b/;
const NOT_SWEETENER = /sugar snap|snap peas?|sugar[- ]free/;
const TSP = { tsp: 1, tbsp: 3, cup: 48 };
const SWEET_TSP = 2;
// Fruit that's mostly sugar, and juice: plenty of carbs, little protein.
const SWEET_FRUIT = /\b(bananas?|mangoe?s?|pineapple|grapes|dates|raisins|dried fruit|juice)\b/;
// Salty foods Balance Check doesn't single out, for heart-healthy plates.
const SALTY_EXTRA = /\b(curry roux|curry blocks?|bouillon|stock cubes?|ramen seasoning|processed cheese|american cheese)\b/;
const NOT_STARCHY = /\b(potato starch|cornstarch|corn starch|starch|breadcrumbs|panko|cauliflower rice)\b/;

const cache = new WeakMap();

/** What a dish is made of, for the diets (cached). */
export function dietFacts(dish) {
  if (!dish) return {};
  if (cache.has(dish)) return cache.get(dish);
  const parsed = (dish.ingredients || []).map((l) => parseIngredient(l)).filter((p) => p.item && !p.header && !EXTRA.test(p.raw || ""));
  const line = (p) => `${p.item} ${p.note || ""}`.toLowerCase();
  // A tablespoon or two of butter, cheese or mayo in a whole recipe doesn't make it a fatty dish.
  const little = (p) => SPOON.test(p.unit || "") && (p.qty || 0) <= 2;
  const has = (re, not) => parsed.some((p) => re.test(line(p)) && !(not && not.test(line(p))));
  const f = dishFacts(dish);
  const traits = dinnerTraits(dish);
  const cats = dish.categories || [];
  const legume = has(LEGUME, NOT_LEGUME);
  const meat = parsed.some((p) => RED_MEAT.test(line(p)) && !NOT_MEAT.test(line(p)));
  const poultry = parsed.some((p) => POULTRY.test(line(p)) && !NOT_MEAT.test(line(p)));
  const facts = {
    ...f,
    redMeat: meat,
    processed: has(PROCESSED),
    poultry,
    legume,
    soy: has(SOY),
    nuts: has(NUTS),
    oliveOil: has(OLIVE_OIL),
    fatty: parsed.some((p) => FATTY.test(line(p)) && !NOT_FATTY.test(line(p)) && !little(p)),
    lowFatDairy: has(LOW_FAT_DAIRY),
    oatsBarley: has(OATS_BARLEY),
    starchy: hasOwnStarch(dish) || f.whiteRice || parsed.some((p) => STARCHY.test(line(p)) && !NOT_STARCHY.test(line(p)) && !little(p)),
    vegetarian: !parsed.some((p) => NOT_VEGETARIAN.test(line(p))),
    protein: !!traits.protein || legume || has(/\b(eggs?|greek yogurt|cottage cheese)\b/),
    lean: f.fish || poultry || legume || has(/\b(egg whites?|greek yogurt|cottage cheese)\b/) ||
      (traits.protein === "egg" && !meat),
    vegetables: vegetableCount(dish),
    sweetFruit: has(SWEET_FRUIT),
    sweet: f.sugar && parsed.filter((p) => SWEETENER.test(line(p)) && !NOT_SWEETENER.test(line(p)))
      .reduce((tsp, p) => tsp + (TSP[p.unit] ? (p.qty || 1) * TSP[p.unit] : SWEET_TSP * (dish.servings || 4)), 0) / (dish.servings || 4) > SWEET_TSP,
    salty: f.salty || has(SALTY_EXTRA),
    treat: cats.includes("treat"),
  };
  cache.set(dish, facts);
  return facts;
}

// ---------- The diets ----------

/**
 * Each diet: what it is, the evidence (only what the sources say), how the plan
 * follows it, fits(facts) for dishes it can use, and weight(facts) for which it likes best.
 */
export const DIETS = [
  {
    key: "mediterranean", emoji: "🫒", name: "Mediterranean",
    short: "Vegetables, beans, fish and olive oil; red meat now and then.",
    what: "Plenty of vegetables, fruit, grains, beans, nuts and seeds; olive oil as the main fat; fish and poultry more often than red meat.",
    why: "In the PREDIMED trial, 7,447 adults aged 55–80 at high risk of heart disease ate a Mediterranean diet with extra olive oil or nuts, or got advice to cut fat. The Mediterranean groups had fewer heart attacks, strokes and heart deaths (hazard ratios 0.69 with olive oil, 0.72 with nuts). The first report was withdrawn over randomization problems; the 2018 reanalysis found similar results.",
    plan: "Picks fish, bean and vegetable dishes, and dishes made with olive oil or nuts. Red meat, fried and processed meat rarely.",
    sources: ["predimed", "ahaMed"],
    fits: (f) => !f.fried && !f.processed && !f.treat,
    weight: (f) => (f.fish ? 2 : 1) * (f.legume ? 1.5 : 1) * (f.vegetable ? 1.3 : 0.6) * (f.oliveOil ? 1.3 : 1) *
      (f.nuts ? 1.2 : 1) * (f.wholeGrain ? 1.2 : 1) * (f.redMeat ? 0.4 : 1) * (f.fatty ? 0.6 : 1) * (f.sugar ? 0.6 : 1),
  },
  {
    key: "dash", emoji: "❤️", name: "Heart-healthy (DASH)",
    short: "For blood pressure: vegetables, fruit, whole grains, less salt.",
    what: "Vegetables, fruit and whole grains, with fat-free or low-fat dairy, fish, poultry, beans, nuts and vegetable oils. Less fatty meat, full-fat dairy, tropical oils, sugary drinks and sweets. Sodium up to 2,300 mg a day; 1,500 mg lowers blood pressure further. The American Heart Association's 2021 guidance points the same way.",
    why: "In the DASH trial, 459 adults ate the DASH diet or a typical American diet for 8 weeks, with salt and weight kept the same. DASH lowered blood pressure by 5.5/3.0 mm Hg more, and by 11.4/5.5 in people with high blood pressure.",
    plan: "Picks vegetable-rich dishes with fish, chicken, beans or tofu. Salty soups and sauces, fatty meats, cheese and sweets rarely.",
    sources: ["dash", "nhlbi", "aha2021"],
    fits: (f) => !f.fried && !f.processed && !f.treat,
    weight: (f) => (f.vegetable ? 1.4 : 0.4) * (f.wholeGrain ? 1.3 : 1) * (f.fish || f.poultry || f.legume ? 1.3 : 1) *
      (f.lowFatDairy ? 1.2 : 1) * (f.nuts ? 1.2 : 1) * (f.salty ? 0.3 : 1) * (f.redMeat ? 0.5 : 1) * (f.fatty ? 0.4 : 1) * (f.sugar ? 0.4 : 1),
  },
  {
    key: "lowCarb", emoji: "🥩", name: "Lower-carb",
    short: "Protein and vegetables; little rice, noodles, bread or sugar.",
    what: "A moderately low-carb diet gets 26–45% of its calories from carbohydrates, so it still has some. Very-low-carb (under 10%) isn't recommended.",
    why: "Korea's obesity, diabetes and hypertension societies (2022): a moderately low-carb diet can be considered for weight loss (a conditional recommendation, moderate-quality evidence). In the DIETFITS trial (609 adults, one year), healthy low-carb and healthy low-fat diets lost about the same weight.",
    plan: "Picks protein and vegetable dishes without rice, noodles, bread, potatoes or flour, and with no more than a little sugar (2 teaspoons a serving).",
    sources: ["koreaCarb", "dietfits"],
    fits: (f) => !f.starchy && !f.sweet && !f.sweetFruit && !f.treat,
    // A healthy low-carb diet, as in DIETFITS: vegetables and good protein, not just less bread.
    weight: (f) => (f.protein ? 1.4 : 0.5) * (f.vegetable ? 1.3 : 0.7) * (f.fried ? 0.4 : 1) * (f.processed ? 0.5 : 1) * (f.fatty ? 0.6 : 1) * (f.redMeat ? 0.8 : 1),
  },
  {
    key: "lowFat", emoji: "🥗", name: "Lower-fat",
    short: "Lean protein, vegetables and grains; no fried or creamy food.",
    what: "Healthy low-fat: lean protein, vegetables, fruit and grains, with little butter, cream, cheese, fatty meat or fried food, and little added sugar.",
    why: "In the DIETFITS trial (609 adults, one year), a healthy low-fat diet lost 5.3 kg and a healthy low-carb diet 6.0 kg: not a significant difference. Korea's 2022 obesity guidelines list low-fat among the diets to choose from, as long as it cuts calories.",
    plan: "Leaves out fried food, butter, cream, cheese and fatty meats. Picks lean protein with vegetables.",
    sources: ["dietfits", "ksso2022"],
    fits: (f) => !f.fatty && !f.fried && !f.treat,
    weight: (f) => (f.vegetable ? 1.3 : 0.6) * (f.lean ? 1.3 : 1) * (f.wholeGrain ? 1.2 : 1) * (f.redMeat ? 0.6 : 1) * (f.sugar ? 0.4 : 1),
  },
  {
    key: "highProtein", emoji: "💪", name: "High-protein",
    short: "A protein on every plate, to stay full and keep muscle.",
    what: "The same calories with more of them from protein: fish, chicken, eggs, tofu, beans, low-fat dairy.",
    why: "A 2012 review of trials (about 12 weeks on average) compared high-protein and standard-protein diets with the same calories. High-protein lost 0.79 kg more weight and 0.87 kg more fat, and kept 0.43 kg more lean mass. Korea's 2022 obesity guidelines list high-protein among the diets to choose from.",
    plan: "Every plate has a protein, lean ones first. Fried food rarely.",
    sources: ["protein", "ksso2022"],
    fits: (f) => f.protein && !f.fried && !f.treat,
    weight: (f) => (f.lean ? 1.5 : 1) * (f.fish ? 1.2 : 1) * (f.vegetable ? 1.2 : 0.7) * (f.fatty ? 0.6 : 1) * (f.sugar ? 0.5 : 1) * (f.processed ? 0.4 : 1),
  },
  {
    key: "fasterLoss", emoji: "⚡", name: "Faster weight loss",
    short: "Fewer calories: big vegetable plates, lean protein, less rice.",
    what: "Eating 500–1,000 calories a day less than usual. Diets under 800 calories a day are only for limited cases, with a doctor watching.",
    why: "Korea's 2020 obesity guidelines: eating 500–1,000 calories a day less brings a loss of about 0.5–1 kg a week. Faster than that needs medical care: in the DiRECT trial, a formula-diet program (825–853 calories a day for 3 to 5 months) run through family-doctor practices lost 10 kg on average in a year, and 46% of the people with type 2 diabetes went into remission.",
    plan: "Picks vegetable-heavy plates with lean protein. No fried food, sweets, cream or cheese, and less rice, noodles and bread. The app can't count calories, so portions are up to you.",
    sources: ["ksso2020", "ksso2022", "direct"],
    fits: (f) => !f.fried && !f.sweet && !f.fatty && !f.treat && f.vegetable && !(f.sweetFruit && !f.protein),
    weight: (f) => (f.vegetables >= 3 ? 1.8 : f.vegetables >= 2 ? 1.4 : 1) * (f.lean ? 1.4 : 1) * (f.starchy ? 0.35 : 1) * (f.redMeat ? 0.6 : 1),
  },
  {
    key: "vegetarian", emoji: "🌱", name: "Vegetarian",
    short: "No meat or fish. Eggs and dairy are in.",
    what: "No meat, poultry, fish or seafood (no fish sauce or anchovy broth either). Beans, tofu, eggs, dairy, nuts and whole grains for protein.",
    why: "The Academy of Nutrition and Dietetics, the dietitians' association, says well-planned vegetarian and vegan diets are healthful and nutritionally adequate at every age. Vegetarians have lower risk of heart disease, type 2 diabetes, high blood pressure, some cancers and obesity.",
    plan: "Only dishes with no meat, fish or seafood. Beans and tofu first.",
    sources: ["vegetarian"],
    fits: (f) => f.vegetarian && !f.treat,
    weight: (f) => (f.legume ? 1.4 : 1) * (f.protein ? 1.3 : 0.7) * (f.vegetable ? 1.3 : 0.7) * (f.wholeGrain ? 1.2 : 1) * (f.fried ? 0.4 : 1) * (f.sugar ? 0.5 : 1),
  },
  {
    key: "portfolio", emoji: "🫘", name: "Cholesterol-lowering",
    short: "The Portfolio diet: soy, nuts, oats, barley and beans.",
    what: "A low-saturated-fat diet built around soy protein, nuts (almonds in the trial), viscous fiber and plant sterols. The app can't add plant sterols.",
    why: "In a small 4-week trial (46 adults with high cholesterol), this diet lowered LDL cholesterol by 28.6%, about as much as a statin (30.9%). Don't change cholesterol medicine without your doctor.",
    plan: "Picks tofu and other soy foods, nuts, oats, barley and beans. Leaves out fried food, butter, cheese and fatty or processed meat.",
    sources: ["portfolio"],
    fits: (f) => !f.fatty && !f.processed && !f.fried && !f.treat,
    weight: (f) => (f.soy ? 2 : 1) * (f.nuts ? 1.5 : 1) * (f.oatsBarley || f.legume ? 1.5 : 1) * (f.vegetable ? 1.2 : 0.7) * (f.redMeat ? 0.3 : 1) * (f.sugar ? 0.5 : 1),
  },
];

/** Diets people often ask about that the app doesn't plan, and why. */
export const NOT_INCLUDED = [
  { emoji: "🪖", name: "The \"military\" or \"army\" diet", why: "It isn't from the military: it's a 3-day crash diet of 1,100–1,400 calories a day. A Cleveland Clinic dietitian says it's not a good idea.", sources: ["military"] },
  { emoji: "⏰", name: "Time-restricted eating", why: "In a year-long trial of 139 adults with obesity, eating only within an 8-hour window on top of cutting calories didn't lose significantly more than cutting calories alone (8.0 vs 6.3 kg).", sources: ["tre"] },
  { emoji: "🥤", name: "Very-low-calorie and meal-replacement diets", why: "These work faster, but only with a doctor: Korea's guidelines say very-low-calorie diets need trained professionals watching. The DiRECT program was run through family-doctor practices.", sources: ["ksso2022", "direct"] },
  { emoji: "🧠", name: "The MIND diet", why: "In a 3-year trial of 604 older adults, it didn't change thinking skills or brain scans more than the comparison diet.", sources: ["mind"] },
];

const BY_KEY = new Map(DIETS.map((d) => [d.key, d]));
export const dietByKey = (key) => BY_KEY.get(key);

export const DIET_MEALS = ["breakfast", "lunch", "dinner"];

/** The family's diet settings: { on: [keys], who: [member ids], meals: [meal keys] }. */
export function dietSettings(settings) {
  const d = settings?.diet || {};
  return {
    on: (d.on || []).filter((k) => BY_KEY.has(k)),
    who: d.who || [],
    meals: (d.meals || DIET_MEALS).filter((m) => DIET_MEALS.includes(m)),
  };
}

/** The diets that are switched on. */
export function activeDiets(settings) {
  return dietSettings(settings).on.map((k) => BY_KEY.get(k));
}

/**
 * Who's on the diet: the grown-ups picked (all grown-ups if none are), or
 * "Mom & Dad" when the family hasn't been set up. { names, count, label }.
 */
export function dietPeople(settings, members = []) {
  const grownUps = members.filter((m) => !m.kid && m.id !== "family");
  const picked = dietSettings(settings).who.map((id) => grownUps.find((m) => m.id === id)).filter(Boolean);
  const people = picked.length ? picked : grownUps;
  if (!people.length) return { names: ["Mom", "Dad"], count: 2, label: "Mom & Dad" };
  const names = people.map((m) => m.name);
  return { names, count: names.length, label: names.length > 2 ? `${names.slice(0, -1).join(", ")} & ${names.at(-1)}` : names.join(" & ") };
}

/** Whether a dish can be a diet plate for this meal: a real meal (not a side or a treat) that fits every diet. */
export function dietFits(dish, diets, meal = "") {
  if (!dish || !diets.length) return false;
  const cats = dish.categories || [];
  if (cats.includes("side") || cats.includes("treat")) return false;
  if (meal && !(dish.meals?.length ? dish.meals.includes(meal) : meal === "dinner")) return false;
  const f = dietFacts(dish);
  return diets.every((d) => d.fits(f));
}

/** How much the diets like a dish (1 is neutral). A plate with some protein makes a meal. */
export function dietWeight(dish, diets) {
  const f = dietFacts(dish);
  return diets.reduce((w, d) => w * d.weight(f), f.protein ? 1 : 0.4);
}

// A diet plate can come back in the same week (less shopping), but not too often.
const PLATE_REPEATS = { breakfast: 3, lunch: 2, dinner: 2 };
const SHORTLIST = 8;
const NEW_ITEM = 0.72;
// When the family's own dish fits the diet, the grown-ups can just have more of it.
const SAME_AS_FAMILY = 4;

/**
 * Picks a diet plate for each spot: [{ date, meal }] → [{ date, meal, dishId }].
 * Spots with no dish that fits every diet are left out (the caller says so).
 * planned: [{ dishId }] already in the week, so plates share its shopping.
 */
export function fillDietPlates({ dishes, spots, diets, planned = [], have = [], recentIds = new Set(), random = Math.random }) {
  if (!diets.length) return [];
  const cart = shoppingCart(have);
  const byId = new Map(dishes.map((d) => [d.id, d]));
  const family = new Map();
  for (const p of planned) {
    if (!byId.has(p.dishId)) continue;
    cart.add(keyIngredients(byId.get(p.dishId)));
    const spot = `${p.date}|${p.meal}`;
    if (p.date && !p.leftover) family.set(spot, [...(family.get(spot) || []), p.dishId]);
  }
  const used = {};
  const out = [];
  for (const { date, meal } of spots) {
    const options = dishes.filter((d) => dietFits(d, diets, meal) && (used[d.id] || 0) < (PLATE_REPEATS[meal] || 2));
    if (!options.length) continue;
    const same = family.get(`${date}|${meal}`) || [];
    const weights = options.map((d) => dietWeight(d, diets) * weightFor(d, recentIds, { meal, date }) *
      NEW_ITEM ** cart.newFor(keyIngredients(d)).length * 0.7 ** (used[d.id] || 0) * (same.includes(d.id) ? SAME_AS_FAMILY : 1));
    const best = options.map((d, i) => [d, weights[i]]).sort((a, b) => b[1] - a[1]).slice(0, SHORTLIST);
    const chosen = pick(best.map(([d]) => d), best.map(([, w]) => w), random);
    used[chosen.id] = (used[chosen.id] || 0) + 1;
    cart.add(keyIngredients(chosen));
    out.push({ date, meal, dishId: chosen.id });
  }
  return out;
}
