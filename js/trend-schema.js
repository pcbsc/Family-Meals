const text = (s, n) => typeof s === "string" && s.trim().length > 0 && s.length <= n;
const lines = (a) => Array.isArray(a) && a.length >= 2 && a.length <= 40 && a.every((s) => text(s, 300));
const number = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
function webLink(s) {
  if (!text(s, 500)) return false;
  try {
    const u = new URL(s);
    return u.protocol === "https:" && !u.username && !u.password && u.hostname.includes(".");
  } catch { return false; }
}

export function validFeed(feed) {
  return !!feed && typeof feed.updated === "string" && /^\d{4}-\d\d-\d\d$/.test(feed.updated) &&
    Number.isFinite(Date.parse(feed.updated)) && Array.isArray(feed.items) && number(feed.items.length, 1, 12) &&
    feed.items.every((r) => r && text(r.name, 90) && text(r.by, 80) && text(r.platform, 40) && text(r.emoji, 16) &&
      webLink(r.url) && webLink(r.evidence) && (r.imageUrl === undefined || webLink(r.imageUrl)) && text(r.trend, 250) && text(r.review, 250) &&
      number(r.servings, 1, 16) && number(r.minutes, 1, 600) && number(r.prep, 0, r.minutes) &&
      number(r.spicy, 0, 2) && ["breakfast","lunch","dinner","snack"].includes(r.meal) &&
      lines(r.ingredients) && lines(r.steps)) &&
    new Set(feed.items.map((r) => r.url)).size === feed.items.length;
}

