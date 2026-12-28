"""Review publisher recipe metadata. No secrets, family data, AI or external packages."""
import datetime as dt
import html
import json
import re
from html.parser import HTMLParser
from urllib.parse import urlsplit

PUBLISHERS = {
    "mykoreankitchen.com": "My Korean Kitchen",
    "www.koreanbapsang.com": "Korean Bapsang",
    "christieathome.com": "Christie at Home",
    "www.justonecookbook.com": "Just One Cookbook",
    "www.recipetineats.com": "RecipeTin Eats",
    "kalejunkie.com": "Kalejunkie",
    "nomadette.com": "Nomadette",
    "www.skinnytaste.com": "Skinnytaste",
    "www.spendwithpennies.com": "Spend With Pennies",
}
COOKED = re.compile(r"\b(?:made (?:it|this|these|them|the|for)|we made|i made|i (?:cooked|baked|tried|used)|turned out|worked (?:great|exactly)|will make (?:it |this )?again|my (?:family|kids|husband|wife) loved|i have been making)\b", re.I)
LIKED = re.compile(r"\b(?:love[d]?|amazing|delicious|fantastic|perfect(?:ly)?|great|wonderful|yummy|excellent|enjoyed|tasty|a hit|outstanding|so good|flavou?rful)\b", re.I)
NEGATIVE = re.compile(r"\b(?:not (?:very |that |so )?(?:good|great|delicious|tasty|a hit)|too (?:salty|sweet|dry|spicy)|raw (?:inside|in the middle)|undercooked|unsafe|food poisoning|got sick|disappoint\w*|inedible|awful|terrible|(?:didn.t|did not) (?:work|like|love|enjoy)|not delicious|not tasty|never again|bland|burnt)\b", re.I)
UNTESTED = re.compile(r"\b(?:haven.t|have not|not yet|can't wait|can’t wait|going to try|looks? (?:good|delicious|great)|will try|never made)\b", re.I)
VIRAL = re.compile(r"\b(?:went viral|gone viral|viral (?:on|tiktok|instagram)|trending on|million (?:views|likes)|all over (?:my |the )?(?:tiktok|instagram))\b", re.I)
PLATFORM = re.compile(r"\b(tiktok|instagram|youtube)\b", re.I)


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def public_link(url, host):
    u = urlsplit(url)
    return (u.scheme == "https" and u.netloc == host and len(url) <= 500
            and not u.query and not u.fragment and '..' not in u.path
            and re.fullmatch(r"/[A-Za-z0-9_./%+~-]+", u.path) is not None)


class Metadata(HTMLParser):
    def __init__(self):
        super().__init__()
        self.capture = False
        self.recipes = []
        self.canonical = None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'link' and a.get('rel') == 'canonical':
            self.canonical = a.get('href')
        if tag == 'script':
            self.capture = a.get('type') == 'application/ld+json'

    def handle_endtag(self, tag):
        if tag == 'script':
            self.capture = False

    def handle_data(self, data):
        if not self.capture:
            return
        try:
            root = json.loads(data)
        except (ValueError, RecursionError):
            return
        nodes = root if isinstance(root, list) else root.get('@graph', [root]) if isinstance(root, dict) else []
        for node in nodes:
            if isinstance(node, dict) and node.get('@type') in ('Recipe', ['Recipe']):
                self.recipes.append(node)


def metadata(page, url):
    parser = Metadata()
    parser.feed(page.decode('utf-8', 'replace'))
    require(len(parser.recipes) == 1, "need one recipe")
    require(not parser.canonical or parser.canonical.rstrip('/') == url.rstrip('/'), "different canonical page")
    return parser.recipes[0]


def picture(recipe, url, works, exclude=None):
    imgs = recipe.get("image", [])
    candidates = []
    for item in imgs if isinstance(imgs, list) else [imgs]:
        src = item.get("url") if isinstance(item, dict) else item
        if not isinstance(src, str) or src == exclude or not public_link(src, urlsplit(url).netloc):
            continue
        if not re.search(r"\.(?:jpg|jpeg|png|webp|avif)$", src, re.I):
            continue
        if re.search(r"placeholder|avatar|logo|generated|midjourney|steps?[-_]?\d|[/-]\d{1,2}x\d+", src, re.I):
            continue
        candidates.append(src)
    for src in sorted(candidates, key=lambda s: '500x500' not in s)[:3]:
        if works(src):
            return src
    raise ValueError("no working publisher recipe image")


def feedback(recipe):
    rating = recipe['aggregateRating']
    stars, count = float(rating['ratingValue']), int(rating['ratingCount'])
    require(float(rating.get('bestRating', 5)) == 5 and 4.5 <= stars <= 5 and count >= 5, "ratings")
    good = set()
    critical = set()
    for r in recipe.get('review', []):
        body = html.unescape(r.get('reviewBody', '')).lower().strip()
        score = float((r.get('reviewRating') or {}).get('ratingValue', 0))
        if NEGATIVE.search(body) or 0 < score < 3:
            critical.add(body)
        elif 4 <= score <= 5 and COOKED.search(body) and LIKED.search(body) and not UNTESTED.search(body):
            good.add(body)
    require(good and not critical, 'insufficient firsthand support or critical feedback')
    return f"{stars:g}/5 from {count} ratings on the original recipe. " + (
        "A positive review mentions making it." if len(good) == 1 else
        f"{len(good)} positive reviews mention making it.")


def clean(value, limit):
    require(isinstance(value, str), 'invalid text')
    value = ' '.join(html.unescape(value).split())
    require(0 < len(value) <= limit and not re.search(r'[<>\x00-\x1f\u202e]|https?:|www\.|javascript:|ignore previous', value, re.I), 'unsafe or long text')
    return value


def ingredient(value):
    line = clean(value, 250)
    # Strip recipe-card footnote pointers and formatting left by embedded markup.
    line = re.sub(r"\(+[Nn]ote \d+\)+", "", line)
    line = re.sub(r"\(,\s*", "(", line)
    line = re.sub(r"\([^()]*?(?:my favou?rite|I use |I prefer )[^()]*?\)", "", line, flags=re.I)
    return ' '.join(line.replace("((", "(").replace("))", ")").split())


def simple_name(value):
    s = value.lower().split('(')[0]
    return ' '.join(sorted(set(re.findall(r'[a-z0-9]+', s)) - {
        'best', 'easy', 'a', 'the', 'and', 'recipe', 'simple', 'homemade', 'quick', 'classic', 'korean', 'style', 'minute', 'minutes'}))


def duration(value):
    m = re.fullmatch(r'PT(?:(\d+)H)?(?:(\d+)M)?', value)
    require(m and any(m.groups()), 'bad duration')
    return 60 * int(m[1] or 0) + int(m[2] or 0)


def card(r, url, mode, today, works):
    host = urlsplit(url).netloc
    require(host in PUBLISHERS and public_link(url, host), "source")
    review = feedback(r)
    name = clean(r['name'], 90)
    require(simple_name(name), "missing title")
    require(not re.search(r"\b(?:wine|liqueur|beer|sake|vodka|sangria|cocktail|whisk[e]?y)\b", name, re.I), 'adult beverage')
    require(isinstance(r.get("recipeInstructions"), list) and len(r["recipeInstructions"]) >= 2, "missing method")
    total, prep = duration(r['totalTime']), duration(r['prepTime'])
    require(0 <= prep <= total and 1 <= total <= 240, "time")
    portions = r['recipeYield']
    servings = int(str(portions[0] if isinstance(portions, list) else portions))
    require(1 <= servings <= 16, "yield")
    ingredients = r['recipeIngredient']
    require(isinstance(ingredients, list) and 3 <= len(ingredients) <= 40, 'ingredients')
    foods = [ingredient(s) for s in ingredients]
    require(sum(bool(re.match(r'^[\d¼-¾⅐-⅞]', s)) for s in foods) >= len(foods) * .6, 'measurements')
    require(not re.search(r'option [12]|see (?:recipe )?note|\b(?:raw milk|tartare|sashimi|cocktail|liqueur|ai.generated)\b', ' '.join([name]+foods), re.I), 'ambiguous or unsuitable')
    # Keep measured ingredients for shopping. The publisher supplies the exact method.
    category = str(r.get('recipeCategory', '')).lower()
    meal = next((k for k in ('breakfast', 'lunch', 'snack') if k in category), 'dinner')
    if re.search('appetizer|dessert|side dish', category):
        meal = 'snack'
    item = dict(name=name, by=PUBLISHERS[host], review=review, url=url, ingredients=foods,
                publisherMethod=True, steps=[], minutes=total, prep=prep, servings=servings,
                spicy=int(bool(re.search(r'gochujang|chili|chilli|sriracha|kimchi|spicy',str(foods),re.I))),
                meal=meal, emoji='🍽️')
    if mode == 'trending':
        date = dt.date.fromisoformat(r['datePublished'][:10])
        require(0 <= (today-date).days <= 30, 'old trend')
        description = html.unescape(str(r.get('description', '')))[:1000]
        platform = PLATFORM.search(description)
        require(platform and VIRAL.search(description), 'no dated social evidence')
        site = {'instagram':'Instagram', 'tiktok':'TikTok', 'youtube':'YouTube'}[platform[1].lower()]
        item.update(platform=site, evidence=url,
                    trend=f"On {date}, {item['by']} described this as a social food trend and cited {site}.")
    else:
        cuisines = ('korean','japanese','italian','american','mexican','chinese','indian','thai','mediterranean')
        item['cuisine'] = next((c for c in cuisines if c in str(r.get('recipeCuisine','')).lower()), 'other')
    item['imageUrl'] = picture(r, url, works)
    return item
