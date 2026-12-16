"""Fast async enrichment for real place photos (Wikipedia/Wikimedia) and verified learning resources."""

from __future__ import annotations

import asyncio
import os
import re
import unicodedata
from typing import Any
from urllib.parse import quote_plus

import httpx

from gremlins.location import extract_location_from_context, is_local_place_goal

_HEADERS = {"User-Agent": "GremlinDecisionSupport/1.0 (https://github.com/gremlins)"}
_ALLOWED_IMAGE_MIMES = {"image/jpeg", "image/png", "image/webp"}


def _enrichment_enabled() -> bool:
    return os.getenv("GREMLIN_ENRICH_LIVE", "true").strip().lower() in {"1", "true", "yes", "on"}


def _normalize_match_text(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text or "")
    ascii_text = nfkd.encode("ascii", "ignore").decode("ascii")
    return re.sub(r"[^a-z0-9]+", " ", ascii_text.lower()).strip()


async def fetch_openverse_images(
    query: str,
    *,
    client: httpx.AsyncClient,
    limit: int = 2,
) -> list[dict[str, str]]:
    """Fetch free Creative Commons / open-source photos from Openverse (zero API key)."""
    clean_q = re.sub(r"\s+", " ", (query or "").strip())
    if not clean_q:
        return []
    try:
        resp = await client.get(
            "https://api.openverse.org/v1/images/",
            params={
                "q": clean_q,
                "category": "photograph",
                "mature": "false",
                "page_size": max(4, limit * 2),
            },
        )
        if resp.status_code != 200:
            return []
        out: list[dict[str, str]] = []
        seen: set[str] = set()
        for item in resp.json().get("results", []):
            img_url = item.get("thumbnail") or item.get("url") or ""
            if not img_url or img_url in seen:
                continue
            seen.add(img_url)
            title = str(item.get("title") or clean_q).strip()[:70]
            out.append(
                {
                    "url": img_url,
                    "caption": title or clean_q,
                    "source": "Openverse",
                }
            )
            if len(out) >= limit:
                break
        return out
    except Exception:
        return []


def _extract_visual_topic_query(plan: dict[str, Any], goal_text: str, answer_terms: str) -> str:
    """Build a crisp visual search phrase (prefers dish/activity in tagline/title over brand names)."""
    tagline = str(plan.get("tagline") or "").strip()
    title = str(plan.get("title") or "").strip()
    combined = f"{goal_text} {answer_terms} {tagline} {title}".lower()

    food_cues = (
        "samosa", "pakora", "biryani", "tikka", "karahi", "kebab", "shawarma",
        "burger", "pizza", "pasta", "sushi", "ramen", "chaat", "chips",
        "sandwich", "salad", "coffee", "chai", "cake", "pastry", "ice cream",
        "wings", "fries", "noodles", "curry", "paratha", "rice bowl", "tacos",
        "chicken", "grill", "bbq", "momos", "dumpling",
    )
    matched_dishes = [c for c in food_cues if c in combined]
    is_spicy = any(w in combined for w in ("spicy", "hot", "chili", "masala"))
    if matched_dishes:
        lead = matched_dishes[0]
        return f"spicy {lead}" if is_spicy and "spicy" not in lead else lead
    if is_spicy and any(w in combined for w in ("eat", "food", "meal", "snack", "lunch", "dinner")):
        return "spicy street food"
    if any(w in combined for w in ("eat", "food", "meal", "snack", "lunch", "dinner", "cook")):
        return re.sub(r"[^a-zA-Z0-9\s]", " ", tagline or title)[:45].strip()
    return ""


async def fetch_place_media(
    place_query: str,
    *,
    client: httpx.AsyncClient,
) -> dict[str, Any]:
    """Fetch up to 3 real photos and canonical reference links for a travel destination."""
    query = (place_query or "").strip()
    if not query:
        return {"photos": [], "reference_links": []}

    photos: list[dict[str, str]] = []
    seen_urls: set[str] = set()

    async def _fetch_wiki() -> tuple[str, list[dict[str, str]]]:
        w_url = ""
        w_photos: list[dict[str, str]] = []
        try:
            search_resp = await client.get(
                "https://en.wikipedia.org/w/api.php",
                params={
                    "action": "query",
                    "list": "search",
                    "srsearch": query,
                    "srlimit": 1,
                    "format": "json",
                },
            )
            if search_resp.status_code == 200:
                hits = search_resp.json().get("query", {}).get("search", [])
                if hits:
                    title = hits[0]["title"]
                    slug = title.replace(" ", "_")
                    summary_resp = await client.get(
                        f"https://en.wikipedia.org/api/rest_v1/page/summary/{quote_plus(slug)}"
                    )
                    if summary_resp.status_code == 200:
                        s_data = summary_resp.json()
                        w_url = s_data.get("content_urls", {}).get("desktop", {}).get("page", "")
                        thumb = (s_data.get("thumbnail") or {}).get("source", "")
                        if thumb:
                            w_photos.append(
                                {
                                    "url": thumb,
                                    "caption": s_data.get("title", query),
                                    "source": "Wikipedia",
                                }
                            )
        except Exception:
            pass
        return w_url, w_photos

    async def _fetch_commons() -> list[dict[str, str]]:
        c_photos: list[dict[str, str]] = []
        try:
            commons_resp = await client.get(
                "https://commons.wikimedia.org/w/api.php",
                params={
                    "action": "query",
                    "generator": "search",
                    "gsrnamespace": 6,
                    "gsrsearch": query,
                    "gsrlimit": 5,
                    "prop": "imageinfo",
                    "iiprop": "url|mime",
                    "iiurlwidth": 640,
                    "format": "json",
                },
            )
            if commons_resp.status_code == 200:
                pages = commons_resp.json().get("query", {}).get("pages", {})
                for page in pages.values():
                    infos = page.get("imageinfo") or []
                    if not infos:
                        continue
                    info = infos[0]
                    if info.get("mime") not in _ALLOWED_IMAGE_MIMES:
                        continue
                    img_url = info.get("thumburl") or info.get("url") or ""
                    if img_url:
                        clean_title = (
                            str(page.get("title", ""))
                            .replace("File:", "")
                            .rsplit(".", 1)[0]
                            .replace("_", " ")[:70]
                        )
                        c_photos.append(
                            {
                                "url": img_url,
                                "caption": clean_title or query,
                                "source": "Wikimedia Commons",
                            }
                        )
                    if len(c_photos) >= 3:
                        break
        except Exception:
            pass
        return c_photos

    (wiki_url, wiki_photos), commons_photos = await asyncio.gather(_fetch_wiki(), _fetch_commons())
    for p in wiki_photos + commons_photos:
        if p["url"] not in seen_urls:
            seen_urls.add(p["url"])
            photos.append(p)
        if len(photos) >= 3:
            break

    if len(photos) < 2:
        ov_photos = await fetch_openverse_images(query, client=client, limit=3 - len(photos))
        for p in ov_photos:
            if p["url"] not in seen_urls:
                seen_urls.add(p["url"])
                photos.append(p)
            if len(photos) >= 3:
                break

    ref_links: list[dict[str, str]] = []
    if wiki_url:
        ref_links.append(
            {
                "title": f"{query} — Overview & History",
                "kind": "guide",
                "url": wiki_url,
                "note": "Wikipedia destination guide",
            }
        )
    ref_links.append(
        {
            "title": f"{query} — Traveler Discussions",
            "kind": "place_info",
            "url": f"https://www.reddit.com/search/?q={quote_plus(query + ' travel tips review')}",
            "note": "Real traveler experiences & recent tips",
        }
    )
    ref_links.append(
        {
            "title": f"{query} (Google Maps)",
            "kind": "place_info",
            "url": f"https://www.google.com/maps/search/?api=1&query={quote_plus(query)}",
            "note": "Open location directly on Google Maps",
        }
    )
    ref_links.append(
        {
            "title": f"{query} — Wikivoyage Travel Guide",
            "kind": "guide",
            "url": f"https://en.wikivoyage.org/wiki/Special:Search?search={quote_plus(query)}",
            "note": "Practical routes, stay & safety notes",
        }
    )

    return {"photos": photos[:3], "reference_links": ref_links}


async def _check_url_reachable(url: str, client: httpx.AsyncClient) -> bool:
    if not url or not url.startswith(("http://", "https://")):
        return False
    try:
        resp = await client.head(url, follow_redirects=True, timeout=1.4)
        # Treat 403/405 as alive (many doc sites block HEAD), reject 404/410/5xx.
        return resp.status_code < 400 or resp.status_code in (403, 405)
    except Exception:
        return False


def _extract_dev_tag(query: str) -> str:
    lowered = (query or "").lower()
    if "c++" in lowered or "cpp" in lowered:
        return "cpp"
    if "c#" in lowered or "csharp" in lowered:
        return "csharp"
    if "node.js" in lowered or "nodejs" in lowered:
        return "node"
    tokens = re.findall(r"[a-z0-9]+", lowered)
    stop = {
        "learn", "learning", "coding", "programming", "tutorial", "best", "guide",
        "course", "for", "and", "with", "how", "to", "basics", "fundamentals",
        "project", "projects", "track", "roadmap", "study",
    }
    for tok in tokens:
        if tok not in stop and len(tok) >= 2:
            return tok
    return tokens[0] if tokens else "programming"


async def fetch_learning_resources(
    queries: list[str],
    existing_resources: list[dict[str, Any]],
    *,
    client: httpx.AsyncClient,
) -> list[dict[str, Any]]:
    """Verify LLM-suggested resources and supplement with live OpenLibrary books & Dev.to articles."""
    verified: list[dict[str, Any]] = []
    seen_urls: set[str] = set()

    # 1. Verify any LLM-provided links concurrently
    if existing_resources:
        checks = await asyncio.gather(
            *[_check_url_reachable(r.get("url", ""), client) for r in existing_resources[:4]],
            return_exceptions=True,
        )
        for res, ok in zip(existing_resources[:4], checks):
            url = (res.get("url") or "").strip()
            if ok is True and url and url not in seen_urls:
                seen_urls.add(url)
                verified.append(
                    {
                        "title": res.get("title") or url,
                        "kind": res.get("kind") or "article",
                        "url": url,
                        "note": res.get("note") or "",
                    }
                )

    clean_q = next((q.strip() for q in (queries or []) if str(q).strip()), "")
    if not clean_q:
        return verified[:5]

    # 2. Fetch real Books (OpenLibrary) & popular Articles (Dev.to) concurrently
    tag = _extract_dev_tag(clean_q)

    async def _get_books() -> list[dict[str, str]]:
        try:
            r = await client.get(
                "https://openlibrary.org/search.json",
                params={"q": clean_q, "limit": 2},
            )
            if r.status_code != 200:
                return []
            out = []
            for doc in r.json().get("docs", [])[:2]:
                key = doc.get("key")
                title = doc.get("title")
                if not key or not title:
                    continue
                authors = ", ".join((doc.get("author_name") or [])[:1])
                out.append(
                    {
                        "title": title,
                        "kind": "book",
                        "url": f"https://openlibrary.org{key}",
                        "note": f"Book by {authors}" if authors else "OpenLibrary book",
                    }
                )
            return out
        except Exception:
            return []

    async def _get_articles() -> list[dict[str, str]]:
        try:
            r = await client.get(
                "https://dev.to/api/articles",
                params={"tag": tag, "top": 30, "per_page": 8},
            )
            if r.status_code != 200:
                return []
            raw_arts = r.json() or []
            # Prefer articles whose title actually mentions the target topic/tag
            matching = [a for a in raw_arts if tag in str(a.get("title") or "").lower()]
            chosen = (matching or raw_arts)[:2]
            out = []
            for art in chosen:
                url = art.get("url")
                title = art.get("title")
                if not url or not title:
                    continue
                mins = art.get("reading_time_minutes")
                out.append(
                    {
                        "title": title,
                        "kind": "article",
                        "url": url,
                        "note": f"{mins} min read • Dev.to" if mins else "Dev.to article",
                    }
                )
            return out
        except Exception:
            return []

    books, articles = await asyncio.gather(_get_books(), _get_articles())
    yt_query = quote_plus(f"{clean_q} tutorial")
    youtube_item = {
        "title": f"{clean_q} — Video Tutorials (YouTube)",
        "kind": "tutorial",
        "url": f"https://www.youtube.com/results?search_query={yt_query}",
        "note": "Step-by-step video walkthroughs on this topic",
    }
    for item in [youtube_item] + books + articles:
        if item["url"] not in seen_urls:
            seen_urls.add(item["url"])
            verified.append(item)
        if len(verified) >= 5:
            break

    return verified[:5]


async def enrich_plans_live(
    plans: list[dict[str, Any]],
    *,
    goal_category: str,
    goal_text: str,
    context_answers: dict[str, Any] | None = None,
    nearby_places: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Enrich synthesized plans concurrently with real photos, local OSM links, or verified learning resources."""
    if not plans:
        return plans

    answer_terms = " ".join(str(v).strip() for v in (context_answers or {}).values() if str(v).strip())
    places_list = list(nearby_places or [])
    user_location = extract_location_from_context(goal_text, context_answers)
    treat_as_local = goal_category == "local" or (
        goal_category == "general" and is_local_place_goal(goal_text, context_answers)
    )

    def _attach_local_links(updated: dict[str, Any], existing_res: list[dict[str, Any]]) -> list[dict[str, Any]]:
        seen = {r.get("url") for r in existing_res if r.get("url")}
        title_raw = str(updated.get("title") or "").strip()
        focus_raw = str(updated.get("destination_or_focus") or "").strip()
        title_n = _normalize_match_text(title_raw)
        focus_n = _normalize_match_text(focus_raw)
        title_words = {w for w in title_n.split() if len(w) >= 3}
        focus_words = {w for w in focus_n.split() if len(w) >= 3}

        matched_places: list[dict[str, Any]] = []
        for p in places_list:
            pname = str(p.get("name") or "")
            p_n = _normalize_match_text(pname)
            if not p_n:
                continue
            p_words = {w for w in p_n.split() if len(w) >= 3}
            if (
                p_n in title_n
                or p_n in focus_n
                or (len(title_n) >= 5 and title_n in p_n)
                or len(p_words & title_words) >= 2
                or len(p_words & focus_words) >= 2
            ):
                matched_places.append(p)

        for p in matched_places[:2]:
            url = p.get("google_maps_url") or p.get("osm_url")
            if url and url not in seen:
                seen.add(url)
                area = ", ".join(x for x in (p.get("street"), p.get("district"), p.get("city")) if x)
                dist = f"~{p['distance_km']} km away" if p.get("distance_km") is not None else ""
                note = " • ".join(x for x in (p.get("category"), area, dist) if x)
                existing_res.append(
                    {
                        "title": f"{p['name']} (Google Maps)",
                        "kind": "place_info",
                        "url": url,
                        "note": note or "Open verified location on Google Maps",
                    }
                )

        # If card didn't match an exact OSM venue (e.g. generic grocery store / snack idea),
        # provide a clean Google Maps nearby search link instead of leaving it blank.
        if not matched_places:
            search_subject = focus_raw or title_raw or goal_text
            if user_location and user_location.lower() not in search_subject.lower():
                q_str = f"{search_subject} near {user_location}"
                label = f"Search {title_raw or 'nearby'} on Google Maps"
                note = f"Find nearby options around {user_location}"
            else:
                q_str = search_subject
                label = f"Search {title_raw or search_subject} on Google Maps"
                note = "Search nearby places on Google Maps"
            gmaps_search_url = f"https://www.google.com/maps/search/?api=1&query={quote_plus(q_str)}"
            if gmaps_search_url not in seen:
                seen.add(gmaps_search_url)
                existing_res.append(
                    {
                        "title": label[:65],
                        "kind": "place_info",
                        "url": gmaps_search_url,
                        "note": note,
                    }
                )

        return existing_res[:4]

    # Pre-attach deterministic Google Maps / fallback links BEFORE any live network calls
    # so timeouts never wipe out place links.
    base_plans: list[dict[str, Any]] = []
    for p in plans:
        updated = dict(p)
        existing_res = list(updated.get("recommended_resources") or [])
        if treat_as_local:
            updated["search_query_place"] = ""
            updated["recommended_resources"] = _attach_local_links(updated, existing_res)
        elif goal_category == "travel":
            place_q = (
                updated.get("search_query_place")
                or updated.get("destination_or_focus")
                or updated.get("title")
                or goal_text
            )
            seen = {r.get("url") for r in existing_res if r.get("url")}
            for ref in (
                {
                    "title": f"{place_q} (Google Maps)",
                    "kind": "place_info",
                    "url": f"https://www.google.com/maps/search/?api=1&query={quote_plus(place_q)}",
                    "note": "Open location directly on Google Maps",
                },
                {
                    "title": f"{place_q} — Traveler Discussions",
                    "kind": "place_info",
                    "url": f"https://www.reddit.com/search/?q={quote_plus(place_q + ' travel tips review')}",
                    "note": "Real traveler experiences & recent tips",
                },
            ):
                if ref["url"] not in seen:
                    seen.add(ref["url"])
                    existing_res.append(ref)
            updated["recommended_resources"] = existing_res[:4]
        base_plans.append(updated)

    if not _enrichment_enabled():
        return base_plans

    async def _enrich_one(plan: dict[str, Any], client: httpx.AsyncClient) -> dict[str, Any]:
        updated = dict(plan)
        existing_res = list(updated.get("recommended_resources") or [])
        if goal_category == "travel":
            place_q = (
                updated.get("search_query_place")
                or updated.get("destination_or_focus")
                or updated.get("title")
                or goal_text
            )
            try:
                media = await asyncio.wait_for(fetch_place_media(place_q, client=client), timeout=3.2)
            except Exception:
                media = {"photos": [], "reference_links": []}
            if media["photos"]:
                updated["photos"] = media["photos"]
            # Order: Wikipedia (if found), Traveler Discussions, Google Maps, Wikivoyage
            merged_res: list[dict[str, Any]] = []
            seen_u: set[str] = set()
            for ref in media["reference_links"] + existing_res:
                u = ref.get("url")
                if u and u not in seen_u:
                    seen_u.add(u)
                    merged_res.append(ref)
            updated["recommended_resources"] = merged_res[:4]
        elif treat_as_local:
            visual_q = _extract_visual_topic_query(updated, goal_text, answer_terms)
            try:
                updated["photos"] = (
                    await asyncio.wait_for(
                        fetch_openverse_images(visual_q, client=client, limit=2),
                        timeout=2.8,
                    )
                    if visual_q
                    else []
                )
            except Exception:
                updated["photos"] = []
        elif goal_category in ("learning", "project"):
            # Never attach travel photos to non-travel plans.
            updated["photos"] = []
            updated["search_query_place"] = ""
            queries = list(updated.get("resource_queries") or [])
            if not queries:
                queries = [
                    f"{updated.get('destination_or_focus') or goal_text} {answer_terms[:60]}".strip()
                ]
            updated["recommended_resources"] = await fetch_learning_resources(
                queries,
                existing_res,
                client=client,
            )
        else:
            # General goals (e.g. home-cooked meals): keep verified links & attach dish photos when visual.
            visual_q = _extract_visual_topic_query(updated, goal_text, answer_terms)
            try:
                updated["photos"] = (
                    await asyncio.wait_for(
                        fetch_openverse_images(visual_q, client=client, limit=2),
                        timeout=2.8,
                    )
                    if visual_q
                    else []
                )
            except Exception:
                updated["photos"] = []
            updated["search_query_place"] = ""
            if existing_res:
                checks = await asyncio.gather(
                    *[_check_url_reachable(r.get("url", ""), client) for r in existing_res[:3]],
                    return_exceptions=True,
                )
                updated["recommended_resources"] = [
                    r for r, ok in zip(existing_res[:3], checks) if ok is True
                ]
        return updated

    try:
        async with httpx.AsyncClient(
            headers=_HEADERS,
            timeout=httpx.Timeout(connect=2.0, read=4.0, write=2.0, pool=2.0),
        ) as client:
            return await asyncio.wait_for(
                asyncio.gather(*[_enrich_one(p, client) for p in base_plans]),
                timeout=5.5,
            )
    except Exception:
        return base_plans


async def enrich_roadmap_live(
    roadmap: dict[str, Any],
    *,
    goal_text: str,
    goal_category: str = "general",
    context_answers: dict[str, Any] | None = None,
    chosen_plan: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Attach verified books/articles/tutorials or travel/place guides to a generated roadmap."""
    if not _enrichment_enabled():
        return roadmap

    updated = dict(roadmap)
    plan_res = list((chosen_plan or {}).get("recommended_resources") or [])
    existing_res = list(updated.get("recommended_resources") or [])
    seen_init = {r.get("url") for r in existing_res if r.get("url")}
    for r in plan_res:
        if r.get("url") and r["url"] not in seen_init:
            seen_init.add(r["url"])
            existing_res.append(r)

    subject = (
        (chosen_plan or {}).get("search_query_place")
        or (chosen_plan or {}).get("destination_or_focus")
        or (chosen_plan or {}).get("title")
        or updated.get("plan_title")
        or goal_text
    )
    answer_terms = " ".join(str(v).strip() for v in (context_answers or {}).values() if str(v).strip())
    try:
        async with httpx.AsyncClient(
            headers=_HEADERS,
            timeout=httpx.Timeout(connect=1.5, read=2.5, write=1.5, pool=1.5),
        ) as client:
            if goal_category == "travel":
                media = await asyncio.wait_for(
                    fetch_place_media(subject, client=client),
                    timeout=2.8,
                )
                seen = {r.get("url") for r in existing_res if r.get("url")}
                merged = list(existing_res)
                for ref in media["reference_links"]:
                    if ref["url"] not in seen:
                        seen.add(ref["url"])
                        merged.append(ref)
                updated["recommended_resources"] = merged[:5]
            elif goal_category in ("learning", "project"):
                plan_queries = list((chosen_plan or {}).get("resource_queries") or [])
                queries = plan_queries + [
                    f"{subject} {answer_terms[:60]}".strip(),
                    f"{goal_text} {answer_terms[:60]}".strip(),
                ]
                updated["recommended_resources"] = await asyncio.wait_for(
                    fetch_learning_resources(queries, existing_res, client=client),
                    timeout=2.8,
                )
            else:
                verified_existing: list[dict[str, Any]] = []
                if existing_res:
                    checks = await asyncio.gather(
                        *[_check_url_reachable(r.get("url", ""), client) for r in existing_res[:4]],
                        return_exceptions=True,
                    )
                    verified_existing = [
                        r for r, ok in zip(existing_res[:4], checks) if ok is True
                    ]
                if not verified_existing and any(
                    k in f"{goal_text} {answer_terms}".lower()
                    for k in ("cook", "recipe", "home cooked", "home-cooked")
                ):
                    verified_existing.append(
                        {
                            "title": f"{subject} — Recipe Video Guide (YouTube)",
                            "kind": "tutorial",
                            "url": f"https://www.youtube.com/results?search_query={quote_plus(str(subject) + ' recipe')}",
                            "note": "Step-by-step cooking walkthrough",
                        }
                    )
                updated["recommended_resources"] = verified_existing[:4]
    except Exception:
        pass
    return updated
