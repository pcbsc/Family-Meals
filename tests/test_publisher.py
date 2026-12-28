import copy
import datetime as dt
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import menu_publish as bot
from review import card, metadata

URL = 'https://mykoreankitchen.com/test/'
PHOTO = URL + 'finished-500x500.jpg'
TODAY = dt.date(2026, 12, 28)
ITEM = dict(name='Sweet corn cakes', recipeIngredient=['2 eggs','1 cup corn','1 cup flour'],
            recipeYield=['4'], prepTime='PT5M', totalTime='PT30M',
            aggregateRating=dict(ratingValue=4.8,ratingCount=12),
            review=[dict(reviewBody='I made these and they were delicious!',reviewRating=dict(ratingValue=5))],
            recipeInstructions=[{'text':'Mix.'},{'text':'Bake.'}], image=[PHOTO],
            datePublished='2026-12-23', description='These went viral on TikTok.')


class Publisher(unittest.TestCase):
    def setUp(self):
        self.feed = {k: json.loads((ROOT / (k+'.json')).read_text()) for k in bot.FILES}
        self.history = {'urls': [], 'names': []}

    def test_ingredients_keep_measurements(self):
        result = card({**ITEM, 'recipeIngredient': ['2 eggs ((beaten))', '1 cup corn (Note 5)', '1 cup flour']}, URL, 'weekly', TODAY, lambda _: True)
        self.assertEqual(result['ingredients'], ['2 eggs (beaten)', '1 cup corn', '1 cup flour'])

    def test_thresholds(self):
        result = card(ITEM, URL, 'weekly', TODAY, lambda _: True)
        self.assertEqual(result['imageUrl'], PHOTO)
        self.assertNotIn("delicious",result['review'])
        for bad in [dict(ratingValue=4,ratingCount=99),dict(ratingValue=5,ratingCount=1)]:
            with self.assertRaises(ValueError):
                card({**ITEM,'aggregateRating':bad}, URL, 'weekly', TODAY, lambda _: True)

    def test_unreliable_feedback(self):
        for text in ["Can't wait to try it, looks delicious", "I made these but they were too salty", "Great photos", "I made this and did not like it"]:
            item = copy.deepcopy(ITEM)
            item['review'][0]['reviewBody'] = text
            with self.assertRaises(ValueError):
                card(item, URL, 'weekly', TODAY, lambda _: True)
        with self.assertRaises(ValueError):
            card({**ITEM,'review':ITEM['review']+[dict(reviewBody='Raw inside')]}, URL, 'weekly', TODAY, lambda _: True)

    def test_trends_require_recent_evidence(self):
        result = card(ITEM, URL, 'trending', TODAY, lambda _: True)
        self.assertEqual(result['platform'], 'TikTok')
        for change in [dict(datePublished='2024-01-01'),dict(datePublished='2027-01-01'),
                       dict(description='Follow me on TikTok'),dict(description='Popular seasonal meal')]:
            with self.assertRaises(ValueError):
                card({**ITEM,**change}, URL, 'trending', TODAY, lambda _: True)

    def test_image_policy(self):
        for img in ['http://mykoreankitchen.com/x.jpg','https://other.org/x.jpg',PHOTO+'?token=bad',
                    URL+'logo.jpg',URL+'step-1.png','data:image/png,bad']:
            with self.assertRaises(ValueError):
                card({**ITEM,'image':[img]}, URL, 'weekly', TODAY, lambda _: True)
        with self.assertRaises(ValueError):
            card(ITEM, URL, 'weekly', TODAY, lambda _: False)

    def test_ambiguous_or_incomplete_source(self):
        for page in [b'<p>no recipe</p>', b'<script type="application/ld+json">[{"@type":"Recipe"},{"@type":"Recipe"}]</script>']:
            with self.assertRaises(ValueError):
                metadata(page, URL)
        for change in [dict(recipeInstructions=[]),dict(name='<script>'),dict(recipeYield=['30']),dict(totalTime='PT1M')]:
            with self.assertRaises(ValueError):
                card({**ITEM,**change},URL,'weekly',TODAY,lambda _:True)

    @patch.object(bot,'works',return_value=True)
    @patch.object(bot,'get_recipe',return_value=ITEM)
    @patch.object(bot,'discover',return_value=[URL,URL])
    def test_publish_once_preserve_and_deduplicate(self, discover, *_):
        orig = copy.deepcopy(self.feed['trending'])
        bot.add_recipes('trending',self.feed,self.history,{},TODAY)
        self.assertEqual(self.feed['trending']['items'][1:],orig['items'])
        self.assertEqual(self.feed['trending']['items'][0]['url'], URL)
        bot.add_recipes('trending',self.feed,self.history,{},TODAY)
        discover.assert_called_once()
        self.feed['trending'] = copy.deepcopy(orig)
        bot.add_recipes('trending',self.feed,self.history,{},TODAY+dt.timedelta(days=7))
        self.assertEqual(self.feed['trending'],orig)
        self.assertEqual(self.feed['trending']['updated'],orig['updated'])

    def test_new_exact_match_replaces_only_its_approximation(self):
        url = "https://mykoreankitchen.com/bulgogi-fried-rice/"
        item = {**ITEM, "name":"Bulgogi Fried Rice"}
        with patch.dict(bot.audit,check=lambda e: None), patch.object(bot,'discover',return_value=[url]), patch.object(bot,'get_recipe',return_value=item):
            bot.photo_review(self.feed, {}, TODAY)
        self.assertEqual(self.feed["photos"]["items"][-1], dict(key="bulgogi-fried-rice", url=url, imageUrl=PHOTO, similar=False))

    def test_photo_repair_and_transient_errors(self):
        for error in ('HTTP Error 404: Not Found','HTTP Error 403: Forbidden','timed out'):
            feed=copy.deepcopy(self.feed)
            original=copy.deepcopy(feed['photos'])
            def check(entry):
                if entry[0]=='bulgogi':
                    return ['RECHECK','bulgogi',URL,error]
            with patch.dict(bot.audit,check=check),patch.object(bot.time,'sleep'),patch.object(bot,'discover',return_value=[]),patch.object(bot,'get_recipe',return_value=ITEM):
                bot.photo_review(feed,{'bulgogi':ITEM['name']},TODAY)
            if '404' in error:
                self.assertEqual(feed['photos']['items'][-1]['imageUrl'], PHOTO)
                self.assertEqual(feed['photos']['items'][:-1], original['items'])
            else:
                self.assertEqual(feed['photos'], original)

    @patch.object(bot,'discover',return_value=[])
    def test_outage_stops_publication(self, _):
        old = copy.deepcopy(self.feed)
        with patch.dict(bot.audit,check=lambda e:['RECHECK']),patch.object(bot.time,'sleep'):
            with self.assertRaises(RuntimeError):
                bot.photo_review(self.feed,{},TODAY)
        self.assertEqual(self.feed,old)


if __name__ == '__main__':
    unittest.main()
