// Our home: both grown-ups' phones share everything (the menu and its photos,
// the week's plan, the kids' wishes, shopping ticks and the family's settings)
// through the same free Firebase project as the shared shopping list.
//
// Each dish, photo, plan slot, wish and family setting is its own small
// document in families/<family code>/home. A phone sends what changed on it a
// moment after the change, and picks up the other phone's changes when it
// opens, comes back to the front, and every 20 seconds while it's open. If
// both phones change the same thing, the later change wins.
import { isFavorite } from "./planner.js";
import * as db from "./db.js";
import { state, refresh, DEFAULT_SETTINGS } from "./store.js";
import { shareConfig, flushList, homeCommit, homeChanges } from "./share.js";

export const HOME_STORES = ["dishes", "photos", "plan", "wishes", "shopping"];
// Settings that belong to one phone, not the family: the Claude key, the PIN,
// the sharing setup itself, backup reminders and set-up bookkeeping.
export const DEVICE_KEYS = new Set(["apiKey", "pin", "share", "lastBackupAt", "backupNudgeAt", "onboarded", "onboardedAt", "starterBatch", "starterFixes", "balanceSeenAt"]);
const META_KEY = "home-sync";
const MAX_DOC = 900_000; // Firestore's limit is 1 MiB a document
const MAX_BATCH = 4_000_000;
const POLL_MS = 20_000;

let meta = null; // { key, device, cursor, pending: { docKey: at }, known: { docKey: at } }
let snapshot = new Map(); // family setting -> its JSON when last sent or received
let running = null;
let again = false;
let settingUp = false; // starting or joining: the regular check waits its turn
let pushTimer = null;
let status = { problem: "", lastSync: 0 };
const listeners = new Set();

// ---------- Document keys ----------

export function docKey(store, id) {
  return `${store}~${encodeURIComponent(id)}`;
}

export function parseKey(key) {
  const at = String(key).indexOf("~");
  if (at < 1) return null;
  try {
    return { store: key.slice(0, at), id: decodeURIComponent(key.slice(at + 1)) };
  } catch {
    return null;
  }
}

/** The family's settings (not this phone's own). */
export function familySettings(settings) {
  return Object.fromEntries(Object.entries(settings || {}).filter(([k, v]) => !DEVICE_KEYS.has(k) && v !== undefined));
}

/**
 * Whether a document from the other phone should replace ours: it's newer
 * than anything we have or are about to send.
 */
export function takeTheirs({ theirAt, pendingAt = 0, knownAt = 0 }) {
  return theirAt > pendingAt && theirAt > knownAt;
}

// ---------- This phone's record of what's shared ----------

function newDevice() {
  const r = crypto.getRandomValues(new Uint32Array(3));
  return [...r].map((n) => n.toString(36)).join("");
}

async function loadMeta() {
  if (meta) return meta;
  const row = await db.get("settings", META_KEY);
  meta = row && typeof row.device === "string"
    ? { pending: {}, known: {}, cursor: "", ...row }
    : { key: META_KEY, device: newDevice(), cursor: "", pending: {}, known: {} };
  return meta;
}

let metaSave = Promise.resolve();
function saveMeta() {
  const copy = { ...meta, key: META_KEY, pending: { ...meta.pending }, known: { ...meta.known } };
  metaSave = metaSave.then(() => db.put("settings", copy, { quiet: true })).catch(() => {});
  return metaSave;
}

function takeSnapshot() {
  snapshot = new Map(Object.entries(familySettings(state.settings)).map(([k, v]) => [k, JSON.stringify(v)]));
}

function active() {
  return !!(meta && shareConfig()?.home);
}

// ---------- Changes made on this phone ----------

function mark(key, at = Date.now()) {
  meta.pending[key] = Math.max(at, (meta.known[key] || 0) + 1, (meta.pending[key] || 0) + 1);
}

function onLocalChange(store, value, removedId) {
  if (!active()) return;
  if (store === "settings") {
    if (value?.key !== "main") return;
    const now = familySettings(value.value);
    for (const k of new Set([...Object.keys(now), ...snapshot.keys()])) {
      const json = k in now ? JSON.stringify(now[k]) : undefined;
      if (json === snapshot.get(k)) continue;
      if (json === undefined) snapshot.delete(k);
      else snapshot.set(k, json);
      mark(docKey("settings", k));
    }
  } else if (HOME_STORES.includes(store)) {
    const id = value ? value.id : removedId;
    if (typeof id !== "string" || !id) return;
    mark(docKey(store, id));
  } else return;
  saveMeta();
  clearTimeout(pushTimer);
  pushTimer = setTimeout(syncNow, 1500);
}

async function photoForHome(p) {
  const out = { ...p, blob: p.blob ? await db.blobToDataUrl(p.blob) : null, thumb: p.thumb ? await db.blobToDataUrl(p.thumb) : null };
  // A very big photo travels as its small version, so it still fits.
  if (JSON.stringify(out).length > MAX_DOC) out.blob = out.thumb;
  return out;
}

/** The document to send for a key: { s, i, d, del }, or null to skip it. */
async function localDoc(key) {
  const k = parseKey(key);
  if (!k) return null;
  let value;
  if (k.store === "settings") {
    if (DEVICE_KEYS.has(k.id)) return null;
    value = state.settings[k.id];
  } else {
    if (!HOME_STORES.includes(k.store)) return null;
    value = await db.get(k.store, k.id);
    if (value && k.store === "photos") value = await photoForHome(value);
  }
  if (value === undefined || (value === null && k.store !== "settings")) return { s: k.store, i: k.id, d: "", del: true };
  const d = JSON.stringify(value);
  if (d.length > MAX_DOC) return null;
  return { s: k.store, i: k.id, d, del: false };
}

async function push(cfg) {
  const keys = Object.keys(meta.pending);
  if (!keys.length) return 0;
  let batch = [];
  let size = 0;
  let sent = 0;
  const send = async () => {
    if (!batch.length) return;
    await homeCommit(cfg, batch);
    for (const { key, fields } of batch) {
      // A change made while this was sending stays waiting for the next round.
      if (meta.pending[key] === fields.at) delete meta.pending[key];
      meta.known[key] = Math.max(meta.known[key] || 0, fields.at);
    }
    sent += batch.length;
    batch = [];
    size = 0;
    await saveMeta();
  };
  for (const key of keys) {
    const at = meta.pending[key];
    const doc = await localDoc(key);
    if (!doc) {
      delete meta.pending[key];
      continue;
    }
    if (batch.length >= 400 || size + doc.d.length > MAX_BATCH) await send();
    batch.push({ key, fields: { ...doc, at, by: meta.device } });
    size += doc.d.length;
  }
  await send();
  return sent;
}

// ---------- Changes from the other phone ----------

function parseRecord(store, id, d) {
  let value;
  try {
    value = JSON.parse(d);
  } catch {
    return null;
  }
  if (store === "settings") return { value };
  if (!value || typeof value !== "object" || value.id !== id) return null;
  if (store === "dishes" && (typeof value.name !== "string" || !Array.isArray(value.ingredients) || !Array.isArray(value.steps))) return null;
  return { value };
}

async function applyRemote(key, doc) {
  const k = parseKey(key);
  if (!k || k.store !== doc.s || k.id !== doc.i) return false;
  if (k.store === "settings") {
    if (DEVICE_KEYS.has(k.id)) return false;
    const rec = doc.del ? { value: DEFAULT_SETTINGS[k.id] } : parseRecord("settings", k.id, doc.d);
    if (!rec) return false;
    const next = { ...state.settings };
    if (rec.value === undefined) {
      delete next[k.id];
      snapshot.delete(k.id);
    } else {
      next[k.id] = rec.value;
      snapshot.set(k.id, JSON.stringify(rec.value));
    }
    state.settings = next;
    await db.put("settings", { key: "main", value: state.settings }, { quiet: true });
    return true;
  }
  if (!HOME_STORES.includes(k.store)) return false;
  if (doc.del) {
    await db.remove(k.store, k.id, { quiet: true });
    if (k.store === "dishes") state.dishes.delete(k.id);
    else if (k.store === "plan") state.plan.delete(k.id);
    else if (k.store === "shopping") state.shopping.delete(k.id);
    else if (k.store === "wishes") state.wishes = state.wishes.filter((w) => w.id !== k.id);
    return true;
  }
  const rec = parseRecord(k.store, k.id, doc.d);
  if (!rec) return false;
  let value = rec.value;
  if (k.store === "photos") {
    try {
      value = {
        ...value,
        blob: value.blob ? await db.dataUrlToBlob(value.blob) : null,
        thumb: value.thumb ? await db.dataUrlToBlob(value.thumb) : null,
      };
    } catch {
      return false;
    }
  }
  await db.put(k.store, value, { quiet: true });
  if (k.store === "dishes") state.dishes.set(k.id, value);
  else if (k.store === "plan") state.plan.set(k.id, value);
  else if (k.store === "shopping") state.shopping.set(k.id, value);
  else if (k.store === "wishes") {
    state.wishes = [...state.wishes.filter((w) => w.id !== k.id), value].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }
  return true;
}

async function pull(cfg) {
  // Read the complete snapshot first. A lost connection between pages must
  // leave the joining phone's original favorites untouched.
  const incoming = [];
  let cursor = meta.cursor;
  for (let page = 0; page < 100; page++) {
    const docs = await homeChanges(cfg, cursor, 300);
    incoming.push(...docs);
    if (docs.length < 300) break;
    cursor = { sv: docs.at(-1).sv, key: docs.at(-1).key };
  }
  if (shareConfig()?.familyId !== cfg.familyId) return 0;
  let changed = 0;
  for (const doc of incoming) {
    const at = Number(doc.at) || 0;
    if (doc.by === meta.device) {
      meta.known[doc.key] = Math.max(meta.known[doc.key] || 0, at);
    } else if (takeTheirs({ theirAt: at, pendingAt: meta.pending[doc.key], knownAt: meta.known[doc.key] })) {
      if (await applyRemote(doc.key, doc)) changed++;
      meta.known[doc.key] = at;
      if ((meta.pending[doc.key] || 0) <= at) delete meta.pending[doc.key];
    }
    meta.cursor = { sv: doc.sv, key: doc.key };
  }
  if (incoming.length) await saveMeta();
  return changed;
}

// ---------- Keeping in step ----------

function setStatus(next) {
  status = { ...status, ...next };
  for (const fn of listeners) fn(homeStatus());
}

/** { problem: "" | "denied" | "offline", lastSync, waiting } for the Settings card. */
export function homeStatus() {
  return { ...status, waiting: (meta ? Object.keys(meta.pending).length : 0) + (shareConfig()?.outbox?.length || 0) };
}

export function onHomeStatus(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Sends this phone's changes and picks up the other phone's. Safe to call any time. */
export function syncNow() {
  const cfg = shareConfig();
  if (!cfg?.home || !meta || settingUp) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      // Compare remote changes against pending offline edits before publishing.
      const changed = await pull(cfg);
      if (shareConfig()?.familyId !== cfg.familyId) return;
      if (changed) refresh();
      await push(cfg);
      await flushList(cfg);
      setStatus({ problem: "", lastSync: Date.now() });
    } catch (err) {
      setStatus({ problem: err?.status === 403 || err?.status === 400 ? "denied" : "offline" });
    }
  })().finally(() => {
    running = null;
    if (again) {
      again = false;
      if (meta && Object.keys(meta.pending).length) syncNow();
    }
  });
  return running;
}

let started = false;
/** Call once at start-up, after the app has loaded its data. */
export async function startHomeSync() {
  if (started) return;
  started = true;
  await loadMeta();
  takeSnapshot();
  db.onChange(onLocalChange);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) syncNow();
  });
  window.addEventListener("online", () => syncNow());
  setInterval(() => {
    if (!document.hidden) syncNow();
  }, POLL_MS);
  syncNow();
}

function markEverything(rows, except = new Set()) {
  const now = Date.now();
  for (const [store, list] of rows) {
    for (const r of list) {
      const key = docKey(store, r.id);
      if (!except.has(key)) mark(key, now);
    }
  }
  for (const k of Object.keys(familySettings(state.settings))) {
    const key = docKey("settings", k);
    if (!except.has(key)) mark(key, now);
  }
}

async function allRows() {
  return Promise.all(HOME_STORES.map(async (s) => [s, await db.getAll(s)]));
}

function fresh() {
  meta = { key: META_KEY, device: newDevice(), cursor: "", pending: {}, known: {} };
  takeSnapshot();
}

/**
 * This phone starts our home: everything on it goes up. Returns how many
 * things were sent. Throws (with .status 403) if Firebase's rules don't allow it.
 */
export async function startHome() {
  return setUp(async () => {
    fresh();
    markEverything(await allRows());
    await saveMeta();
    const cfg = shareConfig();
    const sent = await push(cfg);
    await pull(cfg);
    setStatus({ problem: "", lastSync: Date.now() });
    return sent;
  });
}

async function setUp(fn) {
  await loadMeta();
  while (running) await running;
  settingUp = true;
  try {
    return await fn();
  } finally {
    settingUp = false;
  }
}

/**
 * This phone joins our home: it takes everything the home has (the home's
 * version wins), and anything only this phone had goes up to the home too.
 * Returns { got, sent }.
 */
export async function joinHome() {
  return setUp(() => joining());
}

// These merges run once, when a second phone joins. Later removals must
// propagate normally, so we never reapply these unions during regular sync.
export function mergeList(home, local) {
  const extras = [...(home.extras || [])];
  for (const item of local.extras || []) {
    const existing = extras.find((x) => x.id === item.id || x.text.trim().toLowerCase() === item.text.trim().toLowerCase());
    if (!existing) extras.push(item);
    else if (item.checked && !existing.checked) extras[extras.indexOf(existing)] = { ...existing, checked: true };
  }
  const recipes = [...(home.recipes || [])];
  for (const r of local.recipes || []) if (!recipes.some((x) => x.dishId === r.dishId)) recipes.push(r);
  return { ...home, checked: { ...local.checked, ...home.checked }, extras, recipes };
}

async function joining() {
  const favorites = [...state.dishes.values()].filter(isFavorite);
  const shopping = [...state.shopping.values()];
  fresh();
  const cfg = shareConfig();
  const got = await pull(cfg);
  if (!got) throw Object.assign(new Error("Empty home"), { status: 404 });
  for (const dish of favorites) {
    const current = state.dishes.get(dish.id);
    if (current && (current.favorite || (!dish.favorite && isFavorite(current)))) continue;
    const merged = { ...(current || dish), favorite: true };
    state.dishes.set(dish.id, merged);
    await db.put("dishes", merged);
  }
  for (const shop of shopping) {
    const current = state.shopping.get(shop.id);
    if (!current || current === shop) continue;
    const merged = mergeList(current, shop);
    if (JSON.stringify(merged) !== JSON.stringify(current)) {
      state.shopping.set(merged.id, merged);
      await db.put("shopping", merged);
    }
  }
  const inHome = new Set(Object.keys(meta.known));
  // The home's menu decides which starter recipes it has (one it deleted stays
  // deleted); this phone's own recipes, photos and plans join in.
  const rows = await allRows();
  const dishes = rows.find(([s]) => s === "dishes")[1];
  const keep = new Set(favorites.map((d) => d.id));
  for (const slot of state.plan.values()) {
    for (const item of [...(slot.items || []), ...(slot.dietItems || [])]) keep.add(item.dishId);
    for (const id of slot.choices || []) keep.add(id);
  }
  for (const shop of state.shopping.values()) for (const item of shop.recipes || []) keep.add(item.dishId);
  const dropped = new Set(dishes.filter((d) => d.id.startsWith("seed-") && !keep.has(d.id) && !inHome.has(docKey("dishes", d.id))).map((d) => d.id));
  for (const id of dropped) {
    await db.remove("dishes", id, { quiet: true });
    state.dishes.delete(id);
  }
  markEverything(rows.map(([s, list]) => [s, list.filter((r) => !dropped.has(s === "photos" ? r.dishId : s === "dishes" ? r.id : ""))]), inHome);
  await saveMeta();
  try {
    const sent = await push(cfg);
    setStatus({ problem: "", lastSync: Date.now() });
    return { got, sent };
  } catch (err) {
    // The merge is complete locally. Keep the invite and pending changes for retry.
    setStatus({ problem: err.status === 403 || err.status === 400 ? "denied" : "offline" });
    return { got, sent: 0, waiting: true };
  }
}
