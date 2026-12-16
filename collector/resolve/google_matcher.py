"""Match verified spine doctors to Google Places (place_id ONLY, v2 Section 7)."""

from __future__ import annotations

import json
import os
import sqlite3
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Awaitable, Callable

from rapidfuzz import fuzz

from collector.config import DEFAULT_DB_PATH, GEMINI_API_KEY, load_taxonomy
from collector.enrich.specialty_resolver import resolve_specialty
from collector.quality.review_queue import push_review_queue_item
from collector.resolve.normalize import normalize_name
from collector.sources.google_places import (
    UsageLimitReached,
    search_place_candidates_for_doctor,
)


MEDICAL_PLACE_TYPES = {
    "doctor",
    "physician",
    "medical_clinic",
    "dentist",
    "dental_clinic",
    "physiotherapist",
    "hospital",
    "health",
}


@dataclass
class ScoredCandidate:
    place_id: str
    score: float
    ephemeral_name: str
    ephemeral_primary_type: str
    ephemeral_address: str


def score_place_candidate(
    doctor_name: str,
    city: str,
    candidate: dict[str, Any],
    *,
    specialty_key: str | None = None,
    locality: str | None = None,
    clinic_name: str | None = None,
) -> float:
    """
    Score a Google Place candidate in memory (0..1):
    - Name similarity: 0.45
    - Specialty / medical type cue: 0.15
    - Locality / city address match: 0.20
    - Clinic / exact person+city match: 0.20
    """
    norm_doc = normalize_name(doctor_name)
    raw_cand_name = str(candidate.get("ephemeralName") or "")
    norm_cand = normalize_name(raw_cand_name)

    sort_sim = fuzz.token_sort_ratio(norm_doc, norm_cand) / 100.0
    set_sim = fuzz.token_set_ratio(norm_doc, norm_cand) / 100.0
    # Guard against short single-token partial false positives
    name_sim = max(sort_sim, set_sim * 0.96) if len(norm_doc.split()) >= 2 else sort_sim
    score = 0.45 * name_sim

    # Specialty or medical type cue (0.15)
    cand_types = {str(t).lower() for t in (candidate.get("ephemeralTypes") or [])}
    primary_type = str(candidate.get("ephemeralPrimaryType") or "").lower()
    cand_text = f"{raw_cand_name} {primary_type}".lower()

    spec_hit = False
    if specialty_key and specialty_key != "general_medicine":
        tax = load_taxonomy()["specialties"].get(specialty_key, {})
        aliases = [specialty_key.replace("_", " "), tax.get("label", "").lower(), *tax.get("aliases_en", [])]
        spec_hit = any(a and a.lower() in cand_text for a in aliases)
    if spec_hit or (cand_types & MEDICAL_PLACE_TYPES) or any(
        k in cand_text for k in ("doctor", "dr ", "clinic", "hospital", "physician", "ortho", "skin", "dental", "child", "heart")
    ):
        score += 0.15

    # Locality / city match (0.20)
    addr = str(candidate.get("ephemeralAddress") or "").lower()
    city_clean = city.split(",")[0].strip().lower()
    if locality and locality.lower() in addr:
        score += 0.20
    elif city_clean and city_clean in addr:
        score += 0.18

    # Clinic affiliation or strong full-name+Dr match (0.20)
    if clinic_name and clinic_name.lower() in f"{raw_cand_name} {addr}".lower():
        score += 0.20
    elif not clinic_name and set_sim >= 0.92 and ("dr" in raw_cand_name.lower() or len(norm_doc.split()) >= 2):
        score += 0.15

    return round(min(1.0, score), 3)


async def _llm_disambiguate_place_id(
    doctor_name: str,
    city: str,
    candidates: list[ScoredCandidate],
) -> str | None:
    """Optional Gemini assist for ambiguous band (0.60..0.85). Strictly validates returned place_id."""
    key = os.getenv("GEMINI_API_KEY", "").strip() or GEMINI_API_KEY
    if not key or not candidates:
        return None
    allowed_ids = {c.place_id for c in candidates}
    prompt_items = [
        {"place_id": c.place_id, "name": c.ephemeral_name, "address": c.ephemeral_address}
        for c in candidates[:3]
    ]
    prompt = (
        f"Match doctor '{doctor_name}' in '{city}' to one of these Google Places candidates, or 'none'. "
        f"Reply with JSON only: {{\"chosen_place_id\": \"<id_or_none>\"}}. Candidates: {json.dumps(prompt_items)}"
    )
    try:
        import httpx

        model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}"
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(
                url,
                json={"contents": [{"parts": [{"text": prompt}]}]},
            )
            if resp.status_code != 200:
                return None
            txt = (
                resp.json()
                .get("candidates", [{}])[0]
                .get("content", {})
                .get("parts", [{}])[0]
                .get("text", "")
            )
            cleaned = txt.strip().strip("`")
            if cleaned.startswith("json"):
                cleaned = cleaned[4:].strip()
            chosen = str(json.loads(cleaned).get("chosen_place_id") or "").strip()
            return chosen if chosen in allowed_ids else None
    except Exception:
        return None


def decide_place_match(
    scored: list[ScoredCandidate],
) -> tuple[str, ScoredCandidate | None]:
    """Return ('AUTO_LINK' | 'UNCERTAIN' | 'NO_MATCH', best_candidate)."""
    if not scored:
        return "NO_MATCH", None
    ordered = sorted(scored, key=lambda c: c.score, reverse=True)
    top = ordered[0]
    second_score = ordered[1].score if len(ordered) > 1 else 0.0
    gap = top.score - second_score

    if top.score >= 0.85 and (len(ordered) == 1 or gap >= 0.15):
        return "AUTO_LINK", top
    if top.score >= 0.60:
        return "UNCERTAIN", top
    return "NO_MATCH", top


async def match_spine_doctors_to_places(
    city: str = "Kota",
    *,
    db_path: Path = DEFAULT_DB_PATH,
    search_fn: Callable[..., Awaitable[list[dict[str, Any]]]] = search_place_candidates_for_doctor,
    use_llm_assist: bool = True,
    limit: int = 50,
) -> dict[str, Any]:
    """
    For unlinked active spine doctors in `city`, query Google Places by name + city,
    score in memory, persist ONLY `googlePlaceId` + `matchConfidence`, and queue uncertain/missing items.
    """
    if not db_path.exists():
        return {"in": 0, "matched": 0, "queued": 0, "needs_call": 0}

    city_clean = city.split(",")[0].strip()
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    stats: dict[str, Any] = {"in": 0, "matched": 0, "queued": 0, "needs_call": 0, "stopped_cap": False}
    now_iso = datetime.now(timezone.utc).isoformat()

    try:
        rows = conn.execute(
            """
            SELECT id, fullName, city, locality, clinicName, primarySpecialty, specialtyConfidence
            FROM Doctor
            WHERE lower(city) LIKE lower(?) AND optedOut = 0 AND googlePlaceId IS NULL
            LIMIT ?
            """,
            (f"%{city_clean}%", limit),
        ).fetchall()
        stats["in"] = len(rows)

        for row in rows:
            doc_id = str(row["id"])
            full_name = str(row["fullName"])
            spec_key = row["primarySpecialty"]
            locality = row["locality"]
            clinic_name = row["clinicName"]

            queries = [f"{full_name} {city_clean}"]
            if clinic_name:
                queries.append(f"{full_name} {clinic_name} {city_clean}")
            else:
                queries.append(f"{full_name.replace('Dr. ', '').replace('Dr ', '')} clinic {city_clean}")

            by_place_id: dict[str, dict[str, Any]] = {}
            try:
                for q in queries:
                    cands = await search_fn(q, max_results=5, db_path=db_path)
                    for c in cands:
                        pid = c.get("placeId")
                        if pid and pid not in by_place_id:
                            by_place_id[pid] = c
            except UsageLimitReached as exc:
                stats["stopped_cap"] = True
                stats["cap_reason"] = str(exc)
                break

            scored = [
                ScoredCandidate(
                    place_id=c["placeId"],
                    score=score_place_candidate(
                        full_name,
                        city_clean,
                        c,
                        specialty_key=spec_key,
                        locality=locality,
                        clinic_name=clinic_name,
                    ),
                    ephemeral_name=str(c.get("ephemeralName") or ""),
                    ephemeral_primary_type=str(c.get("ephemeralPrimaryType") or ""),
                    ephemeral_address=str(c.get("ephemeralAddress") or ""),
                )
                for c in by_place_id.values()
            ]
            scored.sort(key=lambda s: s.score, reverse=True)
            decision, best = decide_place_match(scored)

            if decision == "UNCERTAIN" and use_llm_assist and scored:
                chosen_id = await _llm_disambiguate_place_id(full_name, city_clean, scored[:3])
                if chosen_id:
                    chosen_cand = next((s for s in scored if s.place_id == chosen_id), None)
                    if chosen_cand:
                        decision, best = "AUTO_LINK", chosen_cand

            if decision == "AUTO_LINK" and best is not None:
                # Infer specialty in-memory if doctor has low-confidence general_medicine
                new_spec = spec_key
                new_conf = float(row["specialtyConfidence"] or 0.0)
                if not spec_key or (spec_key == "general_medicine" and new_conf < 0.6):
                    inferred = resolve_specialty(
                        clinic_name=best.ephemeral_name,
                        google_category=best.ephemeral_primary_type,
                    )
                    if inferred.source != "fallback" and inferred.confidence >= 0.6:
                        new_spec = inferred.primary_specialty
                        new_conf = inferred.confidence

                # Persist ONLY googlePlaceId and matchConfidence (NEVER ephemeral name/address/phone/hours)
                conn.execute(
                    """
                    UPDATE Doctor SET
                        googlePlaceId = ?,
                        matchConfidence = ?,
                        primarySpecialty = ?,
                        specialtyConfidence = ?,
                        updatedAt = ?
                    WHERE id = ?
                    """,
                    (best.place_id, best.score, new_spec, new_conf, now_iso, doc_id),
                )
                conn.execute(
                    "INSERT INTO FieldEvidence (id, doctorId, field, value, source, confidence, capturedAt) "
                    "VALUES (?, ?, 'googlePlaceId', ?, 'google_places_match', ?, ?)",
                    (f"ev_{uuid.uuid4().hex[:12]}", doc_id, best.place_id, best.score, now_iso),
                )
                conn.commit()
                stats["matched"] += 1
            elif decision == "UNCERTAIN":
                top3_ids = [s.place_id for s in scored[:3]]
                push_review_queue_item(
                    doc_id,
                    "place_match_uncertain",
                    json.dumps({"candidates": top3_ids, "topScore": scored[0].score if scored else 0}),
                    db_path=db_path,
                )
                stats["queued"] += 1
            else:
                push_review_queue_item(
                    doc_id,
                    "needs_clinic_info",
                    "No confident Google Place match found; needs manual verification call.",
                    db_path=db_path,
                )
                stats["needs_call"] += 1
    finally:
        conn.close()

    return stats
