"""Analyse un lien partagé et propose des lieux.

Lancé par GitHub Actions (voir .github/workflows/process-share.yml) avec :
    python worker/process_share.py <share_id>

Étapes :
  1. lit le partage dans Supabase ;
  2. Google Maps : lit le nom et les coordonnées dans le lien ;
     TikTok / Instagram : récupère la vidéo (ou les photos) et sa légende,
     puis demande à Gemini quels lieux y sont montrés ;
  3. situe chaque lieu avec Photon (OpenStreetMap) ;
  4. cherche une photo : Wikipédia/Wikimedia, puis site officiel, puis image de la vidéo ;
  5. enregistre les propositions dans « suggestions » et supprime la vidéo.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unicodedata
import urllib.parse
from dataclasses import dataclass, field
from pathlib import Path

import requests

from caption_parser import parse_caption
from geo import continent_for, normalise_category

USER_AGENT = "UneArchiEnVoyage/0.1 (application personnelle)"
HTTP = requests.Session()
HTTP.headers["User-Agent"] = USER_AGENT

SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SERVICE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
GEMINI_KEY = os.environ.get("GEMINI_API_KEY", "")
GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "")


# ---------------------------------------------------------------------------
# Supabase (API REST, clé de service : contourne les règles RLS, reste sur le serveur)
# ---------------------------------------------------------------------------
def auth_headers() -> dict:
    """Nouvelles clés « sb_secret_… » : en-tête apikey seul ; anciennes clés JWT : les deux."""
    h = {"apikey": SERVICE_KEY}
    if not SERVICE_KEY.startswith("sb_"):
        h["Authorization"] = f"Bearer {SERVICE_KEY}"
    return h


def sb(method: str, path: str, **kw) -> requests.Response:
    headers = {
        **auth_headers(),
        "Content-Type": "application/json",
        "Prefer": "return=representation",
    }
    headers.update(kw.pop("headers", {}))
    r = HTTP.request(method, f"{SUPABASE_URL}{path}", headers=headers, timeout=60, **kw)
    r.raise_for_status()
    return r


def get_share(share_id: str) -> dict:
    rows = sb("GET", f"/rest/v1/shares?id=eq.{share_id}&select=*").json()
    if not rows:
        raise SystemExit(f"Partage introuvable : {share_id}")
    return rows[0]


def update_share(share_id: str, **fields) -> None:
    sb("PATCH", f"/rest/v1/shares?id=eq.{share_id}", data=json.dumps(fields))


def user_places(user_id: str) -> list[dict]:
    return sb("GET", f"/rest/v1/places?user_id=eq.{user_id}&select=id,name,lat,lng").json()


def insert_suggestions(rows: list[dict]) -> None:
    if rows:
        sb("POST", "/rest/v1/suggestions", data=json.dumps(rows))


def upload_photo(user_id: str, name: str, path: Path) -> str:
    obj = f"{user_id}/{name}"
    with open(path, "rb") as f:
        HTTP.post(
            f"{SUPABASE_URL}/storage/v1/object/photos/{obj}",
            headers={
                **auth_headers(),
                "Content-Type": "image/jpeg",
                "x-upsert": "true",
            },
            data=f.read(),
            timeout=60,
        ).raise_for_status()
    return f"{SUPABASE_URL}/storage/v1/object/public/photos/{obj}"


# ---------------------------------------------------------------------------
# Outils texte
# ---------------------------------------------------------------------------
def simplify(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def similar(a: str, b: str) -> bool:
    a, b = simplify(a), simplify(b)
    if not a or not b:
        return False
    if a in b or b in a:
        return True
    wa, wb = set(a.split()), set(b.split())
    return len(wa & wb) / max(1, min(len(wa), len(wb))) >= 0.6


def distance_m(lat1, lng1, lat2, lng2) -> float:
    from math import asin, cos, radians, sin, sqrt

    dlat, dlng = radians(lat2 - lat1), radians(lng2 - lng1)
    a = sin(dlat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(dlng / 2) ** 2
    return 2 * 6_371_000 * asin(sqrt(a))


def find_duplicate(s: dict, places: list[dict]) -> str | None:
    for p in places:
        if not similar(p["name"], s["name"]):
            continue
        if s.get("lat") is None or p.get("lat") is None:
            return p["id"]
        if distance_m(s["lat"], s["lng"], p["lat"], p["lng"]) < 300:
            return p["id"]
    return None


# ---------------------------------------------------------------------------
# Géolocalisation : Photon (OpenStreetMap), gratuit, sans clé
# ---------------------------------------------------------------------------
@dataclass
class Geo:
    lat: float
    lng: float
    address: str | None = None
    city: str | None = None
    department: str | None = None
    region: str | None = None
    country: str | None = None
    country_code: str | None = None
    osm_id: str | None = None
    osm_key: str | None = None
    osm_value: str | None = None
    precision: str = "exact"


def _geo_from_feature(f: dict, precision: str) -> Geo:
    p = f["properties"]
    lng, lat = f["geometry"]["coordinates"]
    street = " ".join(x for x in [p.get("housenumber"), p.get("street")] if x)
    city = p.get("city") or p.get("town") or p.get("village") or p.get("locality")
    if p.get("type") in ("city", "town", "village") and not city:
        city = p.get("name")
    address = ", ".join(x for x in [street, p.get("postcode"), city, p.get("country")] if x) or None
    osm = f"{p.get('osm_type', '')[:1].upper()}{p.get('osm_id')}" if p.get("osm_id") else None
    return Geo(
        lat=lat, lng=lng, address=address, city=city,
        department=p.get("county"), region=p.get("state"),
        country=p.get("country"), country_code=(p.get("countrycode") or "").upper() or None,
        osm_id=osm, osm_key=p.get("osm_key"), osm_value=p.get("osm_value"), precision=precision,
    )


def photon(query: str, limit: int = 5, bias: tuple[float, float] | None = None) -> list[dict]:
    params = {"q": query, "limit": limit}
    if bias:
        params.update(lat=bias[0], lon=bias[1])
    global _PHOTON_DOWN
    if _PHOTON_DOWN:
        return []
    for attempt in range(2):
        try:
            r = HTTP.get("https://photon.komoot.io/api/", params=params, timeout=10)
            time.sleep(0.5)  # rester raisonnable avec le service public
            return r.json().get("features", []) if r.status_code == 200 else []
        except Exception as e:
            print("Photon :", str(e)[:120])
    _PHOTON_DOWN = True  # service injoignable : on passe directement aux secours
    return []


def photon_reverse(lat: float, lng: float) -> Geo | None:
    try:
        r = HTTP.get("https://photon.komoot.io/reverse", params={"lat": lat, "lon": lng}, timeout=10)
        feats = r.json().get("features", []) if r.status_code == 200 else []
    except Exception as e:
        print("Photon :", str(e)[:120])
        feats = []
    if not feats:
        return None
    g = _geo_from_feature(feats[0], "exact")
    g.lat, g.lng = lat, lng
    return g


import threading

_NOMINATIM_LOCK = threading.Lock()
_PHOTON_DOWN = False


def nominatim_search(query: str) -> Geo | None:
    """Secours : Nominatim (OpenStreetMap), une requête par seconde maximum."""
    with _NOMINATIM_LOCK:
        try:
            r = HTTP.get("https://nominatim.openstreetmap.org/search",
                         params={"q": query, "format": "jsonv2", "addressdetails": 1, "limit": 1,
                                 "accept-language": "fr"}, timeout=10)
            rows = r.json() if r.status_code == 200 else []
        except Exception as e:
            print("Nominatim :", str(e)[:120])
            rows = []
        finally:
            time.sleep(1.1)
    if not rows:
        return None
    a = rows[0].get("address", {})
    city = a.get("city") or a.get("town") or a.get("village") or a.get("municipality")
    road = " ".join(x for x in [a.get("house_number"), a.get("road")] if x)
    return Geo(
        lat=float(rows[0]["lat"]), lng=float(rows[0]["lon"]),
        address=", ".join(x for x in [road, a.get("postcode"), city, a.get("country")] if x) or None,
        city=city, department=a.get("county"), region=a.get("state"), country=a.get("country"),
        country_code=(a.get("country_code") or "").upper() or None,
        osm_id=f"{rows[0].get('osm_type', '')[:1].upper()}{rows[0].get('osm_id')}" if rows[0].get("osm_id") else None,
        osm_key=rows[0].get("category"), osm_value=rows[0].get("type"), precision="exact",
    )


def wikipedia_coords(name: str, city: str | None) -> Geo | None:
    """Dernier secours pour les lieux connus : coordonnées de l'article Wikipédia."""
    for lang in ("fr", "en"):
        try:
            r = HTTP.get(f"https://{lang}.wikipedia.org/w/api.php", params={
                "action": "query", "format": "json", "generator": "search", "gsrlimit": 1,
                "gsrsearch": f"{name} {city or ''}".strip(), "prop": "coordinates"}, timeout=10)
            for page in r.json().get("query", {}).get("pages", {}).values():
                c = (page.get("coordinates") or [None])[0]
                if c and similar(page.get("title", ""), name):
                    return Geo(lat=c["lat"], lng=c["lon"], city=city, precision="exact")
        except Exception:
            continue
    return None


def geocode(name: str, city: str | None, country: str | None) -> Geo | None:
    """Photon, puis Nominatim, puis Wikipédia ; sinon la ville seule (précision « ville »)."""
    global _PHOTON_DOWN
    if not _PHOTON_DOWN:
        g = geocode_photon(name, city, country)
        if g:
            return g
    full = ", ".join(x for x in [name, city, country] if x)
    g = nominatim_search(full)
    if g and similar(name, (g.address or "") + " " + name):
        return g
    g = wikipedia_coords(name, city)
    if g:
        return g
    if city:
        g = nominatim_search(", ".join(x for x in [city, country] if x))
        if g:
            g.precision = "ville"
            return g
    return None


def geocode_photon(name: str, city: str | None, country: str | None) -> Geo | None:
    """Cherche le lieu précis, sinon la ville (précision « ville »)."""
    tries = [", ".join(x for x in [name, city, country] if x)]
    if city:
        tries.append(f"{name} {city}")
    for q in tries:
        for f in photon(q):
            p = f["properties"]
            if country and p.get("country") and not similar(p["country"], country) \
                    and (p.get("countrycode") or "").lower() != country.lower():
                continue
            if similar(p.get("name", ""), name):
                return _geo_from_feature(f, "exact")
    if city:
        for f in photon(", ".join(x for x in [city, country] if x), limit=1):
            return _geo_from_feature(f, "ville")
    return None


# ---------------------------------------------------------------------------
# Photos : Wikipédia / Wikimedia, puis site officiel, puis image de la vidéo
# ---------------------------------------------------------------------------
def wikipedia_photo(name: str, city: str | None) -> tuple[str, str] | None:
    for lang in ("fr", "en", "sv", "it", "es", "de", "pt"):
        params = {
            "action": "query", "format": "json", "generator": "search",
            "gsrsearch": f"{name} {city or ''}".strip(), "gsrlimit": 3,
            "prop": "pageimages", "piprop": "thumbnail", "pithumbsize": 1200,
        }
        try:
            r = HTTP.get(f"https://{lang}.wikipedia.org/w/api.php", params=params, timeout=10)
            pages = sorted(r.json().get("query", {}).get("pages", {}).values(), key=lambda p: p.get("index", 99))
        except Exception:
            continue
        for p in pages:
            thumb = p.get("thumbnail", {}).get("source")
            if thumb and similar(p.get("title", ""), name):
                return thumb, f"Wikimedia Commons, via Wikipédia ({p['title']})"
    return None


def wikipedia_nearby_photo(lat: float, lng: float, names: list[str]) -> tuple[str, str] | None:
    """Photo de l'article Wikipédia situé au même endroit (moins de 250 m), même si son titre diffère."""
    for lang in ("fr", "en", "sv", "it", "es", "de"):
        try:
            r = HTTP.get(f"https://{lang}.wikipedia.org/w/api.php", params={
                "action": "query", "format": "json", "generator": "geosearch", "ggscoord": f"{lat}|{lng}",
                "ggsradius": 250, "ggslimit": 5, "prop": "pageimages", "piprop": "thumbnail", "pithumbsize": 1200,
            }, timeout=10)
            pages = sorted(r.json().get("query", {}).get("pages", {}).values(), key=lambda p: p.get("index", 99))
        except Exception:
            continue
        # D'abord une page dont le titre ressemble au lieu, sinon la plus proche avec une image
        for p in pages:
            if p.get("thumbnail") and any(n and similar(p.get("title", ""), n) for n in names):
                return p["thumbnail"]["source"], f"Wikimedia Commons, via Wikipédia ({p['title']})"
        if lang in ("fr", "en"):
            continue
        for p in pages[:1]:
            if p.get("thumbnail"):
                return p["thumbnail"]["source"], f"Wikimedia Commons, via Wikipédia ({p['title']})"
    return None


def nominatim_website(osm_id: str | None) -> str | None:
    if not osm_id:
        return None
    try:
        r = HTTP.get(
            "https://nominatim.openstreetmap.org/lookup",
            params={"osm_ids": osm_id, "format": "json", "extratags": 1},
            timeout=20,
        )
        time.sleep(1)
        rows = r.json()
        tags = rows[0].get("extratags", {}) if rows else {}
        return tags.get("website") or tags.get("contact:website")
    except Exception:
        return None


def website_photo(website: str | None) -> tuple[str, str] | None:
    if not website:
        return None
    try:
        r = HTTP.get(website, timeout=10)
        m = re.search(
            r'<meta[^>]+property=["\']og:image["\'][^>]+content=["\']([^"\']+)', r.text, re.I
        ) or re.search(r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:image', r.text, re.I)
        if m:
            return urllib.parse.urljoin(website, m.group(1)), f"Site officiel ({urllib.parse.urlparse(website).netloc})"
    except Exception:
        pass
    return None


def video_frame(video: Path | None, seconds: float | None, out: Path) -> Path | None:
    if not video or not video.exists():
        return None
    t = max(0.0, float(seconds or 1.0))
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-ss", f"{t:.2f}", "-i", str(video),
           "-frames:v", "1", "-vf", "scale='min(1080,iw)':-2", "-q:v", "3", str(out)]
    return out if subprocess.run(cmd).returncode == 0 and out.exists() else None


# ---------------------------------------------------------------------------
# Récupération du contenu partagé
# ---------------------------------------------------------------------------
@dataclass
class Media:
    caption: str = ""
    title: str = ""
    author: str = ""
    location_tag: str = ""
    video: Path | None = None
    images: list[Path] = field(default_factory=list)


def fetch_info(url: str, workdir: Path) -> Media:
    """Étape rapide : légende, auteur, étiquette de lieu (sans télécharger la vidéo)."""
    m = Media()
    info_cmd = ["yt-dlp", "--dump-single-json", "--no-warnings", "--no-playlist", url]
    res = subprocess.run(info_cmd, capture_output=True, text=True, timeout=120)
    if res.returncode != 0:
        print("yt-dlp (infos) :", res.stderr.strip()[-800:])
    if res.returncode == 0 and res.stdout.strip():
        info = json.loads(res.stdout)
        m.caption = info.get("description") or ""
        m.title = info.get("title") or ""
        m.author = info.get("uploader") or info.get("channel") or ""
        loc = info.get("location") or info.get("poi_name") or ""
        m.location_tag = loc if isinstance(loc, str) else json.dumps(loc, ensure_ascii=False)
    if not m.caption and "tiktok.com" in url:
        tiktok_oembed(url, m, workdir)
    print(f"Infos : légende={len(m.caption)} car., étiquette={'oui' if m.location_tag else 'non'}")
    return m


def tiktok_oembed(url: str, m: Media, workdir: Path) -> None:
    """Secours TikTok : le service public oEmbed donne la légende et la miniature."""
    try:
        r = HTTP.get("https://www.tiktok.com/oembed", params={"url": url}, timeout=30)
        print("oEmbed TikTok :", r.status_code)
        if r.ok:
            o = r.json()
            m.caption = m.caption or o.get("title") or ""
            m.author = m.author or o.get("author_name") or ""
            thumb = o.get("thumbnail_url")
            if thumb and not m.images:
                img = workdir / "miniature.jpg"
                img.write_bytes(HTTP.get(thumb, timeout=30).content)
                m.images.append(img)
    except Exception as e:
        print("oEmbed TikTok indisponible :", e)


def download_media(url: str, m: Media, workdir: Path) -> Media:
    """Étape lente, seulement si nécessaire : la vidéo (ou les photos d'un carrousel)."""
    dl = ["yt-dlp", "--no-warnings", "--no-playlist", "-f", "b[height<=720]/bv*[height<=720]+ba/b",
          "--merge-output-format", "mp4", "-o", str(workdir / "media.%(ext)s"), url]
    res = subprocess.run(dl, capture_output=True, text=True, timeout=300)
    if res.returncode != 0:
        print("yt-dlp (vidéo) :", res.stderr.strip()[-800:])
    for p in sorted(workdir.iterdir()):
        if p.suffix.lower() in (".mp4", ".webm", ".mov", ".mkv"):
            m.video = p
        elif p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp"):
            m.images.append(p)

    print(f"Vidéo : {'oui' if m.video else 'non'}, images={len(m.images)}")
    return m


GMAPS_AT = re.compile(r"@(-?\d+\.\d+),(-?\d+\.\d+)")
GMAPS_34 = re.compile(r"!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)")


def parse_google_maps(url: str) -> tuple[str | None, float | None, float | None, str]:
    """Suit le lien court et lit le nom du lieu et ses coordonnées dans l'adresse finale."""
    final = url
    try:
        final = HTTP.get(url, allow_redirects=True, timeout=30).url
    except Exception:
        pass
    path = urllib.parse.unquote_plus(urllib.parse.urlparse(final).path)
    name = None
    m = re.search(r"/place/([^/]+)", path)
    if m:
        name = m.group(1).replace("+", " ").strip()
    if not name:
        q = urllib.parse.parse_qs(urllib.parse.urlparse(final).query).get("q", [None])[0]
        name = q
    coords = GMAPS_34.search(final) or GMAPS_AT.search(final)
    lat, lng = (float(coords.group(1)), float(coords.group(2))) if coords else (None, None)
    return name, lat, lng, final


# ---------------------------------------------------------------------------
# Gemini : quels lieux sont montrés ?
# ---------------------------------------------------------------------------
PROMPT = """Tu aides une architecte d'intérieur à archiver des lieux de voyage vus sur les réseaux sociaux.
Identifie chaque lieu réel et précis montré ou cité dans ce contenu (hôtel, café, restaurant, bâtiment,
musée, plage, point de vue, site naturel, boutique…). Utilise l'image, le texte incrusté, ce qui est dit
à l'oral, la légende et l'étiquette de lieu. N'invente rien : si un lieu n'est pas identifiable, ne le mets pas.
Ne liste pas une simple ville comme lieu, sauf si la vidéo ne montre qu'une ville sans lieu précis.

Légende : {caption}
Titre : {title}
Auteur : {author}
Étiquette de lieu : {location}

Réponds uniquement en JSON : {{"places": [{{
  "name": "le nom tel que la créatrice l'écrit ou le dit, en français si elle parle français (ex. « Musée Vasa », « Hôtel de ville »)",
  "official_name": "le nom officiel local, pour le retrouver sur une carte (ex. « Vasamuseet », « Stockholms stadshus »)",
  "description": "en français, une phrase courte qui dit ce qu'est ce lieu (ex. « Musée d'un navire de guerre du XVIIe siècle »)",
  "city": "ville", "country": "pays",
  "category": "une valeur parmi : architecture, hotel, cafe, restaurant, bar, musee, nature, plage, point_de_vue, boutique, activite, autre",
  "timestamp_seconds": nombre (moment de la vidéo où le lieu se voit le mieux, ou null),
  "evidence": "une phrase : où l'as-tu vu ou entendu ?"
}}]}}"""


def pick_models(client, text_only: bool = False) -> list[str]:
    """Modèles « Flash » disponibles pour cette clé, du meilleur au moins bon (les noms changent souvent)."""
    if GEMINI_MODEL:
        return [GEMINI_MODEL]
    names = []
    for m in client.models.list():
        name = (m.name or "").removeprefix("models/")
        actions = getattr(m, "supported_actions", None) or []
        if "flash" in name and "generateContent" in actions and not re.search(r"image|tts|audio|live|thinking|exp", name):
            if "lite" in name and not text_only:
                continue
            names.append(name)
    def version(n: str):
        nums = re.findall(r"\d+(?:\.\d+)?", n)
        return ("preview" not in n, float(nums[0]) if nums else 0, -len(n))
    if not names:
        raise RuntimeError("Aucun modèle Gemini Flash disponible pour cette clé")
    ordered = sorted(names, key=version, reverse=True)
    if text_only:  # pour du texte, les modèles « lite » sont rapides et moins saturés : on alterne
        full = [n for n in ordered if "lite" not in n]
        lite = [n for n in ordered if "lite" in n]
        ordered = [x for pair in zip(full, lite) for x in pair] + full[len(lite):] + lite[len(full):]
    print("Modèles Gemini disponibles :", ", ".join(ordered))
    return ordered


def gemini_places(media: Media) -> list[dict]:
    from google import genai
    from google.genai import types

    text_only = not (media.video or media.images)
    # Délai maximum par appel : l'IA gratuite peut rester bloquée de longues minutes.
    client = genai.Client(api_key=GEMINI_KEY,
                          http_options=types.HttpOptions(timeout=(20 if text_only else 60) * 1000))
    deadline = time.time() + (35 if text_only else 120)
    models = pick_models(client, text_only=text_only)
    parts: list = []
    uploaded = []
    if media.video:
        f = client.files.upload(file=str(media.video))
        while f.state and f.state.name == "PROCESSING":
            time.sleep(3)
            f = client.files.get(name=f.name)
        uploaded.append(f)
        parts.append(f)
    for img in media.images[:10]:
        parts.append(types.Part.from_bytes(data=img.read_bytes(), mime_type="image/jpeg"))
    parts.append(PROMPT.format(
        caption=media.caption or "—", title=media.title or "—",
        author=media.author or "—", location=media.location_tag or "—",
    ))
    try:
        resp, last_error = None, None
        # Gemini gratuit est parfois saturé : on réessaie, puis on passe au modèle suivant.
        for model in models[:8]:
            if time.time() > deadline:
                break
            for attempt in range(1 if text_only else 2):
                try:
                    resp = client.models.generate_content(
                        model=model,
                        contents=parts,
                        config=types.GenerateContentConfig(response_mime_type="application/json", temperature=0.2),
                    )
                    print("Réponse de", model)
                    break
                except Exception as e:  # 503 saturé, 429 quota, 500 erreur passagère
                    last_error = e
                    msg = str(e)
                    print(f"{model}, essai {attempt + 1} :", msg[:200])
                    if not any(code in msg.upper() for code in ("503", "429", "500", "UNAVAILABLE", "RESOURCE_EXHAUSTED", "TIMEOUT", "TIMED OUT", "DEADLINE")):
                        break
                    if time.time() > deadline:
                        break
                    time.sleep(2)
            if resp is not None:
                break
        if resp is None:
            raise RuntimeError("Gemini est saturé pour le moment, réessayez dans quelques minutes") from last_error
        raw = resp.text or "{}"
        print("Réponse reçue :", len(raw), "caractères")  # contenu non affiché : journaux publics
        data = json.loads(raw)
    finally:
        for f in uploaded:  # ne rien laisser chez Google
            try:
                client.files.delete(name=f.name)
            except Exception:
                pass
    if isinstance(data, list):
        places = data
    elif isinstance(data, dict):
        places = data.get("places") or data.get("lieux") or next((v for v in data.values() if isinstance(v, list)), [])
    else:
        places = []
    for p in places:
        if isinstance(p, dict) and not p.get("name"):
            p["name"] = p.get("nom") or p.get("place") or p.get("title")
    return [p for p in places if isinstance(p, dict) and p.get("name")]


# ---------------------------------------------------------------------------
# Assemblage
# ---------------------------------------------------------------------------
def build_suggestion(user_id: str, share_id: str, item: dict, geo: Geo | None,
                     video: Path | None, workdir: Path, index: int) -> dict:
    s = {
        "user_id": user_id, "share_id": share_id,
        "name": item["name"].strip(),
        "category": normalise_category(item.get("category"), geo.osm_key if geo else None,
                                       geo.osm_value if geo else None),
        "evidence": (item.get("description") or item.get("evidence") or "")[:500] or None,
        "precision": geo.precision if geo else "inconnu",
    }
    if geo:
        s.update(lat=geo.lat, lng=geo.lng, address=geo.address, city=geo.city or item.get("city"),
                 department=geo.department, region=geo.region,
                 country=geo.country or item.get("country"), country_code=geo.country_code,
                 continent=continent_for(geo.country_code), osm_id=geo.osm_id)
    else:
        s.update(city=item.get("city"), country=item.get("country"))

    photo = None
    for candidate in [item.get("official_name"), s["name"]]:
        if candidate and not photo:
            photo = wikipedia_photo(candidate, s.get("city"))
    if not photo and geo and geo.precision == "exact":
        photo = wikipedia_nearby_photo(geo.lat, geo.lng, [item.get("official_name") or "", s["name"]])
    if not photo and geo and geo.precision == "exact":
        website = nominatim_website(geo.osm_id)
        s["website"] = website
        photo = website_photo(website)
    if photo:
        s["photo_url"], s["photo_credit"] = photo
    else:
        frame = video_frame(video, item.get("timestamp_seconds"), workdir / f"frame{index}.jpg")
        if frame:
            s["photo_url"] = upload_photo(user_id, f"{share_id}-{index}.jpg", frame)
            s["photo_credit"] = "Image de la vidéo d'origine"
    return s


def process(share_id: str) -> None:
    share = get_share(share_id)
    user_id, url, platform = share["user_id"], share["url"], share.get("platform")
    update_share(share_id, status="en_cours", error=None)
    workdir = Path(tempfile.mkdtemp(prefix="share-"))
    suggestions: list[dict] = []
    try:
        if platform == "google_maps":
            name, lat, lng, _ = parse_google_maps(url)
            geo = photon_reverse(lat, lng) if lat is not None else (geocode(name, None, None) if name else None)
            if not name and not geo:
                raise RuntimeError("Lien Google Maps non reconnu")
            item = {"name": name or (geo.address if geo else "Lieu Google Maps"),
                    "evidence": "Lien Google Maps partagé"}
            suggestions.append(build_suggestion(user_id, share_id, item, geo, None, workdir, 0))
        else:
            media = fetch_info(url, workdir)
            update_share(share_id, caption=(media.caption or media.title)[:2000] or None)
            items: list[dict] = []
            # 1) Rapide : la légende seule suffit souvent (lieux listés par le créateur).
            if (media.caption or media.title).strip():
                caption_only = Media(caption=media.caption, title=media.title, author=media.author,
                                     location_tag=media.location_tag)
                try:
                    items = gemini_places(caption_only)
                except RuntimeError as e:
                    print("Légende seule :", e)
                print(f"Légende seule : {len(items)} lieu(x)")
                # 1 bis) Secours sans IA : les listes ligne par ligne de la légende.
                if not items:
                    items = parse_caption(media.caption)
                    print(f"Lecture directe de la légende : {len(items)} lieu(x)")
            # 2) Lent, seulement si besoin : la vidéo complète (image + son).
            if not items:
                download_media(url, media, workdir)
                if not (media.video or media.images or media.caption):
                    raise RuntimeError("Contenu inaccessible (publication privée, supprimée ou bloquée)")
                items = gemini_places(media)
            if not items:
                raise RuntimeError("Aucun lieu identifiable dans cette publication")

            from collections import Counter
            from concurrent.futures import ThreadPoolExecutor

            # Lieux sans ville (lecture directe) : on devine la ville majoritaire de la publication.
            if items and not any(it.get("city") for it in items):
                def first_hit(it):
                    feats = photon(it["name"], limit=1)
                    return _geo_from_feature(feats[0], "exact") if feats else None
                with ThreadPoolExecutor(max_workers=4) as pool:
                    hits = [g for g in pool.map(first_hit, items[:12]) if g and g.city]
                if hits:
                    city, _ = Counter(g.city for g in hits).most_common(1)[0]
                    country = next(g.country for g in hits if g.city == city)
                    print("Ville déduite")
                    for it in items:
                        it.setdefault("city", city)
                        it.setdefault("country", country)

            # Les lieux apparaissent tout de suite dans « À trier » ; adresses et photos arrivent ensuite.
            existing = user_places(user_id)
            pending = sb("GET", f"/rest/v1/suggestions?user_id=eq.{user_id}&status=eq.a_valider&select=name").json()
            already = {simplify(x["name"]) for x in pending} | {simplify(x["name"]) for x in existing}
            items = [it for it in items if simplify(it["name"]) not in already]  # pas de doublons
            if not items:
                update_share(share_id, status="termine")
                print("Tous les lieux sont déjà enregistrés ou à trier")
                return
            first = []
            for item in items[:20]:
                row = {"user_id": user_id, "share_id": share_id, "name": item["name"].strip(),
                       "category": normalise_category(item.get("category"), None, None),
                       "city": item.get("city"), "country": item.get("country"),
                       "evidence": (item.get("description") or item.get("evidence") or "")[:500] or None,
                       "precision": "inconnu"}
                row["duplicate_of"] = find_duplicate(row, existing)
                first.append(row)
            created = sb("POST", "/rest/v1/suggestions", data=json.dumps(first)).json()
            update_share(share_id, status="termine")
            print(f"{len(created)} lieu(x) proposé(s), recherche des adresses et photos…")

            def enrich(args):
                i, (item, row) = args
                geo = None
                for candidate in [item.get("official_name"), item["name"]]:
                    if not candidate or geo:
                        continue
                    try:
                        geo = geocode(candidate, item.get("city"), item.get("country"))
                    except Exception as e:
                        print("Adresse introuvable :", str(e)[:120])
                try:
                    full = build_suggestion(user_id, share_id, item, geo, media.video, workdir, i)
                except Exception as e:
                    print("Photo introuvable :", item["name"], str(e)[:120])
                    return
                full.pop("user_id", None); full.pop("share_id", None)
                full["duplicate_of"] = find_duplicate(full, existing)
                try:
                    sb("PATCH", f"/rest/v1/suggestions?id=eq.{row['id']}", data=json.dumps(full))
                except Exception as e:
                    print("Mise à jour impossible :", item["name"], str(e)[:120])

            with ThreadPoolExecutor(max_workers=8) as pool:
                list(pool.map(enrich, enumerate(zip(items[:20], created))))
            return

        existing = user_places(user_id)
        for s in suggestions:
            s["duplicate_of"] = find_duplicate(s, existing)
        insert_suggestions(suggestions)
        update_share(share_id, status="termine")
        print(f"{len(suggestions)} lieu(x) proposé(s)")
    except Exception as e:  # l'erreur est affichée dans l'application
        update_share(share_id, status="erreur", error=str(e)[:500])
        raise
    finally:
        shutil.rmtree(workdir, ignore_errors=True)  # la vidéo n'est jamais conservée


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage : python process_share.py <share_id>")
    process(sys.argv[1])
