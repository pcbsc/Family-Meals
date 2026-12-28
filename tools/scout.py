"""Collect recent publisher URLs for the Family Menu review queue."""
import concurrent.futures
import datetime
import email.utils
import html
import json
import re
import runpy
import sys
import urllib.parse
import xml.etree.ElementTree as ET
from pathlib import Path

audit = runpy.run_path(str(Path(__file__).with_name("check-photos.py")))
read = audit["read"]
load = audit["load"]
WEEKLY = ("mykoreankitchen.com", "www.koreanbapsang.com", "christieathome.com",
          "www.justonecookbook.com", "www.recipetineats.com")
TRENDING = ("kalejunkie.com", "nomadette.com", "www.skinnytaste.com",
            "www.spendwithpennies.com", "christieathome.com")
SOCIAL = re.compile(r"\b(?:viral|trending|tiktok|instagram|million views|social media)\b", re.I)


def stories(host):
    try:
        xml = read("https://" + host + "/feed/", 3000000)[1]
        if b'<!ENTITY' in xml.upper():
            raise ValueError("XML entities refused")
        rows = ET.fromstring(xml).findall("channel/item")
        if not rows:
            raise ValueError("Empty source")
        return rows[:25]
    except Exception as error:
        print("Unavailable", host, type(error).__name__)
        return []


def candidate(row, host, trending, used, today):
    url = row.findtext("link") or ""
    parts = urllib.parse.urlsplit(url)
    if (parts.scheme != "https" or parts.netloc != host or parts.query or parts.fragment
            or not re.fullmatch(r"/[A-Za-z0-9_./%-]+", parts.path)
            or url.rstrip("/") in used):
        return None
    try:
        day = email.utils.parsedate_to_datetime(row.findtext("pubDate") or "").date()
    except (TypeError, ValueError, OverflowError):
        return None
    if not 0 <= (today - day).days <= (30 if trending else 120):
        return None
    title = row.findtext("title") or ""
    if re.search(r"meal plan|roundup|guide|cooking challenge|sake|merry christmas|popular .*recipes|side dishes|^\d+\+? (easy|best|korean)", title, re.I):
        return None
    content = " ".join(tag.text or "" for tag in row if tag.tag.endswith(("encoded", "description")))
    plain = re.sub(r"<[^>]*>", " ", html.unescape(content))
    if trending and not SOCIAL.search(title + " " + plain[:1500]):
        return None
    return str(day), url


def discover(mode, used, today):
    trending = mode == "trending"
    sources = TRENDING if trending else WEEKLY
    found = []
    total = ok = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        for host, rows in zip(sources, pool.map(stories, sources)):
            total += len(rows)
            ok += bool(rows)
            for row in rows:
                item = candidate(row, host, trending, used, today)
                if item:
                    found.append(item)
                    used.add(item[1].rstrip("/"))
    print(f"{mode} checked {total} posts from {ok}/{len(sources)} publishers.")
    if ok < 2:
        raise RuntimeError("Too few publishers responded")
    return [url for day, url in sorted(found, reverse=True)[:24]]


if __name__ == "__main__":
    if len(sys.argv) != 2 or sys.argv[1] not in ("weekly", "trending"):
        raise SystemExit("Usage: python3 tools/scout.py weekly|trending")
    for url in discover(sys.argv[1], set(), datetime.date.today()):
        print(url)
