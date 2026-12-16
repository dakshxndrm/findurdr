"""Optional SerpAPI Google Maps reviews adapter (OFF by default).

Policy notice (v2 Section 4):
  SerpAPI is optional, disabled by default (ENABLE_SERPAPI=false), and NOT recommended
  for public launch. Google sued SerpApi in Dec 2025 under the DMCA. Returned Google
  content must NEVER be persisted to disk or database.
"""

from __future__ import annotations

import os
from typing import Any
import httpx


async def fetch_serpapi_reviews(
    client: httpx.AsyncClient,
    place_id: str,
    serpapi_key: str | None = None,
) -> list[dict[str, Any]]:
    """Optional adapter to fetch additional Google Maps reviews in-memory via SerpAPI."""
    enabled = os.getenv("ENABLE_SERPAPI", "false").strip().lower() == "true"
    key = (serpapi_key or os.getenv("SERPAPI_KEY", "")).strip()
    if not enabled or not key:
        return []

    try:
        resp = await client.get(
            "https://serpapi.com/search.json",
            params={
                "engine": "google_maps_reviews",
                "place_id": place_id,
                "api_key": key,
            },
            timeout=10.0,
        )
        if resp.status_code != 200:
            return []
        data = resp.json()
        out: list[dict[str, Any]] = []
        for rev in data.get("reviews", [])[:15]:
            snippet = (rev.get("snippet") or "").strip()
            if not snippet:
                continue
            out.append({
                "authorName": (rev.get("user") or {}).get("name") or "Google Reviewer",
                "rating": float(rev.get("rating") or 5.0),
                "text": snippet,
                "publishedAt": rev.get("date"),
                "source": "serpapi_ephemeral",
                "sourceUrl": rev.get("link"),
            })
        return out
    except Exception:
        return []
