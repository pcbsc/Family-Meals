// Balance Check: every two weeks, a look at what the plan was made of, counted
// from the recipes' ingredient lists. It counts dishes and meals, not
// milligrams or grams: the recipes don't carry measured nutrition, and nothing
// here is estimated. Pure functions, so the unit tests can run them in Node.
import { parseIngredient } from "./recipe.js";
import { dinnerTraits, dishHasVegetable, addDays, dateKey, fromKey } from "./planner.js";

export const BALANCE_DAYS = 14;
const DAY = 24 * 3600 * 1000;

// ---------- What a dish is made of ----------

// Soups, stews and noodle soups, by name (Korean or English).
const SOUP_NAME = /(jjigae|guk|tang|jeongol)\b|kalguksu|sujebi|\bsoup\b|\bstew\b|\bramen\b|ramyeon|ramyun|\budon\b|\bpho\b|jjamppong|naengmyeon|\bchowder\b/i;
// Salty sauces, pastes and foods. Each kind counts once per dish.
const SALTY = [
  /\bsoy sauce\b|\bganjang\b|\btamari\b/,
  /gochujang/,
  /doenjang|soybean paste/,
  /fish sauce|anchovy sauce|aekjeot/,
  /oyster sauce/,
  /\bmiso\b/,
  /salted shrimp|saeujeot|jeotgal/,
  /ssamjang/,
  /chunjang|black bean paste|jjajang/,
  /bouillon|stock cube|dashida|soup base|seasoning packet|ramen seasoning/,
  /\b(bacon|ham|spam|sausages?|hot dogs?|pepperoni|salami|prosciutto)\b/,
  /\bpickles?\b|danmuji|pickled radish/,
];
const KIMCHI = /\bkimchi\b/;
const WHOLE_GRAIN = /brown rice|multigrain|multi-grain|mixed grain|japgok|black rice|wild rice|\bbarley\b|\boats\b|oatmeal|whole[- ]wheat|whole[- ]grain|quinoa|bulgur|farro|buckwheat|millet|sorghum/;
const WHITE_RICE = /\brice\b/;
const NOT_WHITE_RICE = /rice (cakes?|vinegar|wine|flour|paper|noodles?|vermicelli|syrup|cereal|krispies|crispies|cooker|water|wrappers?)|cauliflower rice/;
// Calcium foods the NIH Office of Dietary Supplements names. Tofu only counts
// there when it's made with calcium, which a recipe line rarely says, so it's left out.
const CALCIUM = /\bmilk\b|yogurt|yoghurt|\bkefir\b|cheese|mozzarella|cheddar|parmesan|ricotta|\bsardines?\b|canned salmon|\bkale\b|broccoli|bok choy|bok choi|pak choi/;
const NOT_CALCIUM = /coconut milk|almond milk|oat milk|soy milk|rice milk|condensed milk|milk chocolate|cream cheese|cheesecloth/;
const SUGAR = /\bsugar\b|\bhoney\b|syrup|oligo|jocheong|molasses|agave|condensed milk|\bjam\b|chocolate chips|frosting|icing|sprinkles/;
const NOT_SUGAR = /sugar snap|snap peas?|sugar[- ]free|no sugar|without sugar/;

// Fish and seafood worth counting toward two servings a week. Fish cakes and
// imitation crab are processed, and anchovies that only flavor a broth aren't eaten.
const FISH = /\b(salmon|cod|mackerel|tuna|pollock|tilapia|halibut|trout|sardines?|anchov(?:y|ies)|fish|shrimp|prawns?|squid|octopus|clams?|mussels?|oysters?|scallops?|crab|seafood|lox)\b/;
const NOT_FISH = /fish (sauce|cakes?|balls?|stock|broth)|salted shrimp|saeujeot|jeotgal|imitation crab|crab sticks?|eomuk|kamaboko|surimi|oyster sauce|anchovy (sauce|broth|stock)|\b(broth|stock|kelp|dashi)\b/;
// A line that's optional, a garnish or "to taste" doesn't make the dish.
const EXTRA = /\boptional\b|\bfor (serving|garnish|topping|dipping|the top)\b|\bto taste\b/i;
const SPOON = /^(tsp|teaspoons?|tbsp|tablespoons?)$/i;

const cache = new WeakMap();

/** What a dish is made of: { fish, vegetable, salty, wholeGrain, whiteRice, fried, calcium, sugar }. */
export function dishFacts(dish) {
  if (!dish) return {};
  if (cache.has(dish)) return cache.get(dish);
  const parsed = (dish.ingredients || []).map((l) => parseIngredient(l)).filter((p) => p.item && !p.header && !EXTRA.test(p.raw || ""));
  const line = (p) => `${p.item} ${p.note || ""}`.toLowerCase();
  const lines = parsed.map(line);
  const all = lines.join("\n");
  // A spoonful of milk or cheese isn't a calcium food; a teaspoon or a pinch of sugar isn't counted.
  const spoon = (p) => SPOON.test(p.unit || "");
  const pinch = (p) => /\b(pinch|dash)\b/i.test(p.raw || "") || (/^(tsp|teaspoons?)$/i.test(p.unit || "") && (p.qty || 0) <= 1);
  const name = String(dish.name || "").toLowerCase();
  const traits = dinnerTraits(dish);
  const facts = {
    fish: parsed.some((p) => FISH.test(line(p)) && !NOT_FISH.test(line(p))),
    vegetable: (dish.categories || []).includes("veggie") || dishHasVegetable(dish),
    salty: (dish.categories || []).includes("soup") || SOUP_NAME.test(name) || KIMCHI.test(all) || KIMCHI.test(name) ||
      SALTY.filter((re) => re.test(all)).length >= 2,
    wholeGrain: lines.some((l) => WHOLE_GRAIN.test(l)),
    // Multigrain rice is made with some white rice; it counts as whole grain, not white rice.
    whiteRice: !lines.some((l) => WHOLE_GRAIN.test(l)) && lines.some((l) => WHITE_RICE.test(l) && !NOT_WHITE_RICE.test(l)),
    fried: traits.fried,
    calcium: parsed.some((p) => CALCIUM.test(line(p)) && !NOT_CALCIUM.test(line(p)) && !spoon(p)),
    sugar: parsed.some((p) => SUGAR.test(line(p)) && !NOT_SUGAR.test(line(p)) && !pinch(p)),
  };
  cache.set(dish, facts);
  return facts;
}

// ---------- The report ----------

/** Where each line's advice comes from. Shown under the report. */
export const SOURCES = {
  fda: { label: "FDA & EPA, Advice about Eating Fish (2021)", url: "https://www.fda.gov/food/hfp-constituent-updates/fda-issues-updated-advice-about-eating-fish" },
  nasem: { label: "National Academies, Dietary Reference Intakes for Sodium and Potassium (2019)", url: "https://www.nationalacademies.org/read/25353/chapter/15" },
  knhanes: { label: "Jeong et al., Sodium intake and contributing dishes in Korea, KNHANES 2013–2017 (Nutrition Research and Practice, 2021)", url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC8155222" },
  kdg: { label: "Korean government, Dietary Guidelines for Koreans (April 2021)", url: "https://www.mafra.go.kr/bbs/mafra/68/326885/artclView.do" },
  koges: { label: "Kim et al., Traditional Korean diet and metabolic syndrome: the KoGES (Frontiers in Nutrition, 2022)", url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC9684706" },
  rice: { label: "Hu et al., White rice consumption and risk of type 2 diabetes (BMJ, 2012)", url: "https://pubmed.ncbi.nlm.nih.gov/22422870/" },
  who: { label: "WHO expert consultation, Body-mass index for Asian populations (Lancet, 2004)", url: "https://pubmed.ncbi.nlm.nih.gov/14726171" },
  bmi23: { label: "Araneta et al., BMI cut points to screen Asian Americans for diabetes (Diabetes Care, 2015)", url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC4407753" },
  calcium: { label: "Im et al., Inadequate calcium intake in Korean children and adolescents, KNHANES 2007–2010 (Public Health Nutrition, 2014)", url: "https://www.cambridge.org/core/product/6D325349C22C6CADCC8A61670980C869" },
  ods: { label: "NIH Office of Dietary Supplements, Calcium fact sheet", url: "https://ods.od.nih.gov/factsheets/Calcium-HealthProfessional/" },
  aha: { label: "Vos et al., Added sugars and cardiovascular disease risk in children (American Heart Association, 2016)", url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC5365373" },
  dietfits: { label: "Gardner et al., the DIETFITS trial (JAMA, 2018)", url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC5839290" },
};

/** The planned meals in a window: [{ date, meal, dishes: [dish] }]. */
function mealsIn(slots, dishes, from, to) {
  const out = [];
  for (const slot of slots) {
    if (!slot?.date || slot.date < from || slot.date > to) continue;
    const list = (slot.items || []).map((i) => dishes.get(i.dishId)).filter(Boolean);
    if (list.length) out.push({ date: slot.date, meal: slot.meal, dishes: list });
  }
  return out;
}

function counts(meals) {
  const has = (m, key) => m.dishes.some((d) => dishFacts(d)[key]);
  const dinners = meals.filter((m) => m.meal === "dinner");
  return {
    meals: meals.length,
    dinners: dinners.length,
    days: new Set(meals.map((m) => m.date)).size,
    fish: meals.filter((m) => has(m, "fish")).length,
    vegetable: dinners.filter((m) => has(m, "vegetable")).length,
    salty: meals.filter((m) => has(m, "salty")).length,
    wholeGrain: meals.filter((m) => has(m, "wholeGrain")).length,
    whiteRice: meals.filter((m) => has(m, "whiteRice")).length,
    fried: dinners.filter((m) => has(m, "fried")).length,
    calciumDays: new Set(meals.filter((m) => has(m, "calcium")).map((m) => m.date)).size,
    sugar: meals.filter((m) => has(m, "sugar")).length,
  };
}

/**
 * The two-week report. plan: iterable of slots; dishes: Map id → dish.
 * Returns { from, to, now, before } with counts for the last BALANCE_DAYS
 * days (today included) and for the BALANCE_DAYS before that (null if empty).
 */
export function balanceReport({ plan, dishes, today = new Date() }) {
  const slots = [...plan];
  const to = dateKey(today);
  const from = dateKey(addDays(fromKey(to), -(BALANCE_DAYS - 1)));
  const beforeTo = dateKey(addDays(fromKey(from), -1));
  const beforeFrom = dateKey(addDays(fromKey(from), -BALANCE_DAYS));
  const before = counts(mealsIn(slots, dishes, beforeFrom, beforeTo));
  return { from, to, now: counts(mealsIn(slots, dishes, from, to)), before: before.meals ? before : null };
}

/** Fish meals to aim for in two weeks: two servings a week (FDA & EPA). */
export const FISH_GOAL = 4;

// ---------- When it's due ----------

/** Whether this phone should offer the two-week report. */
export function balanceDue(settings, now = Date.now()) {
  if (!settings?.balanceCheck) return false;
  const since = settings.balanceSeenAt || settings.balanceOnAt || 0;
  return now - since >= BALANCE_DAYS * DAY;
}

// ---------- Filling the week ----------

/** The whole-grain rice dish Fill serves with Korean dinners while Balance Check is on, if the menu has one. */
export function balanceRice(dishes) {
  const rices = dishes.filter((d) => d.categories?.includes("rice") && d.categories.includes("side") && dishFacts(d).wholeGrain);
  return rices.find((d) => d.favorite) || rices[0] || null;
}

/**
 * With Balance Check on, "Use our favorites" leans toward the report's goals:
 * two fish meals a week, not too many salty soups and sauces, whole grains,
 * vegetables at dinner, a calcium food each day, and fewer sweet breakfasts
 * and snacks. Returns a weight to multiply by.
 * sofar: [{ date, meal, dish }] already planned or picked this week.
 */
export function balanceNudge(dish, { meal, date, sofar = [] }) {
  const f = dishFacts(dish);
  const main = (m) => m === "lunch" || m === "dinner";
  const light = meal === "breakfast" || meal === "snack";
  let w = 1;
  if (f.fish && main(meal) && sofar.filter((x) => main(x.meal) && dishFacts(x.dish).fish).length < 2) w *= 1.8;
  if (f.salty) w *= Math.max(0.4, 0.9 ** sofar.filter((x) => dishFacts(x.dish).salty).length);
  if (f.wholeGrain) w *= 1.3;
  if (meal === "dinner" && !f.vegetable) w *= 0.7;
  if (light && f.sugar) w *= 0.7;
  if (light && f.calcium && !sofar.some((x) => x.date === date && dishFacts(x.dish).calcium)) w *= 1.4;
  return w;
}
