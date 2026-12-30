// Family Menu: starts the app, picks the screen for the address bar's #/route,
// and keeps the tab bar in step.
import { h, toast } from "./ui.js";
import { state, loadAll, setRedraw, saveSettings, go, addNewStarters } from "./store.js";
import { askToKeepData } from "./db.js";
import { isApp } from "./native.js";
import { viewToday } from "./views/today.js";
import { viewTrending } from "./views/trending.js";
import { viewWeek } from "./views/week.js";
import { viewMenu, viewFavorites, viewDiscover } from "./views/menu.js";
import { viewDish, viewCook } from "./views/dish.js";
import { viewAdd, viewEdit } from "./views/add.js";
import { viewShop } from "./views/shop.js";
import { viewSettings, viewWelcome, viewJoin, viewPair } from "./views/settings.js";
import { viewFridge } from "./views/fridge.js";
import { viewStickers } from "./views/stickers.js";
import { viewKeep } from "./views/keep.js";
import { viewCookbook } from "./views/cookbook.js";
import { viewBalance } from "./views/balance.js";
import { viewDiets } from "./views/diets.js";
import { startUpdates } from "./updates.js";
import { startPair, watchPair, onlineSync } from "./pair.js";
import { startHomeSync } from "./home.js";

// full: hides the tab bar. still: background refreshes don't redraw it (so
// cook-along keeps its place when a rating sheet closes).
const ROUTES = [
  { re: /^\/today$/, view: viewToday, tab: "today" },
  { re: /^\/week$/, view: viewWeek, tab: "week" },
  { re: /^\/menu$/, view: viewMenu, tab: "menu" },
  { re: /^\/favorites$/, view: viewFavorites, tab: "favorites" },
  { re: /^\/trending$/, view: viewTrending, tab: "menu", still: true },
  { re: /^\/discover$/, view: viewDiscover, tab: "menu" },
  { re: /^\/fridge$/, view: viewFridge, tab: "menu" },
  { re: /^\/dish\/([^/]+)$/, view: viewDish, tab: "menu" },
  { re: /^\/cook\/([^/]+)$/, view: viewCook, full: true, still: true },
  { re: /^\/add$/, view: viewAdd, tab: "menu", still: true },
  { re: /^\/new$/, view: viewEdit, tab: "menu", still: true },
  { re: /^\/edit\/([^/]+)$/, view: viewEdit, tab: "menu", still: true },
  { re: /^\/shop$/, view: viewShop, tab: "shop" },
  { re: /^\/settings$/, view: viewSettings, tab: "today" },
  { re: /^\/welcome$/, view: viewWelcome, full: true, still: true },
  { re: /^\/pair$/, view: viewPair, full: true, still: true },
  { re: /^\/join$/, view: viewJoin, full: true, still: true },
  { re: /^\/stickers$/, view: viewStickers, tab: "today" },
  { re: /^\/keep$/, view: viewKeep, tab: "menu" },
  { re: /^\/cookbook$/, view: viewCookbook, tab: "menu" },
  { re: /^\/balance$/, view: viewBalance, tab: "today" },
  { re: /^\/diets$/, view: viewDiets, tab: "today" },
];

const scrollMemory = new Map();
let currentKey = null;
let currentRoute = null;
let cleanup = null;
let renderToken = 0;

function errorScreen(err) {
  console.error(err);
  return h("div.screen",
    h("div.empty-state",
      h("div.huge-emoji", "😵"),
      h("p", "Oops, this screen had a problem."),
      h("p.muted.small", String(err?.message || err)),
      h("button.btn.primary", { onclick: () => go("#/today") }, "🏠 Go home"),
    ),
  );
}

async function render({ keepScroll = false } = {}) {
  const raw = location.hash.replace(/^#/, "") || "/today";
  const [path, query = ""] = raw.split("?");
  // A join link works on a brand-new phone too.
  if (!state.settings.onboarded && path !== "/welcome" && path !== "/join" && path !== "/pair") return go("#/welcome", { replace: true });
  const route = ROUTES.find((r) => r.re.test(path)) || ROUTES[0];
  if (keepScroll && route === currentRoute && route.still) return;

  if (currentKey && !keepScroll) scrollMemory.set(currentKey, window.scrollY);
  const y = keepScroll ? window.scrollY : scrollMemory.get(raw) ?? 0;
  cleanup?.();
  cleanup = null;
  const token = ++renderToken;
  let node;
  try {
    node = await route.view({
      match: path.match(route.re),
      params: new URLSearchParams(query),
      setCleanup: (fn) => { if (token === renderToken) cleanup = fn; else fn(); },
    });
  } catch (err) {
    node = errorScreen(err);
  }
  if (token !== renderToken || node == null) return;

  if (onlineSync() && (path === "/week" || path === "/favorites" || path.startsWith("/dish/"))) {
    const status = h("a.muted.small.center", { href: "#/settings?sync=1", role: "status" });
    const off = watchPair(line => { if (status.textContent !== line) status.textContent = line; });
    const previous = cleanup;
    cleanup = () => { off(); previous?.(); };
    node.firstElementChild?.after(status);
  }
  const view = document.getElementById("view");
  // A video that's playing keeps playing when its screen redraws (after a heart or
  // a rating). Chrome can move a live player without reloading it; elsewhere it restarts.
  const playing = keepScroll && raw === currentKey ? view.querySelector(".video[data-key] iframe")?.parentElement : null;
  const old = [...view.childNodes];
  view.append(node);
  const spot = playing && [...(node.querySelectorAll?.(".video[data-key]") || [])].find((el) => el.dataset.key === playing.dataset.key);
  if (spot && typeof spot.parentNode.moveBefore === "function") {
    try {
      spot.parentNode.moveBefore(playing, spot);
      spot.remove();
    } catch {
      // The new screen keeps its own (stopped) player.
    }
  }
  for (const n of old) n.remove();
  document.body.dataset.full = route.full ? "1" : "";
  for (const a of document.querySelectorAll(".tabbar a")) {
    const on = a.dataset.tab === route.tab;
    a.classList.toggle("on", on);
    if (on) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  currentKey = raw;
  currentRoute = route;
  requestAnimationFrame(() => window.scrollTo(0, y));
}

async function start() {
  try {
    await loadAll();
  } catch (err) {
    document.getElementById("view").replaceChildren(errorScreen(err));
    return;
  }
  startUpdates();
  askToKeepData();
  // A shared home sends this phone's changes and picks up the other phone's.
  await startPair().catch(err => console.error(err));
  await startHomeSync().catch((err) => console.error(err));
  if (state.settings.onboarded && !state.settings.onboardedAt) saveSettings({ onboardedAt: Date.now() });
  // Anything that fails to save gets said out loud instead of silently lost.
  window.addEventListener("unhandledrejection", (e) => {
    console.error(e.reason);
    const full = e.reason?.name === "QuotaExceededError";
    toast(full
      ? "This device is out of space, so that wasn't saved. Save a backup, then remove some photos."
      : "Something didn't save. Please try again.", { emoji: "😕", ms: 6000 });
  });
  // A second tap on the current tab always takes you to the top.
  document.querySelector(".tabbar").addEventListener("click", (e) => {
    const tab = e.target.closest("a");
    if (!tab) return;
    scrollMemory.delete(tab.hash.slice(1));
    if (tab.hash === location.hash) {
      e.preventDefault();
      window.scrollTo(0, 0);
    }
  });
  setRedraw(render);
  window.addEventListener("hashchange", () => {
    state.navCount++;
    render();
  });
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    state.installPrompt = e;
    if (currentRoute?.tab === "today") render({ keepScroll: true });
  });
  if (!location.hash) history.replaceState(null, "", "#/today");
  state.navCount = 1;
  // New starter recipes from an app update go in before the first screen draws.
  const fresh = await addNewStarters().catch((err) => (console.error(err), { added: 0, videos: 0 }));
  render();
  if (fresh.added) toast(`${fresh.added} new recipes are on the menu! Tap New in Menu to see the latest.`, { emoji: "🔥", ms: 5000 });
  else if (fresh.videos) toast(`${fresh.videos} of our dishes now have a cooking video.`, { emoji: "📺", ms: 5000 });
  // The Android app has its files built in; the website keeps working offline through the service worker.
  // Shares that arrived before sharing to the app was removed aren't needed anymore.
  indexedDB.deleteDatabase("family-menu-inbox");
  if (!isApp && "serviceWorker" in navigator) {
    // A new version installs in the background; offer it instead of reloading mid-recipe.
    const hadOne = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadOne) toast("Family Menu has an update.", { emoji: "✨", ms: 20000, action: { label: "Refresh", onclick: () => location.reload() } });
    });
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

start();
