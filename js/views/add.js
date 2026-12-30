// Add: paste a recipe and the app fills in the form to check and save, or
// write our own. Edit: the recipe form.
import { h, toast, openSheet, confirmSheet, preparePhoto, pickImage, imageForClaude, clearChildren, once } from "../ui.js";
import { MEALS, CATEGORIES, CUISINES, SPICE, cuisineOf } from "../seed.js";
import { parseRecipeText, stripStepNumber, cleanLink, findLink } from "../recipe.js";
import { autoReels, setAutoReels, captionTarget, lookupNotice, parseReelCaption, publicCaption } from "../reels.js";
import { isVideoLink, videoInfo } from "../video.js";
import { state, blankDish, saveDish, updateDish, deleteDish, addPhoto, go, redrawScreen } from "../store.js";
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
export async function runImport({ url = "", text = "", imageFile = null }) {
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
    state.draft = { ...result.recipe, confidence: result.confidence };
    go("#/new?draft=1");
  } catch (err) {
    await progress.close();
    if (err.message !== "Stopped.") toast(err.message, { emoji: "😕", ms: 6000 });
  } finally {
    importing = false;
  }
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

// Sorts pasted text both ways (recipe pages and social captions) and keeps
// whichever found more.
function sortRecipe(text) {
  const a = parseRecipeText(text);
  const b = parseReelCaption(text);
  const found = (r) => r.ingredients.filter((x) => !x.endsWith(":")).length + r.steps.length;
  return found(b) > found(a) ? { ...b, name: b.name || a.name, notes: a.notes } : a;
}
const foundAny = (r) => r.ingredients.length > 0 || r.steps.length > 0;

/** Paste a recipe and the app fills in the recipe form, ready to check and save. No Claude needed. */
export function viewAdd({ setCleanup }) {
  const status = h("div.add-status", { role: "status", "aria-live": "polite" });
  let reading = null;
  setCleanup?.(() => reading?.abort());
  let before = 0;
  const box = h("textarea.text", {
    rows: 8,
    placeholder: "Paste a recipe here: its name, ingredients and directions",
    "aria-label": "Recipe",
    // Pasting (or a keyboard's clipboard button) fills in the recipe straight away.
    oninput: (e) => {
      status.replaceChildren();
      const grew = box.value.length - before;
      before = box.value.length;
      if (e.inputType === "insertFromPaste" || grew > 40) fill(true);
    },
  });

  function open({ url, video, site }, r, sorted) {
    state.draft = {
      ...blankDish(), ...r, servings: r.servings || state.settings.servings,
      name: r.name || (site ? `${site} recipe` : ""),
      sourceName: site, sourceUrl: url, videoUrl: video ? url : "",
      confidence: sorted ? (r.ingredients.length && r.steps.length ? "sorted" : "partial") : url ? "link" : "sorted",
    };
    go("#/new?draft=1");
  }

  // Just a link: say how to get the recipe's words, or keep the link on its own.
  function onlyLink(post, reel) {
    const offerReel = reel && !autoReels();
    status.replaceChildren(
      h("p", "That's only a link. Open it, copy the recipe (the ingredients and directions), and paste that here."),
      h("div.row.wrap",
        offerReel ? h("button.btn.soft.small", { onclick: () => { setAutoReels(true); fill(); } }, "Read the Reel's caption for free") : null,
        h("button.btn.ghost.small", { onclick: () => open(post, blankDish(), false) }, "Save just the link")),
      offerReel ? h("p.tip", lookupNotice) : null,
    );
  }

  async function fill(pasted = false) {
    const text = box.value.trim();
    if (!text) return toast("Paste a recipe first.", { emoji: "📋" });
    if (reading) return;
    const post = readPost(text);
    let r = sortRecipe(post.caption);
    // A Reel link on its own: its public caption may have the recipe.
    const reel = post.video?.site === "instagram" ? captionTarget(post.video) : "";
    if (!foundAny(r) && reel && autoReels()) {
      status.replaceChildren(h("p", "Reading the Reel's caption…"));
      const task = (reading = new AbortController());
      const timer = setTimeout(() => task.abort(), 12000);
      try {
        const caption = await publicCaption(reel, task.signal);
        if (caption) r = sortRecipe(caption);
      } catch {
        // Falls through to the tip below.
      } finally {
        clearTimeout(timer);
        if (reading === task) reading = null;
      }
      if (!box.isConnected) return;
      status.replaceChildren();
    }
    if (foundAny(r)) return open(post, r, true);
    if (post.url && post.caption.length < 30) return onlyLink(post, reel);
    if (pasted) {
      status.replaceChildren(h("p", "Couldn't find ingredients or directions in that. Paste the whole recipe, or tap Fill in the recipe to type the rest yourself."));
      return;
    }
    // Nothing to sort: the words go in the notes, to type up.
    open(post, { ...blankDish(), notes: post.caption }, false);
  }

  const paste = async () => {
    try {
      const value = (await navigator.clipboard.readText()).trim();
      if (!value) throw new Error("Empty");
      box.value = value;
      before = value.length;
      fill(true);
    } catch {
      box.focus();
      toast("Press and hold in the box, then tap Paste.", { emoji: "📋" });
    }
  };

  return h("div.screen.add",
    backHeader("➕ Add a dish", { back: "#/menu" }),
    h("section.card.add-card",
      h("div.row.wrap", h("h2.grow", "Paste a recipe"), h("button.btn.soft.small", { onclick: paste }, "📋 Paste")),
      box,
      status,
      h("button.btn.primary.big.wide", { onclick: () => fill() }, "📝 Fill in the recipe"),
      h("p.tip", "Copy a recipe from a website, a caption or a note, with its ingredients and directions, and paste it here. The app fills in the recipe for you to check and save."),
    ),
    h("div.add-choices",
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
    // What it was before, for Undo.
    const before = existing ? structuredClone(Object.fromEntries([...FORM_FIELDS, "videoFound", "videoRemoved"].map((k) => [k, existing[k]]))) : null;
    if (existing) saved = await updateDish(existing.id, fields);
    else {
      saved = await saveDish(fields);
      for (const p of pendingPhotos) await addPhoto(saved.id, p);
    }
    unsaved.delete(formKey);
    state.draft = null;
    const linkNote = (typedLink && !f.sourceUrl ? " (The link didn't look like a web address, so it was left out.)" : "")
      + (typedVideo && !f.videoUrl ? " (The video link wasn't YouTube, TikTok or Instagram, so it was left out.)" : "");
    const undo = existing
      ? async () => { await updateDish(existing.id, before); redrawScreen(); toast("Changes undone.", { emoji: "↩️" }); }
      : async () => { await deleteDish(saved.id); go("#/add", { replace: true }); toast(`${saved.name} was taken off the menu.`, { emoji: "↩️" }); };
    toast((existing ? "Saved!" : `${saved.name} is on our menu!`) + linkNote, {
      emoji: existing ? "💾" : "🎉", ms: linkNote ? 8000 : 6000, action: { label: "Undo", onclick: undo },
    });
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
    h("div.save-bar.row",
      // Cancel: leave without saving anything.
      h("button.btn.soft.big", {
        onclick: () => {
          unsaved.delete(formKey);
          state.draft = null;
          go(existing ? `#/dish/${existing.id}` : draft ? "#/add" : "#/menu", { replace: true });
        },
      }, "Cancel"),
      h("button.btn.primary.big.grow", { onclick: save }, "💾 Save")),
    existing
      ? h("button.btn.ghost.danger-text.center-btn", {
        onclick: async () => {
          if (!(await confirmSheet(`Delete ${existing.name} from our menu? Its photos go too.`, { yes: "Delete", danger: true }))) return;
          const putBack = await deleteDish(existing.id);
          unsaved.delete(formKey);
          toast(`${existing.name} was deleted.`, {
            emoji: "🗑️", ms: 8000,
            action: { label: "Undo", onclick: async () => { await putBack?.(); go(`#/dish/${existing.id}`); toast(`${existing.name} is back.`, { emoji: "↩️" }); } },
          });
          go("#/menu", { replace: true });
        },
      }, "🗑️ Delete this dish")
      : null,
  );
}
