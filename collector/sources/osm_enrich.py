"""Layer 3: OpenStreetMap Overpass enrichment for named doctors (doctors-only, ODbL, $0 cost)."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

from collector.config import DEFAULT_DB_PATH
from collector.models import RawDoctor
from collector.resolve.doctor_matcher import merge_enrichment_into_existing_doctors
from collector.resolve.normalize import is_business_only_name, normalize_name
from collector.sources.osm_overpass import fetch_osm_medical_places


async def enrich_doctors_from_osm(
    city: str = "Kota, Rajasthan",
    *,
    db_path: Path = DEFAULT_DB_PATH,
    fetch_fn: Any = fetch_osm_medical_places,
) -> dict[str, Any]:
    """
    Query OpenStreetMap Overpass for named medical doctor listings in `city`
    and merge lat/lng, address, locality, and clinic phone strictly onto existing Doctor rows.
    """
    city_clean = city.split(",")[0].strip()
    raw_items = await fetch_fn(city=city, specialty="general_medicine", limit=80)
    candidates: list[RawDoctor] = []
    skipped_clinics = 0

    for item in raw_items or []:
        name = str(item.get("name") or "").strip()
        if not name or is_business_only_name(name):
            skipped_clinics += 1
            continue
        candidates.append(
            RawDoctor(
                full_name=name,
                normalized_name=normalize_name(name),
                city=city_clean,
                address=item.get("address"),
                lat=item.get("latitude"),
                lng=item.get("longitude"),
                phone=item.get("phone"),
                website_url=item.get("websiteUrl"),
                osm_id=item.get("osmId"),
                opening_hours=item.get("openingHours") or {},
                source="openstreetmap",
                source_url=item.get("dataSources", [{}])[0].get("url") if item.get("dataSources") else None,
                confidence=0.7,
            )
        )

    merge_stats = merge_enrichment_into_existing_doctors(
        candidates,
        city=city_clean,
        source_label="OpenStreetMap",
        db_path=db_path,
    )
    return {
        "osmFetched": len(raw_items or []),
        "skippedClinics": skipped_clinics,
        **merge_stats,
    }


if __name__ == "__main__":
    print(json.dumps(asyncio.run(enrich_doctors_from_osm()), indent=2))
