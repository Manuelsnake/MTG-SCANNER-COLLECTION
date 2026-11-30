import urllib.request
import re

urls = [
    "https://opengameart.org/content/fantasy-orchestral-theme",
    "https://opengameart.org/content/fantasy-choir-3-orchestral-pieces",
    "https://opengameart.org/content/vampires-piano",
    "https://opengameart.org/content/chest-of-adventure",
    "https://opengameart.org/content/cc0-fantasy-music-sounds",
]

req_headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
}

for u in urls:
    try:
        req = urllib.request.Request(u, headers=req_headers)
        html = urllib.request.urlopen(req, timeout=10).read().decode('utf-8', errors='ignore')
        title_m = re.search(r'<h1[^>]*id="page-title"[^>]*>([^<]+)</h1>', html)
        title = title_m.group(1).strip() if title_m else u
        # Find license
        license_m = re.search(r'<div class="field-name-field-art-licenses"[^>]*>(.*?)</div>', html, re.DOTALL)
        license_str = re.sub(r'<[^>]+>', ' ', license_m.group(1)).strip() if license_m else "Unknown"
        # Find file links
        files = re.findall(r'href="([^"]+\.(?:mp3|ogg|wav))"', html)
        print(f"URL: {u}")
        print(f"Title: {title}")
        print(f"License: {license_str}")
        print(f"Files: {files}")
        print("-" * 50)
    except Exception as e:
        print(f"Error {u}: {e}")
