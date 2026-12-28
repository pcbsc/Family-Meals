import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validFeed } from "../../js/trend-schema.js";

const feed = JSON.parse(readFileSync(new URL("../../trending.json", import.meta.url), "utf8"));
test("Trending needs complete, sourced, distinct recipes", () => {
  assert.ok(validFeed(feed));
  const first = feed.items[0];
  for (const patch of [{url: "javascript:alert(1)"}, {review: ""}, {steps: []}, {prep: first.minutes + 1}, {servings: 0}]) {
    assert.equal(validFeed({ ...feed, items: [{ ...first, ...patch }] }), false);
  }
  assert.equal(validFeed({ ...feed, items: [first, first] }), false);
});
