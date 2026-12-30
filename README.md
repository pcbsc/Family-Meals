# Family Menu 🍚

[Open Family Menu](https://pcbsc.github.io/Family-Meals/) in Chrome on Android. Tap **⋮ → Add to Home screen** and choose **Install** or **Create shortcut**.

Moving from the Android app? Keep it installed. In the old app, open **Today → Settings → Save backup file**. Open the web shortcut, select **Restore from file** on the welcome screen, and choose that private JSON file. Check Favorites and Week. If you already set up the web app, the same restore button is in Settings. Restoring replaces existing browser data. The two copies use separate storage. Keep using the same browser profile and keep your backup. The Claude key is excluded.

**[Menu → New](https://pcbsc.github.io/Family-Meals/#/menu?new=1)** shows weekly picks above the 13 newest starter recipes. Tap **See family recipe** for a family adaptation. Publisher cards offer **See ingredients** and a link to the full online recipe. Tap **Save to Menu** to keep a pick. Tap **Refresh** for an immediate check. The web app also checks at startup, when back online, and every six hours while in use. **Today → Trending** checks for social food trends when opened. Reader feedback refers to the linked originals. Recipes are family adaptations.

### Automatic updates

[Family Menu publishing](https://github.com/pcbsc/Family-Meals/actions/workflows/menu-bots.yml) runs entirely on standard GitHub-hosted Linux runners in this public repository. It uses the built-in temporary GitHub token and public publisher metadata. It needs no AI account, API key, paid service or always-on phone. It skips private repositories. GitHub can pause scheduled workflows on public repositories after 60 days without repository activity.

| Pacific day | UTC schedule | Task |
| --- | --- | --- |
| Monday | Monday 12:37 | Review recent recipes and publish up to three additions to Menu → New. |
| Tuesday | Tuesday 12:37 | Retry photo failures, repair confirmed missing images and look for exact matches. |
| Friday evening | Saturday 02:37 | Check for social food trends from the last 30 days. |

Open the workflow and select **Run workflow** on **main** for an extra check. Choose all, weekly, photos or trending. A repeat run will not rotate the same recipe feed twice in one UTC calendar week. The weekly list holds 12 recipes and Trending holds six. A skipped edition keeps the previous feed and date. The run summary lists changed files and the verified commit. A warning in the log can mean a publisher blocked a photo check. The job fails on widespread outages, invalid feeds or conflicting writes.

The review uses rules. It requires a rating of at least 4.5 out of 5 from at least five ratings, positive firsthand language in a high-rated review, no flagged critical feedback in the available structured reviews, a measured ingredient list, timing, servings and a working recipe image from the publisher. Trend candidates also need dated social evidence in the recipe metadata. This checks a subset of published reviews. It cannot verify a person's identity, taste the dish, visually inspect an image or independently measure social reach. Photos are linked from the source. A blocked or timed-out photo alone never triggers replacement.

New publisher recipes save the ingredient list for shopping and link to the original instructions online. Family adaptations in `tools/adaptations.json` can also include offline cooking steps. Both go through the same review. Feed requests send no favorites, photos from the family, meal plans or shopping data. Only the public catalogs change.

The workflow reads the current data branch without executing code from it, validates the result with the app's JavaScript schema and publishes a single fast-forward commit to `recipe-trends`. Changes are limited to `weekly.json`, `trending.json`, `photos.json` and the public duplicate history `menu-history.json`. Bundled copies on main provide the initial offline edition. The separate `menu-bot-tests` branch can only publish to `recipe-trends-test` through this workflow. Run `python3 -m unittest discover -s tests -p 'test_publisher.py' -b`, `npm test` and `python3 tools/check-photos.py` locally for checks.

Our family's own digital menu: every dish we love, with recipes, photos and ratings,
plus a weekly meal plan and a shopping list that makes itself. Simple enough for a
7-year-old: big pictures, big buttons, very little reading.

- **Today**: what's for breakfast, lunch, dinner and snack. When a grown-up sets out
  2–3 choices, the kids pick tonight's dinner. Every planned meal has a **🔄 Change** button
  (with a grown-up PIN, kids get **🙋 Ask for something else** instead, so a dinner that's
  already shopped for doesn't change). After dinner, **🍽️ We ate it!** opens one sheet:
  faces 😍 😋 😐 😖 for everyone, Brave Bites stickers, what got used up, leftovers for
  tomorrow's lunch or the freezer, and a note for next time ("less sugar"), which shows on
  the recipe the next time you make it.
- **Changing your mind is one tap**: tap a meal spot (or 🔄 Change) and pick one of four
  **🔄 Try something else** ideas (🎲 for more), **📆 Move it to another day** (it swaps with
  what's there), **🍱 Make extra for lunch tomorrow**, or use a **🧊 freezer meal**. Every
  change shows an **Undo** button, including filling, copying, Claude's plan and clearing
  the week. So do saving, editing or deleting a recipe, taking a wish off the list, **Done
  shopping** and **Untick all**. The recipe form has a **Cancel** button to leave without saving. A dinner cooked double takes its leftover lunch along when it moves, and takes it
  off when it's removed. An empty week offers **📋 Same as last week**. **📅 Plan it** on a
  recipe asks whether to have it instead of what's planned, or add it as a side.
- **Week**: plan seven days. Tap a spot to pick a dish, add sides, or let the kids choose.
  **✨ Fill our week** offers two choices: **Use our favorites** fills the empty spots from
  the dishes the family rates highest, picks dishes that share ingredients (and use what's
  already at home) so the shopping list stays short, and keeps the week balanced: one noodle
  and one fried dinner at most, a different protein each night, fish when there's a fish dish,
  vegetables with dinner, 40 minutes or less on school nights, and a banchan with each Korean
  dinner. It says about how many things are left to buy. **Ask Claude** builds a
  balanced, healthy week (using what's in the fridge and freezer, and everyone's allergies and
  dislikes) and finds new recipes from Seonkyoung Longest and other well-known cooks.
- **🌱 Balance Check** (off until you turn it on in Settings): every 2 weeks, Today offers a short
  report on the meals planned in the last 14 days, counted from the recipes' ingredient lists on
  the phone, with no AI: fish meals (goal: 2 a week), vegetables at dinner, salty dishes, whole
  grains, fried dinners, days with a calcium food, and dishes with added sugar. Each line shows
  the study or guideline it comes from (FDA/EPA, National Academies, KNHANES, the 2021 Korean
  dietary guidelines, the KoGES study, the BMJ, the American Heart Association, NIH), plus what
  applies to Korean ancestry (diabetes risk at a lower weight) and what doesn't (no "DNA diet").
  It counts dishes, not milligrams, and isn't medical advice. While it's on, **Use our favorites**
  leans the same way and serves **Multigrain Rice (japgokbap)** with Korean dinners that don't come
  with rice or noodles. Each phone gets its own reminder; the switch is shared through Our home.
- **🍲 Cook once, eat for days** (on unless you turn it off in Settings › Meals): like a Korean
  bapsang, **Use our favorites** cooks a Korean soup once and serves it as 🍱 leftovers at up to
  2 more dinners within 3 days, and a banchan comes back a day or two later (namul 1 day,
  braised or stir-fried 2), within the storage guide's fridge times. The first day cooks a bigger
  batch, and leftovers aren't bought again. Take the pot off and its leftovers go too.
- **🥗 Mom & Dad's diets** (Settings): a switch for each of 8 diets with published evidence:
  Mediterranean (PREDIMED, AHA), heart-healthy DASH (the DASH trial, NIH, AHA 2021), lower-carb
  (Korea's 2022 obesity/diabetes/hypertension consensus, DIETFITS), lower-fat (DIETFITS, KSSO
  2022), high-protein (a 2012 meta-analysis), faster weight loss (500–1,000 calories less a day,
  per KSSO 2020; faster only with a doctor, as in DiRECT), vegetarian (Academy of Nutrition and
  Dietetics) and cholesterol-lowering (the Portfolio diet). While one is on, Fill plans a
  separate plate for the grown-ups you pick at breakfast, lunch and dinner, fitting every diet
  that's on, often the family's own dish when it fits. The plate is sized for them, the family
  meal for everyone else, and both go on the shopping list. **Why these diets** shows each one's
  evidence with links, and why the "military" diet, time-restricted eating, very-low-calorie
  diets and the MIND diet aren't in the app. Kids are never put on a diet. It reads ingredient
  lists, can't count calories, and isn't medical advice. Six recipes were added for the diets:
  Korean Bapsang's grilled mackerel and tofu bibimbap, cauliflower-rice bibimbap bowls,
  soy-milk overnight oats from a registered dietitian, and two Skinnytaste egg breakfasts.
- **Menu**: all our dishes as picture tiles. Swipe the flag buttons to see one kind of food
  (🇰🇷 Korean, 🇺🇸 American, 🇮🇹 Italian, 🇲🇽 Mexican, 🇨🇳 Chinese, 🇯🇵 Japanese, 🇮🇳 Indian,
  🇹🇭 Thai, 🫒 Mediterranean). Each dish has servings you can change (the ingredients
  rescale), steps, tips, food photos, hearts and everyone's faces.
  Starter dishes show real food previews from external recipe publishers. Tap the photo
  credit for the original page. “Similar dish” marks a representative version. Check the
  ingredients in Family Menu for your version. Your own photos and custom image links take
  priority. External photos load on demand without a referrer and need a connection the
  first time. The browser caches recent images and shows the dish emoji when unavailable.
  The photo index is separate from the family's saved recipes and backups.
  **👩‍🍳 Cook together** shows one big step at a time with the amounts that step uses, a
  **🧒 Your job** for the kids (rinse, crack eggs, snip green onions, roll kimbap, fill mandu,
  sprinkle, be the timer captain…), a grown-up badge only for knives, the stove and the oven,
  read-aloud, and several timers at once (the rice keeps going while the next step's timer
  runs). 🔊 next to a Korean name says it in Korean.
- **🥗 Healthy · 🌶️ how spicy · ⚖️ cups or grams**: switches that change the ingredients,
  steps and shopping list. Settings sets the family's way; on a recipe, Healthy and spice are
  just for that recipe (so a kid trying 🔥 Spicy on one dish doesn't change them all). Healthy
  swaps in brown rice (not for kimbap, which needs sticky rice), low-sodium soy sauce,
  whole-wheat pasta and bread, lean meat and less sugar (a quarter less in baking, none taken
  from a glaze), and air-frying instead of deep-frying, with the frying steps rewritten.
  **Mild** leaves out gochugaru and fresh chilies, halves the gochujang, rinses the kimchi and
  uses half the spicy ramen packet; the spiciest dishes (tteokbokki, jeyuk, dakdoritang…) say
  how to make the kids' soy-sauce version. **Spicy** adds more, for kids who love it hot. If
  one person likes it mild, the steps say when to scoop out their share.
  Grams turns cups, pounds, ounces, °F and inches into grams, ml, °C and cm.
  **🖨️ Print recipe card** prints just the recipe.
- **🧊 What can we make?** (top of the Menu): tap or type what's in the fridge. It shows the
  dishes that are ready to cook, and the ones that need just a thing or two, with a button to
  put those things on the shopping list. Salt, oil, sauces and spices count as already there.
- **Shop**: one combined list of everything the week's meals need, plus any recipe you add
  with **🛒 Add to shopping list** on its page. The same ingredient from different dishes is
  one line, with the total amount and which dishes it's for, sorted by aisle (including an Asian-market
  aisle), with the cupboard basics folded away. Tick things off, or send the list to a phone.
  Things we already have are set aside under **✅ We have these** (with the day we got them);
  **🏠 Done shopping** puts everything ticked into "what we have", and after cooking you tap
  what got used up. Fresh food (veggies, meat, eggs, milk) goes back on the list after a week
  unless you say it's still there; onions don't count as green onions, nor chicken as chicken
  broth. Things you type in are sorted into their aisle. Leftover lunches and freezer meals
  aren't shopped for twice.
- **📱 Sync two phones** combines favorites, meal plans and shopping lists automatically
  even if the phones open at different times with online sync. No signup or Firebase setup is needed. See
  [Our home on two phones](#our-home-on-two-phones) below.
- **📖 Our cookbook** (Menu → Our cookbook): every dish on our menu as a book, by meal, with a
  contents page and each recipe cooked our way. Print it or save it as a PDF to keep or send.
- **🏅 Brave Bites**: a sticker chart for trying foods. Kids learn to like a food by tasting it
  again and again (in studies, about a dozen tiny tastes, each with a sticker). So a grown-up
  picks one or two **Brave Foods** per kid, and every try earns an animal sticker, up to 12 per
  food. A dish tried for the very first time earns one too. Ten stickers and **🏆 they pick a
  dinner**.
- **🍽️ Food for each person** (Settings → 🍽️ next to a name): allergies, dislikes, how spicy,
  and foods they always eat. A dish with an allergy gets a red warning (sauces count: soy
  sauce and gochujang have wheat and soy), and the fill buttons, ideas, the kids' wish screen
  and Claude never pick it. A dislike says to serve it on the side.
- **📆 Calendar**: Week → ⋯ → **Put our dinners on the calendar** makes a calendar file that
  Google Calendar, Apple Calendar or Outlook can add.
- **Add a dish**: paste a link (recipe sites, Instagram, TikTok, YouTube), snap a photo
  of a cookbook page or a screenshot, paste a caption, or write our own.
- **📺 Videos**: a dish can have a YouTube, TikTok or Instagram video. It plays right on the
  dish page, and in **Cook together** the 📺 button keeps it above the steps while you cook.
- **📚 How long does food last?** (Menu, and the fridge screen): 104 foods, from apples to
  kimchi, gochujang, tteok and banchan, each with how long it keeps in the fridge, freezer and
  pantry, how to store and freeze it, why (kid-friendly), and how to tell it's gone bad, with
  sources (USDA FoodKeeper/FoodSafety.gov, FDA, university extension services; Korean makers and
  cooks for Korean foods). Most were looked up twice, separately, and use the more cautious
  official time where sources disagree. Plus the food safety rules every family should know
  (the 2-hour rule, 40°F/0°F, reheating to 165°F, thawing) and **🎮 Where does it go?**, a quiz
  for kids. "What we have" now uses each food's own shelf life ("good till Thu"), **Done
  shopping** shows where everything goes, recipes say how long their leftovers keep, frozen
  meals show a best-by date, and Today has a **💡 Did you know?** food fact.
- **🙋 I want to eat…**: kids make wishes from a dozen big pictures (or say it with 🎤 where
  the browser can listen), and the grown-ups see them when planning.

It starts with 314 family recipes, 148 of them with a cooking video. These include Korean and
Korean-American favorites, with 114 Korean dishes (bulgogi, japchae, tteokbokki, rosé tteokbokki, dakgangjeong,
budae jjigae, jjimdak, mandu, gyeran jjim, kimbap, sundubu jjigae, cheesy dak galbi, bossam,
galbitang, jangjorim, egg bread, rice cake skewers, fish cake soup…), 25 Korean fusion favorites
(bulgogi tacos, kimchi quesadillas, kimchi mac & cheese, Spam musubi, kimbap bake, kimchi omurice,
Korean chicken sandwiches, bulgogi cheesesteaks, gochujang wings, gochujang
salmon…), and 51 spicy dishes for kids who like the heat. Plus 5-minute breakfasts and lunches
(bagels and cream cheese, egg and cheese bagels, avocado toast, overnight oats, bagel pizzas, tuna
sandwiches, sliders, Caesar wraps), 30-minute dinners, and snacks and treats. There are also
American family dinners (turkey chili, mac & cheese, fish sticks, banana oat muffins…),
Italian (lasagna, meatballs, minestrone, pesto pasta), Mexican (enchiladas, burrito bowls,
tortilla soup, guacamole), Chinese (egg fried rice, beef & broccoli, potstickers, tomato &
egg), Japanese (katsu, oyakodon, curry rice, miso soup), Indian (mild butter chicken, dal,
chana masala), Thai (pad thai, satay, yellow curry) and Mediterranean (souvlaki, falafel,
shakshuka), plus 7 dishes that went viral on TikTok and Instagram that home cooks tested and
liked. If you already use the app, new recipes and videos appear on their own the next time
it opens (dishes you deleted stay deleted, and a video you took off stays off).

---

## 1. Put it online (once, about 2 minutes)

The app is a website that installs on the tablet like a real app. GitHub hosts it for free,
but only for **public** repositories (private ones need a paid plan).

1. On GitHub, open this repository → **Settings**. At the bottom of the **General** page,
   under **Danger Zone**, choose **Change visibility → Make public**.
2. Still in **Settings**, open **Pages** (left side).
3. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
4. Set **Branch** to **main** and the folder to **/ (root)**, then **Save**.
5. Wait a minute or two. The address appears at the top of that page:
   **https://pcbsc.github.io/Family-Meals/**

Only the app's code is public. Your recipes, photos, ratings and Claude key stay on
your own device and are never uploaded to GitHub.

## 2. Install it on the Android tablet or phone

1. Open **https://pcbsc.github.io/Family-Meals/** in **Chrome**.
2. Tap the **⋮** menu → **Install app** (on some phones it's **Add to Home screen**).
   The app may also offer an **Install** button on its Today screen.
3. Open **Family Menu** from the home screen and follow the welcome steps: family
   names and faces, then the starter dishes.

### Or: the real Android app

There is also a proper Android app (an APK) that you install like any other app. It works
the same as the website, plus: it opens straight from the app drawer, reads recipes aloud with Android's own voice, keeps
the screen on while cooking, and saves backups and calendar files through Android's share
sheet (pick **Drive**, **Gmail** or **Files**).

1. On the phone or tablet, open
   **https://github.com/pcbsc/Family-Meals/releases/download/app-latest/family-menu.apk**
   in Chrome and download it.
2. Tap the downloaded file. Android asks to allow installs from Chrome the first time:
   tap **Settings → Allow from this source**, go back, then **Install**.
3. If **Play Protect** warns that it doesn't recognize the app, tap **More details →
   Install anyway**. It warns because the app isn't from the Play Store.

To update, download and install the same link again. Your recipes stay. Every change pushed
to this repository builds a new version (see the **Actions** tab).

**Moving from the website to the app:** the app keeps its own copy of everything, separate
from the website. In the website version, tap **⚙️ → 💾 Save backup file**. Then in the
app, tap **⚙️ → 📂 Restore from file** and paste your Claude key again (keys aren't in
backups).

**About the signing key:** Android only installs an update if it's signed with the same key
as the first install, so the key is kept in this repository
(`android/app/family-menu.keystore`). Because the repository is public, anyone could sign an
app with it. Only install Family Menu from the link above.

## 3. Turn on Claude (recommended)

Claude is the AI helper that turns links, Instagram/TikTok posts and photos into recipe
cards, and plans the week. It needs a key from an Anthropic account:

1. Go to **https://console.anthropic.com** and sign in (or sign up).
2. Under **Billing**, add a little credit. $5 lasts a long time.
3. Under **API keys**, create a key and copy it.
4. In Family Menu tap **⚙️** (top right of Today) → paste the key under
   **✨ Claude** → **Save & test**.

**Cost:** about 10–15¢ to import a recipe, a few cents to find a video, and 25–40¢ to plan
a week that includes new dishes from the web. "Use our favorites" and everything else are
free and work offline (videos need the internet).

The key is saved only on this device. It isn't put in backup files, and it's only ever
sent to Claude.

**What Claude sees:** the link, caption or photo you import. When finding a video: the
dish's name, description and ingredients. When planning a week: your
dish names and ratings, the food notes in Settings, and the family's first names (so the
plan can say who asked for what). Nothing else is sent to Claude.

## Adding a recipe: copy and paste

1. Copy a recipe from a website, a caption or a note: its name, ingredients and directions.
   On a website, the **Print** or **Jump to recipe** view is easiest to copy.
2. In Family Menu, go to **Menu → ➕ Add** and paste it (or tap **📋 Paste**).
3. The app fills in the recipe by itself: the name, servings, ingredients, steps and any
   notes. Headings like "Ingredients" and "Directions" help, but lists without them work too.
4. Check it, fix anything that's off, and tap **💾 Save**.

It's all done on the phone, free, with no Claude key needed.

**Just a link?** The app can't open web pages itself, so it says how to copy the recipe, or
you can save just the link (a video link becomes the dish's video). For an **Instagram Reel**,
tap **Read the Reel's caption for free** once; after that, a pasted Reel link fills in from its
public caption. You can turn this off in **Settings → Instagram recipes**. Microlink sees your
IP address and the post's public embed address, nothing else, and free limits apply. Private
posts, redirect links and recipes only spoken in the video can't be read: paste the written
caption or type the missing parts.

## Videos

- **Starter recipes** come with a video: the creator's own TikTok for the trending dishes, and
  a YouTube video from a well-known cook (Maangchi, Natasha's Kitchen, Made With Lau, Just One
  Cookbook, Rick Bayless, Hot Thai Kitchen…) for the rest.
- **Recipes from a video** (a TikTok, Instagram reel or YouTube link) keep that video
  automatically. Recipes from a website keep the creator's video when the page has one, and
  if there's no Instagram or TikTok video, Claude looks for a YouTube one.
- **Any other dish:** open it and tap **📺 Add a video** (at the bottom). Then either
  **✨ Find one for me** (Claude searches YouTube, TikTok and Instagram and picks a good one
  from a well-known cook), or **🔎 Look on YouTube**, tap **Share → Copy link** on the video
  you like, come back and paste it. You can also paste a link into **Video link** in Edit.
- **While cooking:** in **Cook together**, tap **📺** at the top. The video stays above the
  steps while you swipe through them; tap 📺 again to hide it.
- To change or remove a video, tap **Change** next to it.

Only a YouTube preview picture loads before you tap ▶ (TikTok and Instagram show a plain
▶ until then), and videos need the internet. A
short TikTok share link (vm.tiktok.com/…) opens in TikTok instead of playing in the app.
For a starter recipe, the video is the creator's version, so their amounts may differ a little.

## Our home on two phones

[Open phone sync](https://pcbsc.github.io/Family-Meals/#/settings?sync=1) from a phone that has
finished setup. You can also tap **Settings → Sync two phones**.

**Before pairing**, back up each phone. For an Android APK, choose **Settings → Save backup file**
and then **Restore from file** in the web version on that same phone. Check Favorites before
removing anything. A restore replaces that browser's local data and disconnects it from sync.

### Online sync at different times (optional, free, no account)

If you already paired with direct sync, use **Settings → Manage phone sync → Turn on online sync**
on each phone. Keep your current invite. The update leaves direct-only pairings unchanged until you opt in.

For a new pairing, choose **Create online link** on just one phone. Send it privately to the
other phone and tap **Join this phone** there, or paste it under **I have a link** in your shortcut.
Use the same week start on both phones. Each phone keeps a local copy. Edits sync while
online and the app checks again when it opens or returns to the foreground. The other phone
can be closed. Wait for **Saved online** after edits. That means a relay accepted the update,
not that the other phone has already read it. If you closed too quickly or were offline,
open the editing phone again online so it can finish.

Both modes combine favorites, the kids' wishes, grocery items, checkmarks, foods already at home and meal slots.
The app includes recipe details for shared items. On the first merge the inviting phone wins
ties for a meal slot. Later edits to the same item use the newer timestamp. Keep clocks automatic.
Family profiles, personal notes, photos, PINs, ratings and API keys stay local.

Online mode uses public Nostr relays at relay.primal.net and relay.nostr.com. Each phone
publishes a replaceable NIP-78 snapshot (kind 30078). The browser derives separate storage
encryption and signing keys from a random 256-bit invite secret. It encrypts with AES-GCM
before upload and verifies the signature and encryption tag on receipt. The invite secret
is in the URL fragment and is excluded from app backups. Treat the link like a password.
Anyone with the link can read and edit the shared data. Relays see network addresses, an opaque
public ID, timing and sizes. Anyone can copy the ciphertext. Events request expiry in 30 days,
and active phones renew older snapshots on connection. Public relays can lose, retain or
refuse data. Deletion cannot be guaranteed. Use local backups. No family data is written to GitHub.

To stop new uploads switch both phones to direct sync or disconnect both. If an invite leaks,
disconnect both and create a new link. Previously uploaded copies could still be read with the old link.

### Direct sync (free, no online storage)

1. On one phone choose **Direct sync only → Create private link** and send the link privately.
2. On the other phone open it in the browser that holds your favorites and tap **Join this phone**.
   In an existing shortcut or downloaded copy, use **Sync two phones → I have a link** to paste it.
3. Keep both apps open online until both show **Both phones are up to date**. They reconnect
   automatically on subsequent visits. Close extra copies. Use the same week start on both phones.

PeerJS Cloud handles discovery and Google STUN helps establish direct WebRTC connections.
They can see network addresses. The phones encrypt payloads with AES-GCM using a random key
from the invite fragment. No cloud database or TURN relay is used. Treat the invite like a
password. Disconnect on both phones to retire it. The key is excluded from backups.

There is no background delivery while a phone is closed. Some mobile, VPN and guest networks
block direct connections. Try a normal home Wi-Fi network. Free signaling availability can vary.
Until connected, each phone keeps its edits locally.

### Optional advanced Firebase sharing

For existing Firebase users, this option remains under Settings. It uses a separate setup,
checks for changes about every 20 seconds while visible and checks shopping ticks every six
seconds while Shop is open. Disconnect your existing phone link before switching.

The first phone shares its recipes, favorites, photos, meal plans, groceries, wishes, family
profiles, food notes and preferences. The second phone contributes its own recipes, favorites,
extra groceries and non-overlapping plans. For a meal planned on both phones, the inviting
phone's version wins at pairing. Check shared family and allergy settings before cooking.
Later changes to the same record use the newer timestamp. The PIN and Claude key stay separate.
The join link and Firebase sign-in tokens are excluded from new backups.

#### Firebase setup

1. In [Firebase](https://console.firebase.google.com/), create a **new** project on the free
   **Spark** plan. Skip Analytics, billing and trials. No payment method is needed. Free quotas
   apply. If a limit is reached, sync can pause until the quota resets.
2. Under **Authentication → Get started → Sign-in method**, enable **Anonymous** and save.
3. In **Firestore Database**, create the **Standard** default database in production mode.
   Choose a region near you.
4. In this new database only, open **Rules**, replace the contents with the rules below and
   **Publish**. You can also tap **Copy Firestore rules** inside the app under **Free setup**.

   ```
   rules_version = '2';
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
   }
   ```

5. In **Project settings → General → Your apps**, register a Web app (</>). Skip Hosting.
   Copy the public `apiKey` and `projectId` into the first phone's setup form. No private key
   or Google password goes into Family Menu.
6. Tap **Share our home** once. When the upload finishes, use **Send the join link** privately.
   On the other phone, open the invite in the same browser used for Family Menu and tap **Join**.
   Do not start a second home.

Anyone with the private link can read and edit this home. Keep the link private. **Stop sharing**
disconnects this browser. Existing invites remain valid and the Firebase project retains its data.
To revoke access to the old home, disable access to it in the project's Firestore rules.

**Set up sharing before this update?** Your shopping list keeps working. To share the whole home,
paste the new rules above (step 4), then tap **🏠 Share our whole home** in Settings and send
the new join link.

## Grown-up PIN

In **⚙️ Settings → 🔒 Grown-up PIN**, set a 4-digit PIN. Then Settings, editing,
deleting and clearing the week ask for it. If you forget it, tap **Forgot the PIN?** on the
PIN screen and answer the sum it shows; that removes the PIN. Kids can still look at everything, cook along,
rate, wish, add photos and pick dinner.

## Backups (important)

Because everything lives on the device, save a backup now and then:
**⚙️ Settings → 💾 Save backup file**. It saves one file (with all recipes and photos)
to Downloads. Keep a copy in Google Drive or email it to yourself. To move to a new
tablet, install the app there and use **📂 Restore from file**. The app reminds you
monthly.

## About the recipes

The starter recipes are home-style versions written for this app. The **✨ Ideas from famous cooks**
list (Menu → ➕ Add) has a tab for each kind of food:

- **🔥 Trending**: dishes that went viral on TikTok and Instagram, each with a one-line note
  on what people who made them said. The notes come from published taste tests and
  reviews (Good Morning America, The Kitchn, Food52, Time Out, food bloggers), not from
  reading the comments on the posts themselves.
- **🇰🇷 Korean**: Seonkyoung Longest, Korean Bapsang, Maangchi, My Korean Kitchen, Kimchimari,
  Beyond Kimchee, Aaron and Claire and Chef Chris Cho.
- **🌮 Korean fusion**: Korean-American mash-ups from My Korean Kitchen, Kimchimari, Judy Joo,
  Beyond Kimchee, Korean Bapsang, Aaron and Claire and Seonkyoung Longest.
- **🇺🇸 American**: Natasha's Kitchen, Once Upon a Chef, Sally's Baking Addiction and Super
  Healthy Kids.
- **🇮🇹 🇲🇽 🇨🇳 🇯🇵 🇮🇳 🇹🇭 🫒**: Inspired Taste, Rick Bayless, Budget Bytes, Just One Cookbook,
  RecipeTin Japan, Hebbars Kitchen, Hot Thai Kitchen, Marion's Kitchen and The Mediterranean
  Dish.

When you tap **Add**, Claude reads that page and saves a copy on your device for your
family to cook from, with a link back to the creator. Please visit their sites; their
videos are wonderful to watch together.

---

## For developers

A static web app with no build step. Open `index.html` through any web server.

| Path | What it is |
|---|---|
| `index.html`, `styles.css` | Page shell and all styles |
| `js/app.js` | Starts the app and routes `#/screens` |
| `js/views/*.js` | One file per screen (`fridge.js` is "What can we make?" and the freezer, `stickers.js` is Brave Bites) |
| `js/store.js` | In-memory data plus saving to IndexedDB |
| `js/components.js`, `js/ui.js` | Shared pieces: tiles, sheets, PIN pad, photos |
| `js/recipe.js` | Ingredient parsing, servings scaling, shopping list, timers, what-can-we-make matching, healthy swaps, spice levels, metric |
| `js/planner.js` | Dates, the no-AI "Use our favorites", "Try something else" ideas, the calendar file |
| `js/share.js` | The shared shopping list (Firebase Auth and Firestore over plain REST) |
| `js/ai.js` | Claude: recipe import, finding videos and week planning |
| `js/video.js` | Turns YouTube / TikTok / Instagram / Vimeo links into players |
| `js/seed.js`, `js/seed-fusion.js` | Starter recipes (in batches; batch 4 is Korean and Korean fusion) and the "Ideas from famous cooks" list |
| `sw.js`, `manifest.webmanifest` | Offline support and the Android share target |
| `img/canva/` | Pictures from our Canva design "Family Menu phone app screens": the tomato mascot, animal stickers, meal and button icons |
| `vendor/` | The official Anthropic SDK bundled as one module |
| `js/storage.js`, `js/storage-data.js`, `js/views/keep.js` | The food storage guide: matching ingredient names to it, the data with sources, and the guide screen and quiz |
| `js/native.js` | In the Android app only: files, sharing, reading aloud and keep-awake through Capacitor plugins, and posts shared from other apps |
| `android/`, `capacitor.config.json` | The Android app ([Capacitor](https://capacitorjs.com)) |
| `.github/workflows/android.yml` | Builds and signs the APK on every push to `main` and publishes it as the `app-latest` release |

```sh
npm install        # dev tools only: esbuild, Playwright, the SDK source
npm test           # unit tests, including fuzz tests (3,000 random inputs each)
npm run fuzz       # the fuzz tests with 30,000 inputs each
npm run lint       # eslint (installed separately)
npm run e2e        # drives the app in Chromium with Claude's API mocked
npm run vendor     # rebuild vendor/anthropic-sdk.mjs and the font after an upgrade
npm run icons      # re-render icons/*.png from icons/icon.svg
npm run serve      # http://localhost:8080
npm run www        # copy the files in sw.js's APP_FILES into www/ for the app
npm run android:sync   # www/ plus `cap sync`; then `cd android && ./gradlew assembleRelease`
```

Claude calls go from the browser straight to the API with the family's key
(`dangerouslyAllowBrowser`), because there is no server. They use `claude-opus-5-6`
(falling back to `claude-opus-5-5` for an account that can't use it; 5.6 needs the Claude
account's standard 30-day data retention) with adaptive thinking, the `web_fetch` /
`web_search` server tools (`_20260318`) and a strict client tool that returns the
structured result. They stream Claude's short progress notes to the waiting screen
(`thinking.display: "updates"`), cache the instructions and tools across steps, handle
`pause_turn` and `schema_enforcement_failed`, retry when the result is incomplete, and
opt into server-side fallbacks (`fallbacks: "default"`) in case a request is
declined. If you add a file the app needs offline, list it in `APP_FILES` in `sw.js`
and bump `VERSION`.

Video players can only come from the sites in `PLAYER_ORIGINS` (`js/video.js`), which must
match `frame-src` in the page's Content-Security-Policy (a unit test checks). Player links are
rebuilt from the parsed video id, never copied from what was pasted. Claude's "find a video"
answer is only accepted if that video was in its web-search results. To add starter recipes,
add them to a new batch in `js/seed.js` and raise `LATEST_STARTER_BATCH`; families who
use the starter menu get the new batch once.
