"""Inspect public Family Menu photo links. No writes, tokens or family data."""
import concurrent.futures
import ipaddress
import json
import socket
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = 'https://raw.githubusercontent.com/pcbsc/Family-Meals/'
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None

def read(url, limit, remaining=3):
    parts = urllib.parse.urlsplit(url)
    if (parts.scheme != 'https' or parts.username or parts.password or
            parts.port not in (None, 443) or not parts.hostname or '.' not in parts.hostname):
        raise ValueError("expected public HTTPS")
    addresses = socket.getaddrinfo(parts.hostname, 443, type=socket.SOCK_STREAM)
    if not all(ipaddress.ip_address(addr[4][0]).is_global for addr in addresses):
        raise ValueError("not a public host")
    request = urllib.request.Request(url, headers={'User-Agent': 'FamilyMenuPhotoCheck/1.0'})
    try:
        response = urllib.request.build_opener(NoRedirect()).open(request, timeout=15)
    except urllib.error.HTTPError as error:
        location = error.headers.get('Location')
        error.close()
        if remaining and error.code in (301, 302, 303, 307, 308) and location:
            return read(urllib.parse.urljoin(url, location), limit, remaining - 1)
        raise
    with response:
        return response.headers.get_content_type(), response.read(limit)

def check(entry):
    key, src, source, similar = entry
    if not src:
        return ['MISSING', key, source]
    try:
        mime, data = read(src, 128)
        if not mime.startswith('image/') or not (
            data.startswith((b'\xff\xd8\xff', b'\x89PNG\r\n', b'GIF8')) or data[8:12] == b'WEBP' or
            data[4:12] in (b'ftypavif', b'ftypavis')):
            raise ValueError('response is not a recognized photo')
    except Exception as exc:
        return ['RECHECK', key, source, str(exc)]
    return None

def load(name):
    if '--local' in sys.argv:
        return (ROOT / name).read_text(encoding='utf-8')
    path = ('main/' if name.endswith('.js') else 'recipe-trends/') + name
    return read(BASE + path, 1000000)[1].decode()

def main():
    # Read the JSON rows, never evaluate downloaded JavaScript.
    previews = {}
    for line in load('js/recipe-photos.js').splitlines():
        if line.startswith('  ["'):
            key, src, url, *flags = json.loads(line.strip().rstrip(','))
            previews[key] = (src, url, bool(flags and flags[0]))
    if len(previews) < 314:
        raise ValueError('Incomplete photo index. Check the source format.')
    for file in ('weekly.json', 'trending.json'):
        for item in json.loads(load(file))['items']:
            key = item['url']
            if item.get('imageUrl') or key not in previews:
                previews[key] = (item.get('imageUrl'), key, False)
    for patch in json.loads(load('photos.json'))['items']:
        previews[patch['key']] = (patch['imageUrl'], patch['url'], patch['similar'])
    todo = [(k, *v) for k, v in previews.items()]
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        failed = [row for row in pool.map(check, todo) if row]
    print(json.dumps({'checked': len(todo), 'needsReview': failed,
                      'similar': [k for k, _, _, similar in todo if similar]}, indent=2))
    return 1 if failed else 0

if __name__ == '__main__':
    sys.exit(main())
