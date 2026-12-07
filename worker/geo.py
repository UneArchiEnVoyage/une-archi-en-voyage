"""Catégories et continents."""

from __future__ import annotations

CATEGORIES = {
    "architecture", "hotel", "cafe", "restaurant", "bar", "musee", "nature",
    "plage", "point_de_vue", "boutique", "activite", "autre",
}

# Correspondances OpenStreetMap (clé/valeur) → catégorie de l'application
OSM_MAP = {
    ("tourism", "hotel"): "hotel", ("tourism", "guest_house"): "hotel", ("tourism", "hostel"): "hotel",
    ("tourism", "motel"): "hotel", ("tourism", "apartment"): "hotel", ("tourism", "chalet"): "hotel",
    ("amenity", "cafe"): "cafe", ("shop", "coffee"): "cafe", ("shop", "bakery"): "cafe",
    ("amenity", "restaurant"): "restaurant", ("amenity", "fast_food"): "restaurant",
    ("amenity", "bar"): "bar", ("amenity", "pub"): "bar",
    ("tourism", "museum"): "musee", ("tourism", "gallery"): "musee", ("amenity", "arts_centre"): "musee",
    ("tourism", "viewpoint"): "point_de_vue",
    ("natural", "beach"): "plage", ("leisure", "beach_resort"): "plage",
    ("leisure", "park"): "nature", ("leisure", "garden"): "nature", ("boundary", "national_park"): "nature",
    ("tourism", "attraction"): "activite", ("leisure", "sports_centre"): "activite",
}


def normalise_category(ai_value: str | None, osm_key: str | None, osm_value: str | None) -> str:
    v = (ai_value or "").strip().lower().replace(" ", "_").replace("é", "e").replace("è", "e")
    aliases = {"hôtel": "hotel", "musée": "musee", "viewpoint": "point_de_vue", "beach": "plage",
               "museum": "musee", "shop": "boutique", "store": "boutique", "activity": "activite"}
    v = aliases.get(v, v)
    if v in CATEGORIES and v != "autre":
        return v
    if osm_key == "natural" and osm_value not in (None, "beach"):
        return "nature"
    if osm_key in ("building", "historic") or (osm_key == "amenity" and osm_value == "place_of_worship"):
        return "architecture"
    if osm_key == "shop":
        return "boutique"
    return OSM_MAP.get((osm_key, osm_value), "autre")


_AFRICA = "DZ AO BJ BW BF BI CV CM CF TD KM CD CG CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR LY MG MW ML MR MU YT MA MZ NA NE NG RE RW SH ST SN SC SL SO ZA SS SD TZ TG TN UG EH ZM ZW"
_ASIA = "AF AM AZ BH BD BT BN KH CN CY GE HK IN ID IR IQ IL JP JO KZ KW KG LA LB MO MY MV MN MM NP KP OM PK PS PH QA SA SG KR LK SY TW TJ TH TL TR TM AE UZ VN YE"
_EUROPE = "AL AD AT BY BE BA BG HR CZ DK EE FO FI FR DE GI GR GG HU IS IE IM IT JE XK LV LI LT LU MT MD MC ME NL MK NO PL PT RO RU SM RS SK SI ES SJ SE CH UA GB VA AX"
_NORTH = "AI AG AW BS BB BZ BM BQ CA KY CR CU CW DM DO SV GL GD GP GT HT HN JM MQ MX MS NI PA PR BL KN LC MF PM VC SX TT TC US VG VI"
_SOUTH = "AR BO BR CL CO EC FK GF GY PY PE SR UY VE"
_OCEANIA = "AS AU CK FJ PF GU KI MH FM NR NC NZ NU NF MP PW PG PN WS SB TK TO TV VU WF"

_CONTINENTS = {}
for codes, name in [(_AFRICA, "Afrique"), (_ASIA, "Asie"), (_EUROPE, "Europe"),
                    (_NORTH, "Amérique du Nord"), (_SOUTH, "Amérique du Sud"), (_OCEANIA, "Océanie")]:
    for c in codes.split():
        _CONTINENTS[c] = name


def continent_for(country_code: str | None) -> str | None:
    return _CONTINENTS.get((country_code or "").upper())
