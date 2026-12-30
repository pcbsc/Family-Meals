import { test } from "node:test";
import assert from "node:assert/strict";
import { STARTER_DISHES, cuisineOf } from "../../js/seed.js";
import { DIETS, NOT_INCLUDED, DIET_SOURCES, dietFacts, dietFits, dietPeople, dietSettings, fillDietPlates } from "../../js/diets.js";
import { fillWithFavorites, isSoup, keepDays } from "../../js/planner.js";

const dishes = STARTER_DISHES.map((d) => ({ ...d, id: `seed-${d.seedKey}` }));
const byKey = (key) => dishes.find((d) => d.seedKey === key);
const diet = (key) => DIETS.find((d) => d.key === key);
function rng(seed) { return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646; }

test("every diet says where its evidence is from, with links", () => {
  assert.ok(DIETS.length >= 8);
  for (const d of [...DIETS, ...NOT_INCLUDED]) {
    assert.ok(d.sources.length, d.name);
    for (const s of d.sources) assert.match(DIET_SOURCES[s]?.url || "", /^https:\/\//, `${d.name}: ${s}`);
  }
  for (const d of DIETS) for (const k of ["key", "emoji", "name", "short", "what", "why", "plan"]) assert.ok(d[k], `${d.name} ${k}`);
  // The crash diet people ask about is explained, not planned.
  assert.ok(NOT_INCLUDED.some((x) => /military/i.test(x.name)));
  assert.ok(!DIETS.some((x) => /military|army/i.test(x.name)));
});

test("vegetarian plates have no meat, fish or fish broth", () => {
  const veg = [diet("vegetarian")];
  const meat = /\b(beef|pork|chicken|turkey|bacon|ham|spam|sausage|fish|salmon|tuna|shrimp|anchov|clam|squid|crab|bonito|dashi)/i;
  const fits = dishes.filter((d) => dietFits(d, veg));
  assert.ok(fits.length > 20);
  for (const d of fits) assert.ok(!d.ingredients.some((l) => meat.test(l) && !/optional|for serving|garnish/i.test(l)), d.name);
  assert.equal(dietFacts(dishes.find((d) => /Doenjang Jjigae/.test(d.name))).vegetarian, false);
});

test("lower-carb plates skip rice, noodles, bread and sugar; lower-fat skips cream and cheese", () => {
  const low = [diet("lowCarb")];
  for (const d of dishes.filter((x) => dietFits(x, low))) {
    const f = dietFacts(d);
    assert.ok(!f.starchy && !f.sweet && !f.whiteRice, d.name);
  }
  assert.equal(dietFits(byKey("japgokbap"), low), false);
  const fat = [diet("lowFat")];
  for (const d of dishes.filter((x) => dietFits(x, fat))) assert.ok(!dietFacts(d).fatty && !dietFacts(d).fried, d.name);
});

test("side dishes and treats aren't a diet plate, and plates fit the meal", () => {
  for (const d of dishes) {
    if (d.categories.includes("side") || d.categories.includes("treat")) assert.equal(dietFits(d, DIETS), false);
  }
  const breakfast = dishes.filter((d) => dietFits(d, [diet("highProtein")], "breakfast"));
  assert.ok(breakfast.length && breakfast.every((d) => d.meals.includes("breakfast")));
});

test("Fill plans a plate that fits every diet that's on", () => {
  const days = ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08", "2027-01-09", "2027-01-10"];
  const spots = days.flatMap((date) => ["breakfast", "lunch", "dinner"].map((meal) => ({ date, meal })));
  const diets = [diet("dash"), diet("highProtein")];
  const family = fillWithFavorites({ dishes, empty: spots, random: rng(5), cookOnce: true, cuisineOf });
  const planned = family.flatMap((p) => p.items.map((i) => ({ ...i, date: p.date, meal: p.meal })));
  const plates = fillDietPlates({ dishes, spots, diets, planned, random: rng(9) });
  assert.equal(plates.length, spots.length);
  const byId = new Map(dishes.map((d) => [d.id, d]));
  const count = {};
  for (const p of plates) {
    assert.ok(dietFits(byId.get(p.dishId), diets, p.meal), byId.get(p.dishId).name);
    count[`${p.meal}|${p.dishId}`] = (count[`${p.meal}|${p.dishId}`] || 0) + 1;
  }
  for (const [k, n] of Object.entries(count)) assert.ok(n <= (k.startsWith("breakfast") ? 3 : 2), k);
  // Nothing fits a diet that rules everything out: no plate, not a wrong one.
  const none = { key: "none", fits: () => false, weight: () => 1 };
  assert.deepEqual(fillDietPlates({ dishes, spots, diets: [none] }), []);
});

test("who's on the diet: Mom & Dad until the family is set up, then the grown-ups picked", () => {
  assert.deepEqual(dietPeople({}, []), { names: ["Mom", "Dad"], count: 2, label: "Mom & Dad" });
  const people = [{ id: "a", name: "Jin", kid: false }, { id: "b", name: "Mina", kid: false }, { id: "c", name: "Leo", kid: true }];
  assert.equal(dietPeople({}, people).label, "Jin & Mina");
  assert.equal(dietPeople({ diet: { who: ["b"] } }, people).label, "Mina");
  assert.equal(dietPeople({ diet: { who: ["c"] } }, people).count, 2, "kids are never on a diet");
  assert.deepEqual(dietSettings({ diet: { on: ["dash", "nope"] } }).on, ["dash"]);
});

test("cook once: a Korean soup is cooked once for up to 3 dinners in 3 days, banchan within its fridge time", () => {
  const days = ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08", "2027-01-09", "2027-01-10"];
  const empty = days.map((date) => ({ date, meal: "dinner" }));
  const byId = new Map(dishes.map((d) => [d.id, d]));
  const korean = dishes.filter((d) => cuisineOf(d) === "korean");
  let leftovers = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const picks = fillWithFavorites({ dishes: korean, empty, random: rng(seed), cookOnce: true, cuisineOf });
    const spots = new Map(picks.map((p) => [`${p.date}|${p.meal}`, p]));
    for (const p of picks) {
      for (const item of p.items) {
        const dish = byId.get(item.dishId);
        if (item.leftover) {
          leftovers++;
          const pot = spots.get(item.from)?.items.find((i) => i.dishId === item.dishId && i.feeds);
          assert.ok(pot, `${dish.name} comes from a pot`);
          assert.ok(pot.feeds.includes(`${p.date}|${p.meal}`));
          const gap = (new Date(p.date) - new Date(item.from.slice(0, 10))) / 864e5;
          assert.ok(gap >= 1 && gap <= Math.min(2, keepDays(dish) - 1), `${dish.name} after ${gap} days`);
        }
        if (item.feeds) assert.ok(item.feeds.length <= (isSoup(dish) ? 2 : 1), dish.name);
      }
    }
  }
  assert.ok(leftovers > 20, "leftovers get planned");
  const off = fillWithFavorites({ dishes: korean, empty, random: rng(1), cuisineOf });
  assert.ok(off.every((p) => p.items.every((i) => !i.leftover && !i.feeds)));
});
