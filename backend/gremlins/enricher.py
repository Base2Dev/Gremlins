"""Fast async enrichment for real place photos (Wikipedia/Wikimedia) and verified learning resources."""

from __future__ import annotations

import asyncio
import os
import re
from typing import Any
from urllib.parse import quote_plus

import httpx

_HEADERS = {"User-Agent": "GremlinDecisionSupport/1.0 (https://github.com/gremlins)"}
_ALLOWED_IMAGE_MIMES = {"image/jpeg", "image/png", "image/webp"}


def _enrichment_enabled() -> bool:
    return os.getenv("GREMLIN_ENRICH_LIVE", "true").strip().lower() in {"1", "true", "yes", "on"}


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
            "title": f"{query} — Wikivoyage Travel Guide",
            "kind": "guide",
            "url": f"https://en.wikivoyage.org/wiki/Special:Search?search={quote_plus(query)}",
            "note": "Practical routes, stay & safety notes",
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
                params={"tag": tag, "top": 30, "per_page": 2},
            )
            if r.status_code != 200:
                return []
            out = []
            for art in r.json()[:2]:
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
    for item in books + articles:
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
) -> list[dict[str, Any]]:
    """Enrich synthesized plans concurrently with real photos or verified articles/books."""
    if not _enrichment_enabled() or not plans:
        return plans

    answer_terms = " ".join(str(v).strip() for v in (context_answers or {}).values() if str(v).strip())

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
            media = await fetch_place_media(place_q, client=client)
            if media["photos"]:
                updated["photos"] = media["photos"]
            seen = {r.get("url") for r in existing_res}
            for ref in media["reference_links"]:
                if ref["url"] not in seen:
                    existing_res.append(ref)
                    seen.add(ref["url"])
            updated["recommended_resources"] = existing_res[:4]
        else:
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
        return updated

    try:
        async with httpx.AsyncClient(
            headers=_HEADERS,
            timeout=httpx.Timeout(connect=2.0, read=4.0, write=2.0, pool=2.0),
        ) as client:
            return await asyncio.wait_for(
                asyncio.gather(*[_enrich_one(p, client) for p in plans]),
                timeout=5.0,
            )
    except Exception:
        return plans


async def enrich_roadmap_live(
    roadmap: dict[str, Any],
    *,
    goal_text: str,
    goal_category: str = "general",
    context_answers: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Attach verified books/articles/guides to a generated roadmap."""
    if not _enrichment_enabled():
        return roadmap

    updated = dict(roadmap)
    existing_res = list(updated.get("recommended_resources") or [])
    answer_terms = " ".join(str(v).strip() for v in (context_answers or {}).values() if str(v).strip())
    try:
        async with httpx.AsyncClient(
            headers=_HEADERS,
            timeout=httpx.Timeout(connect=1.5, read=2.5, write=1.5, pool=1.5),
        ) as client:
            if goal_category == "travel":
                media = await asyncio.wait_for(
                    fetch_place_media(updated.get("plan_title") or goal_text, client=client),
                    timeout=2.8,
                )
                updated["recommended_resources"] = (existing_res + media["reference_links"])[:4]
            else:
                queries = [
                    f"{updated.get('plan_title') or goal_text} {answer_terms[:60]}".strip(),
                    f"{goal_text} {answer_terms[:60]}".strip(),
                ]
                updated["recommended_resources"] = await asyncio.wait_for(
                    fetch_learning_resources(queries, existing_res, client=client),
                    timeout=2.8,
                )
    except Exception:
        pass
    return updated
