import os
import urllib.request

TRACKS = [
    {
        "id": "fantasy_orchestral",
        "filename": "fantasy_orchestral.mp3",
        "url": "https://opengameart.org/sites/default/files/FantasyOrchestralTheme_1.mp3",
        "title": "Fantasy Orchestral Theme",
        "composer": "Joth",
        "license": "CC0 (Public Domain)",
        "source": "https://opengameart.org/content/fantasy-orchestral-theme",
        "desc_it": "Tema orchestrale epico con archi maestosi e crescendo trionfale.",
        "desc_en": "Epic orchestral theme featuring grand strings and triumphant crescendo.",
    },
    {
        "id": "vampires_piano",
        "filename": "vampires_piano.mp3",
        "url": "https://opengameart.org/sites/default/files/vampires_piano_6.mp3",
        "title": "Vampire's Piano",
        "composer": "TAD",
        "license": "CC0 (Public Domain)",
        "source": "https://opengameart.org/content/vampires-piano",
        "desc_it": "Melodia oscura al pianoforte con atmosfere gotiche e archi drammatici.",
        "desc_en": "Dark piano melody with gothic atmosphere and dramatic strings.",
    },
    {
        "id": "chest_of_adventure",
        "filename": "chest_of_adventure.mp3",
        "url": "https://opengameart.org/sites/default/files/chest_of_adventure.mp3",
        "title": "Chest of Adventure",
        "composer": "Eldritch Grim",
        "license": "CC0 (Public Domain)",
        "source": "https://opengameart.org/content/chest-of-adventure",
        "desc_it": "Composizione d'avventura medievale con percussioni e fiati ritmati.",
        "desc_en": "Medieval adventure composition with rhythmic percussion and brass.",
    },
    {
        "id": "elf_adventure",
        "filename": "elf_adventure.ogg",
        "url": "https://opengameart.org/sites/default/files/04_-_youthful_elf_seeking_adventure.ogg",
        "title": "Youthful Elf Seeking Adventure",
        "composer": "Ragnar Random",
        "license": "CC0 (Public Domain)",
        "source": "https://opengameart.org/content/orchestral-and-world-music-pack",
        "desc_it": "Arpeggi elfici e flauto silvestre ideali per turni riflessivi in radura.",
        "desc_en": "Elven arpeggios and sylvan flute ideal for contemplative turns.",
    },
    {
        "id": "vampire_tower",
        "filename": "vampire_tower.ogg",
        "url": "https://opengameart.org/sites/default/files/05_-_tower_of_the_vampire.ogg",
        "title": "Tower of the Vampire",
        "composer": "Ragnar Random",
        "license": "CC0 (Public Domain)",
        "source": "https://opengameart.org/content/orchestral-and-world-music-pack",
        "desc_it": "Atmosfera medievale scura con rintocchi lenti e violoncello solenne.",
        "desc_en": "Dark medieval ambiance with slow chimes and solemn cello.",
    },
    {
        "id": "dungeon_qetzyl",
        "filename": "dungeon_qetzyl.ogg",
        "url": "https://opengameart.org/sites/default/files/11_-_dungeon_of_qetzyl_0.ogg",
        "title": "Dungeon of Qetzyl",
        "composer": "Ragnar Random",
        "license": "CC0 (Public Domain)",
        "source": "https://opengameart.org/content/orchestral-and-world-music-pack",
        "desc_it": "Mistero ancestrale e risonanze profonde per partite complesse.",
        "desc_en": "Ancestral mystery and deep resonance for complex Commander games.",
    },
]

out_dir = os.path.join("public", "audio", "tracks")
os.makedirs(out_dir, exist_ok=True)

headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)"
}

print(f"Downloading {len(TRACKS)} verified CC0 real fantasy tracks...")
for t in TRACKS:
    dest = os.path.join(out_dir, t["filename"])
    if os.path.exists(dest) and os.path.getsize(dest) > 100_000:
        print(f"[EXISTS] {t['title']} -> {dest} ({os.path.getsize(dest)} bytes)")
        continue
    try:
        print(f"[DOWNLOADING] {t['title']} from {t['url']}...")
        req = urllib.request.Request(t["url"], headers=headers)
        with urllib.request.urlopen(req, timeout=30) as resp, open(dest, "wb") as f:
            data = resp.read()
            f.write(data)
        print(f"[OK] Saved {dest} ({len(data)} bytes)")
    except Exception as e:
        print(f"[ERROR] Failed {t['title']}: {e}")
