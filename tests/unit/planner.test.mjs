import { test } from "node:test";
import assert from "node:assert/strict";
import { weekStart, dateKey, fillWithFavorites, averageRating, isFavorite, slotId, storeItems } from "../../js/planner.js";

test("finds the start of the week", () => {
  // Wednesday, Oct 21 2026
  const wed = new Date(2026, 9, 21);
  assert.equal(dateKey(weekStart(wed, 0)), "2026-10-18");
  assert.equal(dateKey(weekStart(wed, 1)), "2026-10-19");
  assert.equal(slotId(wed, "dinner"), "2026-10-21|dinner");
});

test("ratings make favorites", () => {
  assert.equal(averageRating({ ratings: {} }), null);
  assert.equal(averageRating({ ratings: { a: 4, b: 3 } }), 3.5);
  assert.equal(isFavorite({ ratings: { a: 4, b: 3 } }), true);
  assert.equal(isFavorite({ favorite: true }), true);
  assert.equal(isFavorite({ ratings: { a: 2 } }), false);
});

test("fills a week without repeating dinners, wishes first", () => {
  const dishes = [
    { id: "a", meals: ["dinner"], categories: [] },
    { id: "b", meals: ["dinner"], categories: [] },
    { id: "c", meals: ["dinner"], categories: [] },
    { id: "d", meals: ["dinner"], categories: [] },
    { id: "e", meals: ["dinner"], categories: [] },
    { id: "f", meals: ["dinner"], categories: [] },
    { id: "g", meals: ["dinner"], categories: [] },
    { id: "side", meals: ["dinner"], categories: ["side"] },
    { id: "oats", meals: ["breakfast"], categories: [] },
  ];
  const empty = Array.from({ length: 7 }, (_, i) => ({ date: `2026-10-${18 + i}`, meal: "dinner" }));
  const out = fillWithFavorites({ dishes, empty, wishes: [{ dishId: "g" }], random: () => 0.5 });
  assert.equal(out.length, 7);
  assert.equal(out[0].dishId, "g");
  const ids = out.map((s) => s.dishId);
  assert.equal(new Set(ids).size, 7, "no repeated dinners");
  assert.ok(!ids.includes("side"), "side dishes aren't dinners on their own");
  assert.ok(!ids.includes("oats"), "breakfast dishes stay at breakfast");
});

test("weekday breakfasts lean quick", () => {
  const dishes = [
    { id: "pancakes", meals: ["breakfast"], categories: [], prepMinutes: 5, cookMinutes: 15 },
    { id: "toast", meals: ["breakfast"], categories: [], prepMinutes: 2, cookMinutes: 5 },
  ];
  let quick = 0;
  let n = 0;
  const seq = () => (n++ % 97) / 97;
  for (let i = 0; i < 200; i++) {
    // Tuesday, Oct 20 2026
    const [slot] = fillWithFavorites({ dishes, empty: [{ date: "2026-10-20", meal: "breakfast" }], random: seq });
    if (slot.dishId === "toast") quick++;
  }
  assert.ok(quick > 140, `quick breakfast picked ${quick}/200 times`);
});

test("a balanced week: one noodle and one fried dinner at most, proteins mixed, fish in, Korean mains get banchan", async () => {
  const { dinnerTraits } = await import("../../js/planner.js");
  const { STARTER_DISHES, cuisineOf } = await import("../../js/seed.js");
  const dishes = STARTER_DISHES.map((d) => ({ ...d, id: d.seedKey }));
  assert.equal(dinnerTraits(dishes.find((d) => d.id === "bulgogi")).protein, "beef");
  assert.equal(dinnerTraits(dishes.find((d) => d.id === "dakgangjeong")).fried, true);
  assert.equal(dinnerTraits(dishes.find((d) => d.id === "kimchi-fried-rice")).fried, false, "fried rice isn't deep-fried");
  let n = 0;
  const random = () => ((n = (n * 9301 + 49297) % 233280) / 233280);
  let noodles = 0;
  let fried = 0;
  let fish = 0;
  let banchan = 0;
  for (let w = 0; w < 100; w++) {
    const empty = Array.from({ length: 7 }, (_, i) => ({ date: `2026-10-${18 + i}`, meal: "dinner" }));
    const out = fillWithFavorites({ dishes, empty, random, cuisineOf });
    const t = out.map((o) => dinnerTraits(dishes.find((d) => d.id === o.dishId)));
    if (t.filter((x) => x.noodle).length > 1) noodles++;
    if (t.filter((x) => x.fried).length > 1) fried++;
    if (t.some((x) => x.fish)) fish++;
    for (const o of out) {
      if (!o.sideId) continue;
      banchan++;
      assert.ok(dishes.find((d) => d.id === o.sideId).categories.includes("side"));
      assert.equal(cuisineOf(dishes.find((d) => d.id === o.dishId)), "korean");
    }
  }
  assert.ok(noodles <= 15, `${noodles}/100 weeks with two noodle dinners`);
  assert.ok(fried <= 5, `${fried}/100 weeks with two fried dinners`);
  assert.ok(fish >= 55, `${fish}/100 weeks with fish`);
  assert.ok(banchan > 100, `${banchan} banchan in 100 weeks`);
});

test("fills balance with what's already planned", () => {
  const dishes = [
    { id: "ramen", meals: ["dinner"], categories: ["noodles"] },
    { id: "udon", meals: ["dinner"], categories: ["noodles"] },
    { id: "rice", meals: ["dinner"], categories: [] },
  ];
  let ramenOrUdon = 0;
  let n = 0;
  for (let i = 0; i < 200; i++) {
    const [slot] = fillWithFavorites({ dishes, empty: [{ date: "2026-10-24", meal: "dinner" }], planned: [{ date: "2026-10-23", meal: "dinner", dishId: "ramen" }], random: () => (n++ % 89) / 89 });
    if (slot.dishId !== "rice") ramenOrUdon++;
  }
  assert.ok(ramenOrUdon < 60, `a second noodle dinner ${ramenOrUdon}/200 times`);
});

test("counts what a week needs from the store, minus what we have and what dishes share", () => {
  const a = { id: "a", ingredients: ["1 lb chicken", "2 cups rice", "2 cups broccoli", "1 tsp salt"] };
  const b = { id: "b", ingredients: ["1 lb chicken", "1 cup rice", "1 carrot"] };
  // Salt is a staple; chicken we have; rice is bought once.
  assert.equal(storeItems([a, b], ["chicken"]), 3);
  assert.equal(storeItems([a, b]), 4);
});

test("filling picks dishes that share ingredients with the rest of the week", () => {
  const meals = ["lunch"];
  const planned = { id: "planned", meals: ["dinner"], ingredients: ["1 lb chicken", "2 cups rice", "1 cup carrot"] };
  const shares = { id: "shares", meals, ingredients: ["1 lb chicken", "1 cup rice", "1 cup spinach"] };
  const different = { id: "different", meals, ingredients: ["1 lb salmon", "1 cup quinoa", "1 bunch asparagus", "1 cup feta"] };
  const picks = fillWithFavorites({
    dishes: [planned, shares, different],
    empty: [{ date: "2027-01-05", meal: "lunch" }],
    planned: [{ date: "2027-01-04", meal: "dinner", dishId: "planned" }],
    random: () => 0.5,
  });
  assert.equal(picks[0].dishId, "shares");
  // What we already have counts too.
  const fromHave = fillWithFavorites({
    dishes: [shares, different],
    empty: [{ date: "2027-01-05", meal: "lunch" }],
    have: ["salmon", "quinoa", "asparagus", "feta"],
    random: () => 0.5,
  });
  assert.equal(fromHave[0].dishId, "different");
});

test("a week filled from the starter menu needs a short shopping list", async () => {
  const { STARTER_DISHES } = await import("../../js/seed.js");
  const dishes = STARTER_DISHES.map((d) => ({ ...d, id: `seed-${d.seedKey}` }));
  const byId = new Map(dishes.map((d) => [d.id, d]));
  const empty = [];
  for (let i = 4; i <= 10; i++) for (const meal of ["breakfast", "lunch", "dinner", "snack"]) empty.push({ date: `2027-01-${String(i).padStart(2, "0")}`, meal });
  let total = 0;
  for (let seed = 1; seed <= 10; seed++) {
    let x = seed;
    const random = () => ((x = (x * 16807) % 2147483647) - 1) / 2147483646;
    const picks = fillWithFavorites({ dishes, empty, random });
    total += storeItems(picks.flatMap((p) => [p.dishId, p.sideId]).filter(Boolean).map((id) => byId.get(id)));
  }
  // 28 meals from about 50 things or fewer (picking freely needs about 70).
  assert.ok(total / 10 < 50, `about ${total / 10} things`);
});

test("with a rice dish, Korean dinners without their own rice or noodles get it; rice is never a banchan", () => {
  const d = (id, ingredients, categories = ["korean"]) => ({ id, name: id, meals: ["dinner"], categories, cuisine: "korean", ingredients });
  const rice = d("japgokbap", ["1 cup white rice", "1/2 cup mixed grains"], ["korean", "rice", "side"]);
  const dishes = [
    d("bulgogi", ["1 lb beef", "3 tbsp soy sauce", "Steamed rice, for serving"]),
    d("bibimbap", ["4 cups cooked rice", "1 cup spinach"], ["korean", "rice"]),
    d("japchae", ["8 oz sweet potato noodles", "1 carrot"]),
    d("namul", ["1 lb spinach"], ["korean", "side"]),
    rice,
  ];
  const empty = ["2027-01-04", "2027-01-05", "2027-01-06"].map((date) => ({ date, meal: "dinner" }));
  const off = fillWithFavorites({ dishes, empty, random: () => 0.5, cuisineOf: (x) => x.cuisine });
  assert.ok(off.every((s) => !s.riceId && s.sideId !== "japgokbap"));
  const on = fillWithFavorites({ dishes, empty, rice, random: () => 0.5, cuisineOf: (x) => x.cuisine });
  const by = Object.fromEntries(on.map((s) => [s.dishId, s]));
  assert.equal(by.bulgogi.riceId, "japgokbap");
  assert.equal(by.bibimbap.riceId, undefined);
  assert.equal(by.japchae.riceId, undefined);
  assert.ok(on.every((s) => s.sideId === "namul"));
});
