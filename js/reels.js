// Free caption imports. No app credentials or tracking parameters leave the phone.
import { parseIngredient, stripStepNumber } from "./recipe.js";

const pref = "family-menu-auto-reels-v1";
export function autoReels() {
  try { return window.localStorage.getItem(pref) === "on"; }
  catch { return false; }
}
export function setAutoReels(on) {
  try { window.localStorage.setItem(pref, on ? "on" : "off"); }
  catch { /* Storage may be disabled on a downloaded page. */ }
  return autoReels() === on;
}

export const lookupNotice = "Microlink receives the Instagram post address and your IP to look up public captions. Free usage limits apply.";

// Build the URL from the validated public shortcode only. Never forward an
// arbitrary URL, username, share token, query, or untrusted redirect.
export function captionTarget(video) {
  if (video?.site !== "instagram" || !/^[\w-]{5,40}$/.test(video.id || "")) return "";
  const path = new URL(video.watchUrl).pathname.split("/")[1];
  if (!["reel", "p", "tv"].includes(path)) return "";
  return "https://www.instagram.com/" + path + "/" + video.id + "/embed/captioned/";
}

export async function publicCaption(target, signal) {
  if (!/^https:\/\/www\.instagram\.com\/(?:reel|p|tv)\/[\w-]{5,40}\/embed\/captioned\/$/.test(target)) throw new Error("Invalid post");
  const api = new URL("https://api.microlink.io/");
  api.search = new URLSearchParams({ url: target, "data.caption.selector": ".Caption", "data.caption.type": "text" });
  const response = await fetch(api, { credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", signal });
  if (response.status === 429) throw new Error("limit");
  if (!response.ok) throw new Error("unavailable");
  const result = await response.json();
  const data = result?.data;
  if (result?.status !== "success" || data?.url !== target || typeof data.caption !== "string" || data.caption.length > 50000) return "";
  // The selector returns inner markup with BRs. Template contents are inert,
  // never mounted, and only the caption's plain text is used.
  const template = document.createElement("template");
  template.innerHTML = data.caption;
  const fragment = template.content;
  fragment.querySelectorAll(".CaptionUsername,.CaptionComments,script,style,iframe,object,svg").forEach(n => n.remove());
  fragment.querySelectorAll("br").forEach(n => n.replaceWith("\n"));
  return fragment.textContent.trim().slice(0, 6000);
}

const ingredientsHead = /^(?:ingredients?|what you(?:['’]ll)? need|you['’]ll need|재료|준비물)(?:\s*\([^)]*\))?\s*(?:[:：👇-]\s*|$)/iu;
const stepsHead = /^(?:steps?|instructions?|cooking (?:instructions|steps)|directions?|method|how to(?: make(?: it)?)?|preparation|to make|만드는 법|만드는법|조리법|조리 순서)\s*(?:[:：👇-]\s*|$)/iu;
const timeOrTitle = /^\d+[-\s]*(?:minutes?|mins?|°|hours?|kcal|calories|%|ingredients?\b|ways?\b|easy\b|step[s]?\b)/i;
const action = /^(?:add|air[- ]?fry|arrange|bake|beat|blend|boil|bring|brown|brush|chill|chop|coat|combine|cook|cover|cut|dice|divide|drain|drizzle|fold|fry|garnish|grate|grill|heat|knead|let|marinate|melt|mince|mix|peel|place|pour|preheat|put|reduce|remove|rinse|roast|roll|saut[eé]|sear|season|serve|set|simmer|slice|soak|spread|steam|stir|strain|toast|top|transfer|toss|whisk|wrap)\b/i;
const promo = /^(?:#|@|https?:|follow\b|save (?:this|for)|like (?:and|&)|share (?:this|with)|comment\b|tag (?:a|your)|link (?:in|to)|(?:full )?recipe (?:in|on|at|link)|dm\b|sponsored\b|nutrition\b|calories\b|macros\b)/i;
const bullet = /^(?:[-–—•●▪◦*✓✔✅▢☐□·]+\s*)/u;

// Social captions often use emojis for headings, a single line for a whole
// list, or a numbered method without a heading. Keep only written content.
export function parseReelCaption(text) {
  const out = { name: "", servings: 0, ingredients: [], steps: [] };
  const lines = String(text || "").slice(0, 12000)
    .replace(/\r\n?/g, "\n").replace(/[\u200b\ufeff]/g, "")
    .replace(/([0-9])\ufe0f?\u20e3/gu, "\n$1. ")
    .replace(/[ \t]+(?=(?:ingredients?|instructions?|directions?|method|steps?|재료|조리법)\s*[:：])/gi, "\n")
    .replace(/[ \t]+(?=[•▪●✅]|(?:step\s+)?\d{1,2}[.)]\s+[A-Za-z가-힣])/gi, "\n")
    .split("\n");
  let mode = "";
  for (let line of lines) {
    line = line.trim().replace(/^(?:(?!✅)[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D\s])+/u, "")
      .replace(/\s+#[^\s#].*$/u, "").trim();
    if (!line || /^[._-]+$/.test(line)) continue;
    if (promo.test(line)) { mode = ""; continue; }
    const serves = line.match(/(?:^|\()(?:serves|servings?|makes)\s*:?\s*(\d{1,2})\b/i);
    if (serves && +serves[1] <= 40) {
      out.servings = Number(serves[1]);
      if (serves.index === 0) continue;
    }
    const ing = line.match(ingredientsHead);
    const step = line.match(stepsHead);
    if (ing || step) {
      mode = ing ? "ingredients" : "steps";
      line = line.slice((ing || step)[0].length).replace(/^[\p{Emoji_Modifier}\uFE0F\s:：]+/u, "");
      if (!line) continue;
    }
    if (/^(?:for the [\w ]+|sauce|marinade|toppings|dressing|양념)[:：]$/i.test(line)) {
      mode = "ingredients";
      out.ingredients.push(line.replace(/：$/, ":"));
      continue;
    }
    const marked = bullet.test(line);
    line = line.replace(bullet, "").trim();
    if (!line || promo.test(line)) continue;
    const clean = stripStepNumber(line);
    const numbered = clean !== line;
    const amount = parseIngredient(clean).qty != null && !timeOrTitle.test(clean);
    const instruction = action.test(clean) && !/^brown (?:sugar|rice|butter)\b/i.test(clean)
      && (out.ingredients.length || out.name || /[.!]$/.test(clean)) && !marked;
    if (mode === "steps" || (numbered && !(mode === "ingredients" && amount)) || instruction) {
      mode = "steps";
      if (clean) out.steps.push(...clean.split(/;\s+(?=\p{L})/u));
    } else if (mode === "ingredients" || marked || amount) {
      const parts = clean.split(/;\s*|,\s+(?=[\d¼½¾⅓⅔⅛]|[가-힣]+\s*\d)/u);
      out.ingredients.push(...parts.map(s => s.replace(bullet, "").trim()).filter(Boolean));
    } else if (!out.name) {
      out.name = line.split(/[!\n]|\s+[|—]/)[0].slice(0, 80).trim();
    }
  }
  while (out.ingredients.at(-1)?.endsWith(":")) out.ingredients.pop();
  return out;
}
