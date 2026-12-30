// Menu: every dish the family has, as big picture tiles. Discover: recipes
// from Seonkyoung Longest and other well-known cooks, added with one tap.
import { h, clearChildren, toast, openSheet } from "../ui.js";
import { MEALS, CATEGORIES, CUISINES, DISCOVER, STARTER_DISHES, LATEST_STARTER_BATCH, cuisineOf } from "../seed.js";
import { isFavorite } from "../planner.js";
import { state, dishList, rating, go } from "../store.js";
import { dishTile, backHeader, needKeySheet } from "../components.js";
import { weeklyPicks, photoUpdate, onUpdates, checkUpdates, updateStatus } from "../updates.js";
import { pickCard } from "./trending.js";
import { runImport } from "./add.js";

import { recipeMinutes } from "../recipe.js";

const latest = new Set(STARTER_DISHES.filter((d) => d.batch === LATEST_STARTER_BATCH).map((d) => d.seedKey));
let lastNew = false;
let lastQuick = false;
let lastFilter = "all";
let lastKind = "all";
let lastQuery = "";

const FILTERS = [
  { key: "all", emoji: "⭐", label: "All" },
  { key: "fav", emoji: "❤️", label: "Favorites" },
  ...MEALS.map((m) => ({ key: m.key, emoji: m.emoji, label: m.key === "snack" ? "Snacks" : m.label })),
  { key: "spicy", emoji: "🌶️", label: "Spicy" },
  { key: "healthy", emoji: "🥗", label: "Healthy" },
];

// Words a dish can be found by: its names, ingredients and kinds ("Italian", "Soups"…).
function searchText(d) {
  const kinds = (d.categories || []).map((c) => CATEGORIES.find((x) => x.key === c)?.label || c);
  const cuisine = CUISINES.find((c) => c.key === cuisineOf(d))?.label;
  return [d.name, d.nameKo, d.description, d.sourceName, d.sourceUrl, cuisine, ...kinds, ...(d.ingredients || [])].join(" ").toLowerCase();
}

/**
 * A row of flag buttons to swipe through: one per kind of food, and "All kinds"
 * unless all is false. It updates itself in place, so it keeps its scroll spot.
 */
function kindRow(kinds, current, onpick, { all = true } = {}) {
  const row = h("div.kinds", { role: "group", "aria-label": "Kind of food" });
  const pick = (key) => {
    for (const b of row.children) {
      const on = b.dataset.kind === key;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    }
    onpick(key);
  };
  for (const k of [...(all ? [{ key: "all", emoji: "🌍", label: "All kinds" }] : []), ...kinds]) {
    row.append(h(`button.kind${current === k.key ? ".on" : ""}`, {
      dataset: { kind: k.key },
      "aria-pressed": current === k.key ? "true" : "false",
      onclick: () => pick(k.key),
    }, h("span.kind-emoji", k.emoji), k.label));
  }
  // Show the chosen kind even when it's far along the row.
  requestAnimationFrame(() => {
    const on = row.querySelector(".kind.on");
    if (on) row.scrollLeft = on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
  });
  return row;
}

// Independent of Menu search, so one tap always shows every favorite.
export function viewFavorites() {
  const all = dishList().filter(isFavorite).sort((a, b) => a.name.localeCompare(b.name));
  const grid = h("div.tile-grid");
  const draw = (query) => {
    clearChildren(grid);
    const terms = query.trim().toLowerCase().split(/\s+/);
    const list = all.filter((dish) => terms.every((term) => searchText(dish).includes(term)));
    if (!list.length) grid.append(h("p.muted", "No matches. Try another name or ingredient."));
    for (const dish of list) grid.append(menuTile(dish));
  };
  draw("");
  return h("div.screen.menu.favorites",
    h("header.top", h("h1", "❤️ Favorites"), h("strong.muted", String(all.length))),
    all.length ? [
      h("p.muted", "Recipes you marked with a heart and dishes your family rated highly."),
      h("input.search", { type: "search", placeholder: "Search favorites", "aria-label": "Search favorites",
        oninput: (e) => draw(e.target.value) }),
      grid,
    ] : h("div.empty-state", h("div.huge-emoji", "❤️"), h("h2", "Save a family favorite"),
      h("p", "Open a recipe and tap Favorite to keep it here."),
      h("button.btn.primary", { onclick: () => go("#/menu") }, "Browse menu")),
  );
}

// Search the entire collection, independent of any filters left on Menu.
export function findRecipe() {
  openSheet((close) => {
    const results = h("div.tile-grid");
    const summary = h("p.muted", { role: "status" });
    const search = h("input.search", {
      type: "search", autofocus: true, "aria-label": "Find a recipe", placeholder: "Dish or ingredient",
      oninput: () => draw(),
    });
    const all = dishList().sort((a, b) => Number(isFavorite(b)) - Number(isFavorite(a)) || a.name.localeCompare(b.name));
    const entries = all.map((dish) => ({ dish, text: searchText(dish) }));
    function draw() {
      const terms = search.value.toLowerCase().split(/\s+/).filter(Boolean);
      const found = entries.filter(({ text }) => terms.every((t) => text.includes(t)));
      summary.textContent = found.length ? `${found.length} ${found.length === 1 ? "recipe" : "recipes"} · Favorites first` : "No matches. Try a different ingredient.";
      clearChildren(results);
      for (const { dish } of found) results.append(menuTile(dish, async () => {
        await close();
        go(`#/dish/${dish.id}`);
      }));
    }
    draw();
    return h("div.stack.find-recipe", search, summary, results);
  }, { title: "Find a recipe" });
}

function menuTile(dish, onclick = () => go(`#/dish/${dish.id}`)) {
  const tile = dishTile(dish, { onclick });
  const minutes = recipeMinutes(dish);
  if (minutes) tile.firstElementChild.append(h("span.time-tag", `${minutes} min`));
  return tile;
}

export function viewMenu({ params, setCleanup }) {
  if (params.get("new") === "1") {
    lastNew = true;
    lastQuick = false;
    lastQuery = "";
    lastKind = lastFilter = "all";
  }
  let filter = FILTERS.some((f) => f.key === params.get("c")) ? params.get("c") : lastFilter;
  let query = lastQuery;
  // Only the kinds of food we actually have dishes for.
  const present = new Set(dishList().map(cuisineOf));
  const kinds = CUISINES.filter((c) => present.has(c.key));
  let kind = kinds.some((k) => k.key === lastKind) ? lastKind : "all";
  const grid = h("div.tile-grid");
  const filters = h("div.filters");
  const kindsBox = kinds.length > 1 ? kindRow(kinds, kind, (k) => { kind = k; draw(); }) : null;

  const search = h("input.search", {
    type: "search", value: query, placeholder: "Dish or ingredient",
    "aria-label": "Search the menu",
    oninput: (e) => { query = e.target.value; draw(); },
  });
  const count = h("strong", { role: "status" });
  const quick = h("button.quick", { onclick: () => { lastQuick = !lastQuick; draw(); } }, "≤ 30 min");
  const picks = h("section.weekly");
  const pickList = h("div.weekly-list");
  const edition = h("p.muted.small", { role: "status" });
  const check = h("button.btn.soft.small", { onclick: checkUpdates }, "Refresh");
  const heading = h("div.row.wrap", h("h2.grow", "Weekly picks"), check);
  const starterLabel = h("h2", "New in your menu");
  const fresh = h("button.fresh", { onclick: () => { lastNew = !lastNew; draw(); } }, "New");
  const reset = h("button.reset-menu", { onclick: () => {
    query = search.value = "";
    filter = "all";
    lastNew = false;
    lastQuick = false;
    if (kindsBox) kindsBox.firstElementChild.click();
    else draw();
    kindsBox?.scrollTo(0, 0);
    filters.scrollLeft = 0;
    search.focus({ preventScroll: true });
  } }, "Reset");
  const matches = (d, pick = false) => {
    if (!pick && lastNew && !latest.has(d.seedKey)) return false;
    if (lastQuick && !(recipeMinutes(d) > 0 && recipeMinutes(d) <= 30)) return false;
    if (kind !== "all" && cuisineOf(d) !== kind) return false;
    if (filter === "fav") return isFavorite(d);
    if (filter === "spicy") return d.spicy > 0;
    if (filter === "healthy") return (d.categories || []).includes("healthy") || (d.categories || []).includes("veggie");
    if (filter !== "all") return (d.meals || []).includes(filter);
    return true;
  };
  let lastPicks;
  let lastPhotos;
  let savedCount = 0;
  function drawPicks() {
    if (!lastNew) {
      picks.replaceChildren();
      return;
    }
    const data = weeklyPicks();
    const { checking, lastChecked } = updateStatus();
    check.disabled = checking;
    edition.textContent = (data ? "Picks from " + data.updated : "Weekly picks unavailable") +
      (checking ? " · Checking…" : lastChecked ? " · Checked " + new Date(lastChecked).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : data ? " · Saved copy" : "");
    const photos = data?.items.map((r) => photoUpdate(r.url)?.src).join("|");
    if (data === lastPicks && photos === lastPhotos && picks.childElementCount) return;
    lastPhotos = photos;
    lastPicks = data;
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const items = (data?.items || []).filter((r) => {
      const d = { ...r, meals: [r.meal], prepMinutes: r.prep, cookMinutes: r.minutes - r.prep };
      const text = searchText(d);
      return matches(d, true) && terms.every((t) => text.includes(t));
    });
    pickList.replaceChildren(...items.map(pickCard));
    picks.replaceChildren(heading, edition,
      items.length ? pickList : h("p.muted", data ? "No weekly picks match these filters." : "Connect to the internet and tap Refresh."),
      ...(savedCount ? [starterLabel] : []));
  }
  setCleanup(onUpdates(drawPicks));
  const draw = () => {
    lastFilter = filter;
    lastKind = kind;
    lastQuery = query;
    clearChildren(filters);
    for (const f of FILTERS) {
      filters.append(h(`button.filter${filter === f.key ? ".on" : ""}`, {
        "aria-pressed": filter === f.key ? "true" : "false",
        onclick: () => { filter = f.key; draw(); },
      }, h("span.filter-emoji", f.emoji), f.label));
    }
    clearChildren(grid);
    quick.setAttribute("aria-pressed", String(lastQuick));
    fresh.setAttribute("aria-pressed", String(lastNew));
    reset.hidden = !lastNew && !query && filter === "all" && kind === "all" && !lastQuick;
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const list = dishList()
      .filter((d) => matches(d))
      .filter((d) => {
        const text = searchText(d);
        return terms.every((term) => text.includes(term));
      })
      .sort((a, b) =>
        Number(isFavorite(b)) - Number(isFavorite(a)) ||
        (rating(b) ?? 2.5) - (rating(a) ?? 2.5) ||
        a.name.localeCompare(b.name));
    savedCount = list.length;
    lastPicks = null;
    drawPicks();
    count.textContent = lastNew ? "New recipes" : `${list.length} ${list.length === 1 ? "dish" : "dishes"}`;
    if (!list.length && !lastNew) {
      grid.append(h("div.empty-state",
        h("div.huge-emoji", "🍽️"),
        h("p", state.dishes.size ? "No dishes here." : "Our menu is empty. Let's add a dish!"),
      ));
    }
    for (const d of list) grid.append(menuTile(d));
  };
  draw();

  return h("div.screen.menu",
    h("header.top",
      h("h1", "📖 Menu"),
      h("button.btn.primary.small", { onclick: () => go("#/add") }, "➕ Add"),
    ),
    search,
    h("div.menu-tools",
      h("button.btn.soft.trend-btn", { onclick: () => go("#/trending") }, "🔥 Trending"),
      h("button.btn.soft.fridge-btn", { onclick: () => go("#/fridge") }, "🧊 Fridge"),
      h("button.btn.soft.keep-btn", { onclick: () => go("#/keep") }, "📚 Storage"),
      h("button.btn.soft.book-btn", { onclick: () => go("#/cookbook") }, "📖 Cookbook"),
    ),
    filters,
    kindsBox,
    h("div.menu-summary", count, fresh, quick, reset),
    picks,
    grid,
  );
}

const TRENDING = { key: "trending", emoji: "🔥", label: "Trending" };
const INTROS = {
  trending: "Viral on TikTok and Instagram, and liked by the people who made them at home.",
  korean: "Healthy family Korean food from famous home cooks.",
  fusion: "Korean-American mash-ups kids love: bulgogi tacos, kimchi quesadillas, gochujang wings.",
  american: "Family dinners, muffins and snacks from trusted recipe sites.",
};
let lastCuisine = "trending";

export function viewDiscover() {
  const key = (url) => String(url || "").toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/[/?#]+$/, "");
  const have = new Set(dishList().flatMap((d) => [key(d.sourceUrl), key(d.videoUrl)]).filter(Boolean));
  const intro = h("p.muted");
  const kinds = [TRENDING, ...CUISINES].filter((c) => DISCOVER.some((r) => r.cuisine === c.key));
  if (!kinds.some((k) => k.key === lastCuisine)) lastCuisine = "trending";
  const list = h("div.stack");

  const item = (r) => h("div.discover-item",
    h("span.discover-emoji", r.emoji),
    h("div.grow",
      h("strong", r.name),
      r.nameKo ? h("span.muted.block", r.nameKo) : null,
    ),
    h("a.btn.ghost.small", { href: r.url, target: "_blank", rel: "noopener" }, "Look ↗"),
    have.has(key(r.url))
      ? h("span.added", "✓ In menu")
      : h("button.btn.primary.small", {
        onclick: () => {
          if (!state.settings.apiKey) return needKeySheet("Adding recipes from the web");
          runImport({ url: r.url }).catch((e) => toast(e.message, { emoji: "😕" }));
        },
      }, "➕ Add"),
    r.note ? h("p.discover-note", "💬 ", r.note) : null,
  );

  const draw = () => {
    const current = kinds.find((c) => c.key === lastCuisine);
    intro.textContent = INTROS[lastCuisine] || `${current.label} family favorites from well-known cooks.`;
    clearChildren(list);
    const groups = new Map();
    for (const r of DISCOVER.filter((d) => d.cuisine === lastCuisine)) {
      if (!groups.has(r.by)) groups.set(r.by, []);
      groups.get(r.by).push(r);
    }
    // Trending recipes each come from a different creator, so they're one list.
    if (lastCuisine === "trending") list.append(h("div.discover-list", [...groups.values()].flat().map(item)));
    else {
      for (const [by, recipes] of groups) {
        list.append(h("section.discover-group", h("h2", by), h("div.discover-list", recipes.map(item))));
      }
    }
  };
  const tabs = kindRow(kinds, lastCuisine, (k) => { lastCuisine = k; draw(); }, { all: false });
  draw();

  return h("div.screen.discover",
    backHeader("✨ Ideas from famous cooks", { back: "#/add" }),
    tabs,
    intro,
    list,
    h("p.muted.small.center", "Tap Add and Claude reads the recipe (and keeps the video if there is one). Recipes belong to their creators; visit their sites and videos."),
  );
}
