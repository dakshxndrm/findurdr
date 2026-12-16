"""Free locality & OpenStreetMap Nominatim geocoding for verified doctor addresses."""

from __future__ import annotations

import asyncio
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx

from collector.config import BOT_USER_AGENT, CITY_LOCALITY_COORDS, DEFAULT_DB_PATH, get_city_config
from collector.resolve.normalize import infer_locality


async def _query_nominatim(query: str, client: httpx.AsyncClient, bbox: tuple[float, float, float, float]) -> tuple[float, float] | None:
    lat_min, lon_min, lat_max, lon_max = bbox
    try:
        resp = await client.get(
            "https://nominatim.openstreetmap.org/search",
            params={
                "q": query,
                "format": "json",
                "limit": 1,
                "countrycodes": "in",
                "viewbox": f"{lon_min},{lat_max},{lon_max},{lat_min}",
                "bounded": 1,
            },
            headers={"User-Agent": BOT_USER_AGENT},
            timeout=6.0,
        )
        if resp.status_code != 200:
            return None
        items = resp.json()
        if not isinstance(items, list) or not items:
            return None
        lat = float(items[0]["lat"])
        lng = float(items[0]["lon"])
        if lat_min <= lat <= lat_max and lon_min <= lng <= lon_max:
            return (round(lat, 6), round(lng, 6))
    except Exception:
        return None
    return None


async def enrich_geo_for_city(
    city: str = "Kota",
    *,
    db_path: Path = DEFAULT_DB_PATH,
    nominatim_limit: int = 120,
    use_nominatim: bool = True,
) -> dict[str, int]:
    """
    1. Backfill `locality` from `address`/`clinicName`/`bio` using expanded `CityConfig.localities`.
    2. Geocode unique addresses via free OSM Nominatim (bounded strictly to city bbox).
    3. Fallback for known `locality` to `CITY_LOCALITY_COORDS` centroids (never random/citywide guesses).
    """
    if not db_path.exists():
        return {"locality_filled": 0, "nominatim_matched": 0, "centroid_matched": 0}

    city_clean = city.split(",")[0].strip()
    city_key = city_clean.lower()
    cfg = get_city_config(city)
    loc_coords = CITY_LOCALITY_COORDS.get(city_key, {})
    now_iso = datetime.now(timezone.utc).isoformat()

    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    stats: dict[str, int] = {"locality_filled": 0, "nominatim_matched": 0, "centroid_matched": 0}
    geo_cache: dict[str, tuple[float, float] | None] = {}
    nom_calls = 0

    try:
        rows = conn.execute(
            """
            SELECT id, address, locality, clinicName, bio, lat, lng
            FROM Doctor
            WHERE lower(city) LIKE lower(?) AND optedOut = 0
              AND (locality IS NULL OR lat IS NULL OR lng IS NULL)
            """,
            (f"%{city_clean}%",),
        ).fetchall()

        async with httpx.AsyncClient() as client:
            for r in rows:
                doc_id = str(r["id"])
                loc = r["locality"]
                if not loc:
                    inferred = (
                        infer_locality(r["address"], city)
                        or infer_locality(r["clinicName"], city)
                        or infer_locality(r["bio"], city)
                    )
                    if inferred:
                        loc = inferred
                        conn.execute("UPDATE Doctor SET locality = ?, updatedAt = ? WHERE id = ?", (loc, now_iso, doc_id))
                        stats["locality_filled"] += 1

                if r["lat"] is not None and r["lng"] is not None:
                    continue

                coords: tuple[float, float] | None = None
                source_tag = "locality_centroid"

                # Try OSM Nominatim once per unique clinic/street query
                addr = str(r["address"] or "").strip()
                clinic = str(r["clinicName"] or "").strip()
                if use_nominatim and cfg.bbox != (0.0, 0.0, 0.0, 0.0) and (addr or clinic):
                    q_base = f"{clinic}, {addr}" if (clinic and addr and clinic.lower() not in addr.lower()) else (addr or f"{clinic}, {city_clean}")
                    if city_clean.lower() not in q_base.lower():
                        q_base = f"{q_base}, {city_clean}, {cfg.state}"
                    q_key = q_base[:140].lower()
                    if q_key in geo_cache:
                        coords = geo_cache[q_key]
                        if coords:
                            source_tag = "osm_nominatim"
                    elif nom_calls < nominatim_limit:
                        await asyncio.sleep(1.1)
                        nom_calls += 1
                        coords = await _query_nominatim(q_base[:140], client, cfg.bbox)
                        geo_cache[q_key] = coords
                        if coords:
                            source_tag = "osm_nominatim"

                if coords is None and loc and loc in loc_coords:
                    coords = loc_coords[loc]
                    source_tag = "locality_centroid"

                if coords is not None:
                    lat_v, lng_v = coords
                    conn.execute(
                        "UPDATE Doctor SET lat = ?, lng = ?, updatedAt = ? WHERE id = ?",
                        (lat_v, lng_v, now_iso, doc_id),
                    )
                    conn.execute(
                        "INSERT INTO FieldEvidence (id, doctorId, field, value, source, confidence, capturedAt) "
                        "VALUES (?, ?, 'geo', ?, ?, ?, ?)",
                        (
                            f"ev_{uuid.uuid4().hex[:12]}",
                            doc_id,
                            f"{lat_v},{lng_v}",
                            source_tag,
                            0.7 if source_tag == "osm_nominatim" else 0.5,
                            now_iso,
                        ),
                    )
                    if source_tag == "osm_nominatim":
                        stats["nominatim_matched"] += 1
                    else:
                        stats["centroid_matched"] += 1

        conn.commit()
    finally:
        conn.close()

    return stats
