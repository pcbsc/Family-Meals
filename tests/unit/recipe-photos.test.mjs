import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { STARTER_DISHES } from "../../js/seed.js";
import { recipePreview } from "../../js/recipe-photos.js";
import { validFeed } from "../../js/trend-schema.js";

test("each starter has a distinct linked preview, including on older phones", () => {
  const images = new Set();
  for (const dish of STARTER_DISHES) {
    const preview = recipePreview(dish);
    assert.ok(preview, dish.seedKey);
    assert.equal(recipePreview({ id: "seed-" + dish.seedKey }), preview);
    for (const value of [preview.src, preview.url]) assert.equal(new URL(value).protocol, "https:");
    assert.ok(!images.has(preview.src), dish.seedKey);
    images.add(preview.src);
  }
  assert.equal(recipePreview({ name: "Bulgogi", id: "custom" }), null);
});

test("the bundled trends keep their photos when saved, and new feeds can include HTTPS photos", () => {
  const feed = JSON.parse(readFileSync(new URL("../../trending.json", import.meta.url), "utf8"));
  for (const r of feed.items) assert.ok(r.imageUrl || recipePreview({ sourceUrl: r.url }));
  const photo = (imageUrl) => validFeed({ ...feed, items: [{ ...feed.items[0], imageUrl }] });
  assert.ok(photo("https://example.org/photo.jpg"));
  assert.equal(photo("javascript:alert(1)"), false);
});
