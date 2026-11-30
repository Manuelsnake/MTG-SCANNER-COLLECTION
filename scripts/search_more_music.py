import urllib.request
import re

urls = [
    "https://opengameart.org/content/orchestral-and-world-music-pack",
    "https://opengameart.org/content/rpg-town-theme-loop",
    "https://opengameart.org/content/enchanted-valley",
    "https://opengameart.org/content/mystical-theme",
    "https://opengameart.org/content/rpg-battle-theme",
    "https://opengameart.org/content/the-bard-song",
    "https://opengameart.org/content/fantasy-ambient-0",
    "https://opengameart.org/content/medieval-loop-one",
]

req_headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)"
}

for u in urls:
    try:
        req = urllib.request.Request(u, headers=req_headers)
        html = urllib.request.urlopen(req, timeout=5).read().decode('utf-8', errors='ignore')
        title_m = re.search(r'<title>([^<]+)</title>', html)
        title = title_m.group(1).strip() if title_m else u
        # Check license
        lic = "CC0" if "license_images/cc0.png" in html or "publicdomain/zero/1.0" in html else ("CC-BY" if "by/3.0" in html or "by/4.0" in html else "Other")
        author_m = re.search(r'username\'><a href="[^"]*">([^<]+)</a>', html)
        author = author_m.group(1) if author_m else "Unknown"
        files = re.findall(r'href="(https://opengameart\.org/sites/default/files/[^"]+\.(?:mp3|ogg|wav))"', html)
        if files:
            print(f"URL: {u}")
            print(f"Title: {title} | Author: {author} | License: {lic}")
            print(f"Files: {files[:2]}")
            print("-" * 50)
    except Exception as e:
        pass
