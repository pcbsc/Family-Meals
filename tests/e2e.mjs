// End-to-end test: drives the real app in Chromium with Claude's API mocked.
// Run with `npm run e2e`. Exits non-zero on the first failure.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync, writeFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { Buffer } from "node:buffer";
import { STARTER_DISHES, LATEST_STARTER_BATCH } from "../js/seed.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TYPES = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png",
  ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain",
};

const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  const file = join(ROOT, path.endsWith("/") ? path + "index.html" : path);
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end("not found");
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${server.address().port}/`;

// ---------- Fake Claude ----------

function sse(content, stopReason) {
  const events = [{
    type: "message_start",
    message: { id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-6", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } },
  }];
  content.forEach((block, index) => {
    if (block.type === "tool_use" || block.type === "server_tool_use") {
      events.push({ type: "content_block_start", index, content_block: { ...block, input: {} } });
      events.push({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } });
    } else if (block.type === "thinking") {
      // A progress note (display: "updates"): its text streams, then its signature.
      events.push({ type: "content_block_start", index, content_block: { type: "thinking", thinking: "", signature: "" } });
      if (block.thinking) events.push({ type: "content_block_delta", index, delta: { type: "thinking_delta", thinking: block.thinking } });
      events.push({ type: "content_block_delta", index, delta: { type: "signature_delta", signature: "sig" } });
    } else if (block.type.endsWith("_tool_result")) {
      events.push({ type: "content_block_start", index, content_block: block });
    } else {
      events.push({ type: "content_block_start", index, content_block: { type: "text", text: "" } });
      events.push({ type: "content_block_delta", index, delta: { type: "text_delta", text: block.text } });
    }
    events.push({ type: "content_block_stop", index });
  });
  events.push({ type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 42 } });
  events.push({ type: "message_stop" });
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
const calls = [];
let reply = () => sse([{ type: "text", text: "no handler" }], "end_turn");

const recipe = (over = {}) => ({
  name: "Tteokguk", nameKo: "떡국", emoji: "🥣", description: "Rice cake soup for New Year.",
  meals: ["dinner"], categories: ["korean", "soup"], servings: 4, prepMinutes: 10, cookMinutes: 20, spicy: 0,
  ingredients: ["1 lb rice cakes", "6 cups beef broth", "2 eggs"], steps: ["Soak the rice cakes for 10 minutes.", "Boil the broth.", "Add rice cakes and eggs."],
  notes: "", sourceName: "Seonkyoung Longest", sourceUrl: "https://seonkyounglongest.com/tteokguk/", imageUrl: "", ...over,
});

// Stand-ins for the video sites, so the players load without the internet.
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const fakePlayer = (route) => route.fulfill({ status: 200, headers: { "content-type": "text/html" }, body: "<!doctype html><p>fake player</p>" });

async function setupRoutes(context) {
  await context.route("https://raw.githubusercontent.com/pcbsc/Family-Meals/recipe-trends/*.json", (route) => {
    const file = new URL(route.request().url()).pathname.split("/").pop();
    return route.fulfill({ headers: CORS, contentType: "application/json", body: readFileSync(join(ROOT, file), "utf8") });
  });
  // External food photos stay out of the automated browser suite.
  await context.route(/^https:\/\//, (route) => route.request().resourceType() === "image"
    ? route.fulfill({ status: 200, headers: { "content-type": "image/png" }, body: PIXEL })
    : route.fallback());
  await context.route("https://www.tiktok.com/player/**", fakePlayer);
  await context.route("https://www.youtube-nocookie.com/**", fakePlayer);
  await context.route("https://www.instagram.com/**/embed/", fakePlayer);
  await context.route("https://i.ytimg.com/**", (route) => route.fulfill({ status: 200, headers: { "content-type": "image/png" }, body: PIXEL }));
  await context.route("https://api.anthropic.com/**", async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (req.url().includes("/v1/models/")) {
      return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify({ id: "claude-opus-5-5", type: "model" }) });
    }
    const body = JSON.parse(req.postData());
    calls.push({ body, headers: req.headers() });
    const out = reply(body, calls.length);
    if (typeof out === "object") {
      return route.fulfill({ status: out.status, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify(out.error) });
    }
    return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "text/event-stream" }, body: out });
  });
}

// ---------- Helpers ----------

const errors = [];
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, serviceWorkers: "block", acceptDownloads: true });
await setupRoutes(context);
const page = await context.newPage();
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));

let step = 0;
const failed = [];
// Records a failure (with a screenshot) and carries on, so one run shows every problem.
async function check(name, fn) {
  step++;
  try {
    await fn();
    console.log(`ok ${step} - ${name}`);
  } catch (err) {
    console.log(`not ok ${step} - ${name}\n  ${String(err.message).split("\n").slice(0, 3).join("\n  ")}`);
    failed.push(name);
    await page.screenshot({ path: join(ROOT, `tests/failure-${step}.png`) }).catch(() => {});
    await page.keyboard.press("Escape").catch(() => {});
  }
}

const sheet = () => page.locator(".sheet").last();
async function closeSheets() {
  while (await page.locator(".sheet:not(.leaving)").count()) {
    await page.locator(".sheet:not(.leaving) .sheet-x").last().click();
    await page.waitForTimeout(250);
  }
}
async function enterPin(pin) {
  for (const d of pin) await page.locator(".pin-key", { hasText: d }).first().click();
}

// ---------- Fake Firebase (for the shared shopping list) ----------

// One in-memory Firestore document per family, with the REST API's updateMask rules.
const firestore = new Map();
const fbCalls = [];
function setPath(fields, path, value) {
  const [head, ...rest] = path;
  if (!rest.length) {
    if (value === undefined) delete fields[head];
    else fields[head] = value;
    return;
  }
  const node = fields[head]?.mapValue ? fields[head] : (fields[head] = { mapValue: { fields: {} } });
  node.mapValue.fields ||= {};
  setPath(node.mapValue.fields, rest, value);
}
function getPath(fields, path) {
  let node = { mapValue: { fields } };
  for (const part of path) node = node?.mapValue?.fields?.[part];
  return node;
}
let fbTime = 0;
// Our home: one document per dish, plan slot, setting… Older rules (the default
// here) only allow the list, so sharing the whole home is turned down.
const homeDocs = new Map();
let homeRules = false;
let svTime = Date.UTC(2026, 0, 1);
async function setupFirebase(ctx) {
  const json = (route, status, body) => route.fulfill({ status, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify(body) });
  await ctx.route("https://identitytoolkit.googleapis.com/**", (route) => (route.request().method() === "OPTIONS"
    ? route.fulfill({ status: 204, headers: CORS })
    : json(route, 200, { idToken: "id-token", refreshToken: "refresh-token", expiresIn: "3600", localId: "u1" })));
  await ctx.route("https://securetoken.googleapis.com/**", (route) => (route.request().method() === "OPTIONS"
    ? route.fulfill({ status: 204, headers: CORS })
    : json(route, 200, { id_token: "id-token-2", refresh_token: "refresh-token", expires_in: "3600" })));
  await ctx.route("https://firestore.googleapis.com/**", async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(req.url());
    const name = decodeURIComponent(url.pathname.replace(/^\/v1\//, ""));
    fbCalls.push({ method: req.method(), name, auth: req.headers().authorization, mask: url.searchParams.getAll("updateMask.fieldPaths") });
    const DOCS = "projects/test-family-menu/databases/(default)/documents";
    if (req.method() === "POST" && name === `${DOCS}:commit`) {
      const body = JSON.parse(req.postData());
      if (!homeRules || !body.writes.every((w) => /^projects\/test-family-menu\/databases\/\(default\)\/documents\/families\/[A-Za-z0-9]{24,}\/home\/[^/]+$/.test(w.update.name))) {
        return json(route, 403, { error: { message: "Missing or insufficient permissions." } });
      }
      const commitTime = new Date(++svTime).toISOString();
      for (const w of body.writes) {
        assert.deepEqual(w.updateTransforms, [{ fieldPath: "sv", setToServerValue: "REQUEST_TIME" }]);
        homeDocs.set(w.update.name, { name: w.update.name, fields: { ...w.update.fields, sv: { timestampValue: commitTime } } });
      }
      return json(route, 200, { writeResults: body.writes.map(() => ({})) });
    }
    const query = name.match(/^(projects\/test-family-menu\/databases\/\(default\)\/documents\/families\/[A-Za-z0-9]{24,}):runQuery$/);
    if (req.method() === "POST" && query) {
      if (!homeRules) return json(route, 403, { error: { message: "Missing or insufficient permissions." } });
      const q = JSON.parse(req.postData()).structuredQuery;
      const since = q.startAt?.values[0].timestampValue || "";
      const lastName = q.startAt?.values[1].referenceValue || "";
      const found = [...homeDocs.values()]
        .filter((d) => d.name.startsWith(`${query[1]}/home/`) &&
          (d.fields.sv.timestampValue > since || (d.fields.sv.timestampValue === since && d.name > lastName)))
        .sort((a, b) => a.fields.sv.timestampValue === b.fields.sv.timestampValue
          ? (a.name < b.name ? -1 : 1) : (a.fields.sv.timestampValue < b.fields.sv.timestampValue ? -1 : 1))
        .slice(0, q.limit);
      return json(route, 200, found.length ? found.map((document) => ({ document, readTime: "x" })) : [{ readTime: "x" }]);
    }
    if (!/^projects\/test-family-menu\/databases\/\(default\)\/documents\/families\/[A-Za-z0-9]{24,}$/.test(name)) return json(route, 403, { error: { message: "denied" } });
    if (req.method() === "GET") {
      const doc = firestore.get(name);
      return doc ? json(route, 200, doc) : json(route, 404, { error: { message: "not found" } });
    }
    if (req.method() === "PATCH") {
      const exists = firestore.has(name);
      if (url.searchParams.get("currentDocument.exists") === "false" && exists) return json(route, 409, { error: { message: "exists" } });
      const doc = firestore.get(name) || { name, fields: {} };
      const body = JSON.parse(req.postData());
      for (const path of url.searchParams.getAll("updateMask.fieldPaths")) {
        const parts = path.split(".");
        setPath(doc.fields, parts, getPath(body.fields, parts));
      }
      doc.updateTime = `2026-01-01T00:00:${String(++fbTime).padStart(2, "0")}Z`;
      firestore.set(name, doc);
      return json(route, 200, doc);
    }
    return json(route, 400, { error: { message: "bad request" } });
  });
}
await setupFirebase(context);

// Claude reads links only from "Ideas from famous cooks" now (the Add screen
// sorts pasted recipes itself), so these checks ask it directly.
async function claudeImport(text) {
  await page.evaluate(async (t) => {
    const { runImport } = await import("./js/views/add.js");
    const { findLink } = await import("./js/recipe.js");
    const url = findLink(t);
    void runImport({ url, text: t.replace(url, "").trim() });
  }, text);
}

// ---------- The walk-through ----------

await check("first run sets up the family and the starter menu", async () => {
  await page.goto(BASE);
  await page.getByText("Let's set up").click();
  await page.getByText("Who eats with us?").waitFor();
  await page.getByText("Next ▶").click();
  await page.getByText("Yes, add them").click();
  await page.locator(".meal-cards").waitFor();
  await page.locator(".tabbar a[data-tab=menu]").click();
  await page.locator(".tile").first().waitFor();
  assert.equal(await page.locator(".tile").count(), STARTER_DISHES.length);
  // Nearly every starter comes with a cooking video.
  assert.equal(await page.locator(".tile-video").count(), STARTER_DISHES.filter((d) => d.videoUrl).length);
});

await check("New shows the latest recipe collection and Reset brings the full menu back", async () => {
  await page.locator(".menu-summary .fresh").click();
  await page.locator(".weekly .trend").first().waitFor();
  assert.equal(await page.locator(".weekly .trend").count(), JSON.parse(readFileSync(join(ROOT, "weekly.json"))).items.length);
  const expected = STARTER_DISHES.filter((d) => d.batch === LATEST_STARTER_BATCH).map((d) => d.name);
  assert.deepEqual((await page.locator(".tile-name").allTextContents()).sort(), expected.sort());
  await page.locator(".reset-menu").click();
  assert.equal(await page.locator(".tile").count(), STARTER_DISHES.length);
});

await check("the menu filters by kind of food", async () => {
  const italian = STARTER_DISHES.filter((d) => d.cuisine === "italian").length;
  await page.locator(".kind", { hasText: "Italian" }).click();
  await page.waitForTimeout(100);
  assert.equal(await page.locator(".tile").count(), italian);
  await page.getByText("Classic Lasagna").waitFor();
  // Kinds and meals work together: Italian lunches only.
  await page.locator(".filter", { hasText: "Lunch" }).click();
  assert.equal(await page.locator(".tile").count(), STARTER_DISHES.filter((d) => d.cuisine === "italian" && d.meals.includes("lunch")).length);
  await page.locator(".filter", { hasText: "All" }).first().click();
  // A kind far along the row stays in view after it's picked.
  await page.locator(".kind", { hasText: "Mediterranean" }).click();
  await page.waitForTimeout(100);
  assert.ok(await page.locator(".kinds").evaluate((row) => row.scrollLeft > 0), "the row kept its place");
  await page.locator(".kinds").evaluate((row) => (row.scrollLeft = 0));
  await page.locator(".kind", { hasText: "All kinds" }).click();
  assert.equal(await page.locator(".tile").count(), STARTER_DISHES.length);
  await page.goto(BASE + "#/dish/seed-pad-thai");
  await page.locator(".fact", { hasText: "Thai" }).waitFor();
  await page.goto(BASE + "#/menu");
});

await check("families on an older version get the new starter recipes, once", async () => {
  const before = await page.evaluate(async () => {
    const store = await import("./js/store.js");
    const { STARTER_DISHES: all } = await import("./js/seed.js");
    // Like a family from before: only the first batch, minus one they deleted.
    for (const d of all.filter((x) => x.batch > 1)) await store.deleteDish(`seed-${d.seedKey}`);
    await store.deleteDish("seed-apple-pb");
    // Their starters had no videos then, and they'd taken one off on purpose.
    for (const d of store.dishList()) await store.updateDish(d.id, { videoUrl: undefined });
    await store.updateDish("seed-kimbap", { videoUrl: "", videoRemoved: true });
    await store.saveSettings({ starterBatch: undefined });
    return store.state.dishes.size;
  });
  await page.reload();
  await page.locator(".toast", { hasText: "new recipes are on the menu" }).waitFor();
  const after = await page.evaluate(async () => {
    const { state } = await import("./js/store.js");
    return {
      size: state.dishes.size, deletedBack: state.dishes.has("seed-apple-pb"), batch: state.settings.starterBatch,
      bulgogiVideo: state.dishes.get("seed-bulgogi").videoUrl, kimbapVideo: state.dishes.get("seed-kimbap").videoUrl,
    };
  });
  assert.equal(after.size, before + STARTER_DISHES.filter((d) => d.batch > 1).length);
  assert.equal(after.deletedBack, false, "a starter they deleted stays deleted");
  assert.equal(after.batch, LATEST_STARTER_BATCH);
  assert.equal(after.bulgogiVideo, STARTER_DISHES.find((d) => d.seedKey === "bulgogi").videoUrl, "their starters got videos");
  assert.equal(after.kimbapVideo, "", "a video they took off stays off");
  await page.reload();
  await page.locator(".tile").first().waitFor();
  await page.waitForTimeout(300);
  assert.equal(await page.locator(".toast", { hasText: "new recipes are on the menu" }).count(), 0, "only once");
});

await check("Discover has trending, Korean and American ideas, with what testers said", async () => {
  await page.goto(BASE + "#/discover");
  await page.getByText("Salmon Rice Bowl").waitFor();
  await page.getByText("worth the hype").first().waitFor();
  // The salmon bowl is already a starter with the same TikTok.
  await page.locator(".discover-item", { hasText: "Salmon Rice Bowl" }).getByText("In menu").waitFor();
  await page.locator(".kind[data-kind=korean]").click();
  await page.getByRole("heading", { name: "Seonkyoung Longest" }).waitFor();
  await page.getByText("Jjajangmyeon").first().waitFor();
  await page.locator(".kind[data-kind=fusion]").click();
  await page.getByText("Bulgogi Taco Bar").waitFor();
  await page.locator(".kind", { hasText: "Italian" }).click();
  await page.getByText("Flatbread Pizza").waitFor();
  await page.locator(".kind", { hasText: "American" }).click();
  await page.getByRole("heading", { name: "Natasha's Kitchen" }).waitFor();
  assert.equal(await page.getByText("Salmon Rice Bowl").count(), 0);
});

await check("a trending dish plays the creator's video right in the app", async () => {
  await page.goto(BASE + "#/dish/seed-salmon-rice-bowl");
  await page.locator(".video-card").waitFor();
  await page.getByText("@emilymariko on TikTok").waitFor();
  assert.equal(await page.locator(".video-card iframe").count(), 0, "nothing loads until it's tapped");
  await page.getByLabel("Play the video on TikTok").click();
  assert.equal(await page.locator(".video-card iframe").getAttribute("src"),
    "https://www.tiktok.com/player/v1/7010506729012219141?rel=0&description=1&autoplay=1");
  // The player really loads (the page's security rules allow it).
  await page.frameLocator(".video-card iframe").getByText("fake player").waitFor();
  // Tapping the heart while it plays doesn't restart it.
  const player = () => page.frames().find((f) => f.url().includes("tiktok.com/player"));
  await player().evaluate(() => (window.stillPlaying = true));
  await page.locator(".dish-actions .action", { hasText: "Favorite" }).click();
  await page.locator(".dish-actions .action[aria-pressed=true]").waitFor();
  assert.equal(await player().evaluate(() => window.stillPlaying), true, "the video kept playing");
  await page.locator(".dish-actions .action", { hasText: "Favorite" }).click();
});

await check("cook-along keeps the video on screen while the steps change", async () => {
  await page.getByText("Cook together").click();
  await page.getByText("Get ready!").waitFor();
  await page.getByLabel("Show the video").click();
  await page.frameLocator(".cook-video iframe").getByText("fake player").waitFor();
  await page.locator(".cook-video iframe").evaluate((el) => (el.dataset.mark = "same"));
  await page.getByText("Let's cook ▶").click();
  await page.getByText("Next ▶").click();
  assert.equal(await page.locator(".cook-video iframe").getAttribute("data-mark"), "same", "the video wasn't restarted");
  await page.getByLabel("Hide the video").click();
  assert.equal(await page.locator(".cook-video iframe").count(), 0);
  await page.getByLabel("Stop cooking").click();
  await page.locator(".dish-title").waitFor();
});

await check("a grown-up can paste a video link onto any dish, and take it off", async () => {
  await page.goto(BASE + "#/dish/seed-tteokbokki");
  await page.getByText("📺 Add a video").click();
  await sheet().getByLabel("Video link").fill("https://seonkyounglongest.com/bulgogi/");
  await sheet().getByText("Save this video").click();
  await page.getByText("isn't a YouTube, TikTok or Instagram video link").waitFor();
  await sheet().getByLabel("Video link").fill("https://youtu.be/i1djfV9uigc?si=abc");
  await sheet().getByText("Save this video").click();
  await page.locator(".video-card .video-poster img").waitFor();
  assert.equal(await page.locator(".video-card .video-poster img").getAttribute("src"), "https://i.ytimg.com/vi/i1djfV9uigc/hqdefault.jpg");
  await page.reload();
  await page.locator(".video-card").waitFor();
  await page.locator(".video-card").getByText("Change").click();
  await sheet().getByText("Remove the video").click();
  await page.getByText("📺 Add a video").waitFor();
  assert.equal(await page.locator(".video-card").count(), 0);
});

await check("servings rescale the ingredients", async () => {
  await page.goto(BASE + "#/dish/seed-bulgogi");
  await page.locator(".dish-title").waitFor();
  await page.locator(".servings .step-btn").nth(1).click();
  await page.locator(".servings .step-btn").nth(1).click();
  assert.match(await page.locator(".ing-btn").first().getAttribute("aria-label"), /^2¼ lb ribeye/);
  await page.locator(".servings .step-btn").nth(0).click();
  await page.locator(".servings .step-btn").nth(0).click();
  await page.locator(".servings .step-btn").nth(0).click();
  await page.locator(".servings .step-btn").nth(0).click();
  assert.match(await page.locator(".ing-btn").first().getAttribute("aria-label"), /^¾ lb ribeye/);
});

await check("cook-along shows steps with timers and no stray text", async () => {
  await page.getByText("Cook together").click();
  await page.getByText("Get ready!").waitFor();
  await page.getByText("Let's cook ▶").click();
  await page.getByText("Next ▶").click();
  await page.getByText("Next ▶").click();
  await page.getByText("Start 30 minutes timer").waitFor();
  assert.ok(!(await page.locator(".cook-stage").textContent()).includes("null"));
  await page.getByText("Start 30 minutes timer").click();
  await page.locator(".timer-pill", { hasText: "Step 3 · 30 minutes" }).waitFor();
  // Step 5's timer runs alongside the marinade's, instead of stopping it.
  await page.getByText("Next ▶").click();
  await page.getByText("Next ▶").click();
  await page.locator(".timer-start").first().click();
  assert.equal(await page.locator(".timer-pill").count(), 2);
  // The step shows its own amounts and a job for the kids.
  await page.locator(".kid-job").waitFor();
  while (await page.locator(".timer-pill").count()) await page.locator(".timer-pill [aria-label^='Stop ']").first().click();
  await page.getByLabel("Stop cooking").click();
  await page.locator(".dish-title").waitFor();
});

await check("finishing cook-along twice still counts one cook", async () => {
  await page.goto(BASE + "#/dish/seed-smoothie");
  await page.getByText("Cook together").click();
  await page.getByText("Let's cook ▶").click();
  await page.getByText("Next ▶").click();
  await page.getByText("Next ▶").click();
  await page.getByText("Finish 🎉").click();
  await page.getByText("You did it!").waitFor();
  await page.getByText("◀ Back").click();
  await page.getByText("Finish 🎉").click();
  await page.getByText("You did it!").waitFor();
  await page.getByText("Back to the recipe").click();
  await page.getByText("We've cooked this 1 time!").waitFor();
});

await check("Claude key is saved and tested", async () => {
  await page.goto(BASE + "#/settings");
  await page.getByPlaceholder("sk-ant-…").fill("sk-ant-test-key");
  await page.getByText("Save & test").click();
  await page.getByText("The key works").waitFor();
});

await check("settings text boxes show what's saved", async () => {
  const notes = page.getByPlaceholder("No peanuts. Our 7-year-old likes spicy food. Dad doesn't eat mushrooms.");
  assert.match(await notes.inputValue(), /7-year-old loves spicy food/);
});

await check("Claude finds a video, and only one its search really found", async () => {
  calls.length = 0;
  const found = {
    type: "web_search_tool_result", tool_use_id: "srvtoolu_v",
    content: [{ type: "web_search_result", url: "https://www.youtube.com/watch?v=i1djfV9uigc", title: "Tteokguk", encrypted_content: "x", page_age: null }],
  };
  reply = (body, n) => n === 1
    ? sse([
      { type: "server_tool_use", id: "srvtoolu_v", name: "web_search", input: { query: "tteokguk recipe video" } },
      found,
      { type: "tool_use", id: "toolu_v1", name: "save_video", input: { found: true, url: "https://www.youtube.com/watch?v=MadeUpVid01", channel: "Nobody", problem: "" } },
    ], "tool_use")
    : sse([{ type: "tool_use", id: "toolu_v2", name: "save_video", input: { found: true, url: "https://www.youtube.com/watch?v=i1djfV9uigc", channel: "Maangchi", problem: "" } }], "tool_use");
  await page.goto(BASE + "#/dish/seed-ants-on-a-log");
  await page.getByText("📺 Add a video").click();
  await sheet().getByText("Find one for me").click();
  await page.getByText("Found one from Maangchi!").waitFor();
  await page.locator(".video-card .video-poster").waitFor();
  assert.equal(calls.length, 2);
  const retry = calls[1].body.messages.at(-1).content[0];
  assert.equal(retry.is_error, true);
  assert.match(retry.content, /wasn't in your search results/);
  assert.deepEqual(calls[0].body.tools.find((t) => t.name === "web_search").allowed_domains, ["youtube.com", "tiktok.com", "instagram.com"]);
  await page.getByText("amounts may be a little different").waitFor();
  await page.goto(BASE + "#/settings");
  await page.getByText("Set a PIN").waitFor();
});

await check("a grown-up PIN protects settings", async () => {
  await page.getByText("Set a PIN").click();
  await page.locator(".pin-input").fill("1234");
  await page.getByText("Save PIN").click();
  // Setting it doesn't lock the grown-up out straight away; ten minutes later it asks.
  await page.locator(".toast", { hasText: "PIN saved" }).waitFor();
  assert.equal(await page.getByText("Grown-ups only").count(), 0);
  await page.evaluate(async () => (await import("./js/ui.js")).unlockGrownUp(0));
  await page.goto(BASE + "#/today");
  await page.locator(".meal-cards").waitFor();
  await page.locator(".gear").click();
  await page.getByText("Grown-ups only").waitFor();
  await enterPin("9999");
  await page.getByText("that's not it").waitFor();
  await enterPin("1234");
  await page.getByRole("heading", { name: "👨‍👩‍👧 Our family" }).waitFor();
});

await check("an Instagram link imports through Claude's web tools (with a pause)", async () => {
  calls.length = 0;
  reply = (body, n) =>
    n === 1
      ? sse([
        { type: "thinking", thinking: "" },
        { type: "thinking", thinking: "Reading the reel's caption for the recipe." },
        { type: "server_tool_use", id: "srvtoolu_1", name: "web_fetch", input: { url: "https://www.instagram.com/reel/abc/" } },
      ], "pause_turn")
      : sse([{ type: "tool_use", id: "toolu_1", name: "save_recipe", input: { found: true, problem: "", confidence: "adapted", recipe: recipe({ videoUrl: "https://www.youtube.com/watch?v=MadeUpVid01" }) } }], "tool_use");
  await page.goto(BASE + "#/add");
  await claudeImport("https://www.instagram.com/reel/abc/");
  await page.getByText("💬 Reading the reel's caption for the recipe.").first().waitFor();
  await page.locator(".screen.edit").waitFor();
  assert.equal(await page.locator(".form input.text").first().inputValue(), "Tteokguk");
  assert.equal(calls.length, 2);
  const first = calls[0];
  assert.equal(first.body.model, "claude-opus-5-6");
  assert.equal(first.body.fallbacks, "default");
  assert.deepEqual(first.body.thinking, { type: "adaptive", display: "updates" });
  assert.deepEqual(first.body.cache_control, { type: "ephemeral" });
  assert.equal(first.body.output_config.effort, "medium");
  assert.ok(first.body.tools.find((t) => t.name === "save_recipe").strict, "the recipe card tool is strict");
  assert.deepEqual(first.body.tools.filter((t) => t.type).map((t) => t.type), ["web_fetch_20260318", "web_search_20260318"]);
  assert.match(first.headers["anthropic-beta"], /server-side-fallback-2026-07-01/);
  assert.match(first.headers["anthropic-beta"], /thinking-display-updates-2026-08-18/);
  assert.equal(first.headers["anthropic-dangerous-direct-browser-access"], "true");
  assert.deepEqual(first.body.tools.map((t) => t.name), ["web_fetch", "web_search", "save_recipe"]);
  assert.equal(first.body.tool_choice.type, "auto");
  assert.equal(calls[1].body.messages.length, 2, "the paused turn is sent back to continue");
  assert.equal(calls[1].body.messages[1].role, "assistant");
  assert.equal(await page.getByLabel("Video link").inputValue(), "", "a video link Claude never saw is dropped");
  await page.getByText("💾 Save").click();
  await page.locator(".dish-title", { hasText: "Tteokguk" }).waitFor();
  await page.getByText("Seonkyoung Longest ↗").waitFor();
});

await check("if the API turns down the newer options, it asks again without them", async () => {
  calls.length = 0;
  reply = (body) =>
    body.fallbacks
      ? { status: 400, error: { type: "error", error: { type: "invalid_request_error", message: "fallbacks: Extra inputs are not permitted" } } }
      : sse([{ type: "tool_use", id: "toolu_f", name: "save_recipe", input: { found: true, problem: "", confidence: "exact", recipe: recipe({ name: "Hotteok" }) } }], "tool_use");
  await page.goto(BASE + "#/add");
  await claudeImport("https://seonkyounglongest.com/hotteok/");
  await page.locator(".screen.edit").waitFor();
  assert.equal(await page.locator(".form input.text").first().inputValue(), "Hotteok");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.fallbacks, undefined);
  assert.ok(calls[1].body.tools.every((t) => !("eager_input_streaming" in t)));
  await page.locator(".tabbar a[data-tab=menu]").click();
});

await check("an answer that doesn't fit the card is thrown away and asked again", async () => {
  calls.length = 0;
  reply = (body, n) =>
    n === 1
      ? sse([{ type: "tool_use", id: "toolu_s", name: "save_recipe", input: { found: true } }], "schema_enforcement_failed")
      : sse([{ type: "tool_use", id: "toolu_s2", name: "save_recipe", input: { found: true, problem: "", confidence: "exact", recipe: recipe({ name: "Japchae" }) } }], "tool_use");
  await page.goto(BASE + "#/add");
  await claudeImport("https://seonkyounglongest.com/japchae/");
  await page.locator(".screen.edit").waitFor();
  assert.equal(await page.locator(".form input.text").first().inputValue(), "Japchae");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.messages.length, 1, "the broken answer isn't sent back");
  await page.locator(".tabbar a[data-tab=menu]").click();
});

await check("an account that can't use the newest model gets the one before it", async () => {
  calls.length = 0;
  reply = (body) =>
    body.model === "claude-opus-5-6"
      ? { status: 404, error: { type: "error", error: { type: "not_found_error", message: "model: claude-opus-5-6" } } }
      : sse([{ type: "tool_use", id: "toolu_m", name: "save_recipe", input: { found: true, problem: "", confidence: "exact", recipe: recipe({ name: "Kimbap" }) } }], "tool_use");
  await page.goto(BASE + "#/add");
  await claudeImport("https://seonkyounglongest.com/kimbap/");
  await page.locator(".screen.edit").waitFor();
  assert.equal(await page.locator(".form input.text").first().inputValue(), "Kimbap");
  assert.deepEqual(calls.map((c) => c.body.model), ["claude-opus-5-6", "claude-opus-5-5"]);
  await page.locator(".tabbar a[data-tab=menu]").click();
});

await check("a post with no recipe explains what to do", async () => {
  reply = () => sse([{ type: "tool_use", id: "toolu_2", name: "save_recipe", input: { found: false, problem: "This post is private.", confidence: "guessed", recipe: recipe({ name: "", ingredients: [], steps: [] }) } }], "tool_use");
  await page.goto(BASE + "#/add");
  await claudeImport("https://www.instagram.com/p/private/");
  await page.getByText("couldn't find the recipe").waitFor();
  await page.getByText("This post is private.").waitFor();
  await closeSheets();
});

await check("TikTok links sent to Claude get the caption link too", async () => {
  calls.length = 0;
  reply = () => sse([{ type: "tool_use", id: "toolu_3", name: "save_recipe", input: { found: true, problem: "", confidence: "guessed", recipe: recipe({ name: "TikTok Egg Toast", emoji: "🍳" }) } }], "tool_use");
  await page.goto(BASE + "#/add");
  await claudeImport("So good! https://www.tiktok.com/@cook/video/7398765432109876543");
  await page.getByText("Claude had to guess").waitFor();
  const text = calls[0].body.messages[0].content.at(-1).text;
  assert.match(text, /tiktok\.com\/oembed\?url=/);
  // The TikTok itself becomes the dish's video.
  assert.equal(await page.getByLabel("Video link").inputValue(), "https://www.tiktok.com/@cook/video/7398765432109876543");
  await page.getByText("💾 Save").click();
  await page.locator(".dish-title", { hasText: "TikTok Egg Toast" }).waitFor();
  await page.getByText("@cook on TikTok").waitFor();
});

await check("a short TikTok link becomes the full video Claude read, so it plays in the app", async () => {
  const full = "https://www.tiktok.com/@cook/video/7311111111111111111";
  reply = () => sse([
    { type: "server_tool_use", id: "srvtoolu_t", name: "web_fetch", input: { url: "https://vm.tiktok.com/ZMabc123/" } },
    { type: "web_fetch_tool_result", tool_use_id: "srvtoolu_t", content: { type: "web_fetch_result", url: "https://vm.tiktok.com/ZMabc123/", retrieved_at: null, content: { type: "document", title: null, citations: null, source: { type: "text", media_type: "text/plain", data: `<blockquote cite="${full}">Garlic noodles</blockquote>` } } } },
    { type: "tool_use", id: "toolu_t", name: "save_recipe", input: { found: true, problem: "", confidence: "adapted", recipe: recipe({ name: "Garlic Noodles", videoUrl: full }) } },
  ], "tool_use");
  await page.goto(BASE + "#/add");
  await claudeImport("Try this (https://vm.tiktok.com/ZMabc123/).");
  await page.locator(".screen.edit").waitFor();
  assert.equal(await page.getByLabel("Video link").inputValue(), full);
  await page.locator(".tabbar a[data-tab=menu]").click();
});

await check("Claude plans the week, fixing a bad dish reference", async () => {
  calls.length = 0;
  reply = (body, n) => {
    const request = JSON.parse(body.messages[0].content[0].text.split("as JSON:\n")[1]);
    const dinners = request.slotsToFill.filter((s) => s.meal === "dinner").slice(0, 2);
    const slots = [
      { date: dinners[0].date, meal: "dinner", dishes: [n === 1 ? "seed-nope" : "seed-bulgogi", "seed-sigeumchi-namul"], why: "Kiddo loves it" },
      { date: dinners[1].date, meal: "dinner", dishes: ["new:soup"], why: "Something new" },
    ];
    return sse([{ type: "tool_use", id: `toolu_p${n}`, name: "save_week_plan", input: { summary: "A cozy week!", slots, newDishes: [{ key: "soup", recipe: recipe({ name: "Kongnamul Bap", emoji: "🌱" }) }] } }], "tool_use");
  };
  await page.locator(".tabbar a[data-tab=week]").click();
  await page.getByText("Fill our week").click();
  await page.getByText("Ask Claude").click();
  await page.getByText("Make our plan").click();
  await page.getByText("A cozy week!").waitFor();
  assert.equal(calls.length, 2);
  const retry = calls[1].body.messages.at(-1).content[0];
  assert.equal(retry.type, "tool_result");
  assert.equal(retry.is_error, true);
  assert.match(retry.content, /seed-nope/);
  const request = JSON.parse(calls[0].body.messages[0].content[0].text.split("as JSON:\n")[1]);
  assert.ok(request.menu.some((d) => d.id === "seed-bulgogi"));
  assert.equal(request.newIdeas, 2);
  await page.getByText("Use this plan").click();
  await page.locator(".slot-names", { hasText: "Beef Bulgogi" }).filter({ hasText: "with Seasoned Spinach" }).first().waitFor();
  await page.locator(".slot-names", { hasText: "Kongnamul Bap" }).waitFor();
});

await check("days already gone this week are folded away", async () => {
  await page.locator(".tabbar a[data-tab=week]").click();
  await page.locator(".week-grid").waitFor();
  const past = (new Date().getDay() - 0 + 7) % 7; // the week starts on Sunday by default
  assert.equal(await page.locator(".day-card").count(), 7 - past);
  if (past) {
    await page.getByText(`Show earlier days (${past})`).click();
    await page.locator(".day-card.past").first().waitFor();
    assert.equal(await page.locator(".day-card").count(), 7);
  }
});

await check("kids pick today's lunch from the choices", async () => {
  await page.locator(".day-card.today .slot-row").nth(1).click();
  await sheet().getByText("Let the kids choose").click();
  await page.locator(".sheet:not(.leaving) .tile").nth(0).click();
  await page.locator(".sheet:not(.leaving) .tile").nth(1).click();
  await page.getByText("Done (2 picked)").click();
  await page.locator(".tabbar a[data-tab=today]").click();
  await page.locator(".kid-choice").waitFor();
  const pick = (await page.locator(".kid-choice .tile-name").first().textContent()).trim();
  await page.locator(".kid-choice .tile").first().click();
  // Tight spots show the name without the romanized Korean in brackets.
  await page.locator(".meal-name", { hasText: pick.replace(/\s*\([^()]*\)\s*$/, "") }).waitFor();
});

await check("a kid makes a wish and the grown-ups see it", async () => {
  await page.getByText("I want to eat…").click();
  await sheet().locator(".avatar-btn", { hasText: "Kiddo" }).click();
  // A dozen big pictures first; every dish is one tap further.
  await sheet().locator(".wish-grid .tile").nth(11).waitFor();
  assert.equal(await sheet().locator(".wish-grid .tile").count(), 12);
  await sheet().getByRole("button", { name: /See all \d+ dishes/ }).click();
  await sheet().locator(".tile", { hasText: "Japchae" }).click();
  await page.locator(".toast", { hasText: "Got it, Kiddo" }).waitFor();
  await page.locator(".tabbar a[data-tab=week]").click();
  await page.locator(".wishes", { hasText: "Japchae" }).waitFor();
});

await check("rating with faces shows on the dish", async () => {
  await page.goto(BASE + "#/dish/seed-japchae");
  await page.locator(".action", { hasText: "Rate" }).click();
  await page.locator("[aria-label='Kiddo: Love it!']").click();
  await sheet().getByText("Done").click();
  await page.locator(".family-faces", { hasText: "😍" }).waitFor();
});

await check("a food photo can be added from the gallery", async () => {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator(".photo-btn", { hasText: "Add photo" }).click()]);
  await chooser.setFiles(join(ROOT, "icons/icon-512.png"));
  await page.locator(".hero-slide img").waitFor();
});

await check("our own recipe can be written and edited", async () => {
  await page.goto(BASE + "#/add");
  await page.getByText("Write our own recipe").click();
  await page.getByPlaceholder("Grandma's Japchae").fill("Dad's Famous Fried Rice");
  await page.getByPlaceholder("2 cups rice").fill("3 cups rice\n2 eggs\n1 cup peas");
  await page.getByPlaceholder("Wash the rice.").fill("1. Fry the eggs.\n2. Add rice for 5 minutes.");
  await page.getByText("💾 Save").click();
  await page.locator(".dish-title", { hasText: "Dad's Famous Fried Rice" }).waitFor();
  assert.equal(await page.locator(".steps li").first().textContent(), "Fry the eggs.");
  await page.locator("[aria-label='Edit dish']").click();
  await page.locator(".screen.edit").waitFor();
  await page.getByPlaceholder("Grandma's Japchae").fill("Dad's Fried Rice");
  await page.getByText("💾 Save").click();
  await page.locator(".dish-title", { hasText: "Dad's Fried Rice" }).waitFor();
});

await check("editing shows the recipe's ingredients and steps", async () => {
  await page.goto(BASE + "#/edit/seed-bulgogi");
  await page.locator(".screen.edit").waitFor();
  assert.match(await page.getByPlaceholder("2 cups rice").inputValue(), /ribeye/);
  assert.match(await page.getByPlaceholder("Wash the rice.").inputValue(), /marinate/);
});

await check("a photo added while editing is still there after Save", async () => {
  await page.goto(BASE + "#/edit/seed-kimbap");
  await page.locator(".screen.edit").waitFor();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByText("📷 Add photo").click()]);
  await chooser.setFiles(join(ROOT, "icons/icon-192.png"));
  await page.locator(".toast", { hasText: "Photo added" }).waitFor();
  await page.getByText("💾 Save").click();
  await page.locator(".dish-title", { hasText: "Kimbap" }).waitFor();
  await page.locator(".hero-slide img").waitFor({ timeout: 5000 });
});

await check("a link typed without https:// works, and javascript: links are dropped", async () => {
  await page.goto(BASE + "#/edit/seed-kimbap");
  await page.locator(".screen.edit").waitFor();
  await page.getByText("More details").click();
  await page.getByPlaceholder("https://…").fill("www.maangchi.com/recipe/kimbap");
  await page.getByText("💾 Save").click();
  await page.locator(".dish-title", { hasText: "Kimbap" }).waitFor();
  assert.equal(await page.locator(".source a").getAttribute("href"), "https://www.maangchi.com/recipe/kimbap");
  await page.goto(BASE + "#/edit/seed-kimbap");
  await page.getByText("More details").click();
  await page.getByPlaceholder("https://…").fill("javascript:alert(1)");
  await page.getByText("💾 Save").click();
  await page.locator(".dish-title", { hasText: "Kimbap" }).waitFor();
  assert.equal(await page.locator("a[href^='javascript']").count(), 0);
});

await check("double-tapping Save adds the dish only once", async () => {
  await page.goto(BASE + "#/new");
  await page.getByPlaceholder("Grandma's Japchae").fill("Double Tap Soup");
  await page.getByText("💾 Save").dblclick();
  await page.locator(".dish-title", { hasText: "Double Tap Soup" }).waitFor();
  await page.waitForTimeout(300);
  await page.goto(BASE + "#/menu");
  await page.getByLabel("Search the menu").fill("Double Tap");
  assert.equal(await page.locator(".tile", { hasText: "Double Tap Soup" }).count(), 1);
  await page.getByLabel("Search the menu").fill("");
});

await check("a half-typed recipe survives switching tabs", async () => {
  await page.goto(BASE + "#/add");
  await page.getByText("Write our own recipe").click();
  await page.getByPlaceholder("Grandma's Japchae").fill("Half Done Bibimbap");
  await page.locator(".tabbar a[data-tab=week]").click();
  await page.locator(".week-grid").waitFor();
  await page.goto(BASE + "#/add");
  await page.getByText("Write our own recipe").click();
  assert.equal(await page.getByPlaceholder("Grandma's Japchae").inputValue(), "Half Done Bibimbap");
  await page.getByText("Start over").click();
  assert.equal(await page.getByPlaceholder("Grandma's Japchae").inputValue(), "");
});

await check("what can we make: tap what we have, see what's ready and what's nearly there", async () => {
  await page.goto(BASE + "#/menu");
  await page.getByText("🧊 Fridge").click();
  await page.getByText("Tell us what's in the fridge").waitFor();
  await page.getByRole("button", { name: "🥚 eggs" }).click();
  await page.getByRole("button", { name: "🍅 tomatoes" }).click();
  await page.getByLabel("Add what we have").fill("scallions, rice");
  await page.getByLabel("Add what we have").press("Enter");
  await page.locator(".have-chip", { hasText: "rice" }).waitFor();
  const ready = page.locator("section", { hasText: "Ready to cook" });
  await ready.locator(".tile", { hasText: "Tomato & Egg Stir-Fry" }).waitFor();
  const almost = page.locator(".almost").first();
  await almost.waitFor();
  assert.match(await almost.textContent(), /Need: /);
  await almost.getByRole("button", { name: /to the shopping list/ }).click();
  await page.locator(".toast", { hasText: "to the shopping list" }).waitFor();
  // What we have is remembered.
  await page.reload();
  await page.locator(".have-chip", { hasText: "eggs" }).waitFor();
  await page.getByRole("button", { name: "Remove eggs" }).click();
  await page.locator(".have-chip", { hasText: "eggs" }).waitFor({ state: "detached" });
});

await check("a recipe can go on the shopping list, combined with everything else", async () => {
  await page.goto(BASE + "#/dish/seed-lasagna");
  await page.getByText("Add to shopping list").click();
  await page.locator(".toast", { hasText: "On the shopping list" }).waitFor();
  await page.locator(".tabbar a[data-tab=shop]").click();
  const chip = page.getByRole("button", { name: "Take Classic Lasagna off the list" });
  await chip.waitFor();
  await page.locator(".shop-item", { hasText: "Ricotta cheese" }).waitFor();
  // Things the plan and the lasagna both need are one line, not two.
  assert.equal(await page.locator(".shop-item", { hasText: /^✓?Ground beef/ }).count() <= 1, true);
  await chip.click();
  await page.locator(".shop-item", { hasText: "Ricotta cheese" }).waitFor({ state: "detached" });
});

await check("the shopping list merges the week and remembers ticks", async () => {
  await page.locator(".tabbar a[data-tab=shop]").click();
  const ribeye = page.locator(".shop-item", { hasText: "Ribeye" });
  await ribeye.waitFor();
  await ribeye.locator(".shop-btn").click();
  await page.locator(".shop-item.done", { hasText: "Ribeye" }).waitFor();
  await page.reload();
  await page.locator(".shop-item.done", { hasText: "Ribeye" }).waitFor({ timeout: 5000 });
});

let backupPath;
await check("a backup file holds everything except the key", async () => {
  await page.goto(BASE + "#/settings");
  // The reload in the last check locked grown-up mode again.
  await page.getByText("Grown-ups only").waitFor();
  await enterPin("1234");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByText("Save backup file").click()]);
  backupPath = await download.path();
  const data = JSON.parse(readFileSync(backupPath, "utf8"));
  assert.equal(data.app, "family-menu");
  assert.ok(data.dishes.length >= 41);
  assert.ok(data.photos.length >= 2, "photos from the gallery and the edit form");
  assert.ok(data.photos[0].blob.startsWith("data:image/jpeg;base64,"));
  assert.equal(data.settings.find((s) => s.key === "main").value.apiKey, "");
});

await check("a damaged backup file is refused and nothing is lost", async () => {
  await page.goto(BASE + "#/menu");
  await page.getByLabel("Search the menu").fill("");
  await page.locator(".tile").first().waitFor();
  const before = await page.locator(".tile").count();
  const data = JSON.parse(readFileSync(backupPath, "utf8"));
  data.dishes.push({ name: "I have no id" });
  const damaged = join(ROOT, "tests/failure-damaged-backup.json");
  writeFileSync(damaged, JSON.stringify(data));
  await page.goto(BASE + "#/settings");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByText("Restore from file").click()]);
  await chooser.setFiles(damaged);
  await sheet().getByRole("button", { name: "Restore" }).click();
  await page.locator(".toast", { hasText: "Nothing was changed" }).waitFor();
  await page.goto(BASE + "#/menu");
  await page.locator(".tile").first().waitFor();
  assert.equal(await page.locator(".tile").count(), before);
});

await check("erase everything, then restore from the backup", async () => {
  await page.goto(BASE + "#/settings");
  await page.getByText("Erase everything").click();
  await sheet().getByRole("button", { name: "Erase everything" }).click();
  await page.getByText("Welcome to Family Menu!").waitFor();
  await page.getByText("Let's set up").click();
  await page.getByText("Next ▶").click();
  await page.getByText("No thanks").click();
  await page.locator(".meal-cards").waitFor();
  await page.goto(BASE + "#/settings");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByText("Restore from file").click()]);
  await chooser.setFiles(backupPath);
  await sheet().getByRole("button", { name: "Restore" }).click();
  await page.getByText("Backup restored!").waitFor();
  await page.goto(BASE + "#/dish/seed-japchae");
  await page.locator(".hero-slide img").waitFor();
  await page.locator(".family-faces", { hasText: "😍" }).waitFor();
});

await check("deleting a dish (from Edit) needs the PIN (restored from backup)", async () => {
  await page.goto(BASE + "#/dish/seed-goguma");
  await page.reload(); // grown-up mode stays unlocked for 10 minutes; a reload locks it again
  await page.locator(".dish-title").waitFor();
  await page.locator("[aria-label='Edit dish']").click();
  await page.getByText("Grown-ups only").waitFor();
  await enterPin("1234");
  await page.getByText("Delete this dish").click();
  await sheet().getByRole("button", { name: "Delete" }).click();
  await page.locator(".screen.menu").waitFor();
  assert.equal(await page.locator(".tile", { hasText: "Roasted Sweet Potatoes" }).count(), 0);
});

await check("a forgotten PIN can be reset by a grown-up", async () => {
  await page.reload();
  await page.goto(BASE + "#/settings");
  await page.getByText("Grown-ups only").waitFor();
  await page.getByText("Forgot the PIN?").click();
  const question = await page.locator(".pin-question").textContent();
  const [, a, b, c] = question.match(/(\d+) × (\d+) \+ (\d+)/).map(Number);
  await page.locator(".pin-answer").fill(String(a * b + c));
  await page.getByText("Reset the PIN").click();
  await page.getByText("No PIN yet").waitFor();
});

// ---------- Easy changes, cooking our way, Brave Bites, sharing ----------

const nextWeek = await page.evaluate(async () => {
  const { weekStart, addDays, dateKey } = await import("./js/planner.js");
  const { state } = await import("./js/store.js");
  const start = addDays(weekStart(new Date(), state.settings.weekStartsOn), 7);
  return { start: dateKey(start), mon: dateKey(addDays(start, 1)), tue: dateKey(addDays(start, 2)), wed: dateKey(addDays(start, 3)) };
});
const slotOf = (key, meal) => page.evaluate(async ([k, m]) => {
  const { getSlot } = await import("./js/store.js");
  return getSlot(k, m) || null;
}, [key, meal]);
const openSpot = (key, meal) => page.evaluate(async ([k, m]) => (await import("./js/views/week.js")).slotSheet(k, m), [key, meal]);

await check("one tap tries something else for a meal, and Undo puts it back", async () => {
  await page.goto(BASE + `#/week?w=${nextWeek.start}`);
  await page.evaluate(async (k) => (await import("./js/store.js")).setSlotDishes(k, "dinner", ["seed-bulgogi"]), nextWeek.mon);
  await openSpot(nextWeek.mon, "dinner");
  const ideas = sheet().locator(".idea");
  await ideas.first().waitFor();
  assert.equal(await ideas.count(), 4);
  const first = await ideas.first().getAttribute("aria-label");
  await sheet().getByRole("button", { name: "More ideas" }).click();
  await page.waitForTimeout(100);
  assert.notEqual(await sheet().locator(".idea").first().getAttribute("aria-label"), first, "new ideas");
  await sheet().locator(".idea").first().click();
  await page.locator(".toast", { hasText: "Swapped for" }).waitFor();
  assert.notEqual((await slotOf(nextWeek.mon, "dinner")).items[0].dishId, "seed-bulgogi");
  await page.locator(".toast-action", { hasText: "Undo" }).click();
  await page.waitForFunction(async (k) => (await import("./js/store.js")).getSlot(k, "dinner")?.items[0]?.dishId === "seed-bulgogi", nextWeek.mon);
  await closeSheets();
});

await check("a meal moves to another day (swapping with what's there), and Undo works", async () => {
  await page.evaluate(async (k) => (await import("./js/store.js")).setSlotDishes(k, "dinner", ["seed-japchae"]), nextWeek.wed);
  await openSpot(nextWeek.mon, "dinner");
  await sheet().getByRole("button", { name: /^Wed/ }).click();
  await page.locator(".toast", { hasText: "Moved to Wednesday" }).waitFor();
  assert.equal((await slotOf(nextWeek.wed, "dinner")).items[0].dishId, "seed-bulgogi");
  assert.equal((await slotOf(nextWeek.mon, "dinner")).items[0].dishId, "seed-japchae", "the two days swapped");
  await page.locator(".toast-action", { hasText: "Undo" }).click();
  await page.waitForFunction(async (k) => (await import("./js/store.js")).getSlot(k, "dinner")?.items[0]?.dishId === "seed-bulgogi", nextWeek.mon);
  assert.equal((await slotOf(nextWeek.wed, "dinner")).items[0].dishId, "seed-japchae");
});

await check("make extra tonight: tomorrow's lunch is leftovers, and the list doesn't buy it twice", async () => {
  await page.evaluate(async (k) => (await import("./js/store.js")).setSlotDishes(k, "lunch", []), nextWeek.tue);
  await openSpot(nextWeek.mon, "dinner");
  await sheet().getByRole("button", { name: "Make extra for lunch tomorrow" }).click();
  await page.locator(".toast", { hasText: "Cooking double" }).waitFor();
  await closeSheets();
  const dinner = await slotOf(nextWeek.mon, "dinner");
  const lunch = await slotOf(nextWeek.tue, "lunch");
  assert.equal(lunch.items[0].dishId, "seed-bulgogi");
  assert.equal(lunch.items[0].leftover, true);
  assert.equal(dinner.items[0].servings, lunch.items[0].servings * 2, "tonight's dinner is doubled");
  await page.locator(".slot-names", { hasText: "Beef Bulgogi 🍱" }).waitFor();
  await page.goto(BASE + `#/shop?w=${nextWeek.start}`);
  await page.locator(".list-for .chip", { hasText: "Beef Bulgogi" }).waitFor();
  assert.equal(await page.locator(".list-for .chip", { hasText: "Beef Bulgogi ×" }).count(), 0, "the leftovers lunch isn't shopped for");
});

await check("freezer meals: freeze after cooking, plan one, nothing to buy", async () => {
  await page.goto(BASE + "#/cook/seed-japchae?s=4");
  const steps = STARTER_DISHES.find((d) => d.seedKey === "japchae").steps.length;
  for (let i = 0; i <= steps; i++) await page.locator(".cook-next").click();
  await page.getByText("🧊 We froze some for later").click();
  await page.locator(".toast", { hasText: "in the freezer list" }).waitFor();
  await page.goto(BASE + "#/fridge");
  await page.locator(".freezer", { hasText: "Japchae" }).waitFor();
  await page.evaluate(async (k) => (await import("./js/store.js")).setSlotDishes(k, "dinner", []), nextWeek.tue);
  await page.goto(BASE + `#/week?w=${nextWeek.start}`);
  await openSpot(nextWeek.tue, "dinner");
  await sheet().getByRole("button", { name: /Japchae ×1/ }).click();
  await page.locator(".toast", { hasText: "from the freezer" }).waitFor();
  const slot = await slotOf(nextWeek.tue, "dinner");
  assert.equal(slot.items[0].fromFreezer, true);
  assert.equal(await page.evaluate(async () => (await import("./js/store.js")).freezer().length), 0, "the last one was used");
  await closeSheets();
});

await check("Today has a Change button on each planned meal", async () => {
  await page.evaluate(async () => {
    const { setSlotDishes } = await import("./js/store.js");
    const { dateKey } = await import("./js/planner.js");
    for (const m of ["breakfast", "lunch", "dinner"]) await setSlotDishes(dateKey(new Date()), m, ["seed-gyeran-mari"]);
  });
  await page.goto(BASE + "#/today");
  await page.locator(".meal-cards").waitFor();
  await page.getByRole("button", { name: "Change dinner" }).click();
  await sheet().getByText("Try something else").waitFor();
  await closeSheets();
});

await check("Healthy, Mild/Spicy and grams switches change the recipe, steps and list", async () => {
  await page.goto(BASE + "#/dish/seed-kimchi-fried-rice");
  // Name on the left, amount on the right, like the Canva recipe card.
  const line = (text) => page.locator(`.ing-btn[aria-label*="${text}"]`);
  await line("4 cups cooked rice").waitFor();
  assert.equal(await line("4 cups cooked rice").locator(".ing-amount").textContent(), "4 cups");
  await page.getByRole("switch", { name: /Healthy/ }).click();
  await line("4 cups cooked brown rice").waitFor();
  await line("low-sodium soy sauce").waitFor();
  await page.locator(".way-note", { hasText: "brown rice" }).waitFor();
  await page.locator(".seg", { hasText: "Mild" }).click();
  await line("(half for mild)").waitFor();
  await page.locator(".seg", { hasText: "Spicy" }).click();
  await line("extra for spice lovers").waitFor();
  await page.locator(".seg", { hasText: "Grams" }).click();
  await line("640 g cooked brown rice").waitFor();
  // Healthy and spice are just for this recipe; grams are for every recipe.
  await page.locator(".way-own", { hasText: "Just for this recipe" }).waitFor();
  await page.goto(BASE + "#/dish/seed-gochujang-salmon");
  await page.locator(".steps li", { hasText: "220°C" }).waitFor();
  assert.equal(await page.getByRole("switch", { name: /Healthy/ }).getAttribute("aria-checked"), "false", "another recipe keeps the family's way");
  assert.equal(await page.locator(".way-own").count(), 0);
  // The shopping list buys this recipe its own way.
  await page.evaluate(async () => (await import("./js/store.js")).addRecipeToShopping("seed-kimchi-fried-rice", 4));
  await page.goto(BASE + "#/shop");
  await page.locator(".list-for", { hasText: "With healthy swaps" }).waitFor();
  await page.locator(".shop-item", { hasText: "brown rice" }).first().waitFor();
  await page.evaluate(async () => {
    const { thisWeeksShopping, saveShopping, saveSettings } = await import("./js/store.js");
    const shop = thisWeeksShopping();
    await saveShopping({ ...shop, recipes: (shop.recipes || []).filter((r) => r.dishId !== "seed-kimchi-fried-rice") });
    await saveSettings({ metric: false });
  });
  // "Use our usual way" goes back to the family's switches.
  await page.goto(BASE + "#/dish/seed-kimchi-fried-rice");
  await page.getByRole("button", { name: "Use our usual way" }).click();
  await line("4 cups cooked rice").waitFor();
  await page.goto(BASE + "#/dish/seed-gochujang-salmon");
  await page.locator(".steps li", { hasText: "425°F" }).waitFor();
});

await check("a recipe card prints without the buttons and tabs", async () => {
  await page.evaluate(() => (window.print = () => (window.__printed = true)));
  await page.getByText("🖨️ Print recipe card").click();
  assert.equal(await page.evaluate(() => window.__printed), true);
  await page.emulateMedia({ media: "print" });
  assert.equal(await page.locator(".tabbar").isVisible(), false);
  assert.equal(await page.locator(".dish-actions").isVisible(), false);
  assert.equal(await page.locator(".steps").isVisible(), true);
  await page.emulateMedia({ media: "screen" });
});

await check("the week's dinners go on the calendar as an .ics file", async () => {
  await page.goto(BASE + `#/week?w=${nextWeek.start}`);
  await page.getByRole("button", { name: "More", exact: true }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), sheet().getByText("📆 Put our dinners on the calendar").click()]);
  assert.match(download.suggestedFilename(), /^family-menu-dinners-.*\.ics$/);
  const ics = readFileSync(await download.path(), "utf8");
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /SUMMARY:🍽️ Beef Bulgogi/);
  assert.match(ics, new RegExp(`DTSTART:${nextWeek.mon.replace(/-/g, "")}T180000`));
  assert.match(ics, /From the freezer/);
});

await check("Brave Bites: a kid's first taste of a dish earns a sticker", async () => {
  await page.goto(BASE + "#/dish/seed-dakgangjeong");
  await page.locator(".action", { hasText: "Rate" }).click();
  await page.locator("[aria-label='Kiddo: Yummy']").click();
  // A face alone isn't a sticker (a grown-up may be rating a dish the kid knows); "first time" is.
  assert.equal(await page.locator(".toast", { hasText: "Brave Bite!" }).count(), 0);
  await sheet().getByRole("button", { name: /First time Kiddo tried it/ }).click();
  await page.locator(".toast", { hasText: "Brave Bite! Kiddo got a" }).waitFor();
  // Changing the face isn't a new sticker.
  await page.locator("[aria-label='Kiddo: Love it!']").click();
  assert.equal(await sheet().getByRole("button", { name: /First time Kiddo/ }).count(), 0);
  await sheet().getByText("Done").click();
  await page.goto(BASE + "#/today");
  await page.locator(".brave").click();
  await page.locator(".kid-stickers", { hasText: "Kiddo" }).waitFor();
  await page.locator(".sticker[aria-label*='Sweet Crispy Chicken']").waitFor();
  await page.getByText("more for a prize").waitFor();
});

await check("Brave Foods: every try is a sticker, up to 12, and ten stickers win a dinner pick", async () => {
  await page.goto(BASE + "#/stickers");
  const kid = page.locator(".kid-stickers", { hasText: "Kiddo" });
  await kid.getByRole("button", { name: "Pick" }).click();
  await sheet().getByRole("button", { name: "🔍 Find another dish" }).click();
  await sheet().getByLabel("Search dishes").fill("Seasoned Spinach");
  await sheet().locator(".tile", { hasText: "Seasoned Spinach" }).click();
  await kid.locator(".brave-food", { hasText: "Seasoned Spinach" }).waitFor();
  await kid.getByText("0 of 12 tries").waitFor();
  const before = await page.evaluate(async () => (await import("./js/store.js")).stickersFor((await import("./js/store.js")).members().find((m) => m.kid).id).length);
  for (let i = 1; i <= 12; i++) {
    await kid.getByRole("button", { name: "🏅 I tried it!" }).click();
    await kid.getByText(i === 12 ? "All 12 tries!" : `${i} of 12 tries`).waitFor();
  }
  assert.equal(await kid.getByRole("button", { name: "🏅 I tried it!" }).count(), 0, "12 is the most");
  // Ten stickers: a real prize button that picks a dinner, then it's used.
  assert.ok(before + 12 >= 10);
  await kid.getByRole("button", { name: /Tap to pick a dinner/ }).click();
  await sheet().getByLabel("Search dishes").fill("Japchae");
  await sheet().locator(".tile", { hasText: "Japchae" }).click();
  await sheet().locator(".plan-day").first().getByRole("button", { name: /^Dinner/ }).click();
  const swap = sheet().getByRole("button", { name: /Have Japchae instead/ });
  if (await swap.count()) await swap.click();
  await page.locator(".toast", { hasText: "Japchae is" }).waitFor();
  await kid.locator(".prize-count").waitFor();
  assert.equal(await kid.getByRole("button", { name: /Tap to pick a dinner/ }).count(), 0, "the prize was used");
});

await check("We ate it: one sheet for faces, Brave Bites, leftovers and a note", async () => {
  await page.evaluate(async () => {
    const { setSlotDishes, members, setBraveFoods } = await import("./js/store.js");
    const { dateKey, addDays } = await import("./js/planner.js");
    await setSlotDishes(dateKey(addDays(new Date(), -1)), "dinner", ["seed-bibimbap"]);
    // After 7pm the sheet is for tonight's dinner; keep tonight empty so it's last night's.
    await setSlotDishes(dateKey(new Date()), "dinner", []);
    await setSlotDishes(dateKey(addDays(new Date(), 1)), "lunch", []);
    await setBraveFoods(members().find((m) => m.kid).id, ["seed-bibimbap"]);
  });
  await page.goto(BASE + "#/today");
  await page.locator(".last-night", { hasText: "Last night's dinner: Bibimbap" }).click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.getByRole("button", { name: "🍽️ We ate it!" }).click();
  await sheet().locator("[aria-label='Kiddo: Okay']").click();
  await sheet().getByRole("button", { name: "🏅 Kiddo tried the Bibimbap!" }).click();
  await page.locator(".toast", { hasText: "Brave Bite! Kiddo got a" }).waitFor();
  await sheet().getByText("1 of 12 tries").waitFor();
  await sheet().getByRole("button", { name: "🍱 Leftovers for lunch tomorrow" }).click();
  await sheet().getByText("Lunch tomorrow!").waitFor();
  await sheet().getByLabel("📝 A note for next time").fill("Kiddo wanted more egg");
  await sheet().getByRole("button", { name: "✅ Done" }).click();
  await page.waitForFunction(() => !document.querySelector(".last-night"));
  const lunch = await page.evaluate(async () => {
    const { getSlot } = await import("./js/store.js");
    const { dateKey, addDays } = await import("./js/planner.js");
    return getSlot(dateKey(addDays(new Date(), 1)), "lunch");
  });
  assert.equal(lunch.items[0].dishId, "seed-bibimbap");
  assert.equal(lunch.items[0].leftover, true);
  await page.goto(BASE + "#/dish/seed-bibimbap");
  await page.locator(".last-note", { hasText: "Kiddo wanted more egg" }).waitFor();
});

await check("moving a dinner cooked double takes its leftover lunch along", async () => {
  const days = await page.evaluate(async (start) => {
    const { setSlotDishes, planLeftovers } = await import("./js/store.js");
    const { dateKey, addDays, fromKey } = await import("./js/planner.js");
    const k = (n) => dateKey(addDays(fromKey(start), n));
    for (const n of [4, 5, 6]) await setSlotDishes(k(n), "lunch", []);
    await setSlotDishes(k(4), "dinner", ["seed-bulgogi"]);
    await setSlotDishes(k(5), "dinner", []);
    await planLeftovers(k(4), "dinner", "seed-bulgogi");
    return { thu: k(4), fri: k(5), sat: k(6) };
  }, nextWeek.start);
  assert.equal((await slotOf(days.fri, "lunch")).items[0].leftover, true);
  await page.goto(BASE + `#/week?w=${nextWeek.start}`);
  await openSpot(days.thu, "dinner");
  await sheet().getByRole("button", { name: /^Fri/ }).click();
  await page.locator(".toast", { hasText: "Moved to Friday" }).waitFor();
  assert.equal(await slotOf(days.fri, "lunch"), null, "no leftovers the day after an empty dinner");
  const sat = await slotOf(days.sat, "lunch");
  assert.equal(sat.items[0].dishId, "seed-bulgogi");
  assert.equal(sat.items[0].leftover, true);
  assert.equal((await slotOf(days.fri, "dinner")).items[0].extraFor, days.sat);
  // Taking the dinner off takes the leftovers with it.
  await openSpot(days.fri, "dinner");
  await sheet().getByRole("button", { name: "Remove Beef Bulgogi" }).click();
  await page.locator(".toast", { hasText: "was taken off" }).waitFor();
  assert.equal(await slotOf(days.sat, "lunch"), null);
  // Undo puts both back.
  await page.locator(".toast-action", { hasText: "Undo" }).last().click();
  await page.waitForFunction(async (k) => (await import("./js/store.js")).getSlot(k, "lunch")?.items[0]?.leftover === true, days.sat);
  await closeSheets();
});

await check("an allergy shows on the recipe and keeps the dish out of the ideas", async () => {
  await page.goto(BASE + "#/settings");
  await page.getByRole("button", { name: "Kiddo's food: allergies, likes, spice" }).click();
  await sheet().getByLabel("⚠️ Allergies").fill("peanuts");
  await sheet().getByLabel("🙅 Doesn't like").fill("mushrooms");
  await sheet().getByRole("button", { name: "😊 Mild" }).click();
  await sheet().getByRole("button", { name: "Save" }).click();
  await page.locator(".food-summary", { hasText: "⚠️ peanuts" }).waitFor();
  await page.goto(BASE + "#/dish/seed-chicken-satay");
  await page.locator(".allergy-warning", { hasText: "Kiddo can't have peanuts" }).waitFor();
  await page.goto(BASE + "#/dish/seed-japchae");
  await page.locator(".dislike-note", { hasText: "Kiddo doesn't like mushrooms" }).waitFor();
  const unsafe = await page.evaluate(async () => {
    const { dishList, safeForAll } = await import("./js/store.js");
    const safe = dishList().filter(safeForAll);
    return { hidden: dishList().length - safe.length, satay: safe.some((d) => d.id === "seed-chicken-satay") };
  });
  assert.ok(unsafe.hidden >= 3, `${unsafe.hidden} peanut dishes left out`);
  assert.equal(unsafe.satay, false);
  // Mild for Kiddo, medium for the family: cook-along says when to scoop out their share.
  await page.goto(BASE + "#/dish/seed-tteokbokki");
  await page.locator(".steps .step-note", { hasText: "Scoop out a mild share for Kiddo" }).waitFor();
  await page.evaluate(async () => {
    const { state, saveSettings } = await import("./js/store.js");
    await saveSettings({ members: state.settings.members.map(({ allergies, dislikes, spice, ...m }) => m) });
  });
});

await check("what we have: each food keeps as long as the storage guide says, then asks if it's still there", async () => {
  await page.evaluate(async () => {
    const { saveSettings } = await import("./js/store.js");
    const ago = (days) => Date.now() - days * 24 * 3600 * 1000;
    await saveSettings({ have: ["spinach", "carrots", "soy sauce"], haveAt: { spinach: ago(6), carrot: ago(9), "soy sauce": ago(9) } });
  });
  await page.goto(BASE + "#/fridge");
  // Spinach keeps 3–5 days; carrots 2–3 weeks; soy sauce a month.
  await page.locator(".stale-have", { hasText: "spinach" }).waitFor();
  assert.equal(await page.locator(".stale-have", { hasText: "carrots" }).count(), 0, "carrots keep for weeks");
  assert.equal(await page.locator(".stale-have", { hasText: "soy sauce" }).count(), 0);
  await page.locator(".have-chip-wrap", { hasText: "carrots" }).getByText(/good till/).waitFor();
  await page.getByRole("button", { name: "We still have spinach" }).click();
  await page.waitForFunction(() => !document.querySelector(".stale-have"));
  // Tap a food to learn how to keep it.
  await page.getByRole("button", { name: "How to keep carrots" }).click();
  await sheet().locator(".keep-place", { hasText: "Fridge" }).getByText("2–3 weeks").waitFor();
  await sheet().getByText("📦 How to keep it").waitFor();
  await sheet().locator(".keep-sources a").first().waitFor();
  await closeSheets();
  await page.evaluate(async () => (await import("./js/store.js")).saveSettings({ have: [], haveAt: {} }));
});

await check("the storage guide: find a food, the safety rules, and the kids' quiz", async () => {
  await page.goto(BASE + "#/menu");
  await page.getByRole("button", { name: "📚 Storage" }).click();
  await page.locator(".keep-row").nth(50).waitFor();
  assert.ok(await page.locator(".keep-row").count() >= 100);
  await page.locator(".keep-rules summary").click();
  await page.locator(".keep-rule-list li", { hasText: "2 hours" }).first().waitFor();
  await page.getByLabel("Find a food").fill("kimchi");
  await page.locator(".keep-row", { hasText: "Kimchi" }).click();
  await sheet().getByText("💡 Why?").waitFor();
  await sheet().getByText(/Looked up (twice|once)/).waitFor();
  await closeSheets();
  // Cooked rice warns to cool it fast.
  await page.goto(BASE + "#/keep?f=cooked-rice");
  await sheet().locator(".keep-caution", { hasText: "Bacillus cereus" }).waitFor();
  await closeSheets();
  await page.getByRole("button", { name: /Where does it go/ }).click();
  await sheet().getByText("1 of 5").waitFor();
  await sheet().getByRole("button", { name: "🥶 Fridge" }).click();
  await sheet().getByText(/Yes!|Not quite/).waitFor();
  await closeSheets();
  // A recipe says how long its leftovers keep; Today has a food fact.
  await page.goto(BASE + "#/dish/seed-kimchi-jjigae");
  await page.locator(".leftover-note", { hasText: "Leftovers keep 3–4 days in the fridge" }).waitFor();
  await page.goto(BASE + "#/today");
  await page.locator(".did-you-know").waitFor();
});

await check("the cookbook has every dish by meal, with contents, and prints", async () => {
  await page.goto(BASE + "#/menu");
  await page.getByText("📖 Cookbook").click();
  await page.locator(".book-cover h1", { hasText: "Our Family Cookbook" }).waitFor();
  const dishes = await page.evaluate(() => new Promise((resolve) => {
    const req = indexedDB.open("family-menu");
    req.onsuccess = () => {
      const all = req.result.transaction("dishes").objectStore("dishes").getAll();
      all.onsuccess = () => resolve(all.result.length);
    };
  }));
  assert.equal(await page.locator(".book-recipe").count(), dishes, "every dish is in the book");
  assert.ok(await page.locator(".book-toc li").count() === dishes);
  assert.ok((await page.locator(".book-section-title").allTextContents()).some((t) => t.includes("Dinner")));
  await page.locator(".cookbook .chip", { hasText: "Breakfast" }).click();
  const breakfasts = await page.locator(".book-recipe").count();
  assert.ok(breakfasts > 0 && breakfasts < dishes);
  assert.deepEqual(await page.locator(".book-section-title").allTextContents(), ["🌅 Breakfast"]);
  await page.emulateMedia({ media: "print" });
  assert.equal(await page.locator(".cookbook .btn.primary").isVisible(), false, "buttons don't print");
  assert.equal(await page.locator(".book-recipe").first().isVisible(), true);
  await page.emulateMedia({ media: "screen" });
});

await check("done shopping: ticked things go into what we have, and are set aside next time", async () => {
  await page.evaluate(async () => (await import("./js/store.js")).saveSettings({ have: [] }));
  await page.goto(BASE + `#/shop?w=${nextWeek.start}`);
  const pear = page.locator(".aisle .shop-item", { hasText: "Asian pear" });
  await pear.waitFor();
  await pear.locator(".shop-btn").click();
  // Undo puts the list back as it was, and nothing goes into "what we have".
  await page.getByRole("button", { name: "Done shopping" }).click();
  await page.locator(".toast", { hasText: "added to \"what we have\"" }).getByRole("button", { name: "Undo" }).click();
  await page.waitForFunction(async () => (await import("./js/store.js")).state.settings.have.length === 0);
  await page.locator(".aisle .shop-item.done", { hasText: "Asian pear" }).waitFor();
  // So does Untick all.
  await page.getByRole("button", { name: "Untick all" }).click();
  await page.locator(".toast", { hasText: "Unticked everything" }).getByRole("button", { name: "Undo" }).click();
  await page.locator(".aisle .shop-item.done", { hasText: "Asian pear" }).waitFor();
  await page.getByRole("button", { name: "Done shopping" }).click();
  await page.locator(".toast", { hasText: "added to \"what we have\"" }).waitFor();
  // Where it all goes, and how long it keeps there.
  const putAway = sheet();
  await putAway.getByText("Putting it away").waitFor();
  await putAway.locator(".keep-row", { hasText: "Asian pear" }).waitFor();
  assert.match(await putAway.innerText(), /Fridge[\s\S]*Keeps \d/);
  await closeSheets();
  const have = await page.evaluate(async () => (await import("./js/store.js")).state.settings.have);
  assert.ok(have.some((x) => /pear/.test(x)), have.join(", "));
  await page.locator(".have-these").click();
  await page.locator(".have-these .shop-item", { hasText: "Asian pear" }).waitFor();
  assert.equal(await page.locator(".aisle-produce .shop-item", { hasText: "Asian pear" }).count(), 0);
  await page.locator(".have-these .shop-item", { hasText: "Asian pear" }).getByText("We need it").click();
  await page.locator(".aisle-produce .shop-item", { hasText: "Asian pear" }).waitFor();
  assert.doesNotMatch(await page.locator("#view").innerText(), /\bnull\b|undefined/, "no stray null text on the list");
});

await check("the shopping list is shared live with a second phone", async () => {
  // This week's list needs something on it.
  await page.evaluate(async () => {
    const { setSlotDishes } = await import("./js/store.js");
    const { dateKey } = await import("./js/planner.js");
    await setSlotDishes(dateKey(new Date()), "dinner", ["seed-bulgogi-tacos"]);
  });
  await page.goto(BASE + "#/settings");
  if (await page.getByText("Grown-ups only").count()) await enterPin("1234");
  if (!(await page.getByLabel("Web API key").isVisible())) await page.getByText("Advanced Firebase sharing").click();
  await page.getByLabel("Web API key").fill("AIzaSyD-abcdefghijklmnopqrstuvwxyz012");
  await page.getByLabel("Project ID").fill("test-family-menu");
  await page.getByText("🏠 Share our home").click();
  // These Firebase rules are the older ones: the list is shared, and Settings says how to share the rest.
  await page.getByText("only the shopping list is shared").waitFor();
  const link = await page.getByLabel("Join link").inputValue();
  assert.match(link, /#\/join\?k=AIza.*&p=test-family-menu&f=[A-Za-z0-9]{32}$/);
  assert.ok(fbCalls.some((c) => c.method === "PATCH" && c.auth === "Bearer id-token"), "signed in and made the list");

  await page.locator(".tabbar a[data-tab=shop]").click();
  await page.locator(".share-note", { hasText: "Shared with the family" }).waitFor();
  // The planning phone publishes the list.
  for (let i = 0; i < 50 && ![...firestore.values()][0]?.fields?.items?.arrayValue?.values?.length; i++) await page.waitForTimeout(100);

  const ctx2 = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
  await setupFirebase(ctx2);
  const phone = await ctx2.newPage();
  phone.on("pageerror", (e) => errors.push(`second phone: ${e.message}`));
  await phone.goto(link.replace(/^.*#/, BASE + "#"));
  await phone.getByText("Join the family shopping list?").waitFor();
  await phone.getByText("✅ Join").click();
  // A brand-new phone sets itself up next; the list stays joined.
  await phone.getByText("Welcome to Family Menu!").waitFor();
  await phone.getByRole("button", { name: /Let's set up/ }).click();
  await phone.getByText("Next ▶").click();
  await phone.getByText("No thanks").click();
  await phone.locator(".tabbar a[data-tab=shop]").click();
  await phone.locator(".share-note", { hasText: "Shared list" }).waitFor();
  const tortillas = phone.locator(".shop-item", { hasText: "Flour tortillas" });
  await tortillas.waitFor();

  // A tick on the second phone shows on the first, and an extra from the first shows on the second.
  await tortillas.locator(".shop-btn").click();
  await page.locator(".shop-item.done", { hasText: "Flour tortillas" }).waitFor({ timeout: 10000 });
  await page.getByLabel("Add something to the list").fill("Paper towels");
  await page.getByLabel("Add something to the list").press("Enter");
  await phone.locator(".shop-item", { hasText: "Paper towels" }).waitFor({ timeout: 10000 });
  // Done shopping on the second phone puts what was bought in the first phone's "what we have".
  await phone.getByRole("button", { name: "Done shopping" }).click();
  await page.waitForFunction(async () => (await import("./js/store.js")).state.settings.have?.some((x) => /tortilla/.test(x)), null, { timeout: 10000 });
  await page.locator(".have-these", { hasText: "Flour tortillas" }).waitFor({ timeout: 10000 });
  assert.doesNotMatch(await phone.locator("#view").innerText(), /\bnull\b|undefined/);
  await phone.goto(link.replace(/^.*#.*$/, BASE + "#/settings"));
  await phone.getByText("This phone uses the family's shared shopping list").waitFor();
  assert.doesNotMatch(await phone.locator("#view").innerText(), /\bnull\b|undefined/, "no stray null text in Settings");
  await ctx2.close();

  await page.goto(BASE + "#/settings");
  if (await page.getByText("Grown-ups only").count()) await enterPin("1234");
  await page.getByText("Stop sharing").click();
  await sheet().getByRole("button", { name: "Stop sharing", exact: true }).click();
  await page.getByText("🏠 Share our home").waitFor();
});

await check("our whole home is shared with a second phone, both ways", async () => {
  homeRules = true;
  const peek = (p) => p.evaluate(async () => {
    const { state } = await import("./js/store.js");
    return {
      dishes: [...state.dishes.keys()].sort(),
      names: Object.fromEntries([...state.dishes.values()].map((d) => [d.id, d.name])),
      members: (state.settings.members || []).map((m) => m.name),
      servings: state.settings.servings,
      apiKey: state.settings.apiKey,
      plan: [...state.plan.keys()].sort(),
    };
  });
  const sync = (p) => p.evaluate(async () => (await import("./js/home.js")).syncNow());
  await page.evaluate(async () => (await import("./js/store.js")).saveSettings({ apiKey: "sk-ant-test-key" }));
  // A starter this family deleted before sharing stays deleted on the other phone too.
  const deletedBefore = (await peek(page)).dishes.find((id) => id.startsWith("seed-k"));
  await page.evaluate(async (id) => (await import("./js/store.js")).deleteDish(id), deletedBefore);
  await page.goto(BASE + "#/settings");
  if (await page.getByText("Grown-ups only").count()) await enterPin("1234");
  if (!(await page.getByLabel("Web API key").isVisible())) await page.getByText("Advanced Firebase sharing").click();
  await page.getByLabel("Web API key").fill("AIzaSyD-abcdefghijklmnopqrstuvwxyz012");
  await page.getByLabel("Project ID").fill("test-family-menu");
  await page.getByText("🏠 Share our home").click();
  await page.getByText("Our home is shared.").waitFor({ timeout: 30000 });
  const link = await page.getByLabel("Join link").inputValue();
  assert.match(link, /&h=1$/);
  const first = await peek(page);
  assert.ok(first.apiKey, "this phone has a Claude key");
  assert.ok([...homeDocs.keys()].some((k) => k.endsWith(`/home/dishes~${first.dishes[0]}`)), "the menu went up");
  assert.ok(![...homeDocs.keys()].some((k) => /settings~(apiKey|pin|share)$/.test(k)), "the Claude key, PIN and sharing setup stay on the phone");
  assert.ok(![...homeDocs.values()].some((d) => JSON.stringify(d).includes(first.apiKey)));

  const ctx3 = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
  await setupFirebase(ctx3);
  const phone = await ctx3.newPage();
  phone.on("pageerror", (e) => errors.push(`home phone: ${e.message}`));
  // This phone was already set up, with the starter menu and a recipe of its own.
  await phone.goto(BASE);
  await phone.getByText("Let's set up").click();
  await phone.getByText("Next ▶").click();
  await phone.getByText("Yes, add them").click();
  await phone.locator(".meal-cards").waitFor();
  const kept = first.dishes.find((id) => id.startsWith("seed-") && STARTER_DISHES.some((d) => "seed-" + d.seedKey === id));
  assert.ok(kept);
  await phone.evaluate(async (id) => (await import("./js/store.js")).updateDish(id, { favorite: true }), kept);
  const own = await phone.evaluate(async () => {
    const store = await import("./js/store.js");
    return (await store.saveDish({ ...store.blankDish(), name: "Mom's Kimchi Stew", ingredients: ["2 cups kimchi"], steps: ["Simmer for 20 minutes."] })).id;
  });
  await phone.goto(link.replace(/^.*#/, BASE + "#"));
  await phone.getByText("Join our home?").waitFor();
  await phone.getByText("✅ Join").click();
  await phone.waitForFunction(() => location.hash === "#/today", null, { timeout: 30000 });
  const second = await peek(phone);
  assert.deepEqual(second.dishes.filter((id) => id !== own), first.dishes, "the home's menu, plus this phone's own recipe");
  assert.ok(second.dishes.includes(own));
  assert.equal(second.dishes.includes(deletedBefore), false, "a starter the home deleted doesn't come back");
  await sync(page);
  for (const p of [page, phone]) {
    assert.equal(await p.evaluate(async (id) => (await import("./js/store.js")).state.dishes.get(id).favorite, kept), true);
    const backup = await p.evaluate(async () => (await import("./js/db.js")).exportAll());
    assert.ok(!JSON.stringify(backup).includes("refresh-token"));
    assert.ok(!JSON.stringify(backup).includes(new URLSearchParams(link.split("?")[1]).get("f")));
  }
  assert.ok((await peek(page)).dishes.includes(own), "the other phone's own recipe joined the home");
  assert.deepEqual(second.members, first.members);
  assert.deepEqual(second.plan, first.plan);
  assert.equal(second.apiKey, "", "the Claude key didn't come across");

  // A renamed dish on the first phone shows up on the second…
  const renamed = first.dishes.find((id) => id.startsWith("seed-"));
  await page.evaluate(async (id) => (await import("./js/store.js")).updateDish(id, { name: "Dad's Special" }), renamed);
  await sync(page);
  await sync(phone);
  assert.equal((await peek(phone)).names[renamed], "Dad's Special");
  await phone.goto(BASE + "#/menu");
  await phone.locator(".tile", { hasText: "Dad's Special" }).waitFor();
  // …and a dish deleted and a family setting changed on the second phone show up on the first.
  const gone = first.dishes.find((id) => id !== renamed && id.startsWith("seed-"));
  await phone.evaluate(async (id) => {
    const store = await import("./js/store.js");
    await store.deleteDish(id);
    await store.saveSettings({ servings: 7 });
    await store.addWish({ text: "Pancakes please!" });
  }, gone);
  await sync(phone);
  await sync(page);
  const after = await peek(page);
  assert.equal(after.dishes.includes(gone), false);
  assert.equal(after.servings, 7);
  // A kid's wish made on the second phone shows on the first phone's Week screen.
  await page.goto(BASE + "#/week");
  await page.getByText("Pancakes please!").first().waitFor();
  // Settings on the second phone says it's in step and can invite too.
  await phone.goto(BASE + "#/settings");
  await phone.locator(".home-status", { hasText: "In step" }).waitFor();
  assert.doesNotMatch(await phone.locator("#view").innerText(), /\bnull\b|undefined/);
  await ctx3.close();

  await page.goto(BASE + "#/settings");
  if (await page.getByText("Grown-ups only").count()) await enterPin("1234");
  await page.getByText("Stop sharing").click();
  await sheet().getByRole("button", { name: "Stop sharing", exact: true }).click();
  await page.getByText("🏠 Share our home").waitFor();
  homeRules = false;
});

await check("a broken join link is refused", async () => {
  await page.goto(BASE + "#/join?k=x&p=y&f=z");
  await page.getByText("This join link looks broken").waitFor();
});

await check("in the Android app: files, sharing, reading aloud and keep-awake use the app", async () => {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
  await setupRoutes(ctx);
  // What Capacitor puts on the page inside the Android app.
  await ctx.addInitScript(() => {
    const calls = (window.__appCalls = []);
    const ok = (name, out = {}) => async (args) => { calls.push([name, args]); return out; };
    window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        Filesystem: { writeFile: async (a) => { calls.push(["writeFile", a]); return { uri: `file:///cache/${a.path}` }; } },
        Share: { share: ok("share") },
        TextToSpeech: { speak: ok("speak"), stop: ok("stop") },
        KeepAwake: { keepAwake: ok("keepAwake"), allowSleep: ok("allowSleep") },
      },
    };
  });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(`app: ${e.message}`));
  const calls = () => p.evaluate(() => window.__appCalls.map(([name, args]) => ({ name, args })));
  await p.goto(BASE);
  await p.getByRole("button", { name: /Let's set up/ }).click();
  await p.getByText("Next ▶").click();
  await p.getByText("Yes, add them").click();
  await p.locator(".meal-cards").waitFor();

  // A backup file opens Android's share sheet instead of a download.
  await p.goto(BASE + "#/settings");
  await p.getByText("Save backup file").click();
  await p.waitForFunction(() => window.__appCalls.some(([n]) => n === "share"));
  let c = await calls();
  const saved = c.find((x) => x.name === "writeFile");
  assert.match(saved.args.path, /^family-menu-backup.*\.json$/);
  assert.equal(saved.args.encoding, "utf8");
  assert.ok(JSON.parse(saved.args.data).dishes.length > 100);
  assert.deepEqual(c.find((x) => x.name === "share").args.files, [`file:///cache/${saved.args.path}`]);

  // "Send the list" goes to the share sheet as text.
  await p.evaluate(async () => {
    const { setSlotDishes } = await import("./js/store.js");
    const { dateKey } = await import("./js/planner.js");
    await setSlotDishes(dateKey(new Date()), "dinner", ["seed-bulgogi"]);
  });
  await p.goto(BASE + "#/shop");
  await p.getByRole("button", { name: "Send the list" }).click();
  await p.waitForFunction(() => window.__appCalls.filter(([n]) => n === "share").length === 2);
  c = await calls();
  assert.match(c.filter((x) => x.name === "share")[1].args.text, /Ribeye/);

  // Cook-along keeps the screen on and reads steps aloud with Android's voice.
  await p.goto(BASE + "#/cook/seed-bulgogi?s=4");
  await p.getByRole("button", { name: "Read it to me" }).click();
  c = await calls();
  assert.ok(c.some((x) => x.name === "keepAwake"));
  await p.waitForFunction(() => window.__appCalls.some(([n]) => n === "speak"));
  assert.match((await calls()).find((x) => x.name === "speak").args.text, /Gather these/);
  await p.getByRole("button", { name: "Stop cooking" }).click();
  await p.waitForFunction(() => window.__appCalls.some(([n]) => n === "allowSleep"));

  await ctx.close();
});

await check("no errors in the console", async () => {
  assert.deepEqual(errors, []);
});

// ---------- Offline, with the service worker ----------

await check("works offline once it has loaded", async () => {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 1200 } });
  const p = await ctx.newPage();
  await p.goto(BASE);
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.reload();
  await p.getByText("Welcome to Family Menu!").waitFor();
  await ctx.setOffline(true);
  await p.reload();
  await p.getByText("Welcome to Family Menu!").waitFor();
  await ctx.close();
});

await check("a pasted recipe fills in the form, ready to save", async () => {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 } });
  const p = await ctx.newPage();
  await p.goto(BASE);
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.reload();
  await p.getByText("Let's set up").click();
  await p.getByText("Next ▶").click();
  await p.getByText("No thanks").click();
  await p.locator(".meal-cards").waitFor();
  // The app doesn't take shares anymore, so Android's Share menu doesn't list it.
  const manifest = await (await p.request.get(BASE + "manifest.webmanifest")).json();
  assert.equal(manifest.share_target, undefined);
  // Pasting a recipe (no headings needed) fills in the form straight away.
  await p.goto(BASE + "#/add");
  await p.getByLabel("Recipe").fill("Garlic Butter Noodles\n8 oz spaghetti\n3 tbsp butter\nSalt and pepper to taste\nBoil the pasta until tender, then drain.\nMelt the butter and toss with the pasta.\nhttps://example.org/noodles");
  await p.locator(".screen.edit").waitFor();
  assert.equal(await p.locator(".form-top input").inputValue(), "Garlic Butter Noodles");
  assert.equal(await p.locator(".form textarea").first().inputValue(), "8 oz spaghetti\n3 tbsp butter\nSalt and pepper to taste");
  assert.equal(await p.locator(".form textarea").nth(1).inputValue(), "Boil the pasta until tender, then drain.\nMelt the butter and toss with the pasta.");
  await p.getByText("💾 Save").click();
  await p.locator(".dish-title", { hasText: "Garlic Butter Noodles" }).waitFor();
  assert.ok(await p.locator('a[href="https://example.org/noodles"]').count());
  // A link on its own says how to get the recipe, or saves just the link.
  await p.goto(BASE + "#/add");
  await p.getByLabel("Recipe").fill("https://www.youtube.com/watch?v=MadeUpVid01");
  await p.getByText("That's only a link.").waitFor();
  await p.getByText("Save just the link").click();
  assert.equal(await p.getByLabel("Video link").inputValue(), "https://www.youtube.com/watch?v=MadeUpVid01");
  await p.evaluate(async () => {
    const store = await import("./js/store.js");
    await store.saveSettings({ onboardedAt: Date.now() - 20 * 86400000, lastBackupAt: null, backupNudgeAt: 0 });
  });
  await p.setViewportSize({ width: 320, height: 740 });
  await p.goto(BASE + "#/today");
  const backup = p.locator(".card.banner", { hasText: "Time for a backup" });
  const message = await backup.locator(".grow").boundingBox();
  assert.ok(message.width > 180);
  assert.ok((await backup.locator(".row").boundingBox()).y >= message.y + message.height - 1);
  await p.goto(BASE + "#/settings");
  await p.locator(".member-row input").first().waitFor();
  assert.ok(await p.locator(".member-row input").evaluateAll(els => els.every(el => el.clientWidth > 130 && el.scrollWidth <= el.clientWidth)));
  await ctx.close();
});

await check("mistakes can be taken back: Cancel, and Undo after saving, editing, deleting and removing a wish", async () => {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, serviceWorkers: "block" });
  const p = await ctx.newPage();
  await p.goto(BASE);
  await p.getByText("Let's set up").click();
  await p.getByText("Next ▶").click();
  await p.getByText("No thanks").click();
  await p.locator(".meal-cards").waitFor();
  const names = () => p.evaluate(async () => [...(await import("./js/store.js")).state.dishes.values()].map((d) => d.name));
  const undo = (text) => p.locator(".toast", { hasText: text }).getByRole("button", { name: "Undo" }).click();
  const recipe = "Lemon Rice\n2 cups rice\n1 lemon\nCook the rice until fluffy.\nStir in the lemon juice.";
  // Cancel leaves the form without saving.
  await p.goto(BASE + "#/add");
  await p.getByLabel("Recipe").fill(recipe);
  await p.locator(".screen.edit").waitFor();
  await p.getByRole("button", { name: "Cancel" }).click();
  await p.getByText("➕ Add a dish").waitFor();
  assert.ok(!(await names()).includes("Lemon Rice"));
  // Undo right after saving takes the new dish off the menu.
  await p.getByLabel("Recipe").fill(recipe);
  await p.getByText("💾 Save").click();
  await p.locator(".dish-title", { hasText: "Lemon Rice" }).waitFor();
  await undo("is on our menu");
  await p.getByText("➕ Add a dish").waitFor();
  assert.ok(!(await names()).includes("Lemon Rice"));
  // Save it for real, then undo an edit.
  await p.getByLabel("Recipe").fill(recipe);
  await p.getByText("💾 Save").click();
  await p.locator(".dish-title", { hasText: "Lemon Rice" }).waitFor();
  const id = await p.evaluate(async () => [...(await import("./js/store.js")).state.dishes.values()].find((d) => d.name === "Lemon Rice").id);
  await p.goto(BASE + `#/edit/${id}`);
  await p.locator(".form-top input").fill("Sour Rice");
  await p.getByText("💾 Save").click();
  await p.locator(".dish-title", { hasText: "Sour Rice" }).waitFor();
  await undo("Saved!");
  await p.locator(".dish-title", { hasText: "Lemon Rice" }).waitFor();
  // Undo a delete: the dish, its spot on the plan and the wish for it all come back.
  const today = await p.evaluate(async (dishId) => {
    const store = await import("./js/store.js");
    const { dateKey } = await import("./js/planner.js");
    const key = dateKey(new Date());
    await store.setSlotDishes(key, "dinner", [dishId]);
    await store.addWish({ dishId });
    return key;
  }, id);
  await p.goto(BASE + `#/edit/${id}`);
  await p.getByText("🗑️ Delete this dish").click();
  await p.locator(".sheet").getByRole("button", { name: "Delete" }).click();
  await p.locator(".toast", { hasText: "was deleted" }).waitFor();
  assert.ok(!(await names()).includes("Lemon Rice"));
  await undo("was deleted");
  await p.locator(".dish-title", { hasText: "Lemon Rice" }).waitFor();
  const back = await p.evaluate(async ({ dishId, key }) => {
    const store = await import("./js/store.js");
    return { planned: store.slotDishes(store.getSlot(key, "dinner")).map((i) => i.dish.id), wished: store.state.wishes.some((w) => w.dishId === dishId) };
  }, { dishId: id, key: today });
  assert.deepEqual(back, { planned: [id], wished: true });
  // Taking a wish off the list can be undone too.
  await p.goto(BASE + "#/week");
  await p.getByRole("button", { name: "Remove wish" }).click();
  await undo("off the wish list");
  await p.getByRole("button", { name: "Remove wish" }).waitFor();
  assert.equal(await p.evaluate(async () => (await import("./js/store.js")).state.wishes.length), 1);
  // Fill our week → Use our favorites, then Undo: the week is back as it was, wish included.
  await p.evaluate(async () => { const store = await import("./js/store.js"); if (store.state.dishes.size < 20) await store.addStarterDishes(); });
  const filled = () => p.evaluate(async () => [...(await import("./js/store.js")).state.plan.values()].filter((s) => s.items.length).length);
  // The wished-for dish isn't planned yet, so filling grants the wish.
  await p.evaluate(async (key) => (await import("./js/store.js")).setSlotDishes(key, "dinner", []), today);
  const before = await filled();
  await p.goto(BASE + "#/week");
  await p.getByRole("button", { name: "✨ Fill our week" }).click();
  await p.getByText("Use our favorites").click();
  await p.locator(".toast", { hasText: "Filled" }).waitFor();
  assert.ok((await filled()) > before + 5);
  assert.equal(await p.evaluate(async () => (await import("./js/store.js")).state.wishes.length), 0, "the wish was granted");
  await undo("Filled");
  await p.waitForFunction(async (n) => [...(await import("./js/store.js")).state.plan.values()].filter((s) => s.items.length).length === n, before);
  await p.waitForFunction(async () => (await import("./js/store.js")).state.wishes.length === 1);
  await ctx.close();
});

await check("Balance Check: off until switched on, a report every two weeks with its sources, and Fill leans its way", async () => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, serviceWorkers: "block" });
  const p = await ctx.newPage();
  await p.goto(BASE);
  await p.getByText("Let's set up").click();
  await p.getByText("Next ▶").click();
  await p.getByText("No thanks").click();
  await p.locator(".meal-cards").waitFor();
  const settings = () => p.evaluate(async () => (await import("./js/store.js")).state.settings);
  await p.evaluate(async () => {
    const store = await import("./js/store.js");
    const { dateKey, addDays } = await import("./js/planner.js");
    if (store.state.dishes.size < 20) await store.addStarterDishes();
    const salmon = [...store.state.dishes.values()].find((d) => d.name === "Sheet-Pan Salmon & Veggies");
    const stew = [...store.state.dishes.values()].find((d) => d.name === "Kimchi Jjigae");
    await store.setSlotDishes(dateKey(addDays(new Date(), -1)), "dinner", [salmon.id]);
    await store.setSlotDishes(dateKey(addDays(new Date(), -2)), "dinner", [stew.id]);
  });
  // Off at first: no banner, and Fill doesn't use it.
  assert.ok(!(await settings()).balanceCheck);
  await p.goto(BASE + "#/settings");
  const toggle = p.getByRole("switch", { name: "Balance Check off" });
  await toggle.click();
  await p.getByRole("switch", { name: "Balance Check on" }).waitFor();
  assert.equal((await settings()).balanceCheck, true);
  // Just switched on: the first report comes in two weeks.
  await p.goto(BASE + "#/today");
  await p.locator(".meal-cards").waitFor();
  assert.equal(await p.getByText("Your Balance Check is ready").count(), 0);
  // Two weeks later it's on Today. Later asks again in a few days.
  await p.evaluate(async () => (await import("./js/store.js")).saveSettings({ balanceOnAt: Date.now() - 15 * 86400000 }));
  await p.goto(BASE + "#/settings");
  await p.goto(BASE + "#/today");
  const banner = p.locator(".card.banner", { hasText: "Your Balance Check is ready" });
  await banner.getByRole("button", { name: "Later" }).click();
  await banner.waitFor({ state: "detached" });
  const later = (await settings()).balanceSeenAt;
  assert.ok(Date.now() - later > 10 * 86400000 && Date.now() - later < 12 * 86400000);
  await p.evaluate(async () => (await import("./js/store.js")).saveSettings({ balanceSeenAt: Date.now() - 15 * 86400000 }));
  await p.goto(BASE + "#/settings");
  await p.goto(BASE + "#/today");
  await banner.getByRole("button", { name: "See it" }).click();
  // The report: counted from the planned recipes, each line with its source.
  await p.getByText("Fish and seafood").waitFor();
  assert.match(await p.locator(".balance-line", { hasText: "Fish and seafood" }).locator(".balance-value").textContent(), /^1 meal$/);
  assert.match(await p.locator(".balance-line", { hasText: "Salty dishes" }).locator(".balance-value").textContent(), /^1 of 2$/);
  assert.equal(await p.locator(".balance-line").count(), 7);
  assert.equal(await p.locator(".balance-line .balance-cite a").count() >= 7, true);
  assert.ok(await p.locator('a[href^="https://pmc.ncbi.nlm.nih.gov/"]').count());
  await p.getByText("not medical advice", { exact: false }).waitFor();
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "fits a narrow phone");
  assert.ok(Date.now() - (await settings()).balanceSeenAt < 60000);
  await p.getByRole("button", { name: "Done" }).click();
  await p.locator(".meal-cards").waitFor();
  assert.equal(await p.getByText("Your Balance Check is ready").count(), 0);
  // Fill still works with it on.
  await p.goto(BASE + "#/week");
  await p.getByRole("button", { name: "✨ Fill our week" }).click();
  await p.getByText("Use our favorites").click();
  await p.locator(".toast", { hasText: "Filled" }).waitFor();
  // Korean dinners that don't come with rice or noodles get the Multigrain Rice; others don't.
  const dinners = await p.evaluate(async () => {
    const store = await import("./js/store.js");
    const { hasOwnStarch, dateKey } = await import("./js/planner.js");
    const { cuisineOf } = await import("./js/seed.js");
    const today = dateKey(new Date());
    return [...store.state.plan.values()]
      .filter((s) => s.meal === "dinner" && s.date >= today && s.items?.length)
      .map((s) => {
        const main = store.state.dishes.get(s.items[0].dishId);
        return { main: main.name, wants: cuisineOf(main) === "korean" && !main.categories.includes("side") && !hasOwnStarch(main), has: s.items.some((i) => i.dishId === "seed-japgokbap") };
      });
  });
  assert.ok(dinners.length && dinners.every((x) => x.wants === x.has), JSON.stringify(dinners));
  await ctx.close();
});

await check("Mom & Dad's diets: a switch for each, with sources; Fill plans their own plates; cook-once leftovers stay linked", async () => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, serviceWorkers: "block" });
  const p = await ctx.newPage();
  await p.goto(BASE);
  await p.getByText("Let's set up").click();
  await p.getByText("Next ▶").click();
  await p.getByText("No thanks").click();
  await p.locator(".meal-cards").waitFor();
  await p.evaluate(async () => {
    const store = await import("./js/store.js");
    if (store.state.dishes.size < 20) await store.addStarterDishes();
  });
  const settings = () => p.evaluate(async () => (await import("./js/store.js")).state.settings);
  await p.goto(BASE + "#/settings");
  await p.getByText("🥗 Mom & Dad's diets").waitFor();
  assert.equal(await p.locator(".diet-card .diet-row").count(), 8);
  const protein = p.getByRole("switch", { name: /High-protein/ });
  assert.equal(await protein.getAttribute("aria-checked"), "false");
  await protein.click();
  await p.locator('.diet-card .diet-row[aria-checked="true"]', { hasText: "High-protein" }).waitFor();
  assert.deepEqual((await settings()).diet.on, ["highProtein"]);
  // The research screen: every diet with its evidence and links, and the crash diets explained.
  await p.getByRole("button", { name: "Why these diets (the research)" }).click();
  await p.locator(".diets .balance-line").first().waitFor();
  assert.equal(await p.locator(".diets .balance-line").count(), 8);
  assert.ok(await p.locator(".diets .balance-cite a").count() >= 10);
  await p.getByText("The \"military\" or \"army\" diet", { exact: false }).waitFor();
  await p.getByText("not medical advice", { exact: false }).waitFor();
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "fits a narrow phone");
  // Fill: the family's meals, and a plate for the grown-ups that fits the diet, sized for 2.
  await p.goto(BASE + "#/week");
  await p.getByRole("button", { name: "✨ Fill our week" }).click();
  await p.getByText("Use our favorites").click();
  await p.locator(".toast", { hasText: "for Mom & Dad" }).waitFor();
  const plan = await p.evaluate(async () => {
    const store = await import("./js/store.js");
    const { dietFits, DIETS } = await import("./js/diets.js");
    const { dateKey } = await import("./js/planner.js");
    const today = dateKey(new Date());
    const diet = DIETS.filter((d) => d.key === "highProtein");
    const all = store.state.settings.servings || 4;
    return [...store.state.plan.values()].filter((s) => s.date >= today && ["breakfast", "lunch", "dinner"].includes(s.meal) && store.enabledMeals().some((m) => m.key === s.meal))
      .map((s) => ({
        id: s.id,
        plate: (s.dietItems || []).map((i) => ({ fits: dietFits(store.state.dishes.get(i.dishId), diet, s.meal), servings: i.servings })),
        family: s.items.filter((i) => !i.leftover && !i.feeds).map((i) => i.servings),
        all,
      }));
  });
  assert.ok(plan.length && plan.every((s) => s.plate.length === 1 && s.plate[0].fits && s.plate[0].servings === 2), JSON.stringify(plan));
  assert.ok(plan.every((s) => s.family.every((n) => n === Math.max(1, s.all - 2))), JSON.stringify(plan));
  await p.locator(".slot-diet", { hasText: "🥗 Mom & Dad:" }).first().waitFor();
  // Take a plate off: the family meal is for everyone again, and Undo puts it back.
  const spot = plan.find((s) => s.family.length);
  const [date, meal] = spot.id.split("|");
  await p.evaluate(async ([date, meal]) => (await import("./js/views/week.js")).slotSheet(date, meal), [date, meal]);
  await p.getByText("🥗 Mom & Dad's plate").waitFor();
  await p.getByRole("button", { name: /^Take .* off Mom & Dad's plate$/ }).click();
  const undo = p.locator(".toast", { hasText: "taken off Mom & Dad's plate" }).getByRole("button", { name: "Undo" });
  await undo.waitFor();
  const off = await p.evaluate(async (id) => (await import("./js/store.js")).state.plan.get(id), spot.id);
  assert.ok(!off.dietItems && off.items.filter((i) => !i.leftover && !i.feeds).every((i) => i.servings === spot.all), JSON.stringify(off));
  await undo.click();
  await p.waitForFunction(async (id) => (await import("./js/store.js")).state.plan.get(id)?.dietItems?.length === 1, spot.id);
  // Cook once: a pot for two dinners. Take the pot off and its leftovers go too; Undo brings both back.
  const linked = await p.evaluate(async () => {
    const store = await import("./js/store.js");
    const { dateKey, addDays } = await import("./js/planner.js");
    const soup = [...store.state.dishes.values()].find((d) => d.name === "Doenjang Jjigae");
    const d1 = dateKey(addDays(new Date(), 20));
    const d2 = dateKey(addDays(new Date(), 21));
    await store.setPlannedItems(d1, "dinner", [{ dishId: soup.id, feeds: [`${d2}|dinner`] }]);
    await store.setPlannedItems(d2, "dinner", [{ dishId: soup.id, leftover: true, from: `${d1}|dinner` }]);
    const pot = store.getSlot(d1, "dinner").items[0].servings;
    const snap = store.snapshotSlots([[d1, "dinner"]]);
    const spots = snap.map((x) => `${x.key}|${x.meal}`);
    await store.saveSlot({ ...store.getSlot(d1, "dinner"), items: [] });
    const gone = !store.getSlot(d2, "dinner");
    await store.restoreSlots(snap);
    const back = store.getSlot(d2, "dinner")?.items?.[0]?.leftover === true;
    // Leftovers off: the pot cooks for one dinner.
    await store.saveSlot({ ...store.getSlot(d2, "dinner"), items: [] });
    const after = store.getSlot(d1, "dinner").items[0];
    return { pot, all: store.state.settings.servings || 4, spots, gone, back, after };
  });
  assert.equal(linked.pot, linked.all * 2);
  assert.ok(linked.spots.length === 2 && linked.gone && linked.back, JSON.stringify(linked));
  assert.ok(!linked.after.feeds && linked.after.servings === linked.all, JSON.stringify(linked.after));
  await ctx.close();
});

await check("every screen, with a full week planned, shows no stray null, undefined or NaN", async () => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, serviceWorkers: "block" });
  const p = await ctx.newPage();
  await p.goto(BASE);
  await p.getByText("Let's set up").click();
  await p.getByText("Next ▶").click();
  await p.getByText("No thanks").click();
  await p.locator(".meal-cards").waitFor();
  await p.evaluate(async () => {
    const store = await import("./js/store.js");
    if (store.state.dishes.size < 20) await store.addStarterDishes();
    await store.saveSettings({ diet: { on: ["highProtein"], who: [], meals: ["breakfast", "lunch", "dinner"] } });
  });
  await p.goto(BASE + "#/week");
  await p.getByRole("button", { name: "✨ Fill our week" }).click();
  await p.getByText("Use our favorites").click();
  await p.locator(".toast", { hasText: "Filled" }).waitFor();
  const stray = /\bnull\b|\bundefined\b|\bNaN\b|\[object Object\]/;
  const routes = ["today", "week", "menu", "favorites", "discover", "trending", "fridge", "dish/seed-kimchi-jjigae", "shop",
    "settings", "stickers", "keep", "cookbook", "balance", "diets", "add", "new", "edit/seed-kimchi-jjigae"];
  for (const route of routes) {
    await p.goto(BASE + "#/" + route);
    await p.locator("#view > *").first().waitFor();
    await p.waitForTimeout(300);
    assert.doesNotMatch(await p.locator("#view").innerText(), stray, route);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), route + " fits a narrow phone");
  }
  // Every step of cooking along, too.
  await p.goto(BASE + "#/cook/seed-kimchi-jjigae");
  await p.getByText("Get ready!").waitFor();
  for (let i = 0; i < 12; i++) {
    assert.doesNotMatch(await p.locator("#view").innerText(), stray, "cook step " + i);
    const next = p.locator(".cook-next");
    if (!(await next.count()) || !(await next.isVisible())) break;
    await next.click();
  }
  await ctx.close();
});

await check("free Reel lookup is opt-in, then fills in pasted Reel links by itself", async () => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, serviceWorkers: "block" });
  const p = await ctx.newPage();
  const seen = [];
  await p.route("https://api.microlink.io/**", route => {
    const post = new URL(route.request().url()).searchParams.get("url");
    seen.push(post);
    return route.fulfill({ json: { status: "success", data: { url: post,
      caption: '<a class="CaptionUsername">creator</a><br>Kimchi rice<br>Ingredients:<br>2 cups rice<br>1 cup kimchi<br>Steps:<br>1. Heat rice.<br>2. Mix &amp; serve.<div class="CaptionComments">View all comments</div>' } } });
  });
  await p.goto(BASE);
  await p.getByText("Let's set up").click();
  await p.getByText("Next ▶").click();
  await p.getByText("No thanks").click();
  await p.locator(".meal-cards").waitFor();
  async function pasteReel(code) {
    await p.goto(BASE + "#/add");
    await p.getByLabel("Recipe").fill("https://www.instagram.com/reel/" + code + "/?igsh=secret");
  }
  await pasteReel("ABCdef");
  await p.getByText("Read the Reel's caption for free").waitFor();
  assert.equal(seen.length, 0);
  await p.getByText("Read the Reel's caption for free").click();
  await p.locator(".screen.edit").waitFor();
  assert.equal(await p.locator(".form-top input").inputValue(), "Kimchi rice");
  assert.equal(await p.locator(".form textarea").first().inputValue(), "2 cups rice\n1 cup kimchi");
  assert.equal(await p.locator(".form textarea").nth(1).inputValue(), "Heat rice.\nMix & serve.");
  await p.getByText("💾 Save").click();
  await p.locator(".dish-title", { hasText: "Kimchi rice" }).waitFor();
  // Once it's on, a pasted Reel link fills in straight away.
  await pasteReel("UVWxyz");
  await p.locator(".screen.edit").waitFor();
  assert.deepEqual(seen, ["ABCdef", "UVWxyz"].map(code => "https://www.instagram.com/reel/" + code + "/embed/captioned/"));
  await p.goto(BASE + "#/settings");
  await p.getByRole("switch", { name: "Auto-import on" }).click();
  await pasteReel("Xyznew");
  await p.getByText("Read the Reel's caption for free").waitFor();
  assert.equal(seen.length, 2);
  await ctx.close();
});

await browser.close();
server.close();
if (failed.length) {
  console.log(`\n${failed.length} of ${step} checks failed`);
  process.exit(1);
}
console.log(`\nall ${step} checks passed`);
