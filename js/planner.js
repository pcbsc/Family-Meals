// Dates and the no-AI planner ("Fill with favorites"). Pure functions, so the
// unit tests can run them in Node.
import { keyIngredients, haveCovers, aisleFor } from "./recipe.js";
import { leftoversFor } from "./storage.js";

export function dateKey(date) {
  const d = new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function fromKey(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(date, n) {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}

/** The first day of the week holding `date`; startsOn is 0 (Sunday) or 1 (Monday). */
export function weekStart(date, startsOn = 0) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  const diff = (d.getDay() - startsOn + 7) % 7;
  return addDays(d, -diff);
}

export function weekDays(start) {
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

export function slotId(date, meal) {
  return `${typeof date === "string" ? date : dateKey(date)}|${meal}`;
}

/** Average family rating from 1 (no thanks) to 4 (love it), or null if nobody rated it. */
export function averageRating(dish) {
  const scores = Object.values(dish?.ratings || {}).filter((n) => n > 0);
  if (!scores.length) return null;
  return scores.reduce((a, b) => a + b, 0) / scores.length;
}

export function isFavorite(dish) {
  const avg = averageRating(dish);
  return !!dish?.favorite || (!dish?.hideFavorite && avg != null && avg >= 3.5);
}

// ---------- A balanced week ----------

// The main protein is the first ingredient line that names one (broths and sauces don't count).
const PROTEINS = [
  ["fish", /\b(salmon|cod|mackerel|tuna|pollock|tilapia|halibut|fish(?! (sauce|cakes?|balls?))|shrimp|prawns?|squid|clams?|mussels?|crab|seafood|anchov(?:y|ies)(?! broth))\b/],
  ["beef", /\b(beef|ribeye|sirloin|brisket|short ribs?|steak|chuck|flank)\b/],
  ["pork", /\b(pork|bacon|ham|spam|sausages?|hot dogs?|samgyeopsal)\b/],
  ["chicken", /\b(chicken|turkey|drumsticks?|thighs?)\b/],
  ["tofu", /\b(tofu)\b/],
  ["egg", /\b(eggs?)\b/],
];
const NOT_PROTEIN = /\b(broth|stock|bouillon|sauce|powder|dashida|fish cakes?)\b/;
const FRIED_NAME = /\b(katsu|tonkatsu|tempura|karaage|corn dogs?|gangjeong|nuggets|fritters?|fried chicken|chicken tenders|french fries|fries|churros?|donuts?)\b/i;
// Baked, air-fried and stir-fried versions aren't deep-fried.
const NOT_FRIED = /\b(baked|oven|air[- ]fried|air[- ]fryer|stir[- ]fried)\b/i;

/** What a dinner is like, for balancing a week: { protein, fish, noodle, fried, minutes }. */
export function dinnerTraits(dish) {
  let protein = "";
  for (const line of dish?.ingredients || []) {
    const l = String(line).toLowerCase();
    if (NOT_PROTEIN.test(l) && !/\b(and|with)\b/.test(l)) continue;
    protein = PROTEINS.find(([, re]) => re.test(l))?.[0] || "";
    if (protein) break;
  }
  const cats = dish?.categories || [];
  const deepFried = (dish?.ingredients || []).some((l) => /\bfor (deep[- ])?frying\b|deep[- ]fr/i.test(l) && /\bcups?|quarts?\b/i.test(l));
  return {
    protein,
    fish: cats.includes("seafood") || protein === "fish",
    noodle: cats.includes("noodles"),
    fried: (FRIED_NAME.test(dish?.name || "") && !NOT_FRIED.test(dish?.name || "")) || deepFried,
    minutes: (dish?.prepMinutes || 0) + (dish?.cookMinutes || 0),
  };
}

// Monday to Thursday nights are school nights.
const schoolNight = (date) => [1, 2, 3, 4].includes(fromKey(date).getDay());

/**
 * How a dinner fits the week so far: at most one noodle and one fried dinner,
 * a mix of proteins (not the same two nights running), fish at least once,
 * and 40 minutes or less on school nights.
 */
function balanceFor(dish, date, week) {
  const t = dinnerTraits(dish);
  const before = week.filter((x) => x.date < date).sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  let w = 1;
  if (t.noodle && week.some((x) => x.traits.noodle)) w *= 0.15;
  // Fried food now and then, not every week.
  if (t.fried) w *= week.some((x) => x.traits.fried) ? 0.1 : 0.4;
  if (t.protein && before?.traits.protein === t.protein) w *= 0.3;
  if (t.protein && week.filter((x) => x.traits.protein === t.protein).length >= 2) w *= 0.5;
  if (t.fish && !week.some((x) => x.traits.fish)) w *= 2.5;
  if (schoolNight(date) && t.minutes > 40) w *= 0.35;
  return w;
}

export function weightFor(dish, recentIds, { meal, date } = {}) {
  let w = 1;
  // School and work mornings need a quick breakfast; save pancakes for the weekend.
  if (meal === "breakfast" && date) {
    const day = fromKey(date).getDay();
    const minutes = (dish.prepMinutes || 0) + (dish.cookMinutes || 0);
    if (day !== 0 && day !== 6 && minutes > 15) w *= 0.25;
  }
  if (dish.favorite) w += 3;
  const avg = averageRating(dish);
  if (avg != null) w += (avg - 2.5) * 1.5;
  if (dish.categories?.includes("kid-favorite")) w += 0.5;
  if (recentIds.has(dish.id)) w *= 0.3;
  return Math.max(0.05, w);
}

export function pick(candidates, weights, random) {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = random() * total;
  for (let i = 0; i < candidates.length; i++) {
    r -= weights[i];
    if (r <= 0) return candidates[i];
  }
  return candidates[candidates.length - 1];
}

const REPEATS_ALLOWED = { breakfast: 2, lunch: 1, dinner: 1, snack: 3 };

// ---------- Cook once, eat for days ----------

/** Soups and stews (jjigae, guk, tang): cooked once, they keep in the fridge for days. */
export function isSoup(dish) {
  return leftoversFor(dish)?.key === "soups-stews";
}

/** How many days a cooked dish keeps in the fridge, by the storage guide (the low end). */
export function keepDays(dish) {
  const f = leftoversFor(dish)?.fridge;
  return f?.unit === "days" ? f.min : 1;
}

const daysBetween = (a, b) => Math.round((fromKey(b) - fromKey(a)) / (24 * 3600 * 1000));

// ---------- A short shopping list ----------

// Each thing a dish needs that isn't in the cart yet makes it this much less likely.
const NEW_ITEM = 0.72;
// How many of the best-fitting dishes each meal is chosen from.
const SHORTLIST = 10;
// Onions, garlic, herbs and the like don't count as the vegetables in a dinner.
const NOT_A_VEGETABLE = /\b(onion|garlic|ginger|scallion|chil(?:i|e)s?|jalape|cilantro|parsley|basil|mint|dill|thyme|rosemary|herbs?|lemon|lime|shallot|chive|leek)\b/;

/** The shopping cart for a week: what we have plus everything the planned dishes need. */
export function shoppingCart(have = []) {
  const items = new Set(have.map((n) => String(n).toLowerCase().trim()).filter(Boolean));
  const covered = new Map();
  const has = (need) => {
    if (!covered.has(need)) covered.set(need, [...items].some((x) => haveCovers(x, need)));
    return covered.get(need);
  };
  return {
    has,
    /** What a dish would add to the cart. */
    newFor: (needs) => [...needs].filter((n) => !has(n)),
    add(needs) {
      for (const n of needs) {
        if (has(n)) continue;
        items.add(n);
        covered.clear();
      }
    },
  };
}

/** How many things a set of dishes needs from the store, beyond what we have. */
export function storeItems(dishes, have = []) {
  const cart = shoppingCart(have);
  let n = 0;
  for (const d of dishes) {
    const fresh = cart.newFor(keyIngredients(d));
    n += fresh.length;
    cart.add(fresh);
  }
  return n;
}

const hasVegetable = (needs) => [...needs].some((n) => aisleFor(n) === "produce" && !NOT_A_VEGETABLE.test(n));

/** Whether a dish has vegetables in it (not just onion, garlic or herbs). */
export function dishHasVegetable(dish) {
  return hasVegetable(keyIngredients(dish));
}

/** How many different vegetables and fruits a dish has (onion, garlic and herbs don't count). */
export function vegetableCount(dish) {
  return [...keyIngredients(dish)].filter((n) => aisleFor(n) === "produce" && !NOT_A_VEGETABLE.test(n)).length;
}

/**
 * Fills empty slots with dishes the family likes, without AI.
 * dishes: menu; empty: [{date, meal}] to fill; wishes: [{dishId}];
 * recentIds: dish ids planned in the last week (picked less often);
 * planned: [{date, meal, dishId}] already in the week, so the week balances.
 * A Korean dinner gets a banchan on the side, like a real Korean table.
 * nudge(dish, { meal, date, sofar }) can weigh each choice too (Balance Check);
 * sofar is [{ date, meal, dish }] planned or picked so far.
 * rice: a rice dish (multigrain, with Balance Check) to serve with Korean dinners
 * that don't come with their own rice or noodles.
 * Returns [{date, meal, dishId, sideId?, riceId?}].
 */
// A main that comes with its own rice, noodles, bread or rice cakes doesn't get a bowl of rice.
// "Rice, for serving" is the bowl of rice itself, so it doesn't count.
const OWN_STARCH = /(?<!cauliflower )\brice\b(?! (vinegar|wine|syrup|flour))|noodle|ramen|ramyeon|udon|somen|spaghetti|pasta|macaroni|fettuccine|linguine|penne|rigatoni|ziti|fusilli|farfalle|rotini|orzo|lasagna|gnocchi|couscous|tortilla|bread|\bbuns?\b|tteok|dumpling|mandu|wonton/i;
const FOR_SERVING = /\b(for|to) serv(e|ing)\b|\boptional\b/i;
export function hasOwnStarch(dish) {
  return (dish.ingredients || []).some((line) => OWN_STARCH.test(line) && !FOR_SERVING.test(line));
}

export function fillWithFavorites({
  dishes, empty, wishes = [], recentIds = new Set(), planned = [], have = [], nudge = null, rice = null, cookOnce = false, random = Math.random,
  cuisineOf = (d) => d.cuisine || ((d.categories || []).includes("korean") ? "korean" : ""),
}) {
  const used = {};
  const result = [];
  const byId = new Map(dishes.map((d) => [d.id, d]));
  // Dishes that share ingredients with the rest of the week (or use what we have) come first,
  // so the shopping list stays short.
  const needs = new Map(dishes.map((d) => [d.id, keyIngredients(d)]));
  const cart = shoppingCart(have);
  for (const p of planned) if (needs.has(p.dishId)) cart.add(needs.get(p.dishId));
  const shopping = (d) => NEW_ITEM ** cart.newFor(needs.get(d.id)).length;
  // A dinner with vegetables in it (or a Korean main, which gets a banchan) makes a balanced plate.
  const plate = (d) => (hasVegetable(needs.get(d.id)) || cuisineOf(d) === "korean" ? 1 : 0.5);
  const week = planned
    .filter((p) => p.meal === "dinner" && byId.has(p.dishId))
    .map((p) => ({ date: p.date, traits: dinnerTraits(byId.get(p.dishId)) }));
  for (const p of planned) used[p.dishId] = (used[p.dishId] || 0) + 1;
  const sofar = planned.filter((p) => byId.has(p.dishId)).map((p) => ({ date: p.date, meal: p.meal, dish: byId.get(p.dishId) }));
  // Rice isn't a banchan: it only comes with dinner when there's a rice dish to serve.
  const banchan = dishes.filter((d) => (d.categories || []).includes("side") && !d.categories.includes("rice") && cuisineOf(d) === "korean");
  const sidesUsed = {};
  // Cook once, eat for days: a Korean soup to go with dinners, and what's still in the fridge.
  const soups = cookOnce ? dishes.filter((d) => cuisineOf(d) === "korean" && isSoup(d) && !hasOwnStarch(d) &&
    (d.meals?.length ? d.meals.includes("dinner") : true)) : [];
  const open = { soup: null, side: null };
  const wishQueue = wishes.map((w) => w.dishId).filter((id) => dishes.some((d) => d.id === id));
  for (const { date, meal } of empty) {
    const fits = dishes.filter((d) => (d.meals?.length ? d.meals.includes(meal) : meal === "dinner"));
    if (!fits.length) continue;
    const wished = wishQueue.findIndex((id) => fits.some((d) => d.id === id) && !(used[id] >= 1));
    let chosen;
    if (wished >= 0) {
      chosen = fits.find((d) => d.id === wishQueue[wished]);
      wishQueue.splice(wished, 1);
    } else {
      // Side dishes don't make a meal on their own.
      const mains = fits.filter((d) => !d.categories?.includes("side"));
      const pool = (mains.length ? mains : fits).filter((d) => (used[d.id] || 0) < REPEATS_ALLOWED[meal]);
      const options = pool.length ? pool : fits;
      const weights = options.map((d) => weightFor(d, recentIds, { meal, date }) * shopping(d) *
        (meal === "dinner" ? balanceFor(d, date, week) * plate(d) : 1) * (nudge ? nudge(d, { meal, date, sofar }) : 1));
      // Choose among the best few, so a good fit wins but the week still changes each time.
      const best = options.map((d, i) => [d, weights[i]]).sort((a, b) => b[1] - a[1]).slice(0, SHORTLIST);
      chosen = pick(best.map(([d]) => d), best.map(([, w]) => w), random);
    }
    used[chosen.id] = (used[chosen.id] || 0) + 1;
    cart.add(needs.get(chosen.id));
    sofar.push({ date, meal, dish: chosen });
    const slot = { date, meal, dishId: chosen.id, items: [{ dishId: chosen.id }] };
    const here = slotId(date, meal);
    // Something cooked earlier this week, still good: it's leftovers tonight (nothing to buy).
    const reuse = (kind, dish) => {
      const o = open[kind];
      if (!o || (dish && o.dish.id !== dish.id) || o.uses >= o.most || daysBetween(o.date, date) > o.days) return null;
      o.uses++;
      o.item.feeds.push(here);
      sofar.push({ date, meal, dish: o.dish });
      slot.items.push({ dishId: o.dish.id, leftover: true, from: o.spot });
      return o.dish;
    };
    const cook = (kind, dish, most) => {
      const item = { dishId: dish.id, feeds: [] };
      open[kind] = { dish, date, spot: here, item, uses: 1, most, days: Math.min(2, keepDays(dish) - 1) };
      return item;
    };
    if (meal === "dinner") {
      week.push({ date, traits: dinnerTraits(chosen) });
      const korean = cuisineOf(chosen) === "korean";
      // Rice and a banchan with a Korean main (not with a side dish, a soup on its own is fine too).
      const isMain = !(chosen.categories || []).includes("side");
      if (cookOnce && isMain && korean) {
        if (isSoup(chosen)) {
          // A soup that keeps is tonight's main, and the soup for the next dinners.
          const o = open.soup;
          const spent = !o || o.uses >= o.most || daysBetween(o.date, date) > o.days;
          if (spent && !hasOwnStarch(chosen)) slot.items[0] = cook("soup", chosen, 3);
        } else {
          const left = reuse("soup");
          if (left) slot.soupId = left.id;
          else if (soups.length) {
            const pool = soups.filter((d) => d.id !== chosen.id);
            const best = pool.map((d) => [d, weightFor(d, recentIds) * shopping(d) * (nudge ? nudge(d, { meal, date, sofar }) : 1) * 0.5 ** (used[d.id] || 0)])
              .sort((a, b) => b[1] - a[1]).slice(0, SHORTLIST);
            if (best.length) {
              const soup = pick(best.map(([d]) => d), best.map(([, w]) => w), random);
              used[soup.id] = (used[soup.id] || 0) + 1;
              cart.add(needs.get(soup.id));
              sofar.push({ date, meal, dish: soup });
              slot.items.push(cook("soup", soup, 3));
              slot.soupId = soup.id;
            }
          }
        }
      }
      const sides = banchan.filter((b) => b.id !== chosen.id);
      if (isMain && korean && sides.length) {
        const left = cookOnce ? reuse("side") : null;
        if (left) slot.sideId = left.id;
        else {
          const fewest = Math.min(...sides.map((b) => sidesUsed[b.id] || 0));
          const fresh = sides.filter((b) => (sidesUsed[b.id] || 0) === fewest);
          const side = pick(fresh, fresh.map((b) => weightFor(b, recentIds)), random);
          sidesUsed[side.id] = (sidesUsed[side.id] || 0) + 1;
          cart.add(needs.get(side.id));
          sofar.push({ date, meal, dish: side });
          slot.sideId = side.id;
          // Banchan keeps a day or two (crispy ones don't).
          if (cookOnce && !dinnerTraits(side).fried) slot.items.push(cook("side", side, 2));
          else slot.items.push({ dishId: side.id });
        }
      }
      if (isMain && rice && korean && !hasOwnStarch(chosen)) {
        cart.add(needs.get(rice.id));
        sofar.push({ date, meal, dish: rice });
        slot.riceId = rice.id;
        slot.items.push({ dishId: rice.id });
      }
    }
    result.push(slot);
  }
  return result;
}

/**
 * A few dishes to swap in for a meal: ones that suit it, favorites and
 * well-liked first, the same kind of food a little ahead, never the ones in
 * exclude. random() picks among close scores, so "more ideas" shows others.
 */
export function suggestDishes(dishes, { meal, exclude = new Set(), cuisine = "", cuisineOf = () => "", count = 4, random = Math.random }) {
  const fits = (d) => (d.meals?.length ? d.meals : ["dinner"]).includes(meal) && !exclude.has(d.id);
  const main = (d) => meal === "snack" || !(d.categories || []).includes("side");
  return dishes
    .filter((d) => fits(d) && main(d))
    .map((d) => ({
      d,
      score: (isFavorite(d) ? 3 : 0) + (averageRating(d) ?? 2) + (cuisine && cuisineOf(d) === cuisine ? 1.5 : 0) + random() * 2.5,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, count)
    .map((x) => x.d);
}

// ---------- Calendar ----------

const MEAL_TIMES = { breakfast: ["0730", "0800"], lunch: ["1200", "1230"], snack: ["1530", "1545"], dinner: ["1800", "1900"] };

const icsText = (s) => String(s ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

// Lines longer than 75 bytes are folded: a line break and a space.
function fold(line) {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out = [];
  let chunk = "";
  let size = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (size + n > (out.length ? 74 : 75)) {
      out.push(chunk);
      chunk = "";
      size = 0;
    }
    chunk += ch;
    size += n;
  }
  out.push(chunk);
  return out.join("\r\n ");
}

/**
 * A calendar file (.ics) with one event per planned meal, at the family's usual
 * time and in the phone's own time zone. entries: [{ date, meal, title, detail }].
 */
export function weekCalendar(entries, { now = new Date() } = {}) {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Family Menu//Meals//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  for (const e of entries) {
    const day = dateKey(e.date).replace(/-/g, "");
    const [from, to] = MEAL_TIMES[e.meal] || MEAL_TIMES.dinner;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${day}-${e.meal}@family-menu`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${day}T${from}00`,
      `DTEND:${day}T${to}00`,
      `SUMMARY:${icsText(e.title)}`,
      ...(e.detail ? [`DESCRIPTION:${icsText(e.detail)}`] : []),
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
