import { test } from "node:test";
import assert from "node:assert/strict";
import { capture, cardsFor, merge } from "../../js/pair-data.js";
import { isFavorite } from "../../js/planner.js";

const week = "2027-05-02";
const slot = week + "|dinner";
function phone(role, id) {
  const s = {
    settings: { apiKey: "secret", pin: "4321", members: [{ name: "private" }] },
    dishes: new Map([[id, {
      id, name: id, ratings: { private: 2 }, notes: "private", favorite: true,
      ingredients: ["1 cup rice"], steps: ["Steam"], photoIds: ["private"],
    }]]),
    plan: new Map([[slot, { id: slot, date: week, meal: "dinner", items: [{ dishId: id, servings: 4 }], choices: [], rated: "private" }]]),
    shopping: new Map([[week, { id: week, extras: [{ id, text: id, checked: false }], checked: {}, recipes: [] }]]),
  };
  const cfg = { rows: {}, role };
  capture(s, cfg, true);
  return { s, cfg };
}
function packet({ s, cfg }) {
  capture(s, cfg);
  return structuredClone([cfg.rows, cardsFor(s, cfg.rows)]);
}
function apply({ s, cfg }, msg) {
  capture(s, cfg);
  const { changed, rows, writes } = merge(s, cfg, ...msg);
  for (const [k, entries] of Object.entries(writes)) {
    for (const [id, val] of entries) {
      if (k === "settings") s.settings = val.value;
      else if (k === "wishes") s.wishes = [...(s.wishes || []).filter((w) => w.id !== id), ...(val ? [val] : [])];
      else if (val) s[k].set(id, val);
      else s[k].delete(id);
    }
  }
  cfg.rows = rows;
  return changed;
}
function sync(a, b) {
  const left = packet(a), right = packet(b);
  apply(a, right);
  apply(b, left);
}
test("pairing combines hearts and groceries, resolving only the overlapping meal", () => {
  const a = phone(1, "rice"), b = phone(0, "miso");
  sync(a, b);
  for (const { s, cfg } of [a, b]) {
    assert.equal(s.plan.get(slot).items[0].dishId, "rice");
    assert.equal(s.shopping.get(week).extras.length, 2);
    assert.equal([...s.dishes.values()].filter(isFavorite).length, 2);
    assert.equal(capture(s, cfg), false);
  }
  assert.equal(apply(a, packet(b)), false);
});
test("only referenced recipe details are included, without private fields", () => {
  const a = phone(1, "rice");
  a.s.dishes.set("other", { id: "other", name: "private" });
  const msg = packet(a);
  assert.doesNotMatch(JSON.stringify(msg), /private|4321|secret|photoIds|members|ratings|notes/);
  assert.equal(msg[1][0].ingredients[0], "1 cup rice");
});
test("concurrent grocery edits survive, and cleared items and plans stay deleted after replay", () => {
  const a = phone(1, "rice"), b = phone(0, "miso");
  sync(a, b);
  const old = packet(b);
  const left = a.s.shopping.get(week), right = b.s.shopping.get(week);
  left.checked.rice = true;
  left.extras = left.extras.filter(x => x.id !== "rice");
  a.s.plan.delete(slot);
  right.extras.find(x => x.id === "miso").checked = true;
  right.recipes.push({ dishId: "miso", servings: 3 });
  sync(a, b);
  for (const p of [a, b]) {
    assert.equal(apply(p, old), false);
    assert.equal(p.s.plan.size, 0);
    const w = p.s.shopping.get(week);
    assert.deepEqual(w.extras, [{ id: "miso", text: "miso", checked: true }]);
    assert.equal(w.checked.rice, true);
    assert.equal(w.recipes[0].servings, 3);
  }
  b.s.shopping.get(week).checked = {};
  b.s.shopping.get(week).recipes = [];
  sync(a, b);
  assert.deepEqual(a.s.shopping.get(week).checked, {});
  assert.deepEqual(a.s.shopping.get(week).recipes, []);
});
test("removing a heart also works for automatic favorites without sharing ratings", () => {
  const a = phone(1, "rice"), b = phone(0, "miso");
  const d = a.s.dishes.get("rice");
  d.ratings = { me: 4 };
  sync(a, b);
  b.s.dishes.get("rice").favorite = false;
  sync(a, b);
  assert.equal(isFavorite(a.s.dishes.get("rice")), false);
  assert.equal(a.s.dishes.get("rice").ratings.me, 4);
});

test("paired phones share the kids' wishes, and taking one off goes across too", () => {
  const a = phone(1, "rice"), b = phone(0, "miso");
  sync(a, b);
  a.s.wishes = [{ id: "w-1", dishId: "rice", memberId: "kid", createdAt: 10 }];
  b.s.wishes = [{ id: "w-2", dishId: null, text: "Pancakes!", memberId: "kid", createdAt: 20 }];
  sync(a, b);
  const ids = (p) => (p.s.wishes || []).map((w) => w.id).sort();
  assert.deepEqual(ids(a), ["w-1", "w-2"]);
  assert.deepEqual(ids(b), ["w-1", "w-2"]);
  assert.equal(b.s.wishes.find((w) => w.id === "w-2").text, "Pancakes!");
  // The wished-for dish comes along too, so the wish has something to show.
  assert.ok(b.s.dishes.has("rice"));
  a.s.wishes = a.s.wishes.filter((w) => w.id !== "w-2");
  sync(a, b);
  assert.deepEqual(ids(b), ["w-1"]);
});

test("a broken wish from the other phone is ignored", () => {
  const a = phone(1, "rice");
  const rows = { [JSON.stringify(["wish", "w-x"])]: [Date.now(), 0, { createdAt: "soon", text: 5 }] };
  const { writes } = merge(a.s, a.cfg, rows, []);
  assert.equal(writes.wishes.size, 0);
});
