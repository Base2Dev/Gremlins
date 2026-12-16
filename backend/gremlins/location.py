"""Zero-setup, free OpenStreetMap (Nominatim + Photon) location & nearby-place grounding."""

from __future__ import annotations

import asyncio
import math
import os
import re
from typing import Any
from urllib.parse import quote_plus

import httpx

_HEADERS = {"User-Agent": "GremlinDecisionSupport/1.0 (https://github.com/gremlins)"}
_NOMINATIM_URL = "https://nominatim.openstreetmap.org"
_PHOTON_URL = "https://photon.komoot.io"

_GEOCODE_CACHE: dict[str, dict[str, Any]] = {}

_GENERIC_PLACE_NAMES = {
    "restaurant",
    "restaurante",
    "cafe",
    "café",
    "fast food",
    "fast_food",
    "food",
    "hotel",
    "shop",
    "market",
    "bakery",
}

_NON_LOCATION_PHRASES = {
    "solo",
    "couple",
    "family",
    "friends",
    "solo from my city",
    "solo traveler",
    "flexible",
    "anywhere",
    "home cooked",
    "home-cooked",
    "at home",
    "cook at home",
    "order in",
    "order delivery",
    "go out",
    "go out to eat",
    "dine out",
    "full meal",
    "snack",
    "budget",
    "no preference",
    "any",
}

_CRAVING_KEYWORDS = (
    "spicy",
    "biryani",
    "karahi",
    "tikka",
    "kebab",
    "nihari",
    "desi",
    "pakistani",
    "indian",
    "chaat",
    "samosa",
    "pakora",
    "roll",
    "wings",
    "tandoori",
    "burger",
    "pizza",
    "pasta",
    "sushi",
    "ramen",
    "chinese",
    "thai",
    "korean",
    "mexican",
    "shawarma",
    "falafel",
    "steak",
    "bbq",
    "grill",
    "seafood",
    "sandwich",
    "salad",
    "vegan",
    "vegetarian",
    "halal",
    "breakfast",
    "brunch",
    "coffee",
    "tea",
    "chai",
    "bakery",
    "dessert",
    "ice cream",
    "cake",
    "pastry",
)


def _live_location_enabled() -> bool:
    return os.getenv("GREMLIN_ENRICH_LIVE", "true").strip().lower() in {"1", "true", "yes", "on"}


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(2 * r * math.asin(math.sqrt(a)), 2)


def _format_short_label(parts: list[str | None]) -> str:
    cleaned: list[str] = []
    seen: set[str] = set()
    for part in parts:
        val = (part or "").strip()
        if not val:
            continue
        low = val.lower()
        if low not in seen:
            seen.add(low)
            cleaned.append(val)
    return ", ".join(cleaned[:3])


def _is_meaningful_location(text: str) -> bool:
    clean = (text or "").strip()
    if len(clean) < 2:
        return False
    low = clean.lower()
    if low in _NON_LOCATION_PHRASES:
        return False
    if any(low.startswith(p) for p in ("under ", "$", "pkr ", "rs ", "eur ")):
        return False
    return True


def extract_location_from_context(goal_text: str, context_answers: dict[str, Any] | None) -> str | None:
    """Return a user-supplied city/area string from answers or goal text, if present."""
    answers = context_answers or {}
    priority_keys = (
        "user_location",
        "location",
        "city_area",
        "neighborhood",
        "area",
        "city",
        "departure_location",
        "departure_and_travelers",
        "travelers_and_origin",
        "where",
    )

    for key in priority_keys:
        val = answers.get(key)
        if isinstance(val, str) and _is_meaningful_location(val):
            return val.strip()

    for key, val in answers.items():
        kl = str(key).lower()
        if any(
            tok in kl
            for tok in (
                "location", "city", "area", "neighbor", "address", "origin",
                "depart", "where", "zone", "sector", "town", "region", "locale",
            )
        ):
            if isinstance(val, str) and _is_meaningful_location(val):
                return val.strip()

    # Check if the goal or optional additional_notes explicitly states a location like "eat in F-7 Islamabad"
    extra_text = str(answers.get("additional_notes") or "").strip()
    for text_src in (extra_text, goal_text or ""):
        if not text_src:
            continue
        match = re.search(
            r"\b(?:in|at|near|around|from)\s+([A-Za-z0-9][A-Za-z0-9\-\s,]{2,45}?)(?:\s+(?:for|with|under|within|on|today|tonight|now)\b|[.?!]|$)",
            text_src,
            flags=re.IGNORECASE,
        )
        if match:
            candidate = match.group(1).strip(" ,.")
            blocked_tails = {
                "a budget", "my budget", "pakistan", "mind", "general", "home", "person",
                "python", "javascript", "c++", "data", "3 months", "a week", "minutes",
            }
            if _is_meaningful_location(candidate) and candidate.lower() not in blocked_tails:
                if not re.match(r"^(?:a|an|the|\d+)\b", candidate.lower()):
                    return candidate

    return None


def detect_food_mode(goal_text: str, context_answers: dict[str, Any] | None) -> str | None:
    """Return 'home_cooked', 'out_or_delivery', or None based on goal and answers."""
    combined = " ".join(
        [goal_text or ""] + [str(v) for v in (context_answers or {}).values() if str(v).strip()]
    ).lower()
    if any(k in combined for k in ("home cooked", "home-cooked", "cook at home", "homemade", "make at home", "cook myself")):
        return "home_cooked"
    if any(
        k in combined
        for k in (
            "order in",
            "order delivery",
            "order food",
            "food delivery",
            "delivery",
            "takeout",
            "take away",
            "go out",
            "dine out",
            "dine-in",
            "eat out",
            "restaurant",
            "cafe",
            "near me",
            "nearby",
        )
    ):
        return "out_or_delivery"
    return None


def is_local_place_goal(goal_text: str, context_answers: dict[str, Any] | None) -> bool:
    """Return True when recommendations depend on real local places near the user."""
    mode = detect_food_mode(goal_text, context_answers)
    if mode == "out_or_delivery":
        return True
    if mode == "home_cooked":
        return False

    combined = " ".join(
        [goal_text or ""] + [str(v) for v in (context_answers or {}).values() if str(v).strip()]
    ).lower()
    local_cues = (
        "near me",
        "nearby",
        "where to go",
        "where to eat",
        "best place",
        "places to",
        "hangout",
        "coffee shop",
        "gym near",
        "coworking",
        "date spot",
        "dinner spot",
        "lunch spot",
        "breakfast spot",
    )
    return any(cue in combined for cue in local_cues)


async def geocode_location(
    query: str,
    *,
    client: httpx.AsyncClient | None = None,
) -> dict[str, Any] | None:
    """Resolve a city, sector, or neighborhood string into coordinates via Nominatim."""
    clean = (query or "").strip()
    if not clean or not _live_location_enabled():
        return None

    cache_key = clean.lower()
    if cache_key in _GEOCODE_CACHE:
        return dict(_GEOCODE_CACHE[cache_key])

    async def _run(c: httpx.AsyncClient) -> dict[str, Any] | None:
        resp = await c.get(
            f"{_NOMINATIM_URL}/search",
            params={
                "q": clean,
                "format": "json",
                "addressdetails": 1,
                "accept-language": "en",
                "limit": 1,
            },
        )
        if resp.status_code != 200:
            return None
        items = resp.json()
        if not items:
            return None
        top = items[0]
        addr = top.get("address") or {}
        suburb = addr.get("suburb") or addr.get("neighbourhood") or addr.get("quarter") or addr.get("city_district")
        city = addr.get("city") or addr.get("town") or addr.get("village") or addr.get("state_district") or addr.get("state")
        country = addr.get("country")
        short_label = _format_short_label([suburb, city, country]) or str(top.get("display_name", clean)).split(",")[0]
        result = {
            "query": clean,
            "lat": float(top["lat"]),
            "lon": float(top["lon"]),
            "display_name": top.get("display_name", clean),
            "short_label": short_label,
            "city": city or suburb or clean,
            "country": country or "",
        }
        if len(_GEOCODE_CACHE) >= 128:
            _GEOCODE_CACHE.clear()
        _GEOCODE_CACHE[cache_key] = result
        return dict(result)

    try:
        if client is not None:
            return await _run(client)
        async with httpx.AsyncClient(
            headers=_HEADERS,
            timeout=httpx.Timeout(connect=2.0, read=3.5, write=2.0, pool=2.0),
        ) as owned:
            return await _run(owned)
    except Exception:
        return None


async def reverse_geocode(
    lat: float,
    lon: float,
    *,
    client: httpx.AsyncClient | None = None,
) -> dict[str, Any] | None:
    """Convert latitude/longitude into a readable neighborhood/city label using Photon + Nominatim."""
    if not _live_location_enabled():
        return None

    async def _run(c: httpx.AsyncClient) -> dict[str, Any] | None:
        try:
            r_ph = await c.get(
                f"{_PHOTON_URL}/reverse",
                params={"lat": lat, "lon": lon, "lang": "en"},
            )
            if r_ph.status_code == 200:
                feats = r_ph.json().get("features") or []
                if feats:
                    props = feats[0].get("properties") or {}
                    district = props.get("district") or props.get("locality") or props.get("suburb")
                    city = props.get("city") or props.get("county") or props.get("state")
                    country = props.get("country")
                    short_label = _format_short_label([district, city, country])
                    if short_label:
                        return {
                            "lat": lat,
                            "lon": lon,
                            "short_label": short_label,
                            "city": city or district or "",
                            "country": country or "",
                            "display_name": short_label,
                        }
        except Exception:
            pass

        r_nom = await c.get(
            f"{_NOMINATIM_URL}/reverse",
            params={"lat": lat, "lon": lon, "format": "json", "accept-language": "en"},
        )
        if r_nom.status_code != 200:
            return None
        data = r_nom.json()
        addr = data.get("address") or {}
        suburb = addr.get("suburb") or addr.get("neighbourhood") or addr.get("quarter")
        city = addr.get("city") or addr.get("town") or addr.get("village") or addr.get("state")
        country = addr.get("country")
        short_label = _format_short_label([suburb, city, country]) or data.get("display_name", "")
        return {
            "lat": lat,
            "lon": lon,
            "short_label": short_label,
            "city": city or "",
            "country": country or "",
            "display_name": data.get("display_name", short_label),
        }

    try:
        if client is not None:
            return await _run(client)
        async with httpx.AsyncClient(
            headers=_HEADERS,
            timeout=httpx.Timeout(connect=2.0, read=3.5, write=2.0, pool=2.0),
        ) as owned:
            return await _run(owned)
    except Exception:
        return None


def _build_place_search_terms(goal_text: str, context_answers: dict[str, Any] | None) -> list[str]:
    combined = " ".join(
        [goal_text or ""] + [str(v) for v in (context_answers or {}).values() if str(v).strip()]
    ).lower()

    terms: list[str] = []
    for kw in _CRAVING_KEYWORDS:
        if kw != "spicy" and kw in combined and kw not in terms:
            terms.append(kw)

    is_spicy_or_savory = any(
        k in combined
        for k in (
            "spicy", "savory", "hot", "tikka", "bbq", "chaat", "biryani",
            "samosa", "pakora", "roll", "shawarma", "karahi", "kebab", "wings", "tandoori", "desi",
        )
    )
    if is_spicy_or_savory:
        for d in ("grill", "fast food", "restaurant", "tikka"):
            if d not in terms:
                terms.append(d)
    elif any(k in combined for k in ("coffee", "tea", "chai", "bakery", "dessert", "sweet", "cake", "pastry")):
        for d in ("cafe", "bakery", "coffee"):
            if d not in terms:
                terms.append(d)
    elif any(k in combined for k in ("snack", "quick bite")):
        for d in ("fast food", "cafe", "restaurant"):
            if d not in terms:
                terms.append(d)
    elif any(k in combined for k in ("gym", "workout", "fitness")):
        terms.extend(["gym", "fitness"])
    elif any(k in combined for k in ("study", "cowork", "laptop", "quiet")):
        terms.extend(["cafe", "library"])
    elif any(k in combined for k in ("park", "walk", "hangout", "visit")):
        terms.extend(["park", "cafe", "restaurant"])
    else:
        for d in ("restaurant", "grill", "cafe"):
            if d not in terms:
                terms.append(d)

    return terms[:4]


async def find_nearby_places(
    location_query: str,
    *,
    goal_text: str = "",
    context_answers: dict[str, Any] | None = None,
    limit: int = 8,
    client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    """Geocode location_query and retrieve real nearby places via OpenStreetMap Photon."""
    if not _live_location_enabled():
        return {"location": None, "places": []}

    async def _run(c: httpx.AsyncClient) -> dict[str, Any]:
        loc = await geocode_location(location_query, client=c)
        if not loc:
            return {"location": None, "places": []}

        lat, lon = loc["lat"], loc["lon"]
        delta = 0.028  # ~3 km bounding box so immediate neighborhood spots come first
        bbox = f"{lon - delta},{lat - delta},{lon + delta},{lat + delta}"
        terms = _build_place_search_terms(goal_text, context_answers)

        async def _search_term(term: str) -> list[dict[str, Any]]:
            try:
                resp = await c.get(
                    f"{_PHOTON_URL}/api/",
                    params={
                        "q": term,
                        "bbox": bbox,
                        "lang": "en",
                        "limit": 8,
                    },
                )
                if resp.status_code != 200:
                    return []
                return resp.json().get("features") or []
            except Exception:
                return []

        batches = await asyncio.gather(*[_search_term(t) for t in terms])
        places: list[dict[str, Any]] = []
        seen_names: set[str] = set()

        for features in batches:
            for feat in features:
                props = feat.get("properties") or {}
                coords = (feat.get("geometry") or {}).get("coordinates") or []
                name = str(props.get("name") or "").strip()
                if not name or name.lower() in _GENERIC_PLACE_NAMES or len(coords) < 2:
                    continue
                norm = re.sub(r"\s+", " ", name.lower())
                if norm in seen_names:
                    continue

                p_lon, p_lat = float(coords[0]), float(coords[1])
                dist_km = _haversine_km(lat, lon, p_lat, p_lon)
                if dist_km > 8.0:
                    continue

                seen_names.add(norm)
                district = props.get("district") or props.get("locality") or ""
                street = props.get("street") or ""
                city = props.get("city") or loc.get("city") or ""
                category = str(props.get("osm_value") or props.get("osm_key") or "place").replace("_", " ")
                query_parts = [x for x in (name, district or street, city or loc.get("country")) if x]
                gmaps_q = quote_plus(", ".join(query_parts)) if query_parts else f"{p_lat:.5f},{p_lon:.5f}"
                places.append(
                    {
                        "name": name,
                        "category": category,
                        "district": district,
                        "street": street,
                        "city": city,
                        "distance_km": dist_km,
                        "lat": p_lat,
                        "lon": p_lon,
                        "google_maps_url": f"https://www.google.com/maps/search/?api=1&query={gmaps_q}",
                        "osm_url": f"https://www.openstreetmap.org/?mlat={p_lat:.5f}&mlon={p_lon:.5f}#map=17/{p_lat:.5f}/{p_lon:.5f}",
                    }
                )

        places.sort(key=lambda p: p["distance_km"])
        return {"location": loc, "places": places[:limit]}

    try:
        if client is not None:
            return await _run(client)
        async with httpx.AsyncClient(
            headers=_HEADERS,
            timeout=httpx.Timeout(connect=2.0, read=4.0, write=2.0, pool=2.0),
        ) as owned:
            return await asyncio.wait_for(_run(owned), timeout=4.5)
    except Exception:
        return {"location": None, "places": []}
