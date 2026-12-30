import { test } from "node:test";
import assert from "node:assert/strict";
import { dishFacts, balanceReport, balanceDue, balanceNudge, balanceRice, BALANCE_DAYS } from "../../js/balance.js";

const dish = (name, ingredients, extra = {}) => ({ id: name, name, ingredients, ...extra });

test("salty: soups, kimchi, or two salty sauces; one splash of soy sauce isn't", () => {
  assert.equal(dishFacts(dish("Kimchi Jjigae", ["2 cups kimchi", "8 oz pork belly"])).salty, true);
  assert.equal(dishFacts(dish("Seaweed Soup (Miyeok Guk)", ["1 oz dried seaweed", "1 tbsp soup soy sauce"])).salty, true);
  assert.equal(dishFacts(dish("Spicy Pork", ["1 lb pork", "2 tbsp gochujang", "1 tbsp soy sauce"])).salty, true);
  assert.equal(dishFacts(dish("Beef Bulgogi", ["1 lb beef", "3 tbsp soy sauce", "1 pear, grated"])).salty, false);
});

test("fish counts real fish, not optional tuna, fish cakes, salted shrimp or broth anchovies", () => {
  assert.equal(dishFacts(dish("Salmon Bowl", ["1 lb salmon", "2 cups rice"])).fish, true);
  assert.equal(dishFacts(dish("Rice Balls", ["2 cups rice", "1 can tuna, drained (optional)"])).fish, false);
  assert.equal(dishFacts(dish("Fish Cake Soup", ["8 oz Korean fish cakes (eomuk)", "6 cups anchovy broth"])).fish, false);
  assert.equal(dishFacts(dish("Zucchini", ["1 zucchini", "1 tsp salted shrimp (saeujeot)"])).fish, false);
  assert.equal(dishFacts(dish("Tteokbokki", ["1 lb rice cakes", "4 dried anchovies and a piece of kelp (or 3 cups broth)"])).fish, false);
});

test("calcium and sugar skip a spoonful or a pinch; fried skips baked and stir-fried", () => {
  assert.equal(dishFacts(dish("Omelet", ["4 eggs", "1 tbsp milk"])).calcium, false);
  assert.equal(dishFacts(dish("Smoothie", ["1 cup milk", "1 banana"])).calcium, true);
  assert.equal(dishFacts(dish("Cocoa", ["1 cup coconut milk"])).calcium, false);
  assert.equal(dishFacts(dish("Shakshuka", ["6 eggs", "1 tsp sugar"])).sugar, false);
  assert.equal(dishFacts(dish("Pancakes", ["2 cups flour", "2 tbsp sugar"])).sugar, true);
  assert.equal(dishFacts(dish("Sugar Snap Stir-Fry", ["2 cups sugar snap peas"])).sugar, false);
  assert.equal(dishFacts(dish("Chicken Katsu", ["2 chicken breasts", "1 cup panko"])).fried, true);
  assert.equal(dishFacts(dish("Baked Chicken Tenders", ["1 lb chicken tenders"])).fried, false);
  assert.equal(dishFacts(dish("Cheesy Stir-Fried Chicken", ["1 lb chicken"])).fried, false);
});

test("grains: brown or multigrain rice is whole; rice vinegar and rice cakes aren't white rice", () => {
  assert.equal(dishFacts(dish("Japgokbap", ["1 cup multigrain rice"])).wholeGrain, true);
  assert.equal(dishFacts(dish("Bibimbap", ["2 cups cooked short-grain rice"])).whiteRice, true);
  assert.equal(dishFacts(dish("Pickles", ["1 cup rice vinegar"])).whiteRice, false);
  assert.equal(dishFacts(dish("Tteokguk", ["1 lb rice cakes"])).whiteRice, false);
  const japgok = dishFacts(dish("Multigrain Rice", ["1 1/3 cups short-grain white rice", "2/3 cup mixed grains (brown rice, barley)"]));
  assert.deepEqual([japgok.wholeGrain, japgok.whiteRice], [true, false]);
});

test("the multigrain rice Fill serves is a whole-grain rice side, a favorite first", () => {
  const plain = dish("Steamed Rice", ["2 cups short-grain white rice"], { categories: ["rice", "side"] });
  const japgok = dish("Japgokbap", ["1 cup white rice", "1/2 cup multigrain mix"], { categories: ["korean", "rice", "side"] });
  const mine = dish("Our Barley Rice", ["1 cup rice", "1/2 cup barley"], { categories: ["rice", "side"], favorite: true });
  const bowl = dish("Brown Rice Bowl", ["2 cups brown rice", "1 lb chicken"], { categories: ["rice"] });
  assert.equal(balanceRice([plain, bowl]), null);
  assert.equal(balanceRice([plain, japgok, bowl]), japgok);
  assert.equal(balanceRice([japgok, mine]), mine);
});

test("the report counts the last two weeks, and compares with the two before", () => {
  const dishes = new Map([
    ["salmon", dish("Salmon & Broccoli", ["1 lb salmon", "2 cups broccoli"])],
    ["ramen", dish("Ramen", ["2 packs ramen", "1 egg"], { categories: ["noodles", "soup"] })],
  ]);
  const today = new Date(2027, 0, 20);
  const plan = [
    { date: "2027-01-20", meal: "dinner", items: [{ dishId: "salmon" }] },
    { date: "2027-01-10", meal: "dinner", items: [{ dishId: "ramen" }] },
    { date: "2027-01-07", meal: "dinner", items: [{ dishId: "salmon" }] }, // 14 days back: the window's first day
    { date: "2027-01-06", meal: "lunch", items: [{ dishId: "ramen" }] }, // the two weeks before
    { date: "2027-01-21", meal: "dinner", items: [{ dishId: "ramen" }] }, // tomorrow: not yet
  ];
  const r = balanceReport({ plan, dishes, today });
  assert.equal(r.from, "2027-01-07");
  assert.equal(r.to, "2027-01-20");
  assert.deepEqual(
    { meals: r.now.meals, dinners: r.now.dinners, fish: r.now.fish, vegetable: r.now.vegetable, salty: r.now.salty, calciumDays: r.now.calciumDays },
    { meals: 3, dinners: 3, fish: 2, vegetable: 2, salty: 1, calciumDays: 2 },
  );
  assert.equal(r.before.meals, 1);
  assert.equal(r.before.salty, 1);
  assert.equal(balanceReport({ plan: plan.slice(0, 3), dishes, today }).before, null);
});

test("due every two weeks after turning it on or seeing the last one", () => {
  const day = 24 * 3600 * 1000;
  const now = Date.UTC(2027, 0, 30);
  assert.equal(balanceDue({ balanceCheck: false, balanceOnAt: 0 }, now), false);
  assert.equal(balanceDue({ balanceCheck: true, balanceOnAt: now - 13 * day }, now), false);
  assert.equal(balanceDue({ balanceCheck: true, balanceOnAt: now - BALANCE_DAYS * day }, now), true);
  assert.equal(balanceDue({ balanceCheck: true, balanceOnAt: now - 40 * day, balanceSeenAt: now - 2 * day }, now), false);
});

test("filling leans toward fish, away from salty repeats and sweet snacks", () => {
  const salmon = dish("Salmon", ["1 lb salmon", "2 cups broccoli"]);
  const stew = dish("Kimchi Jjigae", ["2 cups kimchi", "1 cup zucchini"]);
  const cookie = dish("Cookies", ["2 cups flour", "1 cup sugar"]);
  const date = "2027-01-05";
  assert.ok(balanceNudge(salmon, { meal: "dinner", date, sofar: [] }) > 1);
  const salty = [{ date: "2027-01-04", meal: "dinner", dish: stew }, { date: "2027-01-03", meal: "dinner", dish: stew }];
  assert.ok(balanceNudge(stew, { meal: "dinner", date, sofar: salty }) < balanceNudge(stew, { meal: "dinner", date, sofar: [] }));
  assert.ok(balanceNudge(cookie, { meal: "snack", date, sofar: [] }) < 1);
});
