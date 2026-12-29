import test from "node:test";
import assert from "node:assert/strict";
import { captionTarget, parseReelCaption, publicCaption } from "../../js/reels.js";
import { videoInfo } from "../../js/video.js";

test("Instagram lookup drops tracking details and never sends a share token or other site", async () => {
  const target = captionTarget(videoInfo("https://www.instagram.com/homecook/reel/Abcde123/?igsh=private"));
  assert.equal(target, "https://www.instagram.com/reel/Abcde123/embed/captioned/");
  for (const url of ["https://www.instagram.com/share/reel/opaque/", "https://www.instagram.com.evil.example/p/Abcde123/", "https://youtu.be/Abcdefghijk"]) {
    assert.equal(captionTarget(videoInfo(url)), "");
  }
  await assert.rejects(publicCaption("https://example.org/"), /Invalid post/);
});

test("Reel captions with emoji headings, keycap steps and hashtags", () => {
  const result = parseReelCaption("🍚 Gochujang Rice\n🥬 Ingredients (serves 2):\n✅ 2 cups rice\n• ½ tbsp gochujang\nDirections 👇🏽\n1️⃣ Heat rice.\n2️⃣ Mix in the sauce. #dinner\nSave this for later\nFollow @cook");
  assert.deepEqual(result, { name: "Gochujang Rice", servings: 2, ingredients: ["2 cups rice", "½ tbsp gochujang"], steps: ["Heat rice.", "Mix in the sauce."] });
});

test("Single-line captions preserve decimals and separate numbered directions", () => {
  const r = parseReelCaption("Dumplings Ingredients: 1.5 cups flour, ½ cup water Method: 1. Mix. 2. Roll and cut.");
  assert.deepEqual(r.ingredients, ["1.5 cups flour", "½ cup water"]);
  assert.deepEqual(r.steps, ["Mix.", "Roll and cut."]);
});

test("Korean captions keep the creator's amounts and wording", () => {
  const r = parseReelCaption("떡볶이\n재료: 떡 200g, 계란 1개\n만드는 법:\n1. 끓이세요.\n2. 먹어요.");
  assert.deepEqual(r.ingredients, ["떡 200g", "계란 1개"]);
  assert.deepEqual(r.steps, ["끓이세요.", "먹어요."]);
});

test("Short captions can omit section headings", () => {
  const r = parseReelCaption("Brown Butter Cookies\n120g butter\n50g brown sugar\nMix it all together.\nBake 12 minutes.");
  assert.equal(r.name, "Brown Butter Cookies");
  assert.equal(r.ingredients.length, 2);
  assert.deepEqual(r.steps, ["Mix it all together.", "Bake 12 minutes."]);
});

test("No recipe is made out of a hook, promotion or missing section", () => {
  const r = parseReelCaption("3-ingredient toast\nComment TOAST and I will send the recipe!\n#yum");
  assert.deepEqual(r.ingredients, []);
  assert.deepEqual(r.steps, []);
  assert.deepEqual(parseReelCaption("Sauce\nIngredients:\n2 tbsp soy sauce").steps, []);
  assert.deepEqual(parseReelCaption("Steps:\n1. Cook for 10 minutes.").ingredients, []);
});
