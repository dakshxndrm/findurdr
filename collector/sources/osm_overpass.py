"""OpenStreetMap Overpass + Nominatim client for free clinic, doctor, and hospital discovery."""

from __future__ import annotations

from typing import Any
import httpx


OVERPASS_MIRRORS = (
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
)
NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"

# Pre-cached bounding boxes for quick Kota testing (lat_min, lon_min, lat_max, lon_max)
CITY_BBOX_CACHE: dict[str, tuple[float, float, float, float]] = {
    "kota": (25.10, 75.78, 25.26, 75.93),
    "kota, rajasthan": (25.10, 75.78, 25.26, 75.93),
}

SPECIALTY_KEYWORDS: dict[str, tuple[str, ...]] = {
    "Cardiology": ("heart", "cardio", "cardiac"),
    "Orthopedics": ("ortho", "bone", "joint", "spine", "fracture", "trauma"),
    "Dermatology": ("skin", "derma", "hair", "cosmet"),
    "Pediatrics": ("child", "pediatric", "paediatric", "kids", "neonat"),
    "Gynecology": ("gyne", "gynae", "maternity", "obstetric", "women", "ivf"),
    "Dentistry": ("dental", "dentist", "tooth", "teeth"),
    "Ophthalmology": ("eye", "ophthalm", "vision", "netra", "retina"),
    "ENT": ("ent", "ear", "nose", "throat"),
    "Neurology": ("neuro", "brain", "stroke"),
    "Gastroenterology": ("gastro", "liver", "digest", "stomach"),
    "Psychiatry": ("psych", "mental", "mind", "counsel"),
}


def _infer_specialty_from_tags(name: str, tags: dict[str, str], fallback: str) -> str:
    combined = f"{name} {tags.get('healthcare:speciality', '')} {tags.get('description', '')}".lower()
    for spec, keywords in SPECIALTY_KEYWORDS.items():
        if any(kw in combined for kw in keywords):
            return spec
    return fallback


async def _resolve_bbox(client: httpx.AsyncClient, city: str) -> tuple[float, float, float, float] | None:
    norm = city.strip().lower()
    if norm in CITY_BBOX_CACHE:
        return CITY_BBOX_CACHE[norm]
    try:
        resp = await client.get(
            NOMINATIM_URL,
            params={"q": city, "format": "json", "limit": 1},
            headers={"User-Agent": "FindUrDr/1.0 (clinical-discovery)"},
            timeout=8.0,
        )
        if resp.status_code == 200 and resp.json():
            bb = resp.json()[0].get("boundingbox")
            if bb and len(bb) == 4:
                return (float(bb[0]), float(bb[2]), float(bb[1]), float(bb[3]))
    except Exception:
        return None
    return None


async def _fetch_nominatim_medical_pois(
    client: httpx.AsyncClient,
    city: str,
    specialty: str,
    limit: int,
) -> list[dict[str, Any]]:
    queries = [f"{specialty} {city}", f"clinic {city}", f"hospital {city}"]
    results: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for q in queries:
        try:
            resp = await client.get(
                NOMINATIM_URL,
                params={
                    "q": q,
                    "format": "json",
                    "addressdetails": 1,
                    "extratags": 1,
                    "limit": min(limit, 15),
                },
                headers={"User-Agent": "FindUrDr/1.0 (clinical-discovery)"},
                timeout=8.0,
            )
            if resp.status_code != 200:
                continue
            for item in resp.json():
                osm_type = item.get("osm_type") or "node"
                osm_num = item.get("osm_id")
                if not osm_num:
                    continue
                osm_id = f"{osm_type}/{osm_num}"
                if osm_id in seen_ids:
                    continue
                seen_ids.add(osm_id)

                extratags = item.get("extratags") or {}
                addr_obj = item.get("address") or {}
                name = (item.get("name") or item.get("display_name", "").split(",")[0]).strip()
                if not name:
                    continue

                lat = float(item["lat"]) if item.get("lat") else None
                lon = float(item["lon"]) if item.get("lon") else None
                locality = addr_obj.get("suburb") or addr_obj.get("neighbourhood") or addr_obj.get("road")
                phone = extratags.get("phone") or extratags.get("contact:phone")
                website = extratags.get("website") or extratags.get("contact:website")
                opening = extratags.get("opening_hours")
                item_type = (item.get("type") or "").lower()
                practice_type = "hospital" if item_type == "hospital" else "clinic"
                inferred_spec = _infer_specialty_from_tags(name, extratags, specialty)

                results.append({
                    "osmId": osm_id,
                    "name": name,
                    "primarySpecialty": inferred_spec,
                    "city": city.split(",")[0].strip(),
                    "locality": locality,
                    "address": item.get("display_name") or city,
                    "latitude": lat,
                    "longitude": lon,
                    "phone": phone,
                    "websiteUrl": website,
                    "googleMapsUrl": f"https://www.google.com/maps/search/?api=1&query={lat},{lon}" if lat and lon else None,
                    "practiceType": practice_type,
                    "openingHours": {
                        "weekdayText": [opening] if opening else [],
                    },
                    "reviews": [],
                    "images": [],
                    "dataSources": [
                        {
                            "source": "openstreetmap",
                            "label": "OpenStreetMap",
                            "url": f"https://www.openstreetmap.org/{osm_id}",
                        }
                    ],
                    "isSampleData": False,
                })
        except Exception:
            continue

    return results[:limit]


async def fetch_osm_medical_places(
    city: str,
    specialty: str = "General Physician",
    limit: int = 25,
) -> list[dict[str, Any]]:
    """
    Query OpenStreetMap Overpass mirrors (with fast Nominatim POI fallback)
    for doctors, clinics, and hospitals in a city.
    """
    async with httpx.AsyncClient(timeout=12.0) as client:
        bbox = await _resolve_bbox(client, city)
        if bbox:
            s, w, n, e = bbox
            overpass_query = f"""
            [out:json][timeout:8];
            (
              node["amenity"~"doctors|clinic|hospital|dentist"]({s},{w},{n},{e});
              way["amenity"~"doctors|clinic|hospital|dentist"]({s},{w},{n},{e});
              node["healthcare"~"doctor|clinic|hospital"]({s},{w},{n},{e});
            );
            out center {limit};
            """
            for endpoint in OVERPASS_MIRRORS:
                try:
                    resp = await client.post(
                        endpoint,
                        data={"data": overpass_query},
                        headers={"User-Agent": "FindUrDr/1.0 (clinical-discovery)"},
                        timeout=9.0,
                    )
                    if resp.status_code != 200:
                        continue
                    elements = resp.json().get("elements", [])
                    if not elements:
                        continue

                    results: list[dict[str, Any]] = []
                    for el in elements:
                        tags = el.get("tags") or {}
                        name = (tags.get("name") or tags.get("operator") or "").strip()
                        if not name:
                            continue
                        lat = el.get("lat") or (el.get("center") or {}).get("lat")
                        lon = el.get("lon") or (el.get("center") or {}).get("lon")
                        osm_id = f"{el.get('type', 'node')}/{el.get('id')}"
                        addr_parts = [
                            tags.get("addr:housenumber"),
                            tags.get("addr:street"),
                            tags.get("addr:suburb") or tags.get("addr:neighbourhood"),
                            tags.get("addr:city") or city.split(",")[0].strip(),
                        ]
                        address = ", ".join([p for p in addr_parts if p]) or city
                        locality = tags.get("addr:suburb") or tags.get("addr:neighbourhood")
                        amenity = tags.get("amenity") or tags.get("healthcare") or "clinic"
                        opening = tags.get("opening_hours")

                        results.append({
                            "osmId": osm_id,
                            "name": name,
                            "primarySpecialty": _infer_specialty_from_tags(name, tags, specialty),
                            "city": city.split(",")[0].strip(),
                            "locality": locality,
                            "address": address,
                            "latitude": lat,
                            "longitude": lon,
                            "phone": tags.get("phone") or tags.get("contact:phone"),
                            "websiteUrl": tags.get("website") or tags.get("contact:website"),
                            "googleMapsUrl": f"https://www.google.com/maps/search/?api=1&query={lat},{lon}" if lat and lon else None,
                            "practiceType": "hospital" if amenity == "hospital" else "clinic",
                            "openingHours": {"weekdayText": [opening] if opening else []},
                            "reviews": [],
                            "images": [],
                            "dataSources": [
                                {
                                    "source": "openstreetmap",
                                    "label": "OpenStreetMap",
                                    "url": f"https://www.openstreetmap.org/{osm_id}",
                                }
                            ],
                            "isSampleData": False,
                        })
                    if results:
                        return results
                except Exception:
                    continue

        # Fast Nominatim fallback if Overpass mirrors time out
        return await _fetch_nominatim_medical_pois(client, city, specialty, limit)


async def search_osm_doctor(
    query: str,
    city: str,
    limit: int = 5,
) -> list[dict[str, Any]]:
    """Targeted OpenStreetMap Nominatim lookup for a specific doctor or clinic name in a city."""
    clean_q = query.strip()
    if not clean_q:
        return []
    async with httpx.AsyncClient(timeout=10.0) as client:
        try:
            resp = await client.get(
                NOMINATIM_URL,
                params={
                    "q": f"{clean_q} {city}",
                    "format": "json",
                    "addressdetails": 1,
                    "extratags": 1,
                    "limit": min(limit, 10),
                },
                headers={"User-Agent": "FindUrDr/1.0 (clinical-discovery)"},
                timeout=8.0,
            )
            if resp.status_code != 200:
                return []
            results: list[dict[str, Any]] = []
            seen_ids: set[str] = set()
            for item in resp.json():
                cls = (item.get("class") or "").lower()
                itype = (item.get("type") or "").lower()
                if cls not in ("amenity", "healthcare") and itype not in ("doctors", "clinic", "hospital", "dentist"):
                    continue
                osm_type = item.get("osm_type") or "node"
                osm_num = item.get("osm_id")
                if not osm_num:
                    continue
                osm_id = f"{osm_type}/{osm_num}"
                if osm_id in seen_ids:
                    continue
                seen_ids.add(osm_id)

                extratags = item.get("extratags") or {}
                addr_obj = item.get("address") or {}
                name = (item.get("name") or item.get("display_name", "").split(",")[0]).strip()
                if not name:
                    continue
                lat = float(item["lat"]) if item.get("lat") else None
                lon = float(item["lon"]) if item.get("lon") else None
                locality = addr_obj.get("suburb") or addr_obj.get("neighbourhood") or addr_obj.get("road")
                opening = extratags.get("opening_hours")
                results.append({
                    "osmId": osm_id,
                    "name": name,
                    "primarySpecialty": _infer_specialty_from_tags(name, extratags, "General Physician"),
                    "city": city.split(",")[0].strip(),
                    "locality": locality,
                    "address": item.get("display_name") or city,
                    "latitude": lat,
                    "longitude": lon,
                    "phone": extratags.get("phone") or extratags.get("contact:phone"),
                    "websiteUrl": extratags.get("website") or extratags.get("contact:website"),
                    "googleMapsUrl": f"https://www.google.com/maps/search/?api=1&query={lat},{lon}" if lat and lon else None,
                    "practiceType": "hospital" if itype == "hospital" else "clinic",
                    "openingHours": {"weekdayText": [opening] if opening else []},
                    "reviews": [],
                    "images": [],
                    "dataSources": [
                        {
                            "source": "openstreetmap",
                            "label": "OpenStreetMap",
                            "url": f"https://www.openstreetmap.org/{osm_id}",
                        }
                    ],
                    "isSampleData": False,
                })
            return results[:limit]
        except Exception:
            return []
