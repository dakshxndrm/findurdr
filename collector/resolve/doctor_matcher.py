"""Shared strict doctor-matching & enrichment persistence helper (doctors-only, zero Hospital rows)."""

from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from rapidfuzz import fuzz

from collector.config import DEFAULT_DB_PATH
from collector.enrich.specialty_resolver import resolve_specialty
from collector.models import RawDoctor
from collector.resolve.normalize import infer_locality, is_business_only_name, normalize_name, normalize_phone_e164


def names_refer_to_same_doctor(query_name: str, candidate_name: str) -> bool:
    """
    Strict person-name match requiring surname equality + strong first-name/initial match.
    Prevents false positives like 'Dr. Aakash Verma' matching 'Dr. Akash Parihar'.
    """
    q_norm = normalize_name(query_name)
    c_norm = normalize_name(candidate_name)
    if not q_norm or not c_norm:
        return False
    if q_norm == c_norm:
        return True

    q_parts = q_norm.split()
    c_parts = c_norm.split()
    if len(q_parts) < 2 or len(c_parts) < 2:
        return fuzz.token_sort_ratio(q_norm, c_norm) >= 92

    # Surname (last token) must match strongly
    if fuzz.ratio(q_parts[-1], c_parts[-1]) < 88:
        return False

    # First name or initial check
    q_first, c_first = q_parts[0], c_parts[0]
    if q_first == c_first or fuzz.ratio(q_first, c_first) >= 88:
        return True
    if (len(q_first) == 1 or len(c_first) == 1) and q_first[0] == c_first[0]:
        return True
    return False


def find_matching_doctor_row(
    conn: sqlite3.Connection,
    full_name: str,
    city: str,
    *,
    cached_rows: list[sqlite3.Row] | None = None,
) -> sqlite3.Row | None:
    """Find an existing non-opted-out Doctor row in `city` matching `full_name`."""
    city_clean = city.split(",")[0].strip()
    norm = normalize_name(full_name)
    if not norm or is_business_only_name(full_name):
        return None

    rows = cached_rows
    if rows is None:
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            "SELECT * FROM Doctor WHERE lower(city) LIKE lower(?) AND optedOut = 0",
            (f"%{city_clean}%",),
        ).fetchall()

    # Exact normalizedName first
    for r in rows:
        if r["normalizedName"] == norm:
            return r

    # Surname + first-name/initial match
    for r in rows:
        if names_refer_to_same_doctor(full_name, str(r["fullName"])):
            return r
    return None


def merge_enrichment_into_existing_doctors(
    candidates: list[RawDoctor],
    city: str,
    *,
    source_label: str,
    db_path: Path = DEFAULT_DB_PATH,
) -> dict[str, int]:
    """
    Enrich ONLY existing Doctor rows (e.g. IMA_VERIFIED) with verified qualifications,
    specialty, clinicName, address, lat/lng, clinic phone, OPD slots, and FieldEvidence.
    Never creates Hospital rows or standalone clinic entries.
    """
    if not db_path.exists() or not candidates:
        return {"candidates": len(candidates), "matched": 0, "skipped_unmatched": len(candidates)}

    city_clean = city.split(",")[0].strip()
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    now_iso = datetime.now(timezone.utc).isoformat()
    stats = {"candidates": len(candidates), "matched": 0, "skipped_unmatched": 0}

    try:
        db_rows = conn.execute(
            "SELECT * FROM Doctor WHERE lower(city) LIKE lower(?) AND optedOut = 0",
            (f"%{city_clean}%",),
        ).fetchall()

        for cand in candidates:
            if is_business_only_name(cand.full_name):
                stats["skipped_unmatched"] += 1
                continue

            row = find_matching_doctor_row(conn, cand.full_name, city_clean, cached_rows=db_rows)
            if not row:
                stats["skipped_unmatched"] += 1
                continue

            doc_id = str(row["id"])
            existing_quals = json.loads(row["qualificationsJson"] or "[]")
            merged_quals = list(dict.fromkeys([*existing_quals, *cand.qualifications]))

            spec_res = resolve_specialty(
                qualifications=merged_quals,
                hospital_department=cand.primary_specialty if cand.source in ("hospital_roster", "hospital_site", "govt_rajasthan") else None,
                website_specialties=cand.sub_specialties,
                clinic_name=cand.hospital_name or cand.full_name,
            )
            new_spec = row["primarySpecialty"]
            new_conf = float(row["specialtyConfidence"] or 0.0)
            if spec_res.source != "fallback" and spec_res.confidence > new_conf:
                new_spec = spec_res.primary_specialty
                new_conf = spec_res.confidence
            elif cand.primary_specialty and cand.specialty_confidence > new_conf:
                new_spec = cand.primary_specialty
                new_conf = cand.specialty_confidence

            clinic_phone = normalize_phone_e164(cand.phone) if cand.phone else None
            locality = cand.locality or infer_locality(cand.address, city_clean)

            existing_sources: list[dict[str, Any]] = json.loads(row["dataSourcesJson"] or "[]")
            if not any(s.get("source") == cand.source for s in existing_sources):
                existing_sources.append({
                    "source": cand.source,
                    "label": source_label,
                    "url": cand.source_url,
                })

            existing_oh = json.loads(row["openingHoursJson"] or "{}")
            new_oh = cand.opening_hours if cand.opening_hours and not existing_oh else existing_oh

            conn.execute(
                """
                UPDATE Doctor SET
                    qualificationsJson = ?,
                    primarySpecialty = COALESCE(?, primarySpecialty),
                    specialtyConfidence = ?,
                    clinicName = COALESCE(clinicName, ?),
                    address = COALESCE(address, ?),
                    locality = COALESCE(locality, ?),
                    lat = COALESCE(lat, ?),
                    lng = COALESCE(lng, ?),
                    phone = COALESCE(phone, ?),
                    websiteUrl = COALESCE(websiteUrl, ?),
                    bio = COALESCE(bio, ?),
                    openingHoursJson = ?,
                    dataSourcesJson = ?,
                    lastVerifiedAt = ?,
                    updatedAt = ?
                WHERE id = ?
                """,
                (
                    json.dumps(merged_quals),
                    new_spec,
                    new_conf,
                    cand.hospital_name,
                    cand.address,
                    locality,
                    cand.lat,
                    cand.lng,
                    clinic_phone,
                    cand.website_url,
                    cand.bio,
                    json.dumps(new_oh),
                    json.dumps(existing_sources),
                    now_iso,
                    now_iso,
                    doc_id,
                ),
            )

            for slot in cand.opd_slots:
                if slot.end_min > slot.start_min:
                    conn.execute(
                        "INSERT INTO OpdSlot (id, doctorId, dayOfWeek, startMin, endMin, source, verifiedAt) VALUES (?, ?, ?, ?, ?, ?, ?)",
                        (f"opd_{uuid.uuid4().hex[:12]}", doc_id, slot.day_of_week, slot.start_min, slot.end_min, cand.source, now_iso),
                    )

            conn.execute(
                "INSERT INTO FieldEvidence (id, doctorId, field, value, source, sourceUrl, confidence, capturedAt) "
                "VALUES (?, ?, 'bulkEnrich', ?, ?, ?, ?, ?)",
                (
                    f"ev_{uuid.uuid4().hex[:12]}",
                    doc_id,
                    json.dumps({
                        "specialty": new_spec,
                        "qualifications": merged_quals,
                        "clinicName": cand.hospital_name,
                    }),
                    cand.source,
                    cand.source_url,
                    cand.confidence,
                    now_iso,
                ),
            )
            stats["matched"] += 1

        conn.commit()
    finally:
        conn.close()

    return stats
