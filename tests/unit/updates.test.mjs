import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { acceptUpdate, weeklyPicks } from "../../js/updates.js";
import { validWeekly, validPhotos } from "../../js/trend-schema.js";
import { recipePreview } from "../../js/recipe-photos.js";
const feed = (name) => JSON.parse(readFileSync(new URL("../../" + name + ".json", import.meta.url)));
const weekly = feed("weekly");
const photos = feed("photos");

test("only complete, reviewed recipes with safe photo URLs are eligible", () => {
  assert.ok(validWeekly(weekly));
  const first = weekly.items[0];
  for (const patch of [{ imageUrl: "http://example.org/a.jpg" }, { imageUrl: "https://127.0.0.1/a.jpg" }, { trend: "hi", evidence: "javascript:test" }, { review: "" }, { steps: ["one"] }, { prep: -2 }, { cuisine: "invalid" }]) {
    assert.equal(validWeekly({ ...weekly, items: [{ ...first, ...patch }] }), false);
  }
  assert.equal(validWeekly({ ...weekly, items: [first, first] }), false);
  assert.equal(validWeekly({ ...weekly, updated: "2026-02-31" }), false);
});

test("an old, malformed or bundled response cannot replace a newer good edition", () => {
  assert.ok(acceptUpdate("weekly", weekly));
  assert.equal(acceptUpdate("weekly", { ...weekly, updated: "2000-01-02" }), false);
  assert.equal(acceptUpdate("weekly", { ...weekly, items: [] }), false);
  assert.equal(acceptUpdate("weekly", { ...weekly, items: [weekly.items[0]] }, true), false);
  assert.deepEqual(weeklyPicks(), weekly);
});

test("a photo correction replaces a default without changing the stored recipe", () => {
  const dish = { seedKey: "kimchi-mac-and-cheese", favorite: true, photoIds: ["family"] };
  const before = structuredClone(dish);
  const old = recipePreview(dish);
  assert.ok(validPhotos(photos));
  assert.ok(acceptUpdate("photos", photos));
  assert.notEqual(recipePreview(dish).src, old.src);
  const item = photos.items[0];
  for (const patch of [{ imageUrl: "data:image/png,bad" }, { url: "javascript:test" }, { key: "../x" }]) {
    assert.equal(acceptUpdate("photos", { ...photos, items: [{ ...item, ...patch }] }), false);
  }
  assert.equal(recipePreview(dish).src, item.imageUrl);
  assert.deepEqual(dish, before);
});

test("only explicit publisher cards with verified online links may omit local directions", () => {
  const item = { ...weekly.items[0], steps: [], publisherMethod: true };
  const eligible = (over) => validWeekly({ ...weekly, items: [{ ...item, ...over }] });
  assert.ok(eligible({}));
  for (const invalid of [{ publisherMethod: false }, { publisherMethod: "yes" }, { url: "javascript:test" }, { imageUrl: undefined }, { ingredients: [] }, { steps: ["wrong"] }]) {
    assert.equal(eligible(invalid), false);
  }
});
