// Settings (grown-ups only, behind the PIN if one is set) and the first-run
// welcome that sets up the family and the starter menu.
import { h, toast, confirmSheet, downloadFile, clearChildren, openSheet, confetti, once, unlockGrownUp } from "../ui.js";
import { autoReels, setAutoReels, lookupNotice } from "../reels.js";
import { dateKey, weekStart } from "../planner.js";
import { MEALS, AVATARS, STARTER_DISHES, LATEST_STARTER_BATCH } from "../seed.js";
import { SPICE_LEVELS } from "../recipe.js";
import { state, saveSettings, addStarterDishes, addNewStarters, loadAll, go, refresh, db, cookPrefs } from "../store.js";
import { grownUp, backHeader, stepper, chip, icon } from "../components.js";
import { balanceCard } from "./balance.js";
import { dietCard } from "./diets.js";
import { shareConfig, validSetup, newFamilyId, joinLink, parseJoin, startList, readList, forgetToken } from "../share.js";
import { switchMode, onlineSync, pairPhones, paired, invite, readInvite, watchPair, reconnect, disconnectPair } from "../pair.js";
import { startHome, joinHome, syncNow, homeStatus, onHomeStatus } from "../home.js";

/** Healthy swaps, spice level and units: the same switches as on every recipe. */
function cookWayCard() {
  const box = h("div.stack");
  const draw = () => {
    clearChildren(box);
    const p = cookPrefs();
    const set = async (patch) => { await saveSettings(patch); draw(); };
    box.append(
      h("span.field-label", "Healthy swaps (brown rice, less sugar, low-sodium soy sauce…)"),
      h("div.row.wrap", chip("Healthy", { emoji: "🥗", on: p.healthy, onclick: () => set({ healthy: !p.healthy }) })),
      h("span.field-label", "How spicy we like it"),
      h("div.row.wrap", SPICE_LEVELS.map((l) => chip(l.label, { emoji: l.emoji, on: p.spice === l.key, onclick: () => set({ spice: l.key }) }))),
      h("span.field-label", "Amounts"),
      h("div.row.wrap",
        chip("Cups & pounds", { emoji: "🥄", on: !p.metric, onclick: () => set({ metric: false }) }),
        chip("Grams & ml", { emoji: "⚖️", on: p.metric, onclick: () => set({ metric: true }) }),
      ),
    );
  };
  draw();
  return h("section.card",
    h("h2", "🍳 How we cook"),
    h("p.muted", "Every recipe and the shopping list follow these. You can also change them on any recipe."),
    box,
  );
}

const RULES_HELP = "Check Anonymous sign-in and publish the rules from Free setup below.";
export const FIREBASE_RULES = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /families/{family} {
      function invited() {
        return request.auth != null && family.matches('[A-Za-z0-9]{32}');
      }
      allow get, create, update: if invited();
      match /home/{item} {
        allow get, list, create, update: if invited();
      }
    }
  }
}`;

function setupGuide() {
  const rules = h("textarea.text", { rows: 5, readOnly: true, "aria-label": "Firestore rules", value: FIREBASE_RULES,
    onfocus: (e) => e.target.select() });
  return h("details.sync-guide",
    h("summary", "Free setup · first phone only"),
    h("div.stack",
      h("p", "1. Create a new project in the ",
        h("a", { href: "https://console.firebase.google.com/", target: "_blank", rel: "noopener noreferrer" }, "Firebase console"),
        ". Stay on Spark. Skip Analytics, trials and billing. If you reach a payment prompt, stop."),
      h("p", "2. Open Authentication → Get started → Sign-in method. Enable Anonymous and save."),
      h("p", "3. In Firestore Database, create the Standard (default) database in production mode. Choose a nearby location."),
      h("p", "4. In this new database only, replace the Rules tab contents with these rules and tap Publish."),
      rules,
      h("button.btn.soft", { onclick: async () => {
        try {
          await navigator.clipboard.writeText(FIREBASE_RULES);
          toast("Rules copied");
        } catch {
          rules.focus();
          rules.select();
          toast("Use Copy on the selected rules");
        }
      } }, "Copy Firestore rules"),
      h("p", "5. In Project settings → General → Your apps, register a Web app (</>). Skip Hosting. Copy apiKey and projectId into the two boxes below. Never paste a password or a service account key."),
      h("p.muted.small", "Free daily limits apply. Sync can pause if you reach them. Spark requires no payment details."),
    ));
}

function homeLine(st) {
  if (st.problem === "denied") return RULES_HELP;
  if (st.problem === "offline") return "📡 Offline. Changes will go across when this phone is back online.";
  if (!st.lastSync) return "⏳ Getting in step…";
  const mins = Math.round((Date.now() - st.lastSync) / 60000);
  return `✅ In step ${mins < 1 ? "just now" : `${mins} min ago`}${st.waiting ? ` · ${st.waiting} change${st.waiting === 1 ? "" : "s"} waiting` : ""}.`;
}

/**
 * Our home: both grown-ups' phones share the menu, photos, plan, wishes, the
 * shopping list and the family's settings, through the family's own free
 * Firebase project. (Older setups share only the shopping list.)
 */
function shareCard(setCleanup) {
  const box = h("div.stack");
  let stopListening = () => {};
  setCleanup(() => stopListening());
  const shareHome = async (status) => {
    status.textContent = "🏠 Sharing our home… (this can take a minute the first time)";
    try {
      forgetToken();
      const sent = await startHome();
      confetti(["🏠", "🍲", "🎉"]);
      toast(`Our home is shared: ${sent} things went across.`, { emoji: "🏠", ms: 5000 });
      return true;
    } catch (err) {
      status.textContent = `❌ ${err.status === 403 || err.status === 400 ? RULES_HELP : "Couldn't reach Firebase. Check the internet and try again."}`;
      return false;
    }
  };
  const sendLink = async (link, home) => {
    try {
      if (navigator.share) {
        await navigator.share(home
          ? { title: "Join our home", text: "Open this to share our Family Menu: the menu, plan and shopping list.", url: link }
          : { title: "Join our shopping list", text: "Open this to share our Family Menu shopping list:", url: link });
      } else {
        await navigator.clipboard.writeText(link);
        toast("Link copied! Send it to the other phone.", { emoji: "📋" });
      }
    } catch (err) {
      if (err?.name !== "AbortError") toast("Copy the link from the box above.", { emoji: "📋" });
    }
  };
  const draw = (note = "") => {
    stopListening();
    clearChildren(box);
    const cfg = shareConfig();
    if (cfg) {
      const link = joinLink(cfg);
      const canInvite = cfg.home || cfg.role !== "member";
      const status = h("p.muted.small", { role: "status" }, note);
      const line = h("p.home-status");
      if (cfg.home) {
        const show = () => (line.textContent = homeLine(homeStatus()));
        show();
        stopListening = onHomeStatus(show);
      }
      box.append(...[
        h("p", cfg.home
          ? "🏠 Our home is shared. Favorites, recipes, photos, plans, wishes, groceries and family settings sync about every 20 seconds while open, and again when you return."
          : cfg.role === "member"
            ? "✅ This phone uses the family's shared shopping list."
            : "✅ The shopping list is shared. Open this link on the other phone to join:"),
        cfg.home ? line : null,
        canInvite ? h("input.text", { value: link, readonly: true, "aria-label": "Join link", onfocus: (e) => e.target.select() }) : null,
        h("div.row.wrap",
          canInvite ? h("button.btn.primary", { onclick: () => sendLink(link, cfg.home) }, "📤 Send the join link") : null,
          cfg.home ? h("button.btn.soft", { onclick: async () => { await syncNow(); draw(); } }, "🔄 Check now") : null,
          h("button.btn.ghost", {
            onclick: async () => {
              const q = cfg.home ? "Disconnect this phone? Recipes and plans stay here. Pending changes and the shared list may be lost. The invite link will still work." : "Stop sharing the shopping list on this phone?";
              if (!(await confirmSheet(q, { yes: "Stop sharing" }))) return;
              forgetToken();
              await saveSettings({ share: null });
              draw();
            },
          }, "Stop sharing"),
        ),
        !cfg.home && cfg.role !== "member" ? h("div.stack.home-upgrade",
          h("p", "🏠 Want the whole home on both phones? The menu, photos, plan and wishes too, not just the list."),
          h("button.btn.primary", {
            onclick: once(async () => {
              await saveSettings({ share: { ...cfg, home: true } });
              if (await shareHome(status)) draw();
              else {
                await saveSettings({ share: { ...shareConfig(), home: false } });
                draw(status.textContent);
              }
            }),
          }, "🏠 Share our whole home"),
        ) : null,
        status,
        setupGuide(),
        h("p.muted.small", "Anyone with the link can see and change what's shared, so only send it to family. The Claude key and the grown-up PIN stay on each phone."),
      ].filter(Boolean));
      return;
    }
    let apiKey = "";
    let projectId = "";
    const status = h("p.muted.small", { role: "status" });
    box.append(
      h("p", "Sync favorites, meal plans and groceries. This also shares recipes, photos, wishes, family profiles and food notes through your Firebase project."),
      h("p.muted.small", "First, back up both phones. If you have an Android backup, restore it before pairing. Already have a private invite? Open it on the second phone and tap Join."),
      setupGuide(),
      h("label.field", h("span.field-label", "Web API key"),
        h("input.text", { autocomplete: "off", placeholder: "AIza…", oninput: (e) => (apiKey = e.target.value.trim()) })),
      h("label.field", h("span.field-label", "Project ID"),
        h("input.text", { autocomplete: "off", placeholder: "our-family-menu", oninput: (e) => (projectId = e.target.value.trim()) })),
      status,
      h("button.btn.primary", {
        onclick: once(async () => {
          if (paired()) { status.textContent = "Disconnect direct sync first."; return; }
          if (!validSetup(apiKey, projectId)) {
            status.textContent = "❌ That doesn't look like a Firebase web API key and project ID.";
            return;
          }
          status.textContent = "Setting up…";
          const cfg = { apiKey, projectId, familyId: newFamilyId(), role: "owner", home: false };
          await saveSettings({ share: cfg });
          try {
            forgetToken();
            const last = await startList(cfg, dateKey(weekStart(new Date(), state.settings.weekStartsOn)));
            await saveSettings({ share: { ...shareConfig(), last, home: true } });
          } catch (err) {
            await saveSettings({ share: null });
            status.textContent = `❌ ${err.status === 403 || err.status === 400 ? RULES_HELP : err.message}`;
            return;
          }
          // The list works even with older rules; the whole home needs the newest ones.
          if (await shareHome(status)) draw();
          else {
            await saveSettings({ share: { ...shareConfig(), home: false } });
            draw(`${status.textContent} For now, only the shopping list is shared.`);
          }
        }),
      }, "🏠 Share our home"),
    );
  };
  draw();
  return h("section.card", h("h2", "🏠 Our home on two phones"), box);
}

// ---------- Joining another phone's list ----------

export function viewJoin({ params }) {
  const cfg = parseJoin(params);
  const body = h("div.stack");
  if (!cfg) {
    body.append(h("div.empty-state", h("div.huge-emoji", "🤔"), h("p", "This join link looks broken. Ask for a new one."),
      h("button.btn.primary", { onclick: () => go("#/today", { replace: true }) }, "🏠 Go home")));
  } else {
    const status = h("p.muted", { role: "status" });
    const restore = h("div.stack",
      h("p.muted.small.center", "Moving from the Android app? To keep its favorites, restore its backup here before joining."),
      h("button.btn.soft.wide", { onclick: () => restoreBackup(() => {
        restore.remove();
        status.textContent = "Backup restored. Tap Join to combine your favorites.";
      }) }, "📂 Restore from file"));
    body.append(
      h("div.huge-emoji.center", cfg.home ? "🏠" : "📱"),
      h("h1.center", cfg.home ? "Join our home?" : "Join the family shopping list?"),
      h("p.big-text.center", cfg.home
        ? "Both phones will share favorites, recipes, photos, plans, wishes, groceries, family profiles and food notes. Your favorites are combined. If both planned the same meal, the inviting phone’s choice wins."
        : "This phone will see the same list and ticks as the planning phone."),
      h("p.muted.small.center", `Only join an invite you trust. This sends shared data to ${cfg.projectId}. Anyone with the link can view and edit it.`),
      cfg.home && !state.settings.onboarded ? restore : null,
      status,
      h("button.btn.primary.big.wide", {
        onclick: once(async () => {
          if (!(await grownUp())) return;
          if (paired()) { status.textContent = "Disconnect direct sync first."; return; }
          const previous = shareConfig();
          if (previous && (previous.familyId !== cfg.familyId || previous.projectId !== cfg.projectId || previous.apiKey !== cfg.apiKey)) {
            status.textContent = "Already linked to another home. Stop sharing in Settings before switching.";
            return;
          }
          if (previous && (previous.home || !cfg.home)) return go("#/today", { replace: true });
          status.textContent = cfg.home ? "🏠 Joining… (this can take a minute the first time)" : "Joining…";
          await saveSettings({ share: { ...cfg, home: false, role: "member" } });
          forgetToken();
          try {
            const list = await readList(cfg);
            if (!list) throw Object.assign(new Error("gone"), { status: 404 });
            await saveSettings({ share: { ...state.settings.share, last: list, home: !!cfg.home } });
            if (cfg.home) {
              const { got, waiting } = await joinHome();
              // The family and menu came across, so this phone is ready to use.
              if (!state.settings.onboarded && (state.settings.members || []).length) {
                await saveSettings({ onboarded: true, onboardedAt: Date.now(), starterBatch: LATEST_STARTER_BATCH });
              }
              confetti(["🏠", "🎉"]);
              toast(waiting ? "Joined. Some changes are waiting to send. Check Settings → Sync two phones." : `Welcome home! ${got} things came across.`, { emoji: "🏠", ms: 5000 });
              go(state.settings.onboarded ? "#/today" : "#/welcome", { replace: true });
              return;
            }
            confetti(["🛒", "🎉"]);
            if (state.settings.onboarded) go("#/shop", { replace: true });
            else {
              // A brand-new phone: set up the family and menu next. The list stays joined.
              toast("Joined! Now let's set up this phone.", { emoji: "📱" });
              go("#/welcome", { replace: true });
            }
          } catch (err) {
            await saveSettings({ share: previous });
            forgetToken();
            status.textContent = err.status === 404 ? "❌ That isn't there anymore. Ask for a new link."
              : err.status === 403 || err.status === 400 ? "❌ Firebase said no. Check the rules (see the README)."
                : "❌ Couldn't reach it. Check the internet and try again.";
            refresh();
          }
        }),
      }, "✅ Join"),
      h("button.btn.ghost.wide", { onclick: () => go("#/today", { replace: true }) }, "Not now"),
    );
  }
  return h("div.screen.join", body);
}

const relayNote = () => h("p.muted.small", "Online sync stores encrypted updates on public Nostr relays. Anyone can copy the encrypted data. Only people with your private link can read and change it. Keep the link private.");
const privacy = () => h("details",
  h("summary", "What gets shared?"),
  h("p.muted", "Favorites, meal plans, shopping lists, foods marked as already at home and the recipe details needed for those items. Photos, profiles, personal notes, ratings, PINs and API keys stay on this device."),
  h("p.muted", "Online sync uses relay.primal.net and relay.nostr.com. Relays see connection addresses, timing, size and a random public ID. Updates request expiry after 30 days, but copies may persist or disappear sooner. Use backups."),
  h("p.muted", "Direct sync uses PeerJS and Google STUN for discovery. Both apps must be open. Your food data goes directly between phones."));
function directCard(setCleanup) {
  const line = h("p.home-status", { role: "status" });
  const note = h("p.muted.small", { role: "status" });
  const heading = h("h2", paired() ? onlineSync() ? "☁️ Online sync" : "📱 Direct sync" : "Sync on your own schedule");
  const description = h("p", "Share favorites, meal plans and shopping lists for free. Online sync picks up changes even when you open the app at different times.");
  if (paired()) {
    setCleanup(watchPair(value => { if (line.textContent !== value) line.textContent = value; }));
    const link = invite();
    const send = async () => {
      try {
        if (navigator.share) return await navigator.share({ title: "Family Menu", url: link });
        await navigator.clipboard.writeText(link);
        note.textContent = "Link copied. Send it privately to the other phone.";
      } catch (err) {
        if (err.name !== "AbortError") note.textContent = "Select the link below and copy it.";
      }
    };
    return h("section.card.stack", heading, line,
      onlineSync() ? h("p", "Each phone checks for changes when you open the app. Wait for “Saved online” before closing after an edit. Both phones need online sync turned on.") : [
        h("p", "Sync at different times with your existing link. Turn on online sync once on each phone."),
        relayNote(),
        h("button.btn.primary.wide", { onclick: once(async () => { await switchMode(true); refresh(); }) }, "Turn on online sync"),
      ],
      link ? [
        h("p", "Send this link privately. On the second phone, open it in the browser you use for Family Menu and tap Join this phone."),
        h("button.btn.primary.wide", { onclick: send }, navigator.share ? "Send private link" : "Copy private link"),
        h("input.text", { value: link, readOnly: true, "aria-label": "Private pairing link", onfocus: e => e.target.select() }),
        note,
      ] : null,
      onlineSync() ? relayNote() : h("p.muted", "Changes stay on this phone while you’re apart. They sync next time both apps are open and connected. If needed, try the same Wi-Fi and close duplicate tabs."),
      privacy(),
      h("button.btn.soft.wide", { onclick: reconnect }, onlineSync() ? "Sync now" : "Reconnect now"),
      onlineSync() ? h("button.btn.ghost.wide", { onclick: once(async () => {
        if (!(await confirmSheet("Switch both phones separately. This stops new online uploads here. Existing encrypted copies can remain on relays.", { yes: "Use direct sync" }))) return;
        await switchMode(false);
        refresh();
      }) }, "Switch to direct sync") : null,
      h("button.btn.ghost.wide", { onclick: async () => {
        if (!(await confirmSheet("Stop syncing on this phone? Saved meals and lists stay here. Disconnect both phones to stop future sharing. Old encrypted copies may remain.", { yes: "Disconnect" }))) return;
        await disconnectPair();
        refresh();
      } }, "Disconnect this phone"));
  }
  const field = h("input.text", { placeholder: "Paste the private link", "aria-label": "Private link from other phone", autocomplete: "off" });
  return h("section.card.stack", heading, description,
    h("p.muted", "No account or Firebase setup. Your favorites combine. For a meal already planned on both phones, the inviting phone’s choice wins."),
    h("p.muted.small", "Moving from Android? Restore your backup before pairing. Only send your link to someone you trust."),
    relayNote(), privacy(),
    h("button.btn.primary.wide", { onclick: once(async () => {
      try { await pairPhones(undefined, true); refresh(); }
      catch (err) { note.textContent = err.message; }
    }) }, "Create online link"),
    h("details", h("summary", "I have a link"),
      h("div.stack", field, h("button.btn.soft.wide", { onclick: () => {
        const secret = readInvite(field.value);
        if (!secret) { note.textContent = "Paste the full Family Menu invite link."; return; }
        go("#/pair?k=" + secret + (field.value.trim().endsWith("&mode=online") ? "&mode=online" : ""), { replace: true });
      } }, "Open invitation"))),
    h("details", h("summary", "Direct sync only"), h("div.stack",
      h("p", "No online storage. Both apps must be open together."),
      h("button.btn.soft.wide", { onclick: once(async () => {
        try { await pairPhones(); refresh(); }
        catch (err) { note.textContent = err.message; }
      }) }, "Create private link"))),
    note);
}

export function viewPair({ params }) {
  const online = params.get("mode") === "online";
  const secret = readInvite("#/pair?k=" + (params.get("k") || ""));
  history.replaceState(null, "", "#/pair");
  const note = h("p.muted", { role: "status" });
  const cancel = h("button.btn.ghost.wide", { onclick: () => go("#/today", { replace: true }) }, "Go home");
  if (!secret || paired() || shareConfig()) return h("div.screen.join", h("div.stack",
    h("h1", "Phone sync"), h("p", !secret ? "Open the complete private invitation again." : "This phone is already linked. Manage the connection in Settings."), cancel));
  const restore = h("button.btn.soft.wide", { onclick: () => restoreBackup(() => {
    restore.remove();
    note.textContent = "Backup restored. You can now join.";
  }) }, "Restore Android backup first");
  return h("div.screen.join", h("div.stack",
    h("div.huge-emoji.center", "📱"), h("h1.center", "Sync with this family?"),
    h("p", "Only join someone you trust. Both phones can edit favorites, meal plans and shopping lists."),
    online ? [h("p", "Online sync checks for changes whenever you open the app. The other phone can be closed."), relayNote()] : h("p", "Direct sync needs both apps open together."),
    h("p.muted", "Your favorites combine. If you both planned the same meal, the inviting phone’s choice wins."),
    privacy(), state.settings.onboarded ? null : restore, note,
    h("button.btn.primary.wide", { onclick: once(async () => {
      if (!(await grownUp())) return;
      try {
        note.textContent = "Preparing this phone…";
        if (!state.settings.onboarded) {
          await addStarterDishes();
          await saveSettings({ onboarded: true, onboardedAt: Date.now(), starterBatch: LATEST_STARTER_BATCH });
        }
        await pairPhones(secret, online);
        go("#/settings?sync=1", { replace: true });
      } catch (err) { note.textContent = err.message; }
    }) }, "Join this phone"), cancel));
}

function avatarPicker(current, onPick) {
  openSheet((close) =>
    h("div.emoji-grid", AVATARS.map((a) =>
      h(`button.emoji-choice${a === current ? ".on" : ""}`, { onclick: () => { onPick(a); close(); } }, a))),
  { title: "Pick a face" });
}

/**
 * Someone's food: allergies (warned about everywhere, never picked by the
 * fill buttons or Claude), dislikes, how spicy, and foods they always eat.
 */
function foodSheet(member, onSaved) {
  const m = { ...member };
  openSheet((close) => {
    const spiceRow = h("div.segmented", { role: "group", "aria-label": "How spicy" });
    const drawSpice = () => {
      clearChildren(spiceRow);
      for (const [key, label] of [["", "Family way"], ["mild", "😊 Mild"], ["medium", "🌶️ Medium"], ["spicy", "🔥 Spicy"]]) {
        spiceRow.append(h(`button.seg${(m.spice || "") === key ? ".on" : ""}`, {
          "aria-pressed": String((m.spice || "") === key),
          onclick: () => { m.spice = key; drawSpice(); },
        }, label));
      }
    };
    drawSpice();
    const field = (key, label, placeholder) => [
      h("label.field-label", { for: `food-${key}` }, label),
      h(`input.text#food-${key}`, { value: m[key] || "", placeholder, maxlength: 160, oninput: (e) => (m[key] = e.target.value) }),
    ];
    return h("div.stack",
      ...field("allergies", "⚠️ Allergies", "Like: peanuts, egg, shellfish"),
      h("p.muted.small", "Dishes with these get a red warning, and \"Fill our week\", the ideas and Claude never pick them. Sauces count too: soy sauce and gochujang have wheat and soy."),
      ...field("dislikes", "🙅 Doesn't like", "Like: mushrooms, cilantro"),
      ...field("safeFoods", "😋 Always eats", "Like: rice, eggs, cucumber"),
      h("p.muted.small", "Brave Bites suggests serving these next to a new food."),
      h("label.field-label", "🌶️ How spicy"),
      spiceRow,
      h("p.muted.small", "Mild for someone in a spicy family? Cook-along says when to scoop out their share."),
      h("button.btn.primary.wide", {
        onclick: async () => {
          const clean = (t) => String(t || "").split(/[,;\n]/).map((x) => x.trim()).filter(Boolean).join(", ");
          const patch = { allergies: clean(m.allergies), dislikes: clean(m.dislikes), safeFoods: clean(m.safeFoods), spice: m.spice || "" };
          await saveSettings({ members: state.settings.members.map((x) => (x.id === member.id ? { ...x, ...patch } : x)) });
          await close();
          onSaved?.();
        },
      }, "Save"),
    );
  }, { title: `🍽️ ${member.name}'s food` });
}

/** "⚠️ peanuts · 🙅 mushrooms · 😊 mild" under someone's name. */
function foodSummary(m) {
  const bits = [m.allergies && `⚠️ ${m.allergies}`, m.dislikes && `🙅 ${m.dislikes}`, m.spice && { mild: "😊 mild", medium: "🌶️ medium", spicy: "🔥 spicy" }[m.spice]].filter(Boolean);
  return bits.length ? h("p.muted.small.food-summary", bits.join(" · ")) : null;
}

function familyEditor({ onChange } = {}) {
  const wrap = h("div.stack");
  const draw = () => {
    clearChildren(wrap);
    const list = state.settings.members;
    list.forEach((m, i) => {
      const update = async (patch) => {
        const members = state.settings.members.map((x, j) => (j === i ? { ...x, ...patch } : x));
        await saveSettings({ members });
        onChange?.();
      };
      wrap.append(h("div.member-row",
        h("button.avatar-btn.small", { "aria-label": "Change face", onclick: () => avatarPicker(m.avatar, async (a) => { await update({ avatar: a }); draw(); }) },
          h("span.avatar.lg", m.avatar)),
        h("input.text.grow", { value: m.name, "aria-label": "Name", placeholder: "Name", onchange: (e) => update({ name: e.target.value.trim() || "Someone" }) }),
        h(`button.chip${m.kid ? ".on" : ""}`, { onclick: async () => { await update({ kid: !m.kid }); draw(); } }, m.kid ? "🧒 Kid" : "🧑 Grown-up"),
        h("button.icon-btn", { "aria-label": `${m.name}'s food: allergies, likes, spice`, onclick: () => foodSheet(m, () => { onChange?.(); draw(); }) }, "🍽️"),
        h("button.icon-btn", {
          "aria-label": `Remove ${m.name}`,
          onclick: async () => {
            await saveSettings({ members: state.settings.members.filter((_, j) => j !== i) });
            onChange?.();
            draw();
          },
        }, "✕"),
      ), ...[foodSummary(m)].filter(Boolean));
    });
    wrap.append(h("button.btn.soft", {
      onclick: async () => {
        const used = new Set(list.map((m) => m.avatar));
        const avatar = AVATARS.find((a) => !used.has(a)) || "🙂";
        await saveSettings({ members: [...state.settings.members, { id: db.newId("m-"), name: "Kid", avatar, kid: true }] });
        onChange?.();
        draw();
        wrap.querySelectorAll("input")[list.length]?.focus();
      },
    }, "➕ Add someone"));
  };
  draw();
  return wrap;
}

function pinSheet() {
  let pin = "";
  openSheet((close) =>
    h("div.stack",
      h("p", "A 4-digit PIN keeps Settings, editing and deleting for grown-ups. Kids can still look, cook, rate, wish and pick dinner."),
      h("input.text.pin-input", { type: "password", inputmode: "numeric", maxlength: 4, autofocus: true, placeholder: "••••", oninput: (e) => (pin = e.target.value.replace(/\D/g, "")) }),
      h("button.btn.primary.wide", {
        onclick: async () => {
          if (pin.length !== 4) return toast("Use exactly 4 numbers.", { emoji: "🔢" });
          await saveSettings({ pin });
          // They just typed it: setting a PIN shouldn't lock them out of the screen they're on.
          unlockGrownUp();
          await close();
          toast("PIN saved. Don't forget it!", { emoji: "🔒" });
          refresh();
        },
      }, "Save PIN"),
    ),
  { title: "🔒 Grown-up PIN" });
}

const saveBackup = once(async () => {
  const data = await db.exportAll();
  downloadFile(`family-menu-backup-${dateKey(new Date())}.json`, JSON.stringify(data));
  await saveSettings({ lastBackupAt: Date.now() });
  toast("Backup saved to Downloads. Keep it somewhere safe (like Google Drive).", { emoji: "💾", ms: 5000 });
  refresh();
});

function restoreBackup(afterRestore) {
  const input = h("input", { type: "file", accept: "application/json,.json", style: { display: "none" } });
  input.onchange = async () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const when = data.savedAt ? new Date(data.savedAt).toLocaleString() : "an unknown date";
      if (!(await confirmSheet(`Replace the recipes and settings in this copy of Family Menu with the backup from ${when}? Restoring disconnects phone sync.`, { yes: "Restore", danger: true }))) return;
      await db.importAll(data);
      if (paired()) await disconnectPair();
      await loadAll();
      await addNewStarters();
      toast("Backup restored!", { emoji: "✅" });
      if (typeof afterRestore === "function") afterRestore();
      else if (location.hash === "#/welcome" && state.settings.onboarded) go("#/today", { replace: true });
      else refresh();
    } catch (err) {
      toast(err.message || "That file couldn't be read.", { emoji: "😕", ms: 5000 });
    }
  };
  document.body.append(input);
  input.click();
}

// The sections people come here for most, as a row of buttons that stays on screen.
const JUMPS = [["Our family", "Family"], ["Meals", "Meals"], ["How we cook", "Cooking"], ["Mom & Dad's diets", "Diets"],
  ["Balance Check", "Balance"], ["Food notes", "Food notes"], ["Claude (AI", "Claude"], ["Backup", "Backup"], ["More", "More"]];

function withJumps(screen) {
  const cards = [...screen.querySelectorAll(":scope > section.card")];
  const nav = h("nav.jump-nav", { "aria-label": "Settings sections" });
  for (const [match, label] of JUMPS) {
    const card = cards.find((c) => c.querySelector(":scope > h2")?.textContent.includes(match));
    if (!card) continue;
    card.id ||= "set-" + label.toLowerCase().replace(/\W+/g, "-");
    nav.append(h("button.jump", { onclick: () => card.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }) }, label));
  }
  screen.firstElementChild.after(nav);
  return screen;
}

export async function viewSettings({ params, setCleanup }) {
  if (!(await grownUp())) {
    go("#/today", { replace: true });
    return null;
  }
  if (params.get("sync") === "1") return h("div.screen.settings", backHeader("Sync phones", { back: "#/today" }), shareConfig() ? shareCard(setCleanup) : directCard(setCleanup));
  const s = state.settings;
  let key = s.apiKey;
  const keyStatus = h("p.muted.small", s.apiKey ? "✅ A key is saved on this device." : "No key yet.");

  const mealRow = h("div.row.wrap");
  const drawMeals = () => {
    clearChildren(mealRow);
    for (const m of MEALS) {
      const on = state.settings.meals.includes(m.key);
      mealRow.append(chip(m.label, {
        emoji: m.emoji,
        on,
        onclick: async () => {
          const meals = on ? state.settings.meals.filter((k) => k !== m.key) : MEALS.map((x) => x.key).filter((k) => k === m.key || state.settings.meals.includes(k));
          if (!meals.length) return toast("Keep at least one meal.", { emoji: "☝️" });
          await saveSettings({ meals });
          drawMeals();
        },
      }));
    }
  };
  drawMeals();

  const weekRow = h("div.row.wrap");
  const drawWeek = () => {
    clearChildren(weekRow);
    weekRow.append(
      chip("Sunday", { on: state.settings.weekStartsOn === 0, onclick: async () => { await saveSettings({ weekStartsOn: 0 }); drawWeek(); } }),
      chip("Monday", { on: state.settings.weekStartsOn === 1, onclick: async () => { await saveSettings({ weekStartsOn: 1 }); drawWeek(); } }),
    );
  };
  drawWeek();

  return withJumps(h("div.screen.settings",
    backHeader("⚙️ Settings", { back: "#/today" }),
    h("button.btn.soft.wide", { onclick: () => go("#/settings?sync=1") }, paired() || shareConfig() ? "📱 Manage phone sync" : "📱 Sync two phones"),

    h("section.card", h("h2", "👨‍👩‍👧 Our family"), h("p.muted", "Everyone gets a face for rating dishes and making wishes."), familyEditor()),

    h("section.card",
      h("h2", "🍽️ Meals"),
      h("span.field-label", "We plan"), mealRow,
      h("span.field-label", "Usually cooking for (people)"),
      stepper(s.servings, { max: 20, label: "Servings", onchange: (n) => saveSettings({ servings: n }) }),
      h("span.field-label", "Our week starts on"), weekRow,
      h("span.field-label", "Cook once, eat for days"),
      h("p.muted.small", "Fill our week cooks a Korean soup once and has it again at up to 2 more dinners in the next 3 days, and banchan comes back the next day. Leftovers aren't bought twice."),
      h("button.btn.soft.wide", { role: "switch", "aria-checked": String(s.cookOnce !== false), onclick: async (e) => {
        const on = state.settings.cookOnce === false;
        await saveSettings({ cookOnce: on });
        e.currentTarget.setAttribute("aria-checked", String(on));
        e.currentTarget.textContent = on ? "Cook once: on" : "Cook once: off";
      } }, s.cookOnce !== false ? "Cook once: on" : "Cook once: off"),
    ),

    cookWayCard(),
    balanceCard(),
    dietCard(),
    h("section.card",
      h("h2", "Instagram recipes"),
      h("p.muted", "Read ingredients and steps from Reel captions on this phone. " + lookupNotice),
      h("button.btn.soft.wide", { role: "switch", "aria-checked": String(autoReels()), onclick: (e) => {
        const on = !autoReels();
        if (!setAutoReels(on)) return toast("Couldn’t save the setting on this phone.");
        e.currentTarget.setAttribute("aria-checked", String(on));
        e.currentTarget.textContent = on ? "Auto-import on" : "Auto-import off";
      } }, autoReels() ? "Auto-import on" : "Auto-import off"),
    ),
    paired() ? null : shareConfig() ? shareCard(setCleanup) : h("details", h("summary", "Advanced Firebase sharing"), shareCard(setCleanup)),

    h("section.card",
      h("h2", "🥗 Food notes for Claude"),
      h("label.field", h("span.field-label", "Allergies, dislikes, spice level"),
        h("textarea.text", { rows: 3, value: s.foodNotes, placeholder: "No peanuts. Our 7-year-old likes spicy food. Dad doesn't eat mushrooms.", onchange: (e) => saveSettings({ foodNotes: e.target.value }) })),
      h("label.field", h("span.field-label", "What we like to eat"),
        h("textarea.text", { rows: 3, value: s.cuisineMix, onchange: (e) => saveSettings({ cuisineMix: e.target.value }) })),
    ),

    h("section.card",
      h("h2", "✨ Claude (AI helper)"),
      h("p", "Claude turns links, Instagram and TikTok posts, and photos into recipes, and plans the week. It needs a key from your Anthropic account:"),
      h("ol.small-list",
        h("li", "Go to ", h("a", { href: "https://console.anthropic.com/settings/keys", target: "_blank", rel: "noopener" }, "console.anthropic.com"), " and sign in (or sign up)."),
        h("li", "Add a little credit under Billing ($5 lasts a long time)."),
        h("li", "Create an API key, copy it, and paste it here."),
      ),
      h("input.text", { type: "password", value: key, placeholder: "sk-ant-…", autocomplete: "off", "aria-label": "Claude API key", oninput: (e) => (key = e.target.value.trim()) }),
      keyStatus,
      h("div.row.wrap",
        h("button.btn.primary", {
          onclick: async () => {
            keyStatus.textContent = "Checking…";
            try {
              const { testKey } = await import("../ai.js");
              if (key) await testKey(key);
              await saveSettings({ apiKey: key });
              keyStatus.textContent = key ? "✅ The key works and is saved on this device." : "Key removed.";
              if (key) confetti(["✨", "🎉"]);
            } catch (err) {
              keyStatus.textContent = `❌ ${err.message}`;
            }
          },
        }, "Save & test"),
        s.apiKey ? h("button.btn.ghost", { onclick: async () => { await saveSettings({ apiKey: "" }); refresh(); } }, "Remove key") : null,
      ),
      h("p.muted.small", "Typical cost: about 10–15¢ to import a recipe and 25–40¢ to plan a week with new dishes. The key never leaves this device except to talk to Claude, and isn't included in backups."),
      h("p.muted.small", "What Claude sees: the link, text or photo you import. When planning: your dish names and ratings, the food notes above, and the first names of the family (so it can say who asked for what)."),
    ),

    h("section.card",
      h("h2", "🔒 Grown-up PIN"),
      h("p.muted", s.pin ? "A PIN is set. Settings, editing and deleting ask for it." : "No PIN yet. Anyone can open Settings and edit dishes."),
      h("div.row.wrap",
        h("button.btn.soft", { onclick: pinSheet }, s.pin ? "Change PIN" : "Set a PIN"),
        s.pin ? h("button.btn.ghost", { onclick: async () => { await saveSettings({ pin: "" }); refresh(); } }, "Remove PIN") : null,
      ),
    ),

    h("section.card",
      h("h2", "💾 Backup"),
      h("p", "Save a backup before pairing or restoring. Keep it private. After restoring a backup, reconnect using your private join link."),
      h("p.muted.small", s.lastBackupAt ? `Last backup: ${new Date(s.lastBackupAt).toLocaleDateString()}` : "No backup yet."),
      h("div.row.wrap",
        h("button.btn.primary", { onclick: saveBackup }, "💾 Save backup file"),
        h("button.btn.soft", { onclick: restoreBackup }, "📂 Restore from file"),
      ),
    ),

    h("section.card",
      h("h2", "🧰 More"),
      h("div.button-list",
        h("button.btn.soft", {
          onclick: async () => {
            const n = await addStarterDishes();
            toast(n ? `Added ${n} starter dishes.` : "All the starter dishes are already here.", { emoji: "📖" });
          },
        }, "📖 Add the starter dishes again"),
        h("button.btn.danger", {
          onclick: async () => {
            if (!(await confirmSheet("Erase ALL dishes, photos and plans on this device? This can't be undone. Save a backup first!", { yes: "Erase everything", danger: true }))) return;
            if (paired()) await disconnectPair();
            for (const store of ["dishes", "photos", "plan", "wishes", "shopping", "settings"]) await db.clear(store);
            await loadAll();
            go("#/welcome", { replace: true });
          },
        }, "🗑️ Erase everything"),
      ),
    ),
    h("p.muted.small.center", "Family Menu · made for our family · ", h("a", { href: "https://github.com/pcbsc/Family-Meals#readme", target: "_blank", rel: "noopener" }, "help")),
  ));
}

// ---------- First run ----------

export function viewWelcome({ params }) {
  const body = h("div.welcome-body");
  const stepHello = () => {
    clearChildren(body);
    body.append(
      h("div.intro",
        h("div.intro-art", icon("mascot-cheer"), icon("star-gold"), icon("heart")),
        h("h1", "Welcome to ", h("span", "Family Menu!")),
        h("p", "Pick meals together, make a shopping list and cook your family favorites."),
        h("div.intro-features", [["calendar", "Plan"], ["cart", "Shop"], ["chef-kids", "Cook"]].map(
          ([art, label]) => h("div", icon(art), label))),
        h("button.btn.primary.big.wide", { onclick: stepFamily }, "Let's set up  →"),
        !state.settings.onboarded && h("div.restore-first",
          h("button.btn.soft.wide", { onclick: restoreBackup }, "📂 Restore from file"),
          h("p.muted.small", "Moving from the Android app? Choose the JSON backup you saved in Settings to bring your favorites along.")),
      ),
    );
  };
  const stepFamily = async () => {
    if (!state.settings.members.length) {
      await saveSettings({
        members: [
          { id: db.newId("m-"), name: "Mom", avatar: "👩", kid: false },
          { id: db.newId("m-"), name: "Dad", avatar: "👨", kid: false },
          { id: db.newId("m-"), name: "Kiddo", avatar: "🧒", kid: true },
        ],
      });
    }
    clearChildren(body);
    body.append(
      h("div.step-note", "1 of 2 · Your family"),
      h("h1", "Who eats with us?"),
      h("p.muted", "Change the names and tap a face to pick a different one."),
      familyEditor(),
      h("button.btn.primary.big.wide", { onclick: stepMenu }, "Next ▶"),
    );
  };
  const stepMenu = () => {
    clearChildren(body);
    const korean = STARTER_DISHES.filter((d) => d.cuisine === "korean" || d.cuisine === "fusion").length;
    const finish = once(async (withStarters) => {
      const people = state.settings.members.length;
      await saveSettings({
        onboarded: true, onboardedAt: Date.now(), starterBatch: LATEST_STARTER_BATCH, braveTries: state.settings.braveTries || [],
        servings: people >= 2 ? people : state.settings.servings,
      });
      if (withStarters) await addStarterDishes();
      confetti();
      go("#/today", { replace: true });
    });
    body.append(
      h("div.step-note", "2 of 2 · Recipes"),
      h("h1", "Start with some dishes?"),
      h("p.big-text", `Explore ${STARTER_DISHES.length} recipes from around the world, including ${korean} Korean and Korean-American favorites. Many have cooking videos.`),
      h("button.btn.primary.big.wide", { onclick: () => finish(true) }, "✅ Yes, add them"),
      h("button.btn.ghost.wide", { onclick: () => finish(false) }, "No thanks, we'll add our own"),
    );
  };
  stepHello();
  return h("div.screen.welcome", body);
}
