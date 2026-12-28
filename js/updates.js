// Read-only public recipe data. This module never opens the family database.
import { validWeekly, validPhotos } from "./trend-schema.js";

const root = "https://raw.githubusercontent.com/pcbsc/Family-Meals/recipe-trends/";
const validators = { weekly: validWeekly, photos: validPhotos };
const key = (name) => "family-menu-" + name + "-v1";
const current = {};
const listeners = new Set();
let photos = new Map();
let active;
let lastChecked = 0;
let nextCheck = 0;
let started = false;

export const weeklyPicks = () => current.weekly;
export const photoUpdate = (id) => photos.get(id);
export const updateStatus = () => ({ lastChecked, checking: !!active });
export function onUpdates(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function announce() {
  for (const fn of listeners) fn();
}

export function acceptUpdate(name, data, bundled = false) {
  if (!Object.hasOwn(validators, name) || !validators[name](data)) return false;
  const old = current[name];
  if (old && (old.updated > data.updated || (bundled && old.updated === data.updated))) return false;
  if (JSON.stringify(data) === JSON.stringify(old)) return true;
  current[name] = data;
  if (name === "photos") {
    photos = new Map(data.items.map((p) => [p.key, { src: p.imageUrl, url: p.url, similar: p.similar }]));
  }
  announce();
  return true;
}

async function read(name, bundled) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch((bundled ? "./" : root) + name + ".json", {
      credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", signal: controller.signal,
    });
    if (!response.ok || Number(response.headers.get("Content-Length")) > 500000) return false;
    const raw = await response.text();
    if (raw.length > 500000 || !acceptUpdate(name, JSON.parse(raw), bundled)) return false;
    if (!bundled) {
      try { window.localStorage.setItem(key(name), raw); } catch { /* memory only */ }
    }
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function checkUpdates() {
  if (active) return active;
  active = Promise.all(Object.keys(validators).map((name) => read(name, false))).then((results) => {
    const ok = results.every(Boolean);
    lastChecked = ok ? Date.now() : 0;
    nextCheck = Date.now() + (ok ? 6 * 3600000 : 15 * 60000);
    return ok;
  }).finally(() => {
    active = null;
    announce();
  });
  announce();
  return active;
}

export function startUpdates() {
  if (started) return;
  started = true;
  for (const name of Object.keys(validators)) {
    try { acceptUpdate(name, JSON.parse(window.localStorage.getItem(key(name)))); } catch { /* use bundled data */ }
    read(name, true);
  }
  const whenDue = () => {
    if (!document.hidden && Date.now() >= nextCheck) checkUpdates();
  };
  document.addEventListener("visibilitychange", whenDue);
  window.addEventListener("online", checkUpdates);
  setInterval(whenDue, 15 * 60000);
  whenDue();
}
