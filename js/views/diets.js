// 🥗 Mom & Dad's diets: the Settings card with a switch for each diet, and the
// #/diets screen with what each one is and the research behind it.
import { h, clearChildren, toast } from "../ui.js";
import { MEALS } from "../seed.js";
import { state, saveSettings, go, members } from "../store.js";
import { backHeader, chip } from "../components.js";
import { DIETS, NOT_INCLUDED, DIET_SOURCES, DIET_MEALS, dietSettings, dietPeople } from "../diets.js";

const cite = (keys) => h("p.small.balance-cite", "Source: ", ...keys.flatMap((k, i) => [
  i ? "; " : "",
  h("a", { href: DIET_SOURCES[k].url, target: "_blank", rel: "noopener" }, DIET_SOURCES[k].label),
]));

async function saveDiet(patch) {
  await saveSettings({ diet: { ...dietSettings(state.settings), ...patch } });
}

/** One diet's on/off switch. */
function dietSwitch(diet, onchange) {
  const on = dietSettings(state.settings).on.includes(diet.key);
  return h("button.diet-row", {
    type: "button", role: "switch", "aria-checked": String(on),
    onclick: async () => {
      const keys = dietSettings(state.settings).on;
      await saveDiet({ on: on ? keys.filter((k) => k !== diet.key) : [...keys, diet.key] });
      if (!on) toast(`${diet.name} is on. Fill our week will plan ${dietPeople(state.settings, members()).label}'s plates.`, { emoji: diet.emoji });
      onchange();
    },
  },
    h("span.diet-emoji", { "aria-hidden": "true" }, diet.emoji),
    h("span.diet-text", h("strong", diet.name), h("span.muted.small.block", diet.short)),
    h("span.diet-state", on ? "On" : "Off"),
  );
}

/** Who's on the diet, and at which meals. */
function dietOptions(redraw) {
  const d = dietSettings(state.settings);
  const grownUps = members().filter((m) => !m.kid && m.id !== "family");
  const who = dietPeople(state.settings, members());
  const meals = DIET_MEALS.map((k) => MEALS.find((m) => m.key === k)).filter((m) => state.settings.meals.includes(m.key));
  return h("div.stack",
    h("span.field-label", "Who's on the diet"),
    grownUps.length
      ? h("div.row.wrap", grownUps.map((m) => chip(m.name, {
        emoji: m.avatar,
        on: d.who.includes(m.id) || (!d.who.length),
        onclick: async () => {
          const now = d.who.length ? d.who : grownUps.map((g) => g.id);
          const next = now.includes(m.id) ? now.filter((id) => id !== m.id) : [...now, m.id];
          if (!next.length) return toast("Pick at least one grown-up.", { emoji: "☝️" });
          await saveDiet({ who: next.length === grownUps.length ? [] : next });
          redraw();
        },
      })))
      : h("p.muted.small", `${who.label} (${who.count} people). Add the grown-ups under “Our family” to choose who.`),
    h("span.field-label", "Separate plates at"),
    h("div.row.wrap", meals.map((m) => chip(m.label, {
      emoji: m.emoji,
      on: d.meals.includes(m.key),
      onclick: async () => {
        const next = d.meals.includes(m.key) ? d.meals.filter((k) => k !== m.key) : DIET_MEALS.filter((k) => k === m.key || d.meals.includes(k));
        if (!next.length) return toast("Keep at least one meal.", { emoji: "☝️" });
        await saveDiet({ meals: next });
        redraw();
      },
    }))),
  );
}

/** The Settings card. */
export function dietCard() {
  const card = h("section.card.diet-card");
  const draw = () => {
    clearChildren(card);
    const d = dietSettings(state.settings);
    const who = dietPeople(state.settings, members());
    card.append(...[
      h("h2", "🥗 Mom & Dad's diets"),
      h("p.muted", `Turn on a diet and Fill our week plans a separate plate for ${who.label} that fits it, sized for ${who.count === 1 ? "one" : who.count}. The kids keep the family meal. Turn on more than one and the plates fit all of them.`),
      h("div.diet-list", DIETS.map((diet) => dietSwitch(diet, draw))),
      d.on.length ? dietOptions(draw) : null,
      h("button.btn.ghost.wide", { onclick: () => go("#/diets") }, "Why these diets (the research)"),
    ].filter(Boolean));
  };
  draw();
  return card;
}

/** #/diets: each diet, what the plan does, and the evidence. */
export function viewDiets() {
  const d = dietSettings(state.settings);
  const list = h("div.stack");
  const draw = () => {
    clearChildren(list);
    list.append(...DIETS.map((diet) => h("section.card.balance-line",
      h("div.row.balance-head",
        h("span.balance-emoji", { "aria-hidden": "true" }, diet.emoji),
        h("div.grow", h("strong", diet.name), h("p.muted.small", diet.short)),
      ),
      h("p", diet.what),
      h("p", h("strong", "The evidence: "), diet.why),
      h("p.muted.small", h("strong", "How the plan follows it: "), diet.plan),
      cite(diet.sources),
      dietSwitch(diet, draw),
    )));
  };
  draw();
  return h("div.screen.balance.diets",
    backHeader("🥗 Diets", { back: "#/settings" }),
    h("p.muted", d.on.length ? "Plates follow every diet that's on." : "Each one is a switch. Turn one on to plan the grown-ups' plates."),
    list,
    h("section.card",
      h("h2", "Not in the app"),
      ...NOT_INCLUDED.map((x) => h("div.stack.small-gap",
        h("p", h("strong", `${x.emoji} ${x.name}. `), x.why),
        cite(x.sources),
      )),
    ),
    h("section.card",
      h("h2", "How this works"),
      h("p", "The plates are picked from your menu by reading each recipe's ingredient list, on this phone. The app can't count calories, carbs or grams, so portions are up to you."),
      h("p", "Plates are only for the grown-ups you choose. Kids aren't put on a diet: they keep the family meal."),
      h("p.muted", "General information from the sources shown, not medical advice. Talk to your doctor before starting a diet, especially if you take medicine for diabetes or blood pressure, are pregnant or breastfeeding, or have kidney disease."),
    ),
    h("button.btn.primary.wide", { onclick: () => go("#/settings") }, "Done"),
  );
}
