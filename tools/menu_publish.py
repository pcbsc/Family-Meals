"""Prepare atomic Family Menu feed updates from public, reviewed sources."""
import concurrent.futures as cf
import datetime as dt
import json
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit

from review import PUBLISHERS, card, metadata, picture, public_link, simple_name
from scout import audit, discover, read

ROOT = Path(__file__).resolve().parents[1]
LIMITS = {"weekly": 12, "trending": 6}
FILES = ("weekly", "trending", "photos")
ALIASES = {
    'kimbap-bake': ('kimbap bake', 'gimbap bake'),
    'bulgogi-fried-rice': ('bulgogi fried rice', 'beef bulgogi fried rice'),
    'kimchi-burritos': ('kimchi fried rice burrito', 'kimchi fried rice burritos'),
}


def validate(folder):
    return dict(json.loads(subprocess.check_output(
        ['node', ROOT / 'tools/feeds.mjs', folder], text=True)))


def defaults():
    rows = {}
    for line in (ROOT / "js/recipe-photos.js").read_text().splitlines():
        if line.startswith('  ["'):
            key, src, url, *flags = json.loads(line.strip().rstrip(','))
            rows[key] = (src, url, bool(flags and flags[0]))
    if len(rows) < 314:
        raise ValueError("incomplete starter photo list")
    return rows


def get_recipe(url):
    host = urlsplit(url).netloc
    if not host or not public_link(url, host):
        raise ValueError("unexpected source")
    mime, data = read(url, 3500000, remaining=0)
    if mime not in ("text/html", "application/xhtml+xml"):
        raise ValueError("not a recipe page")
    return metadata(data, url)


def works(src):
    return audit["check"](("candidate", src, "", False)) is None


def add_recipes(mode, data, history, names, today):
    edition = data[mode]
    week = today.strftime("%G-W%V")
    if history.get(mode) == week:
        print(mode, "already published this week")
        return
    used = {x["url"].rstrip('/') for feed in data.values() for x in feed["items"]}
    used.update(url.rstrip('/') for _, url, _ in defaults().values())
    used.update(history['urls'])
    seen = set(history['names']) | {simple_name(n) for n in names.values()}
    seen.update(simple_name(r['name']) for k in LIMITS for r in data[k]['items'])
    recipes = json.loads((ROOT / "tools/adaptations.json").read_text())
    urls = [url for url in recipes if mode == 'weekly' and url.rstrip('/') not in used]
    urls.extend(discover(mode, used.copy(), today))
    selected = []
    for url in dict.fromkeys(urls):
        try:
            host = urlsplit(url).netloc
            if host not in PUBLISHERS or not public_link(url, host):
                continue
            recipe = get_recipe(url)
            key = simple_name(recipe['name'])
            if not key or key in seen:
                continue
            dish = card(recipe, url, mode, today, works)
            if mode == "weekly" and url in recipes:
                if simple_name(recipes[url]['name']) != key:
                    continue
                dish.update(recipes[url])
                del dish['publisherMethod']
            selected.append(dish)
            seen.add(key)
            print("Accepted", url)
            if len(selected) == 3:
                break
        except (OSError, ValueError, TypeError, KeyError, IndexError, AttributeError, OverflowError) as error:
            print("Skipped", url, type(error).__name__)
    if not selected:
        print(mode, "no verified additions, preserving the last edition")
        return
    history[mode] = week
    for row in edition["items"] + selected:
        history["urls"].append(row["url"].rstrip("/"))
        history["names"].append(simple_name(row["name"]))
    for k in ("urls", "names"):
        history[k] = sorted(set(history[k]))
    edition["items"] = (selected + edition["items"])[:LIMITS[mode]]
    edition["updated"] = today.isoformat()


def photo_review(data, names, today):
    base = defaults()
    entries = base.copy()
    for mode in LIMITS:
        for item in data[mode]["items"]:
            key = item['url']
            if item.get("imageUrl") or key not in entries:
                entries[key] = (item.get("imageUrl"), key, False)
            names[key] = item["name"]
    photos = data["photos"]
    patches = {p["key"]: p for p in photos["items"]}
    for key, p in patches.items():
        entries[key] = (p["imageUrl"], p["url"], p["similar"])
    todo = [(k, *v) for k, v in entries.items()]
    check = audit["check"]
    with cf.ThreadPoolExecutor(max_workers=5) as pool:
        retry = [entry for entry, issue in zip(todo, pool.map(check, todo)) if issue]
        if retry:
            time.sleep(5)
        findings = [row for row in pool.map(check, retry) if row]
    if audit["report"](todo, findings, True):
        raise RuntimeError("widespread outage, keeping current photos")

    def replace(key, src, url):
        if len(patches) >= 600 and key not in patches:
            return
        patches[key] = dict(key=key, imageUrl=src, url=url, similar=False)
        print("Photo matched", key)

    for issue in findings:
        key, url = issue[1:3]
        old, _, similar = entries[key]
        # A temporary block or timeout is not evidence that an image disappeared.
        if similar or (issue[0] != 'MISSING' and not issue[-1].startswith(('HTTP Error 404:', 'HTTP Error 410:'))):
            continue
        if key not in names or (key in base and base[key][1] != url and urlsplit(url).netloc not in PUBLISHERS):
            continue
        try:
            recipe = get_recipe(url)
            expected, actual = simple_name(names[key]), simple_name(recipe['name'])
            if not expected or expected != actual:
                continue
            replace(key, picture(recipe, url, works, exclude=old), url)
        except (OSError, ValueError, TypeError, KeyError, AttributeError):
            continue

    # Only use a verified dish's own picture for a previously approximate match.
    pending = {k: values for k, values in ALIASES.items() if k in entries and entries[k][2]}
    candidates = [r['url'] for mode in LIMITS for r in data[mode]['items']]
    if pending:
        try:
            candidates.extend(discover('weekly', set(), today))
        except RuntimeError:
            print("::warning::Could not look up additional matches.")
    for url in candidates:
        if not pending:
            break
        if urlsplit(url).netloc not in PUBLISHERS:
            continue
        slug = url.rstrip('/').split('/')[-1].replace('-', ' ').lower()
        for key, titles in list(pending.items()):
            if not any(t in slug for t in titles):
                continue
            try:
                recipe = get_recipe(url)
                if recipe['name'].lower().strip() in titles:
                    replace(key, picture(recipe, url, works), url)
                    del pending[key]
            except (OSError, ValueError, TypeError, KeyError, AttributeError):
                continue
    if list(patches.values()) != photos['items']:
        photos.update(items=list(patches.values()), updated=today.isoformat())


def build(directory, mode):
    names = validate(directory)
    data = {k: json.loads((directory / (k+'.json')).read_text()) for k in FILES}
    history_file = directory / "menu-history.json"
    history = json.loads(history_file.read_text()) if history_file.exists() else {"urls": [], "names": []}
    today = dt.datetime.now(dt.timezone.utc).date()
    if any(f['updated'] > today.isoformat() for f in data.values()):
        raise ValueError('future edition')
    if mode not in (*FILES, 'all'):
        raise ValueError('unknown job')
    for job in (FILES if mode == 'all' else [mode]):
        if job == 'photos':
            photo_review(data, names, today)
        else:
            add_recipes(job, data, history, names, today)
    for key, value in {**data, 'menu-history': history}.items():
        f = directory / (key+'.json')
        if not f.exists() and not history["urls"] and key == 'menu-history':
            continue
        if not f.exists() or json.loads(f.read_text()) != value:
            f.write_text(json.dumps(value, indent=2, ensure_ascii=False) + '\n')
    validate(directory)


if __name__ == '__main__':
    build(Path(sys.argv[1]), sys.argv[2])
