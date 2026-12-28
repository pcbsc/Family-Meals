// Our cookbook: every dish on the family's menu as one long, printable book,
// grouped by meal, with a contents list. Print it, or save it as a PDF.
import { h, clearChildren } from "../ui.js";
import { MEALS } from "../seed.js";
import { isFavorite } from "../planner.js";
import { cleanLink, parseIngredient, toMetric, metricText } from "../recipe.js";
import { state, dishList, ourLines, go } from "../store.js";
import { backHeader, chip } from "../components.js";

const NEW_DAYS = 14;
const OTHER = { key: "other", label: "Anytime", emoji: "🍴" };

/** The meal a dish is filed under: its first meal, in breakfast → snack order. */
export function bookMeal(dish) {
  return MEALS.find((m) => (dish.meals || []).includes(m.key))?.key || OTHER.key;
}

/** The dishes for the book, by section in meal order, each section A to Z. */
export function bookSections(dishes, { only = "" } = {}) {
  const shown = dishes.filter((d) => (only === "favorites" ? isFavorite(d) : !only || bookMeal(d) === only));
  return [...MEALS, OTHER]
    .map((meal) => ({
      meal,
      dishes: shown.filter((d) => bookMeal(d) === meal.key).sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .filter((s) => s.dishes.length);
}

/** Added in the last two weeks, but not part of the menu the family started with. */
export function isNewDish(dish, { now = Date.now(), since = state.settings.onboardedAt || 0 } = {}) {
  const day = 86400000;
  return !!dish.createdAt && now - dish.createdAt < NEW_DAYS * day && dish.createdAt > since + day;
}

function minutes(d) {
  const t = (d.prepMinutes || 0) + (d.cookMinutes || 0);
  return t ? `⏱️ ${t} min` : "";
}

function recipePage(dish, metric) {
  const lines = ourLines(dish).lines.filter((l) => !l.off);
  const text = (s) => (metric ? metricText(s) : s);
  return h("article.book-recipe", { id: `book-${dish.id}` },
    h("h3",
      h("span.book-emoji", { "aria-hidden": "true" }, dish.emoji || "🍽️"), " ", dish.name,
      dish.nameKo ? h("span.book-ko", ` ${dish.nameKo}`) : null,
      isNewDish(dish) ? h("span.book-new", "NEW") : null,
      isFavorite(dish) ? h("span.book-fav", { title: "Family favorite" }, "⭐") : null,
    ),
    dish.description ? h("p.book-desc", dish.description) : null,
    h("p.book-meta", [
      minutes(dish),
      dish.servings ? `🍽️ Serves ${dish.servings}` : "",
      dish.spicy === 2 ? "🌶️🌶️ Spicy" : dish.spicy === 1 ? "🌶️ A little spicy" : "",
      dish.sourceName ? `From ${dish.sourceName}` : "",
    ].filter(Boolean).join("  ·  ")),
    h("div.book-cols",
      h("div.book-ing",
        h("h4", "You need"),
        h("ul", lines.map((l) => {
          const p = parseIngredient(l.line);
          return p.header ? h("li.book-sub", p.item) : h("li", metric ? toMetric(l.line) : l.line);
        })),
      ),
      h("div.book-steps",
        h("h4", "Steps"),
        !dish.steps?.length && cleanLink(dish.sourceUrl) ? h("p", "Full recipe online at ", dish.sourceUrl) : h("ol", (dish.steps || []).map((s) => h("li", text(s)))),
      ),
    ),
    dish.notes ? h("p.book-notes", "💡 ", text(dish.notes)) : null,
  );
}

export function viewCookbook({ params }) {
  let only = params.get("m") || "";
  const book = h("div.book");
  const chips = h("div.chips.scroll.no-print");
  const draw = () => {
    clearChildren(chips);
    chips.append(
      chip("Everything", { on: !only, onclick: () => { only = ""; draw(); } }),
      chip("Favorites", { emoji: "⭐", on: only === "favorites", onclick: () => { only = "favorites"; draw(); } }),
      ...MEALS.map((m) => chip(m.label, { emoji: m.emoji, on: only === m.key, onclick: () => { only = m.key; draw(); } })),
    );
    clearChildren(book);
    const sections = bookSections(dishList(), { only });
    const count = sections.reduce((n, s) => n + s.dishes.length, 0);
    const names = (state.settings.members || []).map((m) => m.name).filter(Boolean);
    book.append(
      h("div.book-cover",
        h("div.huge-emoji", "📖"),
        h("h1", "Our Family Cookbook"),
        h("p.muted", `${count} recipe${count === 1 ? "" : "s"}${names.length ? ` · cooked by ${names.join(", ")}` : ""}`),
        h("p.muted.small", new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })),
      ),
    );
    if (!count) {
      book.append(h("div.empty-state", h("p", only === "favorites" ? "No favorites yet. Rate dishes with faces and the best ones show up here." : "No dishes here yet."),
        h("button.btn.primary", { onclick: () => go("#/menu") }, "🍽️ Go to the menu")));
      return;
    }
    book.append(h("nav.book-toc", { "aria-label": "Contents" },
      h("h2", "Contents"),
      ...sections.map((s) => h("div.book-toc-section",
        h("h3", `${s.meal.emoji} ${s.meal.label}`, h("span.muted.small", ` · ${s.dishes.length}`)),
        h("ul", s.dishes.map((d) => h("li",
          h("button.link", { type: "button", onclick: () => document.getElementById(`book-${d.id}`)?.scrollIntoView({ behavior: "smooth" }) },
            `${d.emoji || "🍽️"} ${d.name}`),
          isNewDish(d) ? h("span.book-new", "NEW") : null,
        ))),
      )),
    ));
    const metric = !!state.settings.metric;
    for (const s of sections) {
      book.append(h("section.book-section",
        h("h2.book-section-title", `${s.meal.emoji} ${s.meal.label}`),
        ...s.dishes.map((d) => recipePage(d, metric)),
      ));
    }
  };
  draw();
  return h("div.screen.cookbook",
    backHeader("📖 Our cookbook", { back: "#/menu" }),
    h("p.muted.no-print", "Every dish on our menu, cooked our way. Print it, or save it as a PDF to keep or send."),
    h("button.btn.primary.wide.no-print", { onclick: () => window.print() }, "🖨️ Print or save as PDF"),
    chips,
    book,
  );
}
