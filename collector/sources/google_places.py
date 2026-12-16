"""Google Places API (New) client — v2 Compliance Edition.

Compliance rules (v2 Section 3 & 5.4):
  - Only `googlePlaceId` may be persisted from Google Places responses.
  - Names, addresses, phone numbers, opening hours, ratings, reviews, photos, and
    coordinates returned by Places API are transient in-memory matching/display
    values only and MUST NOT be written to disk or database.
  - Every request enforces a strict `X-Goog-FieldMask` and checks `ApiUsage`
    against `GOOGLE_DAILY_REQUEST_CAP` and `GOOGLE_MONTHLY_BUDGET_USD`.
  - SerpAPI is optional, moved to `collector/sources/optional/serpapi_maps.py`,
    and OFF by default (`ENABLE_SERPAPI=false`).
"""

from __future__ import annotations

import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote
import httpx

from collector.config import (
    DEFAULT_DB_PATH,
    GOOGLE_DAILY_REQUEST_CAP,
    GOOGLE_MONTHLY_BUDGET_USD,
)


PLACES_TEXT_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText"

# Essentials / Pro matching field mask (~$0.032 per Text Search call)
PLACES_MATCH_FIELD_MASK = ",".join([
    "places.id",
    "places.displayName",
    "places.formattedAddress",
    "places.location",
    "places.primaryTypeDisplayName",
    "places.types",
])

ESTIMATED_TEXT_SEARCH_COST_USD = 0.032


class UsageLimitReached(RuntimeError):
    """Raised when Google Places daily request cap or monthly budget cap is reached."""


def build_place_photo_url(photo_name: str, max_width_px: int = 800) -> str:
    """Build a server-proxied photo path so GOOGLE_PLACES_API_KEY never leaves the backend."""
    safe_name = photo_name.strip().lstrip("/")
    return f"/api/photo?name={quote(safe_name, safe='')}&w={max_width_px}"


def build_google_maps_place_url(place_id: str) -> str:
    """Build a canonical Google Maps URL strictly from a persisted place_id."""
    return f"https://www.google.com/maps/place/?q=place_id:{quote(place_id.strip(), safe='')}"


def check_and_record_google_usage(
    calls: int = 1,
    est_cost_usd: float = ESTIMATED_TEXT_SEARCH_COST_USD,
    db_path: Path = DEFAULT_DB_PATH,
    api_name: str = "google_places",
) -> None:
    """Check daily request cap & monthly budget in ApiUsage, raising UsageLimitReached if exceeded."""
    daily_cap = int(os.getenv("GOOGLE_DAILY_REQUEST_CAP", str(GOOGLE_DAILY_REQUEST_CAP)) or GOOGLE_DAILY_REQUEST_CAP)
    monthly_budget = float(os.getenv("GOOGLE_MONTHLY_BUDGET_USD", str(GOOGLE_MONTHLY_BUDGET_USD)) or GOOGLE_MONTHLY_BUDGET_USD)

    now = datetime.now(timezone.utc)
    today_str = now.strftime("%Y-%m-%d")
    month_prefix = now.strftime("%Y-%m-")

    if not db_path.exists():
        return

    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS ApiUsage (date TEXT NOT NULL, api TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, estCostUsd REAL NOT NULL DEFAULT 0, PRIMARY KEY (date, api))"
        )
        row_today = conn.execute(
            "SELECT calls FROM ApiUsage WHERE date = ? AND api = ?",
            (today_str, api_name),
        ).fetchone()
        today_calls = int(row_today[0]) if row_today else 0
        if today_calls + calls > daily_cap:
            raise UsageLimitReached(
                f"Daily Google Places cap reached ({today_calls}/{daily_cap} calls)."
            )

        row_month = conn.execute(
            "SELECT COALESCE(SUM(estCostUsd), 0) FROM ApiUsage WHERE date LIKE ? AND api = ?",
            (f"{month_prefix}%", api_name),
        ).fetchone()
        month_cost = float(row_month[0]) if row_month else 0.0
        if month_cost + est_cost_usd > monthly_budget:
            raise UsageLimitReached(
                f"Monthly Google Places budget cap reached (${month_cost:.2f}/${monthly_budget:.2f})."
            )

        conn.execute(
            """
            INSERT INTO ApiUsage (date, api, calls, estCostUsd)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(date, api) DO UPDATE SET
                calls = calls + excluded.calls,
                estCostUsd = estCostUsd + excluded.estCostUsd
            """,
            (today_str, api_name, calls, est_cost_usd),
        )
        conn.commit()
    finally:
        conn.close()


async def search_place_candidates_for_doctor(
    text_query: str,
    api_key: str | None = None,
    max_results: int = 5,
    db_path: Path = DEFAULT_DB_PATH,
) -> list[dict[str, Any]]:
    """
    Search Google Places API (New) using minimal field mask for in-memory candidate matching.
    Returns ephemeral candidates (only `placeId` may be persisted).
    """
    key = (api_key or os.getenv("GOOGLE_PLACES_API_KEY", "")).strip()
    if not key or not text_query.strip():
        return []

    check_and_record_google_usage(calls=1, est_cost_usd=ESTIMATED_TEXT_SEARCH_COST_USD, db_path=db_path)

    headers = {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": PLACES_MATCH_FIELD_MASK,
    }
    payload = {
        "textQuery": text_query.strip(),
        "maxResultCount": min(max_results, 10),
        "languageCode": "en",
    }

    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.post(PLACES_TEXT_SEARCH_URL, headers=headers, json=payload)
        resp.raise_for_status()
        places = resp.json().get("places", [])

    candidates: list[dict[str, Any]] = []
    for place in places:
        place_id = (place.get("id") or "").strip()
        display_name = ((place.get("displayName") or {}).get("text") or "").strip()
        if not place_id or not display_name:
            continue
        loc = place.get("location") or {}
        candidates.append({
            "placeId": place_id,
            "ephemeralName": display_name,
            "ephemeralAddress": place.get("formattedAddress") or "",
            "ephemeralLat": loc.get("latitude"),
            "ephemeralLng": loc.get("longitude"),
            "ephemeralPrimaryType": (place.get("primaryTypeDisplayName") or {}).get("text") or "",
            "ephemeralTypes": list(place.get("types") or []),
        })
    return candidates


async def fetch_google_places_doctors(
    city: str,
    specialty: str,
    api_key: str | None = None,
    serpapi_key: str | None = None,
    max_results: int = 15,
    text_query: str | None = None,
) -> list[dict[str, Any]]:
    """
    Legacy compatibility wrapper: returns ephemeral candidates with `googlePlaceId` only
    for in-memory matching. Does NOT return persisted Google reviews, ratings, hours, or phones.
    """
    del serpapi_key  # SerpAPI is off by default and never persisted
    query = text_query.strip() if text_query and text_query.strip() else f"{specialty} doctor in {city}"
    candidates = await search_place_candidates_for_doctor(query, api_key=api_key, max_results=max_results)
    return [
        {
            "googlePlaceId": c["placeId"],
            "name": c["ephemeralName"],
            "primarySpecialty": specialty,
            "city": city,
            "dataSources": [{"source": "google_places_match", "label": "Google Place ID Match"}],
            "isSampleData": False,
        }
        for c in candidates
    ]
