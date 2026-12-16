"""Smart 2-step Doctor -> Related Clinic verification & clinic-detail/review enrichment ($0 cost)."""

from __future__ import annotations

import asyncio
import json
import os
import re
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from rapidfuzz import fuzz

from collector.config import CITY_LOCALITY_COORDS, DEFAULT_DB_PATH
from collector.enrich.website_scraper import (
    CLINIC_AFFIL_RE,
    KOTA_ADDRESS_RE,
    OPD_HOURS_TEXT_RE,
    clean_clinic_name,
    enrich_from_public_website,
    is_safe_public_url,
)
from collector.http_client import PoliteHttpClient
from collector.resolve.normalize import infer_locality, normalize_name, normalize_phone_e164
from collector.sources.manual_import import parse_opd_timings
from collector.sources.osm_overpass import fetch_osm_medical_places
from collector.sources.searxng_search import (
    _AFFILIATION_RE,
    _DIRECTORY_DOMAINS,
    _PHONE_IN_SNIPPET_RE,
    _extract_taxonomy_capabilities,
    _host_matches,
    _is_private_mobile_match,
    _score_hit_domain,
    hit_mentions_doctor,
    query_searxng,
)

_CARE_HIGHLIGHTS: tuple[tuple[str, str], ...] = (
    ("24x7", "24x7 emergency availability"),
    ("24×7", "24x7 emergency availability"),
    ("emergency", "emergency & trauma care"),
    ("nabh", "NABH-accredited facility"),
    ("cashless", "cashless insurance support"),
    ("laparoscop", "minimally invasive laparoscopic surgery"),
    ("joint replacement", "joint replacement care"),
    ("icu", "ICU critical care unit"),
    ("nicu", "NICU neonatal care"),
    ("diagnostic", "in-house diagnostics"),
    ("pharmacy", "on-site pharmacy"),
    ("laser", "laser procedure facility"),
    ("endoscop", "endoscopy facility"),
)


def _extract_clinic_from_hits(hits: list[dict[str, Any]], doctor_name: str) -> str | None:
    """Identify a real clinic/hospital name linked to `doctor_name` in verified search hits."""
    doc_tokens = [t for t in normalize_name(doctor_name).split() if len(t) >= 3]
    surname = doc_tokens[-1] if doc_tokens else ""

    for hit in hits:
        combined = f"{hit.get('title', '')} . {hit.get('content', '')}"
        m_aff = _AFFILIATION_RE.search(combined)
        if m_aff:
            cleaned = clean_clinic_name(m_aff.group(1))
            if cleaned:
                return cleaned
        for m_cli in CLINIC_AFFIL_RE.finditer(combined):
            cand = clean_clinic_name(m_cli.group(1))
            if not cand:
                continue
            # Prefer clinics matching doctor's surname or appearing near hospital/clinic title
            if surname and surname in normalize_name(cand):
                return cand
            if not _host_matches(str(hit.get("url") or ""), _DIRECTORY_DOMAINS):
                return cand
            return cand
    return None


def _extract_care_summary(text: str, clinic_name: str, primary_spec: str) -> tuple[str | None, list[tuple[str, str]]]:
    """Build a concise grounded clinic-care summary and taxonomy capability list (never fabricated)."""
    low = (text or "").lower()
    highlights: list[str] = []
    for kw, label in _CARE_HIGHLIGHTS:
        if kw in low and label not in highlights:
            highlights.append(label)
    caps = _extract_taxonomy_capabilities(text or "", primary_spec)
    summary_parts: list[str] = []
    if highlights:
        summary_parts.append(f"Clinic notes ({clinic_name}): {', '.join(highlights[:4])}.")
    if caps:
        cap_labels = [c[0].replace("_", " ") for c in caps[:4]]
        summary_parts.append(f"Documented treatments: {', '.join(cap_labels)}.")
    return (" ".join(summary_parts) if summary_parts else None, caps)


async def _resolve_clinic_profile(
    clinic_name: str,
    city_clean: str,
    *,
    osm_clinics: list[dict[str, Any]],
    searxng_url: str | None,
    client: PoliteHttpClient,
) -> dict[str, Any]:
    """Fetch verified clinic address, locality/area, lat/lng, phone, OPD timings, and care notes."""
    norm_cli = normalize_name(clinic_name)
    profile: dict[str, Any] = {
        "clinicName": clinic_name,
        "address": None,
        "locality": None,
        "lat": None,
        "lng": None,
        "phone": None,
        "email": None,
        "openingHours": [],
        "websiteUrl": None,
        "careText": "",
        "sourceUrl": None,
    }

    # 1. Check free OpenStreetMap clinic/hospital list first
    for osm in osm_clinics:
        osm_name = str(osm.get("name") or "").strip()
        if not osm_name:
            continue
        if fuzz.token_set_ratio(norm_cli, normalize_name(osm_name)) >= 86:
            profile["address"] = profile["address"] or osm.get("address")
            profile["lat"] = profile["lat"] or osm.get("latitude")
            profile["lng"] = profile["lng"] or osm.get("longitude")
            profile["phone"] = profile["phone"] or osm.get("phone")
            profile["websiteUrl"] = profile["websiteUrl"] or osm.get("websiteUrl")
            hrs = osm.get("openingHours") or {}
            if isinstance(hrs, dict) and hrs.get("weekdayText"):
                profile["openingHours"] = list(hrs["weekdayText"])
            break

    # 2. Search SearXNG for this clinic's address, public phone, timings, & public care/review notes
    if os.getenv("ENABLE_SEARXNG", "true").strip().lower() == "true":
        try:
            q_clinic = f'"{clinic_name}" {city_clean} address phone reviews'
            hits = await query_searxng(q_clinic, searxng_url=searxng_url, client=client, max_results=8)
            city_low = city_clean.lower()
            matching_hits = [
                h for h in hits
                if city_low in f"{h.get('title', '')} {h.get('content', '')}".lower()
                and not any(bad in f"{h.get('url', '')} {h.get('title', '')}".lower() for bad in ("veterinary", "dog-pet", "pet-clinic", "promallu"))
                and fuzz.token_set_ratio(norm_cli, normalize_name(f"{h.get('title', '')} {h.get('content', '')}")) >= 72
            ]
            matching_hits = sorted(matching_hits, key=lambda h: _score_hit_domain(h, clinic_name), reverse=True)

            combined_text = " ".join(f"{h.get('title', '')} {h.get('content', '')}" for h in matching_hits)
            profile["careText"] = combined_text

            for hit in matching_hits[:2]:
                u = str(hit.get("url") or "")
                is_dir = _host_matches(u, _DIRECTORY_DOMAINS)
                if is_safe_public_url(u):
                    meta = await enrich_from_public_website(u)
                    if meta:
                        profile["sourceUrl"] = profile["sourceUrl"] or u
                        if not is_dir and not profile["websiteUrl"]:
                            profile["websiteUrl"] = u
                        if not profile["address"] and meta.get("address"):
                            profile["address"] = meta["address"]
                        if not is_dir and not profile["phone"] and meta.get("phone"):
                            profile["phone"] = meta["phone"]
                        if not profile["email"] and meta.get("email"):
                            profile["email"] = meta["email"]
                        if profile["lat"] is None and meta.get("lat") is not None:
                            profile["lat"] = meta["lat"]
                            profile["lng"] = meta.get("lng")
                        if not profile["openingHours"] and meta.get("openingHours"):
                            profile["openingHours"] = list(meta["openingHours"])
                        if meta.get("bio"):
                            profile["careText"] = f"{profile['careText']} {meta['bio']}"

            if not profile["address"] and combined_text:
                m_addr = KOTA_ADDRESS_RE.search(combined_text)
                if m_addr:
                    from collector.enrich.website_scraper import _clean_address_text

                    cand_a = _clean_address_text(m_addr.group(1))
                    if 10 <= len(cand_a) <= 200:
                        profile["address"] = cand_a

            if not profile["phone"] and matching_hits:
                first_u = str(matching_hits[0].get("url") or "")
                if first_u and not _host_matches(first_u, _DIRECTORY_DOMAINS):
                    m_ph = _PHONE_IN_SNIPPET_RE.search(combined_text)
                    if m_ph:
                        profile["phone"] = normalize_phone_e164(m_ph.group(0))

            if not profile["openingHours"] and combined_text:
                found_h = OPD_HOURS_TEXT_RE.findall(combined_text)
                if found_h:
                    profile["openingHours"] = [re.sub(r"\s+", " ", x).strip() for x in found_h[:4]]
        except Exception:
            pass

    profile["locality"] = infer_locality(
        f"{profile.get('address') or ''} {clinic_name} {profile.get('careText') or ''}",
        city_clean,
    )
    if profile["lat"] is None and profile["locality"]:
        coords = CITY_LOCALITY_COORDS.get(city_clean.lower(), {}).get(str(profile["locality"]))
        if coords:
            profile["lat"], profile["lng"] = coords

    return profile


async def enrich_doctors_via_smart_clinic_matching(
    city: str = "Kota",
    *,
    db_path: Path = DEFAULT_DB_PATH,
    searxng_url: str | None = None,
    client: PoliteHttpClient | None = None,
    osm_fetch_fn: Any = fetch_osm_medical_places,
    limit: int = 300,
    skip_attempted: bool = True,
) -> dict[str, Any]:
    """
    2-step Smart Clinic Match:
      1. Clean boilerplate clinic names, then find whether each doctor has a matching clinic/hospital in `city`.
      2. When doctor name + city match a clinic, fetch that clinic's details once (address, area/locality,
         public phone, OPD timings, lat/lng, and grounded care/review themes) and apply to the doctor.
    """
    if not db_path.exists():
        return {"in": 0, "clinics_found": 0, "clinics_searched": 0, "doctors_updated": 0}

    city_clean = city.split(",")[0].strip()
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    now_iso = datetime.now(timezone.utc).isoformat()
    stats: dict[str, Any] = {
        "in": 0,
        "cleaned_boilerplate_clinics": 0,
        "clinics_found": 0,
        "clinics_searched": 0,
        "doctors_updated": 0,
        "errors": 0,
    }

    http = client or PoliteHttpClient(min_delay_s=2.0, check_robots=False, timeout_s=15.0)
    clinic_cache: dict[str, dict[str, Any]] = {}

    try:
        # 0. Clean any polluted boilerplate clinicName strings already in DB before matching
        for cr in conn.execute("SELECT id, clinicName FROM Doctor WHERE clinicName IS NOT NULL AND clinicName != ''").fetchall():
            cleaned = clean_clinic_name(str(cr["clinicName"]))
            if cleaned != cr["clinicName"]:
                conn.execute("UPDATE Doctor SET clinicName = ? WHERE id = ?", (cleaned, cr["id"]))
                stats["cleaned_boilerplate_clinics"] += 1
        conn.commit()

        # Preload Kota OSM clinics/hospitals once into memory
        try:
            osm_clinics = list(await osm_fetch_fn(city=f"{city_clean}, Rajasthan", specialty="general_medicine", limit=250) or [])
        except Exception:
            osm_clinics = []

        attempted_clause = (
            "AND id NOT IN (SELECT doctorId FROM FieldEvidence WHERE field = 'smartClinicAttempted')"
            if skip_attempted
            else ""
        )
        rows = conn.execute(
            f"""
            SELECT id, fullName, city, primarySpecialty, clinicName, address, locality,
                   lat, lng, phone, email, websiteUrl, openingHoursJson, bio, subSpecialtiesJson
            FROM Doctor
            WHERE lower(city) LIKE lower(?) AND optedOut = 0
              AND (clinicName IS NULL OR address IS NULL OR locality IS NULL OR phone IS NULL OR openingHoursJson = '{{}}')
              {attempted_clause}
            ORDER BY (clinicName IS NOT NULL) DESC, (address IS NULL) DESC, fullName ASC
            LIMIT ?
            """,
            (f"%{city_clean}%", limit),
        ).fetchall()
        stats["in"] = len(rows)

        for row in rows:
            doc_id = str(row["id"])
            full_name = str(row["fullName"])
            matched_clinic: str | None = clean_clinic_name(row["clinicName"])
            match_source_url: str | None = None

            # Step 1a: If no clinic yet, check doctor surname inside OSM Kota clinics first ($0, no query)
            if not matched_clinic and osm_clinics:
                doc_tokens = [t for t in normalize_name(full_name).split() if len(t) >= 4]
                surname = doc_tokens[-1] if doc_tokens else ""
                if surname:
                    for osm in osm_clinics:
                        o_name = str(osm.get("name") or "")
                        if surname in normalize_name(o_name).split():
                            cand = clean_clinic_name(o_name)
                            if cand:
                                matched_clinic = cand
                                break

            # Step 1b: If still no clinic, ask SearXNG specifically for Doctor + Clinic in Kota
            if not matched_clinic and os.getenv("ENABLE_SEARXNG", "true").strip().lower() == "true":
                try:
                    norm_doc = normalize_name(full_name).title()
                    hits = await query_searxng(
                        f"Dr {norm_doc} clinic hospital {city_clean}",
                        searxng_url=searxng_url,
                        client=http,
                        max_results=10,
                    )
                    rel_hits = [
                        h for h in hits
                        if hit_mentions_doctor(full_name, city_clean, h["title"], h["content"], require_city_in_snippet=True)
                    ]
                    if rel_hits:
                        matched_clinic = _extract_clinic_from_hits(rel_hits, full_name)
                        if matched_clinic:
                            match_source_url = rel_hits[0]["url"]
                except Exception:
                    stats["errors"] += 1

            if matched_clinic:
                stats["clinics_found"] += 1
                norm_cli = normalize_name(matched_clinic)
                if norm_cli not in clinic_cache:
                    stats["clinics_searched"] += 1
                    clinic_cache[norm_cli] = await _resolve_clinic_profile(
                        matched_clinic,
                        city_clean,
                        osm_clinics=osm_clinics,
                        searxng_url=searxng_url,
                        client=http,
                    )
                cprof = clinic_cache[norm_cli]

                # Guard public clinic phone against personal mobile leaks
                cand_phone = normalize_phone_e164(str(cprof.get("phone"))) if cprof.get("phone") else None
                if cand_phone and _is_private_mobile_match(conn, doc_id, cand_phone):
                    cand_phone = None

                care_note, caps = _extract_care_summary(
                    str(cprof.get("careText") or ""),
                    matched_clinic,
                    str(row["primarySpecialty"] or "general_medicine"),
                )
                existing_bio = str(row["bio"] or "").strip()
                new_bio = existing_bio or care_note
                if existing_bio and care_note and care_note not in existing_bio and len(existing_bio) < 280:
                    new_bio = f"{existing_bio} {care_note}"[:500]

                existing_subs = json.loads(row["subSpecialtiesJson"] or "[]")
                merged_subs = list(
                    dict.fromkeys([*existing_subs, *(c[0].replace("_", " ").title() for c in caps[:4])])
                )[:8]

                raw_hrs = list(cprof.get("openingHours") or [])
                op_json = {"weekdayText": [str(x) for x in raw_hrs if x]} if raw_hrs else {}

                conn.execute(
                    """
                    UPDATE Doctor SET
                        clinicName = COALESCE(clinicName, ?),
                        address = COALESCE(address, ?),
                        locality = COALESCE(locality, ?),
                        lat = COALESCE(lat, ?),
                        lng = COALESCE(lng, ?),
                        phone = COALESCE(phone, ?),
                        email = COALESCE(email, ?),
                        websiteUrl = COALESCE(websiteUrl, ?),
                        bio = COALESCE(?, bio),
                        subSpecialtiesJson = CASE WHEN ? != '[]' THEN ? ELSE subSpecialtiesJson END,
                        openingHoursJson = CASE WHEN openingHoursJson = '{}' AND ? != '{}' THEN ? ELSE openingHoursJson END,
                        lastVerifiedAt = ?,
                        updatedAt = ?
                    WHERE id = ?
                    """,
                    (
                        matched_clinic,
                        cprof.get("address"),
                        cprof.get("locality"),
                        cprof.get("lat"),
                        cprof.get("lng"),
                        cand_phone,
                        cprof.get("email"),
                        cprof.get("websiteUrl"),
                        new_bio,
                        json.dumps(merged_subs),
                        json.dumps(merged_subs),
                        json.dumps(op_json),
                        json.dumps(op_json),
                        now_iso,
                        now_iso,
                        doc_id,
                    ),
                )

                if raw_hrs and not conn.execute("SELECT 1 FROM OpdSlot WHERE doctorId = ?", (doc_id,)).fetchone():
                    for h_str in raw_hrs[:4]:
                        for slot in parse_opd_timings(str(h_str), source="smart_clinic_opd"):
                            conn.execute(
                                "INSERT INTO OpdSlot (id, doctorId, dayOfWeek, startMin, endMin, source, verifiedAt) VALUES (?, ?, ?, ?, ?, ?, ?)",
                                (
                                    f"opd_{uuid.uuid4().hex[:12]}",
                                    doc_id,
                                    slot.day_of_week,
                                    slot.start_min,
                                    slot.end_min,
                                    "smart_clinic_opd",
                                    now_iso,
                                ),
                            )

                for cap_tag, cap_type in caps:
                    conn.execute(
                        "INSERT OR IGNORE INTO DoctorCapability (id, doctorId, tag, tagType, mentionCount, positiveCount, negativeCount, confidence) VALUES (?, ?, ?, ?, 1, 1, 0, 0.7)",
                        (f"cap_{uuid.uuid4().hex[:12]}", doc_id, cap_tag, cap_type),
                    )

                src_u = cprof.get("sourceUrl") or match_source_url
                conn.execute(
                    "INSERT INTO FieldEvidence (id, doctorId, field, value, source, sourceUrl, confidence, capturedAt) "
                    "VALUES (?, ?, 'clinicEnrich', ?, 'smart_clinic_match', ?, 0.75, ?)",
                    (
                        f"ev_{uuid.uuid4().hex[:12]}",
                        doc_id,
                        json.dumps({"clinic": matched_clinic, "locality": cprof.get("locality")}),
                        src_u,
                        now_iso,
                    ),
                )
                stats["doctors_updated"] += 1

            conn.execute(
                "INSERT INTO FieldEvidence (id, doctorId, field, value, source, confidence, capturedAt) "
                "VALUES (?, ?, 'smartClinicAttempted', ?, 'smart_clinic_match', 1.0, ?)",
                (f"ev_{uuid.uuid4().hex[:12]}", doc_id, "attempted", now_iso),
            )
            conn.commit()
    finally:
        conn.close()

    return stats
