// Public recipe data only. The feed is separate from the family's private database.
import { h, once } from "../ui.js";
import { blankDish, dishList, foodWarnings, go, saveDish } from "../store.js";
import { backHeader, dishArt } from "../components.js";

import { CUISINES } from "../seed.js";
import { photoUpdate } from "../updates.js";
import { validFeed } from "../trend-schema.js";

export const FEED = "https://raw.githubusercontent.com/pcbsc/Family-Meals/recipe-trends/trending.json";
const CACHE = "family-menu-trending-v1";

export function pickCard(r) {
  const imageUrl = photoUpdate(r.url)?.src || r.imageUrl || "";
  const tag = r.platform || CUISINES.find((c) => c.key === r.cuisine)?.label || "Family recipe";
  const find = () => dishList().find((d) => d.sourceUrl === r.url || d.name.toLowerCase() === r.name.toLowerCase());
  const warning = foodWarnings(r).allergies;
  const save = once(async () => {
    const dish = find() || await saveDish({
      ...blankDish(), name: r.name, emoji: r.emoji, servings: r.servings, meals: [r.meal], spicy: r.spicy,
      prepMinutes: r.prep, cookMinutes: r.minutes - r.prep, ingredients: r.ingredients, steps: r.steps,
      sourceName: r.publisherMethod ? r.by : r.by + " (family adaptation)", sourceUrl: r.url, imageUrl,
      ...(r.cuisine ? { cuisine: r.cuisine } : {}),
    });
    go(`#/dish/${dish.id}`);
  });
  return h("article.card.trend",
    dishArt({ sourceUrl: r.url, emoji: r.emoji, name: r.name, imageUrl }, { className: "art-trend" }),
    h("div.row", h("div.grow",
      h("span.trend-tag", tag), h("h2", r.name), h("span.muted.small", `${r.minutes} min · Serves ${r.servings}`))),
    r.trend && r.evidence ? h("p", r.trend, " ", h("a", { href: r.evidence, target: "_blank", rel: "noopener noreferrer" }, "Trend source")) : null,
    h("p.trend-review", "💬 ", r.review),
    warning.length ? h("strong", "⚠️ Check allergies: " + warning.map((a) => a.who + " (" + a.food + ")").join(", ")) : null,
    h("details", h("summary", r.publisherMethod ? "See ingredients" : "See family recipe"),
      h("ul", r.ingredients.map((s) => h("li", s))), r.publisherMethod ? h("p.muted.small", "Ingredients save offline. Open the publisher’s recipe online for cooking steps.") : h("ol", r.steps.map((s) => h("li", s)))),
    h("div.row.wrap", h("a.grow", { href: r.url, target: "_blank", rel: "noopener noreferrer" }, r.publisherMethod ? "Recipe at " + r.by + " ↗" : r.by),
      h("button.btn.primary", { onclick: save }, find() ? "Open in Menu" : "Save to Menu")));
}

export function viewTrending({ setCleanup }) {
  const status = h("p.muted.small", { role: "status" }, "Checking for new picks…");
  const list = h("div.stack");
  let feed;
  const show = (data) => {
    if (!validFeed(data) || (feed && data.updated < feed.updated)) return false;
    if (JSON.stringify(data) !== JSON.stringify(feed)) list.replaceChildren(...data.items.map(pickCard));
    feed = data;
    return true;
  };
  try { show(JSON.parse(window.localStorage.getItem(CACHE))); } catch { /* private browsing */ }
  let closed = false;
  let controller;
  let lastCheck = 0;
  async function check() {
    if (refresh.disabled || closed) return;
    lastCheck = Date.now();
    refresh.disabled = true;
    controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    status.textContent = "Checking for new picks…";
    try {
      const res = await fetch(FEED, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: controller.signal });
      if (!res.ok || Number(res.headers.get("Content-Length")) > 200000) throw new Error();
      const raw = await res.text();
      if (closed || raw.length > 200000 || !show(JSON.parse(raw))) throw new Error();
      try { window.localStorage.setItem(CACHE, raw); } catch { /* the bundled feed still works offline */ }
      status.textContent = "Picks updated " + feed.updated;
    } catch {
      if (closed) return;
      if (!feed) {
        try { show(await (await fetch("./trending.json")).json()); } catch { /* retry below */ }
      }
      status.textContent = feed ? "Saved picks from " + feed.updated + " · Couldn’t reach the latest list." : "Couldn’t load recipes. Tap Refresh to retry.";
    } finally {
      clearTimeout(timer);
      refresh.disabled = false;
    }
  }
  const refresh = h("button.btn.soft.small", { onclick: check }, "Refresh");
  if (!feed) fetch("./trending.json").then((r) => r.json()).then((f) => { if (!closed && !feed) show(f); }).catch(() => {});
  check();
  const onShow = () => { if (!document.hidden && Date.now() - lastCheck > 3600000) check(); };
  document.addEventListener("visibilitychange", onShow);
  const timer = setInterval(onShow, 3600000);
  setCleanup(() => { closed = true; controller?.abort(); clearInterval(timer); document.removeEventListener("visibilitychange", onShow); });
  return h("div.screen.trending", backHeader("🔥 Trending", { back: "#/menu", right: refresh }),
    status, h("p", "Weekly picks from social media. Reviews refer to the original recipes."), list);
}
