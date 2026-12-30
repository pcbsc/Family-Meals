// One timestamp per heart, meal slot and grocery entry. An absent value with
// a timestamp is a deletion, so an older offline copy can't bring it back.
import { isFavorite, slotId } from "./planner.js";
import { normalizeItemName } from "./recipe.js";

const key = (...parts) => JSON.stringify(parts);
const pick = (obj, fields) => Object.fromEntries(fields.split(" ")
  .filter((f) => obj[f] !== undefined).map((f) => [f, obj[f]]));
const fields = "id seedKey name nameKo emoji description meals categories cuisine servings prepMinutes cookMinutes spicy ingredients steps sourceName sourceUrl videoUrl";
const itemFields = "dishId servings leftover extraFor fromFreezer feeds from";
const wishFields = "dishId text memberId createdAt";
const date = /^\d{4}-\d{2}-\d{2}$/;
const safe = (s) => typeof s === "string" && s.length > 0 && s.length <= 512 && !Object.hasOwn(Object.prototype, s);

export function sharedValues(s) {
  const values = new Map();
  for (const d of s.dishes.values()) if (isFavorite(d)) values.set(key("fav", d.id), true);
  for (const p of s.plan.values()) {
    if (p.items?.length || p.dietItems?.length || p.choices?.length) values.set(key("plan", p.id), {
      date: p.date, meal: p.meal, items: p.items.map(i => pick(i, itemFields)), choices: p.choices || [],
      ...(p.dietItems?.length ? { dietItems: p.dietItems.map(i => pick(i, itemFields)) } : {}),
    });
  }
  for (const w of s.shopping.values()) {
    for (const x of w.extras || []) values.set(key("extra", w.id, x.id), { text: x.text, checked: !!x.checked });
    for (const r of w.recipes || []) values.set(key("recipe", w.id, r.dishId), r.servings || 4);
    for (const [k, tick] of Object.entries(w.checked || {})) if (tick) values.set(key("tick", w.id, k), true);
  }
  // The kids' wishes, so both grown-ups see them.
  for (const w of s.wishes || []) values.set(key("wish", w.id), pick(w, wishFields));
  // "Done shopping" moves checked foods here, hiding them on both lists.
  for (const name of s.settings.have || []) {
    const id = normalizeItemName(name);
    if (safe(id)) values.set(key("have", id), { name, at: s.settings.haveAt?.[id] || 0 });
  }
  return values;
}

export function capture(s, cfg, initial = false) {
  const values = sharedValues(s);
  let changed = false;
  for (const k of new Set([...Object.keys(cfg.rows), ...values.keys()])) {
    const v = values.get(k) ?? null;
    const old = cfg.rows[k];
    if (old && JSON.stringify(old[2]) === JSON.stringify(v)) continue;
    // First pairing combines both phones. Inviter wins a tie on a specific slot.
    cfg.rows[k] = [initial ? 1 : Math.max(Date.now(), (old?.[0] || 0) + 1), cfg.role, v];
    changed = true;
  }
  return changed;
}

export function cardsFor(s, rows) {
  const ids = new Set();
  for (const [k, [,, v]] of Object.entries(rows)) {
    if (v == null) continue;
    const [kind, id, sub] = JSON.parse(k);
    if (kind === "fav") ids.add(id);
    if (kind === "recipe") ids.add(sub);
    if (kind === "wish" && v.dishId) ids.add(v.dishId);
    if (kind === "plan") {
      for (const i of [...v.items, ...(v.dietItems || [])]) ids.add(i.dishId);
      for (const i of v.choices) ids.add(i);
    }
  }
  return [...ids].map(id => s.dishes.get(id)).filter(Boolean).map(d => pick(d, fields));
}

// A dish cooked once for several meals names them ("2026-01-05|dinner"); its leftovers name where they're from.
const spot = (x) => typeof x === "string" && /^\d{4}-\d{2}-\d{2}\|(breakfast|lunch|dinner|snack)$/.test(x);
const okLinks = (i) => (i.feeds == null || (Array.isArray(i.feeds) && i.feeds.length <= 7 && i.feeds.every(spot))) && (i.from == null || spot(i.from));

function valid(kind, id, sub, v) {
  if (!safe(id)) return false;
  if (kind === "fav") return v === null || v === true;
  if (kind === "have") return v === null || (typeof v?.name === "string" && normalizeItemName(v.name) === id && Number.isFinite(v.at));
  if (kind === "plan") return /^\d{4}-\d{2}-\d{2}\|(breakfast|lunch|dinner|snack)$/.test(id) &&
    (v === null || (typeof v?.date === "string" && slotId(v.date, v.meal) === id && Array.isArray(v.items) &&
      v.items.every(i => safe(i?.dishId) && okLinks(i)) && Array.isArray(v.choices) && v.choices.every(safe) &&
      (v.dietItems == null || (Array.isArray(v.dietItems) && v.dietItems.every(i => safe(i?.dishId))))));
  if (kind === "wish") return v === null || (Number.isFinite(v?.createdAt) &&
    (v.dishId == null || safe(v.dishId)) && (v.text == null || (typeof v.text === "string" && v.text.length <= 300)) &&
    (v.memberId == null || safe(v.memberId)) && !!(v.dishId || v.text));
  if (!date.test(id) || !safe(sub)) return false;
  if (kind === "tick") return v === null || v === true;
  if (kind === "extra") return v === null || (typeof v?.text === "string" && typeof v.checked === "boolean");
  return kind === "recipe" && (v === null || Number.isFinite(v));
}

// Prepare a single atomic write. Local ratings, profiles, photos, and keys
// never travel with the shared recipe cards. Existing recipes stay local.
export function merge(s, cfg, incoming, cards) {
  const rows = { ...cfg.rows };
  const writes = { dishes: new Map(), plan: new Map(), shopping: new Map(), wishes: new Map(), settings: new Map() };
  const lookup = new Map(cards.map(d => [d.id, d]));
  const ensure = id => {
    if (writes.dishes.has(id)) return writes.dishes.get(id);
    if (s.dishes.has(id)) return s.dishes.get(id);
    const card = lookup.get(id);
    if (!card || !safe(id) || typeof card.name !== "string") return null;
    const d = pick(card, fields);
    for (const k of ["ingredients", "steps", "categories", "meals"]) {
      if (!Array.isArray(d[k]) || !d[k].every(i => typeof i === "string")) d[k] = [];
    }
    for (const k of ["sourceUrl", "videoUrl"]) if (!/^https?:\/\//i.test(d[k])) d[k] = "";
    const dish = { ...d, ratings: {}, timesCooked: 0, photoIds: [], favorite: false, createdAt: Date.now() };
    writes.dishes.set(id, dish);
    return dish;
  };
  let changed = false;
  for (const [k, row] of Object.entries(incoming)) {
    if (!Array.isArray(row) || row.length !== 3) continue;
    const [at, role, v] = row;
    const [kind, id, sub] = JSON.parse(k);
    if (!Number.isSafeInteger(at) || ![0, 1].includes(role) || !valid(kind, id, sub, v)) continue;
    const old = rows[k];
    if (old && (old[0] > at || (old[0] === at && old[1] >= role))) continue;
    rows[k] = row;
    changed = true;
    if (kind === "fav") {
      const d = v ? ensure(id) : (writes.dishes.get(id) || s.dishes.get(id));
      if (d) writes.dishes.set(id, { ...d, favorite: !!v, hideFavorite: !v });
    } else if (kind === "plan") {
      for (const i of [...(v?.items || []), ...(v?.dietItems || [])]) ensure(i.dishId);
      for (const i of v?.choices || []) ensure(i);
      writes.plan.set(id, v ? { ...v, id, updatedAt: at } : null);
    } else if (kind === "wish") {
      if (v?.dishId) ensure(v.dishId);
      writes.wishes.set(id, v ? { ...v, id } : null);
    } else if (kind === "have") {
      const settings = writes.settings.get("main")?.value || s.settings;
      const have = (settings.have || []).filter(n => normalizeItemName(n) !== id);
      const haveAt = { ...settings.haveAt };
      if (v) { have.push(v.name); haveAt[id] = v.at; }
      else delete haveAt[id];
      writes.settings.set("main", { key: "main", value: { ...settings, have, haveAt } });
    } else {
      const w = writes.shopping.get(id) || structuredClone(s.shopping.get(id) || { id, checked: {}, extras: [] });
      if (kind === "tick") {
        if (v) w.checked[sub] = true;
        else delete w.checked[sub];
      } else if (kind === "extra") {
        w.extras = w.extras.filter(x => x.id !== sub);
        if (v) w.extras.push({ id: sub, text: v.text, checked: v.checked });
      } else {
        w.recipes = (w.recipes || []).filter(x => x.dishId !== sub);
        if (v) { ensure(sub); w.recipes.push({ dishId: sub, servings: v }); }
      }
      writes.shopping.set(id, w);
    }
  }
  return { rows, writes, changed };
}
