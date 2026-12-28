const text = (s, n) => typeof s === "string" && s.trim().length > 0 && s.length <= n;
const lines = (a) => Array.isArray(a) && a.length >= 2 && a.length <= 40 && a.every((s) => text(s, 300));
const number = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
function webLink(s) {
  if (!text(s, 500)) return false;
  try {
    const u = new URL(s);
    return u.protocol === "https:" && !u.username && !u.password && !u.port &&
      /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) && !/\.(?:localhost|local|internal)$/i.test(u.hostname);
  } catch { return false; }
}

function dated(feed, min, max) {
  return !!feed && typeof feed.updated === "string" && /^\d{4}-\d\d-\d\d$/.test(feed.updated) &&
    Number.isFinite(Date.parse(feed.updated)) && new Date(feed.updated).toISOString().slice(0, 10) === feed.updated &&
    Array.isArray(feed.items) && number(feed.items.length, min, max);
}

function recipe(r) {
  return r && text(r.name, 90) && text(r.by, 80) && text(r.emoji, 16) && webLink(r.url) &&
    (r.imageUrl === undefined || webLink(r.imageUrl)) && text(r.review, 250) &&
    number(r.servings, 1, 16) && number(r.minutes, 1, 600) && number(r.prep, 0, r.minutes) &&
    number(r.spicy, 0, 2) && ["breakfast", "lunch", "dinner", "snack"].includes(r.meal) &&
    lines(r.ingredients) && (r.publisherMethod === true
      ? webLink(r.imageUrl) && Array.isArray(r.steps) && r.steps.length === 0
      : r.publisherMethod === undefined && lines(r.steps));
}

const unique = (items, key) => new Set(items.map(key)).size === items.length;

export function validFeed(feed) {
  return dated(feed, 1, 12) &&
    feed.items.every((r) => recipe(r) && text(r.platform, 40) && webLink(r.evidence) && text(r.trend, 250)) &&
    unique(feed.items, (r) => r.url);
}

export function validWeekly(feed) {
  return dated(feed, 1, 12) && feed.items.every((r) => recipe(r) && webLink(r.imageUrl) &&
    r.platform === undefined && r.evidence === undefined && r.trend === undefined &&
    ["korean", "fusion", "american", "italian", "mexican", "chinese", "japanese", "indian", "thai", "mediterranean", "other"].includes(r.cuisine)) &&
    unique(feed.items, (r) => r.url) && unique(feed.items, (r) => r.name.trim().toLowerCase());
}

export function validPhotos(feed) {
  return dated(feed, 0, 600) && feed.items.every((p) => p && text(p.key, 500) &&
    (/^[a-z0-9-]{1,100}$/.test(p.key) || webLink(p.key)) &&
    webLink(p.imageUrl) && webLink(p.url) && typeof p.similar === "boolean") &&
    unique(feed.items, (p) => p.key);
}
