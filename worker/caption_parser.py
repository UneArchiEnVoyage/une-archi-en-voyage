"""Repérage des lieux dans une légende, sans IA.

Les créateurs de contenu voyage listent souvent leurs adresses ligne par ligne :
    📍 Quoi faire ?
    👉 Gamla Stan (vieille ville)
    👉 balade sur les quais (Strandvägen)
    🍽 Où manger ?
    👉 Komet café (petit dej ou goûter)
Ce module lit ces listes. Il sert de secours rapide quand l'IA ne répond pas.
"""

from __future__ import annotations

import re
import unicodedata

# Début de ligne : puces, emojis, numéros
_BULLET = re.compile(r"^[\s\-–—•·*>→➡️➔✓✔︎☑️✅🔸🔹▪️▫️◾️◽️]*(?:\d{1,2}[.)/-]\s*)?")
_HEADER = re.compile(r"\?\s*$|:\s*$")
_HASHTAG = re.compile(r"#\w+")

_SECTIONS = [
    (re.compile(r"manger|restau|food|brunch|d[ée]jeuner|d[îi]ner|boire|caf[ée]s?\b|bars?\b|eat|drink", re.I), "restaurant"),
    (re.compile(r"dormir|h[ôo]tel|logement|s[ée]journer|stay|sleep|airbnb", re.I), "hotel"),
    (re.compile(r"plages?|beach", re.I), "plage"),
    (re.compile(r"voir|faire|visiter|activit|do\b|see\b", re.I), "activite"),
]

_KEYWORDS = [
    (re.compile(r"\bmus[ée]e|museum|museo|galerie|gallery", re.I), "musee"),
    (re.compile(r"\bcaf[ée]|coffee|boulangerie|bakery|salon de th[ée]", re.I), "cafe"),
    (re.compile(r"\bh[ôo]tel(?!\s+de\s+ville)|\bhostel|auberge|resort|lodge", re.I), "hotel"),
    (re.compile(r"\bbar\b|pub\b|cocktail|rooftop", re.I), "bar"),
    (re.compile(r"\brestaurant|trattoria|bistro|brasserie|pizzeria|cantine", re.I), "restaurant"),
    (re.compile(r"point de vue|viewpoint|belv[ée]d[èe]re|panorama|sunset|coucher de soleil", re.I), "point_de_vue"),
    (re.compile(r"\bplage|beach|crique|calanque", re.I), "plage"),
    (re.compile(r"\bparc\b|jardin|garden|for[êe]t|lac\b|lake|cascade|[îi]le|island", re.I), "nature"),
    (re.compile(r"palais|ch[âa]teau|cath[ée]drale|[ée]glise|h[ôo]tel de ville|mairie|basilique|tour\b|pont\b|vieille ville|old town", re.I), "architecture"),
]

# Mots génériques à retirer en tête : « balade sur les quais », « excursion ferry vers »
_GENERIC_PREFIX = re.compile(
    r"^(?i:balade|promenade|excursion|visite|tour|d[ée]tour|escale|arr[êe]t|stop|journ[ée]e|soir[ée]e|"
    r"aller|passer|monter|faire)\b[^A-ZÀ-ÖØ-Þ(]*?(?:\b(?i:sur|vers|[àa]|au|aux|dans|de|du|des|en|le|la|les|l')\s+)+"
)
_TRAILING_NOISE = re.compile(r"\s*[-–—:|,].*$")


def _strip_emoji(s: str) -> str:
    return "".join(ch for ch in s if not unicodedata.category(ch).startswith(("So", "Sk", "Cs", "Co", "Mn")) or ch.isalnum())


def _has_capital(s: str) -> bool:
    return any(ch.isupper() for ch in s)


def _category(text: str, section: str | None) -> str:
    for rx, cat in _KEYWORDS:
        if rx.search(text):
            return cat
    return section or "autre"


def parse_caption(caption: str) -> list[dict]:
    """Retourne [{name, category, hint}] pour chaque ligne qui ressemble à un lieu."""
    places: list[dict] = []
    section: str | None = None
    seen: set[str] = set()
    for raw in (caption or "").splitlines():
        line = _HASHTAG.sub("", raw).strip()
        if not line:
            continue
        had_bullet = bool(re.match(r"^\s*(?:[^\w\s(«\"']|\d{1,2}[.)/-])", line))
        text = _strip_emoji(line)
        text = _BULLET.sub("", text).strip(" \t-–—•·*:")
        if not text:
            continue
        # Titre de rubrique (« Où manger ? »)
        if _HEADER.search(text) and len(text) < 40:
            section = next((cat for rx, cat in _SECTIONS if rx.search(text)), None)
            continue
        if not had_bullet or len(text) > 70:
            continue  # phrases ordinaires de la légende
        main, paren = text, ""
        m = re.match(r"^(.*?)\s*\(([^)]*)\)\s*(.*)$", text)
        if m:
            main, paren = (m.group(1) + " " + m.group(3)).strip(), m.group(2).strip()
        name = main
        # « balade sur les quais (Strandvägen) » : le vrai nom est entre parenthèses
        if paren and _has_capital(paren) and not _has_capital(main[:1]) and _GENERIC_PREFIX.search(main + " "):
            name = paren
        else:
            stripped = _GENERIC_PREFIX.sub("", main).strip()
            if stripped and _has_capital(stripped):
                name = stripped
        name = _TRAILING_NOISE.sub("", name).strip(" .!")
        if len(name) < 3 or not _has_capital(name):
            continue
        key = name.lower()
        if key in seen:
            continue
        seen.add(key)
        places.append({
            "name": name,
            "category": _category(text, section),
            "evidence": f"Cité dans la légende : « {text[:80]} »",
        })
    return places
