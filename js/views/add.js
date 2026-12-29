// Add: bring in a recipe from a link (websites, Instagram, TikTok, YouTube), a
// photo or screenshot, pasted text, or write our own. Edit: the recipe form.
import { h, toast, openSheet, confirmSheet, preparePhoto, pickImage, imageForClaude, clearChildren, once } from "../ui.js";
import { MEALS, CATEGORIES, CUISINES, SPICE, cuisineOf } from "../seed.js";
import { parseRecipeText, stripStepNumber, cleanLink, findLink } from "../recipe.js";
import { autoReels, setAutoReels, captionTarget, lookupNotice, parseReelCaption, publicCaption } from "../reels.js";
import { isVideoLink, videoInfo } from "../video.js";
import { state, blankDish, saveDish, updateDish, deleteDish, addPhoto, go, redrawScreen, db } from "../store.js";
import { backHeader, stepper, chip, progressSheet, needKeySheet, dishArt } from "../components.js";

function notFoundSheet(problem) {
  openSheet((close) =>
    h("div.stack",
      h("div.huge-emoji.center", "🔎"),
      h("p.big-text", "Claude couldn't find the recipe there."),
      problem ? h("p.muted", problem) : null,
      h("p", "Try this: open the post, copy its caption (or take a screenshot), then come back and paste it or add the screenshot."),
      h("button.btn.primary.wide", { onclick: () => close() }, "OK"),
    ),
  { title: "Hmm…" });
}

let importing = false;

/** Asks Claude to make a recipe card, then opens the form to check and save it. */
export async function runImport({ url = "", text = "", imageFile = null, sharedId }) {
  if (!state.settings.apiKey) return needKeySheet("Reading recipes");
  if (importing) return;
  importing = true;
  const progress = progressSheet("✨ Claude is reading the recipe…");
  try {
    const [{ importRecipe }, image] = await Promise.all([
      import("../ai.js"),
      imageFile ? imageForClaude(imageFile) : null,
    ]);
    const result = await importRecipe({
      apiKey: state.settings.apiKey,
      url,
      text,
      image,
      onProgress: progress.update,
      signal: progress.signal,
    });
    await progress.close();
    if (!result.found) return notFoundSheet(result.problem);
    state.draft = { ...result.recipe, sharedId, confidence: result.confidence };
    go("#/new?draft=1");
  } catch (err) {
    await progress.close();
    if (err.message !== "Stopped.") toast(err.message, { emoji: "😕", ms: 6000 });
  } finally {
    importing = false;
  }
}

// Keep links separate from captions. Android may repeat a URL in all three fields.
function shareText(item) {
  const link = findLink(item.url) || findLink(item.text) || findLink(item.title);
  const parts = [item.title, item.text].map(v => (v || "").replaceAll(link, "").trim())
    .filter(v => v && !/^(reel|instagram|instagram reel|tiktok|youtube|check out this (post|reel) on instagram[.!]?)$/i.test(v));
  return [...new Set([...parts, link])].filter(Boolean).join("\n");
}

function readPost(value) {
  const text = value.trim();
  const reel = text.match(/https?:\/\/(?:www\.|m\.)?instagram\.com\/[^\s"'<>]+/i)?.[0];
  const raw = findLink(reel || text) || (cleanLink(text) ? text : "");
  const url = cleanLink(raw);
  const caption = url ? text.replaceAll(raw, "").trim() : text;
  const video = videoInfo(url);
  const site = video?.siteName || (url ? new URL(url).hostname.replace(/^www\./, "") : "");
  return { url, caption, video, site };
}

// One request at most per distinct post while typing. A late response must
// never overwrite an edit, another share, or a different screen.
function reelReader(reviewButton) {
  const panel = h("div.reel-reader", { "aria-live": "polite" });
  let current, timer, controller, parsed;
  const cache = new Map();
  function stop() {
    clearTimeout(timer);
    controller?.abort();
    controller = null;
    reviewButton.textContent = "Review & save";
  }
  function showRecipe(recipe, caption, origin) {
    parsed = recipe;
    const n = recipe.ingredients.filter(s => !s.endsWith(":")).length;
    const m = recipe.steps.length;
    const count = (k, unit) => k + " " + unit + (k === 1 ? "" : "s");
    const preview = h("details", h("summary", "Check caption"), h("p.reel-caption", caption));
    panel.replaceChildren(h("strong", n || m ? count(n, "ingredient") + " · " + count(m, "step") : "No written recipe found"),
      h("p.tip", n && m ? origin + " · Check amounts and times before saving."
        : (n || m ? (n ? "Steps" : "Ingredients") + " missing. " : "") +
          "Paste more text above or fill in the gaps when you review. Video and audio aren’t transcribed."), preview);
  }
  function unavailable(message, retry) {
    panel.replaceChildren(h("p.tip", message + " Paste the caption above or keep the original link."));
    if (retry) panel.append(h("button.btn.soft.small", { onclick: () => fetchPost(current) }, "Try again"));
  }
  async function fetchPost(target) {
    stop();
    if (!navigator.onLine) return unavailable("You’re offline.", true);
    reviewButton.textContent = "Save link instead";
    panel.replaceChildren(h("strong", { role: "status" }, "Reading the public caption…"));
    const task = controller = new AbortController();
    const timeout = setTimeout(() => task.abort(), 12000);
    try {
      const caption = await publicCaption(target, task.signal);
      if (controller !== task) return;
      if (!caption) return unavailable("No public caption was available.", false);
      cache.set(target, caption);
      showRecipe(parseReelCaption(caption), caption, "From Instagram");
    } catch (err) {
      if (controller !== task) return;
      unavailable(err.message === "limit" ? "Free lookup limit reached. Try later." :
        "Couldn’t read this caption for free.", err.message !== "limit");
    } finally {
      clearTimeout(timeout);
      if (controller === task) stop();
    }
  }
  function update({ video, caption }) {
    const target = captionTarget(video);
    const local = video?.site === "instagram" ? parseReelCaption(caption) : null;
    if (local && (local.ingredients.length || local.steps.length)) {
      stop();
      current = null;
      return showRecipe(local, caption, "From shared text");
    }
    if (target && current === target) return;
    stop();
    parsed = null;
    current = target;
    panel.replaceChildren();
    if (!local) return;
    if (!target) return unavailable("This is a redirect link. Copy the link from the original Reel.", false);
    if (cache.has(target)) return showRecipe(parseReelCaption(cache.get(target)), cache.get(target), "From Instagram");
    if (autoReels()) {
      reviewButton.textContent = "Save link instead";
      panel.append(h("p.tip", "Looking for a recipe…"));
      timer = setTimeout(() => fetchPost(target), 350);
    } else {
      panel.append(h("strong", "Get recipes from Reels"),
        h("p.tip", lookupNotice + " Turn this off in Settings anytime."),
        h("button.btn.soft.wide", { onclick: () => {
          if (!setAutoReels(true)) toast("This browser can only read the caption once.");
          fetchPost(target);
        } }, "Turn on free auto-import"));
    }
  }
  return { panel, update, stop, recipe: () => parsed };
}

export async function viewAdd({ params, setCleanup }) {
  const inbox = await db.sharedItems();
  const shared = params.get("shared") && (params.has("id")
    ? inbox.find(item => item.id === params.get("id")) : inbox[0]);
  const waiting = inbox.filter(item => item !== shared);
  let photo = shared?.image || null;
  let preview;
  const reviewButton = h("button.btn.primary.big.wide", { onclick: () => review() }, "Review & save");
  const reels = reelReader(reviewButton);
  setCleanup(() => { reels.stop(); if (preview) URL.revokeObjectURL(preview); });
  const attachment = h("div");
  const source = h("div");
  const box = h("textarea.text", {
    rows: 4, value: shared ? shareText(shared) : "",
    placeholder: "Paste a link, caption or recipe",
    "aria-label": "Link or recipe", oninput: showSource,
  });
  function showSource() {
    const post = readPost(box.value);
    const { url, site } = post;
    reels.update(post);
    clearChildren(source);
    if (!url) return;
    const existing = [...state.dishes.values()].find(d => d.sourceUrl === url);
    source.append(h("p.tip", existing
      ? ["Already saved · ", h("a", { href: "#/dish/" + existing.id }, existing.name)]
      : ["🔗 ", h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, site + " ↗"),
        site === "Instagram" ? "" : " · Add the caption above to include ingredients and steps."]));
  }
  function showPhoto() {
    if (preview) URL.revokeObjectURL(preview);
    clearChildren(attachment);
    if (!photo) return;
    preview = URL.createObjectURL(photo);
    attachment.append(h("div.row.wrap", h("img.pending-photo", { src: preview, alt: "Shared screenshot" }),
      h("button.btn.soft.small", { onclick: () => { photo = null; showPhoto(); } }, "Remove photo")));
  }
  showSource();
  showPhoto();

  const paste = async () => {
    try {
      const value = (await navigator.clipboard.readText()).trim();
      if (!value) throw new Error("Empty");
      box.value = [box.value.trim(), value].filter(Boolean).join("\n");
      showSource();
    } catch {
      box.focus();
      toast("Press and hold in the box, then tap Paste.", { emoji: "📋" });
    }
  };
  const review = once(async () => {
    const { url, caption, video, site } = readPost(box.value);
    if (!url && !caption && !photo) return toast("Add a link, recipe or screenshot first.", { emoji: "📋" });
    const recipe = reels.recipe();
    const sharedText = site === "Instagram" ? parseReelCaption(caption) : null;
    let attached;
    if (photo) {
      try { attached = await preparePhoto(photo); }
      catch { return toast("Couldn’t open that photo. Try a JPG or PNG.", { emoji: "📸" }); }
    }
    const parsed = recipe || sharedText || parseRecipeText(caption);
    const sorted = parsed.ingredients.length || parsed.steps.length;
    state.draft = {
      ...blankDish(), ...parsed, servings: parsed.servings || state.settings.servings,
      name: parsed.name || sharedText?.name || (site ? site + " recipe" : attached ? "Recipe screenshot" : ""),
      sourceName: site, sourceUrl: url, videoUrl: video ? url : "",
      notes: caption && !sorted && caption !== parsed.name ? caption : "",
      confidence: sorted && site === "Instagram" && (!parsed.steps.length || !parsed.ingredients.length) ? "partial" : sorted ? "sorted" : url ? "link" : attached ? "photo" : "sorted",
      sharedId: shared?.id, attached,
    };
    go("#/new?draft=1");
  });
  const choosePhoto = async () => {
    const file = await pickImage();
    if (file) { photo = file; showPhoto(); box.scrollIntoView({ block: "center" }); }
  };
  const discard = async id => {
    if (!await confirmSheet("Remove this unsaved share?", { yes: "Remove", danger: true })) return;
    await db.removeSharedItem(id);
    if (shared?.id === id) go("#/add", { replace: true });
    else redrawScreen();
  };

  return h("div.screen.add",
    backHeader("➕ Add a dish", { back: "#/menu" }),
    h("section.card.add-card",
      h("div.row.wrap", h("h2.grow", shared ? "Shared with you" : "From a post or recipe"),
        h("button.btn.soft.small", { onclick: paste }, "📋 Paste")),
      box, source, reels.panel, attachment, reviewButton,
      state.settings.apiKey ? h("button.btn.soft.wide", { onclick: () => {
        const { url, caption } = readPost(box.value);
        if (!url && !caption && !photo) return toast("Add a link, recipe or screenshot first.");
        runImport({ url, text: caption, imageFile: photo, sharedId: shared?.id });
      } }, "✨ Get the recipe with Claude") : null,
      shared ? h("button.btn.ghost", { onclick: () => discard(shared.id) }, "Discard share")
        : h("p.tip", "In Instagram, tap ", h("strong", "Share → More → Family Menu"), ". If it’s missing, copy the link and paste it here."),
    ),
    waiting.length ? h("section.card.add-card", h("h2", "Waiting to be saved"),
      waiting.map(item => h("div.row",
        h("a.grow", { href: "#/add?shared=1&id=" + encodeURIComponent(item.id) },
          shareText(item).slice(0, 80) || "Shared photo"),
        h("button.round", { "aria-label": "Discard share", onclick: () => discard(item.id) }, "✕")))) : null,
    h("div.add-choices",
      h("button.add-choice", { onclick: choosePhoto },
        h("span.add-emoji", "📸"), "Photo or screenshot"),
      h("button.add-choice", { onclick: () => { state.draft = null; go("#/new"); } },
        h("span.add-emoji", "✍️"), "Write our own recipe"),
      h("button.add-choice", { onclick: () => go("#/discover") },
        h("span.add-emoji", "✨"), "Ideas from famous cooks"),
    ),
  );
}

// ---------- The recipe form ----------

const FOOD_EMOJIS = "🍚 🍙 🍜 🍲 🥣 🍳 🥚 🥩 🍗 🍖 🐟 🦐 🥗 🥬 🥦 🥕 🥔 🍠 🌽 🍄 🧅 🧄 🥒 🌶️ 🍅 🥑 🍝 🍕 🌮 🌯 🥪 🍔 🌭 🍟 🥞 🧇 🥯 🍞 🧀 🥛 🍓 🍎 🍌 🍇 🍉 🍊 🍑 🥭 🍪 🧁 🍰 🍩 🍦 🥟 🍱 🥘 🍛 🍢 🍡 🫓 🥥 🥜 🫘 🍯".split(" ");

function lines(text) {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

function minutes(n) {
  return Math.min(24 * 60, Math.max(0, Math.round(Number(n) || 0)));
}

// The fields this form edits. Saving writes only these, so a photo, rating or
// heart added while the form was open isn't overwritten.
const FORM_FIELDS = [
  "name", "nameKo", "emoji", "description", "meals", "categories", "servings", "prepMinutes", "cookMinutes",
  "spicy", "ingredients", "steps", "notes", "sourceName", "sourceUrl", "imageUrl", "videoUrl", "cuisine",
];

const DRAFT_BANNERS = {
  guessed: ["🤔", "Claude had to guess some of this", "There wasn't a written recipe, so check the amounts before cooking."],
  sorted: ["📋", "We sorted your recipe", "Check the ingredients and steps, then Save."],
  partial: ["📋", "Part of the recipe was available", "Check the written details and add anything missing before cooking."],
  link: ["🔗", "Original link attached", "Name the dish and save it now. You can add ingredients and steps later."],
  photo: ["📸", "Photo attached", "Name the dish and save your screenshot. You can type the recipe later."],
  claude: ["✨", "Claude filled this in", "Have a quick look, add a photo if you like, then Save."],
};

function draftBanner(confidence) {
  const [emoji, title, text] = DRAFT_BANNERS[confidence] || DRAFT_BANNERS.claude;
  return h("section.card.banner", h("span.banner-emoji", emoji), h("div.grow", h("strong", title), h("p.muted", text)));
}

// What someone was typing, kept if they tap away before saving (until the app closes).
const unsaved = new Map();

export function viewEdit({ match, params }) {
  const existing = match?.[1] ? state.dishes.get(match[1]) : null;
  if (match?.[1] && !existing) return h("div.screen", backHeader("Oops"), h("p", "That dish isn't here anymore."));
  const draft = !existing && params.get("draft") ? state.draft : null;
  const formKey = existing ? existing.id : "new";
  if (draft) unsaved.delete("new");
  const kept = unsaved.get(formKey);
  const entry = kept || { f: structuredClone(existing || { ...blankDish(), ...(draft || {}) }), pendingPhotos: draft?.attached ? [draft.attached] : [] };
  const { f, pendingPhotos } = entry;
  const touch = () => unsaved.set(formKey, entry);
  const pendingWrap = h("div.row.wrap", pendingPhotos.map((p) => h("img.pending-photo", { src: URL.createObjectURL(p.thumb), alt: "New photo" })));

  const field = (label, input, hint) => h("label.field", h("span.field-label", label), input, hint ? h("span.hint", hint) : null);
  const text = (key, props = {}) => h("input.text", { value: f[key] || "", oninput: (e) => { f[key] = e.target.value; touch(); }, ...props });
  const area = (key, rows, props = {}) => h("textarea.text", {
    rows,
    value: Array.isArray(f[key]) ? f[key].join("\n") : f[key] || "",
    oninput: (e) => {
      f[key] = Array.isArray(f[key]) ? lines(e.target.value) : e.target.value;
      touch();
    },
    ...props,
  });

  const emojiBtn = h("button.emoji-pick", { type: "button", "aria-label": "Pick an emoji" }, f.emoji || "🍽️");
  emojiBtn.onclick = () => openSheet((close) =>
    h("div.emoji-grid", FOOD_EMOJIS.map((e) =>
      h("button.emoji-choice", { onclick: () => { f.emoji = e; emojiBtn.textContent = e; touch(); close(); } }, e))),
  { title: "Pick a picture" });

  const toggles = (key, options) => {
    const row = h("div.row.wrap");
    const draw = () => {
      clearChildren(row);
      for (const o of options) {
        const on = (f[key] || []).includes(o.key);
        row.append(chip(o.label, {
          emoji: o.emoji,
          on,
          onclick: () => {
            f[key] = on ? f[key].filter((k) => k !== o.key) : [...(f[key] || []), o.key];
            touch();
            draw();
          },
        }));
      }
    };
    draw();
    return row;
  };

  // One kind of food per dish; dishes from before kinds existed start on their best guess.
  if (!f.cuisine) f.cuisine = cuisineOf(f);
  const kindRow = h("div.row.wrap");
  const drawKinds = () => {
    clearChildren(kindRow);
    for (const c of CUISINES) {
      kindRow.append(chip(c.label, { emoji: c.emoji, on: f.cuisine === c.key, onclick: () => { f.cuisine = c.key; touch(); drawKinds(); } }));
    }
  };
  drawKinds();

  const spiceRow = h("div.row.wrap");
  const drawSpice = () => {
    clearChildren(spiceRow);
    SPICE.forEach((label, i) => spiceRow.append(chip(label, {
      emoji: i ? "🌶️".repeat(i) : "😊",
      on: (f.spicy || 0) === i,
      onclick: () => { f.spicy = i; touch(); drawSpice(); },
    })));
  };
  drawSpice();

  // One button: Android offers "Camera" or the gallery.
  const addPhotoBtn = () => h("button.btn.soft", {
    type: "button",
    onclick: async () => {
      const file = await pickImage();
      if (!file) return;
      const photo = await preparePhoto(file);
      if (existing) {
        await addPhoto(existing.id, photo);
        toast("Photo added!", { emoji: "📸" });
      } else {
        pendingPhotos.push(photo);
        touch();
        pendingWrap.append(h("img.pending-photo", { src: URL.createObjectURL(photo.thumb), alt: "New photo" }));
      }
    },
  }, "📷 Add photo");

  const save = once(async () => {
    f.name = (f.name || "").trim();
    if (!f.name) return toast("Give the dish a name first.", { emoji: "✏️" });
    f.steps = (f.steps || []).map(stripStepNumber).filter(Boolean);
    f.prepMinutes = minutes(f.prepMinutes);
    f.cookMinutes = minutes(f.cookMinutes);
    const typedLink = (f.sourceUrl || "").trim();
    f.sourceUrl = cleanLink(typedLink);
    const typedVideo = (f.videoUrl || "").trim();
    f.videoUrl = isVideoLink(typedVideo) ? cleanLink(typedVideo) : "";
    const fields = Object.fromEntries(FORM_FIELDS.map((k) => [k, f[k]]));
    if (f.videoUrl !== (existing?.videoUrl || "")) {
      fields.videoFound = false;
      fields.videoRemoved = !f.videoUrl && !!existing?.videoUrl;
    }
    let saved;
    if (existing) saved = await updateDish(existing.id, fields);
    else {
      saved = await saveDish(fields);
      for (const p of pendingPhotos) await addPhoto(saved.id, p);
    }
    if (f.sharedId) await db.removeSharedItem(f.sharedId);
    unsaved.delete(formKey);
    state.draft = null;
    const linkNote = (typedLink && !f.sourceUrl ? " (The link didn't look like a web address, so it was left out.)" : "")
      + (typedVideo && !f.videoUrl ? " (The video link wasn't YouTube, TikTok or Instagram, so it was left out.)" : "");
    toast((existing ? "Saved!" : `${saved.name} is on our menu!`) + linkNote, { emoji: existing ? "💾" : "🎉", ms: linkNote ? 5000 : 2600 });
    go(`#/dish/${saved.id}`, { replace: true });
  });

  return h("div.screen.edit",
    backHeader(existing ? "✏️ Edit dish" : "🍳 New dish", { back: "#/menu" }),
    kept
      ? h("section.card.banner",
        h("span.banner-emoji", "✏️"),
        h("div.grow", h("strong", "We kept what you were typing."), h("p.muted", "Finish it and tap Save, or start again.")),
        h("button.btn.soft", { onclick: () => { unsaved.delete(formKey); redrawScreen(); } }, "Start over"),
      )
      : null,
    !kept && draft ? draftBanner(draft.confidence) : null,
    h("section.card.form",
      h("div.form-top",
        existing ? dishArt(existing, { className: "art-sm" }) : null,
        emojiBtn,
        h("div.grow", field("Name", text("name", { placeholder: "Grandma's Japchae", autofocus: !existing && !draft }))),
      ),
      h("div.row.wrap", addPhotoBtn(), pendingWrap),
      h("span.field-label", "Good for"), toggles("meals", MEALS),
      h("div.field", h("span.field-label", "Makes (people)"), stepper(f.servings || 4, { onchange: (n) => { f.servings = n; touch(); }, max: 40, label: "Servings" })),
      field("Ingredients", area("ingredients", 8, { placeholder: "2 cups rice\n1 lb beef, sliced\n3 tbsp soy sauce" }), "One per line, amount first."),
      field("Steps", area("steps", 8, { placeholder: "Wash the rice.\nCook the beef for 5 minutes." }), "One step per line."),
      h("details.more",
        h("summary", "More details (optional)"),
        h("div.stack",
          field("Korean name", text("nameKo", { placeholder: "잡채", lang: "ko" })),
          field("Short description", text("description", { placeholder: "Chewy noodles with lots of veggies" })),
          h("span.field-label", "Where it's from"), kindRow,
          h("span.field-label", "What kind?"), toggles("categories", CATEGORIES),
          h("span.field-label", "How spicy?"), spiceRow,
          h("div.row.wrap.form-numbers",
            h("label.field.small-field", h("span.field-label", "Prep min"), text("prepMinutes", { type: "number", inputmode: "numeric", min: 0, oninput: (e) => { f.prepMinutes = minutes(e.target.value); touch(); } })),
            h("label.field.small-field", h("span.field-label", "Cook min"), text("cookMinutes", { type: "number", inputmode: "numeric", min: 0, oninput: (e) => { f.cookMinutes = minutes(e.target.value); touch(); } })),
          ),
          field("Tips", area("notes", 3, { placeholder: "Kids like it with extra sesame seeds." })),
          field("Recipe from", text("sourceName", { placeholder: "Seonkyoung Longest, Grandma…" })),
          field("Link", text("sourceUrl", { type: "url", placeholder: "https://…" })),
          field("Video link", text("videoUrl", { type: "url", placeholder: "https://youtube.com/…" }), "YouTube, TikTok or Instagram. Watch it on the dish page and while cooking."),
        ),
      ),
    ),
    h("div.save-bar", h("button.btn.primary.big.wide", { onclick: save }, "💾 Save")),
    existing
      ? h("button.btn.ghost.danger-text.center-btn", {
        onclick: async () => {
          if (!(await confirmSheet(`Delete ${existing.name} from our menu? Its photos go too.`, { yes: "Delete", danger: true }))) return;
          await deleteDish(existing.id);
          if (f.sharedId) await db.removeSharedItem(f.sharedId);
    unsaved.delete(formKey);
          toast(`${existing.name} was deleted.`, { emoji: "🗑️" });
          go("#/menu", { replace: true });
        },
      }, "🗑️ Delete this dish")
      : null,
  );
}
