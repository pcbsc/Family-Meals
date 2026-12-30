// 🌱 Balance Check: the two-week report, its Today banner and its Settings switch.
import { h, prettyDate } from "../ui.js";
import { state, saveSettings, go, refresh } from "../store.js";
import { backHeader } from "../components.js";
import { fromKey } from "../planner.js";
import { balanceReport, balanceDue, SOURCES, FISH_GOAL, BALANCE_DAYS } from "../balance.js";

const DAY = 24 * 3600 * 1000;

const cite = (...keys) => h("p.small.balance-cite", "Source: ", ...keys.flatMap((k, i) => [
  i ? "; " : "",
  h("a", { href: SOURCES[k].url, target: "_blank", rel: "noopener" }, SOURCES[k].label),
]));

function line({ emoji, title, value, goal, met, before, why, counted, sources }) {
  return h("section.card.balance-line",
    h("div.row.balance-head",
      h("span.balance-emoji", emoji),
      h("div.grow", h("strong", title), goal ? h("p.muted.small", goal) : null),
      h("span.balance-value", met ? `✅ ${value}` : value),
    ),
    before != null ? h("p.muted.small", `The 2 weeks before: ${before}`) : null,
    h("p", why),
    counted ? h("p.muted.small", counted) : null,
    cite(...sources),
  );
}

/** The report screen (#/balance). Opening it counts as seeing this one. */
export function viewBalance() {
  if (state.settings.balanceCheck) saveSettings({ balanceSeenAt: Date.now() });
  const r = balanceReport({ plan: state.plan.values(), dishes: state.dishes });
  const n = r.now;
  const b = r.before;
  const of = (count, total) => `${count} of ${total}`;
  const meals = (k) => `${k} meal${k === 1 ? "" : "s"}`;
  const days = (k, total) => `${of(k, total)} day${total === 1 ? "" : "s"}`;
  const span = `${prettyDate(fromKey(r.from))} – ${prettyDate(fromKey(r.to))}`;
  const lines = n.meals ? [
    line({
      emoji: "🐟", title: "Fish and seafood", value: meals(n.fish), goal: `Goal: ${FISH_GOAL} in 2 weeks (2 a week)`,
      met: n.fish >= FISH_GOAL, before: b && meals(b.fish),
      why: "The FDA and EPA advise 2 servings of fish a week for children, from low-mercury “Best Choices” fish, in kid-size portions (about 2 oz at ages 4–7).",
      counted: "Fish cakes, imitation crab and anchovies used only for broth aren't counted.",
      sources: ["fda"],
    }),
    line({
      emoji: "🥦", title: "Vegetables at dinner", value: of(n.vegetable, n.dinners), before: b && of(b.vegetable, b.dinners),
      why: "Korea's 2021 dietary guidelines start with: eat fresh vegetables and fruits every day, along with grains, meat, fish, eggs, beans and dairy, in balance.",
      counted: "Counts dinners with a vegetable in the main dish or a side. Onion, garlic and herbs alone don't count.",
      sources: ["kdg"],
    }),
    line({
      emoji: "🧂", title: "Salty dishes", value: of(n.salty, n.meals), before: b && of(b.salty, b.meals),
      why: "In Korea, noodles and dumplings, kimchi and soups are the top three sources of sodium. Limits to stay under: 1,500 mg a day for ages 4–8, 1,800 mg for ages 9–13, and 2,300 mg for teens and adults.",
      counted: "Counts soups, stews and noodle soups, kimchi dishes, and dishes with two or more salty sauces or foods (soy sauce, gochujang, doenjang, fish sauce, ham…). It can't measure milligrams.",
      sources: ["knhanes", "nasem"],
    }),
    line({
      emoji: "🌾", title: "Whole grains", value: meals(n.wholeGrain), before: b && meals(b.wholeGrain),
      why: "In a review of cohort studies, eating more white rice was linked to a higher risk of type 2 diabetes, most of all in Asian populations (a link, not proof). In a large Korean study, a traditional diet with multigrain rice, fruit and nuts was linked to lower odds of metabolic syndrome; the link wasn't significant in men. Multigrain rice (japgokbap) is an easy swap.",
      counted: `Counts brown or multigrain rice, barley, oats, whole wheat and other whole grains. Meals with white rice in the recipe: ${n.whiteRice}. Most recipes don't list the rice served with them, so while this is on, Fill our week adds Multigrain Rice to Korean dinners that don't come with rice or noodles.`,
      sources: ["rice", "koges"],
    }),
    line({
      emoji: "🍤", title: "Fried dinners", value: of(n.fried, n.dinners), before: b && of(b.fried, b.dinners),
      why: "Korea's 2021 guidelines say to eat less salty, less sweet and less greasy (덜 짜게, 덜 달게, 덜 기름지게). In the Korean study, eating little fried food was part of the healthier pattern.",
      counted: "Baked, air-fried and stir-fried dishes don't count as fried.",
      sources: ["kdg", "koges"],
    }),
    line({
      emoji: "🥛", title: "Calcium foods", value: days(n.calciumDays, n.days), before: b && days(b.calciumDays, b.days),
      why: "In a national survey, 75% of Korean children and teens (ages 1–18) got less calcium than they need. Calcium foods include milk, yogurt, cheese, canned sardines or salmon with the bones, kale, broccoli and bok choy.",
      counted: "Counts days with one of those foods in a planned meal. A spoonful of milk or cheese isn't counted.",
      sources: ["calcium", "ods"],
    }),
    line({
      emoji: "🍬", title: "Added sugar", value: of(n.sugar, n.meals), before: b && of(b.sugar, b.meals),
      why: "The American Heart Association advises that children have no more than 25 g of added sugar a day (about 6 teaspoons), and none before age 2. The Healthy switch on a recipe uses half the sugar (a quarter less in baking).",
      counted: "Counts meals with sugar, honey, syrup or jam in a recipe, but not a teaspoon or a pinch.",
      sources: ["aha"],
    }),
  ] : [h("section.card", h("p", "No meals were planned in the last 2 weeks, so there's nothing to count yet. Plan a week, and the next check will have something to show."))];

  return h("div.screen.balance",
    backHeader("🌱 Balance Check", { back: "#/settings" }),
    h("p.muted", n.meals ? `${span}: ${n.meals} planned ${n.meals === 1 ? "meal" : "meals"} on ${n.days} ${n.days === 1 ? "day" : "days"}.` : span),
    ...lines,
    h("section.card",
      h("h2", "🧬 About Korean ancestry"),
      h("p", "Diabetes risk starts at a lower weight. A WHO expert panel found a high risk of type 2 diabetes and heart disease in Asian populations at BMIs below 25, and a study of Asian Americans suggests screening from a BMI of 23 (few Koreans were in that study). That's why whole grains are on this list."),
      cite("who", "bmi23"),
      h("p", "Genes don't pick a diet. In the DIETFITS trial of 609 adults, a gene test didn't predict who lost more weight on a low-fat or a low-carb diet. So this check uses facts that apply to the whole family, not DNA."),
      cite("dietfits"),
    ),
    h("section.card",
      h("h2", "How this works"),
      h("p", `Every ${BALANCE_DAYS} days it reads the meals planned in the last ${BALANCE_DAYS} days and their recipes' ingredient lists, on this phone. It counts dishes. It doesn't measure milligrams or grams, and it can't see what was eaten, skipped or added at the table.`),
      h("p.muted", "General information from the sources shown, not medical advice. Ask your children's doctor about their needs."),
    ),
    h("button.btn.primary.wide", { onclick: () => go("#/today") }, "Done"),
  );
}

/** On Today when a new two-week report is ready. */
export function balanceBanner() {
  if (!balanceDue(state.settings)) return null;
  return h("section.card.banner",
    h("span.banner-emoji", "🌱"),
    h("div.grow", h("strong", "Your Balance Check is ready"), h("p.muted", "Fish, vegetables, salt, grains, calcium and sugar in the last 2 weeks of meals.")),
    h("div.row",
      // Asks again in 3 days.
      h("button.btn.ghost", { onclick: async () => { await saveSettings({ balanceSeenAt: Date.now() - (BALANCE_DAYS - 3) * DAY }); refresh(); } }, "Later"),
      h("button.btn.soft", { onclick: () => go("#/balance") }, "See it"),
    ),
  );
}

/** The switch in Settings. */
export function balanceCard() {
  const label = () => (state.settings.balanceCheck ? "Balance Check on" : "Balance Check off");
  return h("section.card",
    h("h2", "🌱 Balance Check"),
    h("p.muted", "Every 2 weeks, a short report on fish, vegetables, salt, whole grains, fried food, calcium and sugar in the meals you planned, with the research behind each. While it's on, “Use our favorites” fills the week the same way."),
    h("button.btn.soft.wide", {
      role: "switch", "aria-checked": String(!!state.settings.balanceCheck),
      onclick: async (e) => {
        const button = e.currentTarget;
        const on = !state.settings.balanceCheck;
        await saveSettings(on ? { balanceCheck: true, balanceOnAt: Date.now() } : { balanceCheck: false });
        button.setAttribute("aria-checked", String(on));
        button.textContent = label();
      },
    }, label()),
    h("button.btn.ghost.wide", { onclick: () => go("#/balance") }, "See the last 2 weeks"),
  );
}
