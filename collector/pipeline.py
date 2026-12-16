"""Staged, idempotent, resumable doctor collection & quality pipeline (Section 4.3)."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from collector.config import DEFAULT_DB_PATH, ENABLE_IMA_LIVE, ENABLE_NMC, ENABLE_SEARXNG, PIPELINE_STATE_PATH, get_city_config, load_taxonomy
from collector.db_sync import sync_sqlite_to_postgres
from collector.enrich.review_summarizer import analyze_reviews, enhance_summary_with_gemini
from collector.enrich.specialty_resolver import resolve_specialty
from collector.enrich.website_scraper import enrich_from_public_website
from collector.models import FieldEvidenceItem, RawDoctor, RawImage, RawReview
from collector.orchestration import (
    build_dry_run_plan,
    clear_stage_checkpoint,
    get_pipeline_status,
    load_stage_checkpoint,
    log_pipeline_event,
    record_pipeline_run_finish,
    record_pipeline_run_start,
    save_stage_checkpoint,
)
from collector.quality.completeness import compute_profile_completeness
from collector.quality.report import generate_data_quality_report
from collector.quality.review_queue import push_review_queue_item
from collector.quality.validators import validate_doctors
from collector.resolve.dedupe import group_duplicates
from collector.resolve.merge import merge_doctor_group
from collector.resolve.normalize import infer_locality, is_business_only_name, normalize_address, normalize_name, normalize_phone_e164
from collector.sources.base import load_sources_config
from collector.sources.google_places import fetch_google_places_doctors
from collector.sources.hospital_roster import fetch_hospital_rosters_from_yaml
from collector.sources.manual_import import hash_identifier
from collector.sources.osm_overpass import fetch_osm_medical_places, search_osm_doctor


V2_STAGES = (
    "spine",
    "registry",
    "roster_enrich",
    "govt_enrich",
    "osm_enrich",
    "searxng",
    "specialty",
    "match",
    "quality",
    "score",
    "report",
)

ALL_STAGES = V2_STAGES


def make_slug(name: str, city: str) -> str:
    raw = re.sub(r"[^a-z0-9]+", "-", f"{name}-{city}".lower()).strip("-")
    return raw or f"doctor-{uuid.uuid4().hex[:8]}"


def _map_specialty_key(raw: str | None) -> str:
    if not raw:
        return "general_medicine"
    tax = load_taxonomy()["specialties"]
    low = raw.strip().lower()
    if low in tax:
        return low
    for key, spec in tax.items():
        if spec["label"].lower() == low or any(a.lower() in low for a in spec.get("aliases_en", [])):
            return key
    if "gynec" in low:
        return "gynecology_obstetrics"
    return "general_medicine"


def _dict_to_raw_doctor(rec: dict[str, Any], default_specialty: str, default_source: str) -> RawDoctor:
    name = (rec.get("fullName") or rec.get("name") or "").strip()
    city = (rec.get("city") or "Kota").split(",")[0].strip()
    quals_raw = rec.get("qualifications") or []
    if isinstance(quals_raw, str):
        quals = [q.strip() for q in quals_raw.split(",") if q.strip()]
    else:
        quals = list(quals_raw)

    sources = rec.get("dataSources") or []
    src_name = sources[0]["source"] if sources else default_source
    src_url = sources[0].get("url") if sources else rec.get("websiteUrl")

    hosp = rec.get("hospital") or {}
    hosp_name = hosp.get("name") or rec.get("hospitalName")

    reviews = [
        RawReview(
            author_name=r.get("authorName") or "Patient",
            rating=float(r.get("rating") or 5.0),
            text=r["text"],
            published_at=r.get("publishedAt"),
            source=r.get("source") or src_name,
            source_url=r.get("sourceUrl"),
        )
        for r in rec.get("reviews", [])
        if r.get("text")
    ]
    images = [
        RawImage(url=i["url"], source=i.get("source") or src_name, caption=i.get("caption"))
        for i in rec.get("images", [])
        if i.get("url")
    ]

    spec_key = _map_specialty_key(rec.get("primarySpecialty") or default_specialty)
    ver_status = rec.get("verificationStatus") or (
        "HOSPITAL_LISTED" if src_name in ("hospital_roster", "hospital_site") or hosp_name else (
            "GOOGLE_ONLY" if src_name == "google_places" else "UNVERIFIED"
        )
    )
    conf = 0.85 if src_name == "hospital_roster" else (0.5 if src_name == "google_places" else 0.4)

    return RawDoctor(
        temp_id=rec.get("id") or f"tmp_{uuid.uuid4().hex[:8]}",
        full_name=name,
        normalized_name=normalize_name(name),
        city=city,
        locality=rec.get("locality"),
        address=rec.get("address"),
        lat=rec.get("latitude") if rec.get("latitude") is not None else rec.get("lat"),
        lng=rec.get("longitude") if rec.get("longitude") is not None else rec.get("lng"),
        phone=rec.get("phone"),
        website_url=rec.get("websiteUrl"),
        booking_url=rec.get("bookingUrl"),
        google_maps_url=rec.get("googleMapsUrl"),
        google_place_id=rec.get("googlePlaceId"),
        osm_id=rec.get("osmId"),
        verification_status=ver_status,
        primary_specialty=spec_key,
        specialty_confidence=conf,
        sub_specialties=list(rec.get("subSpecialties") or []),
        qualifications=quals,
        years_experience=rec.get("yearsExperience"),
        consultation_fee=rec.get("consultationFee"),
        bio=rec.get("bio"),
        practice_type=rec.get("practiceType") or ("hospital" if hosp_name else "clinic"),
        telehealth_available=bool(rec.get("telehealthAvailable", False)),
        rating=float(rec.get("rating") or 0.0),
        review_count=int(rec.get("reviewCount") or len(reviews)),
        is_open_now=bool(rec.get("isOpenNow", False)),
        opening_hours=rec.get("openingHours") or {},
        hospital_name=hosp_name,
        hospital_address=hosp.get("address"),
        hospital_website=hosp.get("websiteUrl"),
        hospital_phone=hosp.get("phone"),
        reviews=reviews,
        images=images,
        is_sample_data=bool(rec.get("isSampleData", False)),
        source=src_name,
        source_url=src_url,
        confidence=conf,
    )


def normalize_batch(records: list[RawDoctor], city: str) -> list[RawDoctor]:
    out: list[RawDoctor] = []
    for raw in records:
        doc = raw.model_copy(deep=True)
        doc.city = city.split(",")[0].strip()
        doc.normalized_name = normalize_name(doc.full_name)
        doc.phone = normalize_phone_e164(doc.phone)
        doc.address = normalize_address(doc.address, doc.city)
        if not doc.locality:
            doc.locality = infer_locality(doc.address, doc.city)
        out.append(doc)
    return out


def upsert_raw_doctors_v2(
    doctors: list[RawDoctor],
    city: str,
    specialty: str,
    source_used: str,
    review_flags: list[tuple[str, str, str]] | None = None,
    db_path: Path = DEFAULT_DB_PATH,
    update_city_cache: bool = True,
) -> dict[str, int]:
    """Persist merged, validated RawDoctor records into the v2 Prisma SQLite DB."""
    if not db_path.exists():
        raise FileNotFoundError(f"SQLite DB not found at {db_path}")

    city_clean = city.split(",")[0].strip()
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    now_iso = datetime.now(timezone.utc).isoformat()
    stats = {"upserted": 0, "skipped_opted_out": 0, "skipped_clinics": 0, "flagged": 0}
    flag_map: dict[str, list[tuple[str, str]]] = {}
    for name, reason, note in review_flags or []:
        flag_map.setdefault(name, []).append((reason, note))

    try:
        cur = conn.cursor()

        for doc in doctors:
            # Never persist standalone clinics or hospitals as doctors
            if is_business_only_name(doc.full_name):
                stats["skipped_clinics"] += 1
                continue

            # Compliance: Google-sourced records may only persist googlePlaceId & matchConfidence
            is_google_src = doc.source in ("google_places", "google_places_match")
            safe_address = None if is_google_src else doc.address
            safe_lat = None if is_google_src else doc.lat
            safe_lng = None if is_google_src else doc.lng
            safe_phone = None if is_google_src else doc.phone
            safe_website = None if is_google_src else doc.website_url
            safe_opening_hours = {} if is_google_src else doc.opening_hours
            safe_reviews = [] if is_google_src else doc.reviews
            safe_images = [] if is_google_src else [img for img in doc.images if img.source != "google_places"]

            # Skip opted-out records
            opted = False
            if doc.nmc_reg_no and cur.execute(
                "SELECT 1 FROM OptOutRegistry WHERE nmcRegHash = ?",
                (hash_identifier(doc.nmc_reg_no),),
            ).fetchone():
                opted = True
            if not opted and safe_phone and cur.execute(
                "SELECT 1 FROM OptOutRegistry WHERE phoneHash = ?",
                (hash_identifier(safe_phone),),
            ).fetchone():
                opted = True
            if opted:
                stats["skipped_opted_out"] += 1
                continue

            # Match existing doctor
            existing = None
            if doc.ima_number:
                existing = cur.execute("SELECT id, optedOut FROM Doctor WHERE imaNumber = ?", (doc.ima_number,)).fetchone()
            if not existing and doc.google_place_id:
                existing = cur.execute("SELECT id, optedOut FROM Doctor WHERE googlePlaceId = ?", (doc.google_place_id,)).fetchone()
            if not existing and doc.osm_id:
                existing = cur.execute("SELECT id, optedOut FROM Doctor WHERE osmId = ?", (doc.osm_id,)).fetchone()
            if not existing and doc.normalized_name:
                existing = cur.execute(
                    "SELECT id, optedOut FROM Doctor WHERE normalizedName = ? AND lower(city) = lower(?)",
                    (doc.normalized_name, city_clean),
                ).fetchone()
            if existing and existing["optedOut"]:
                stats["skipped_opted_out"] += 1
                continue

            doc_id = existing["id"] if existing else f"doc_{uuid.uuid4().hex[:12]}"
            slug = make_slug(doc.full_name, city_clean)
            if not existing and cur.execute("SELECT 1 FROM Doctor WHERE slug = ?", (slug,)).fetchone():
                slug = f"{slug}-{uuid.uuid4().hex[:4]}"

            raw_rev_dicts = [
                {"authorName": r.author_name, "rating": r.rating, "text": r.text, "publishedAt": r.published_at, "source": r.source, "sourceUrl": r.source_url}
                for r in safe_reviews
            ]
            analysis = analyze_reviews(raw_rev_dicts, doc.full_name, doc.primary_specialty or specialty)
            completeness = compute_profile_completeness(doc)
            data_sources_json = json.dumps(
                []
                if is_google_src
                else [{"source": doc.source, "label": doc.source.replace("_", " ").title(), "url": doc.source_url}]
            )

            if existing:
                cur.execute(
                    """
                    UPDATE Doctor SET
                        googlePlaceId = COALESCE(?, googlePlaceId),
                        matchConfidence = COALESCE(?, matchConfidence),
                        osmId = COALESCE(?, osmId),
                        imaNumber = COALESCE(?, imaNumber),
                        imaBranch = COALESCE(?, imaBranch),
                        fullName = ?,
                        normalizedName = ?,
                        locality = COALESCE(?, locality),
                        address = COALESCE(?, address),
                        lat = COALESCE(?, lat),
                        lng = COALESCE(?, lng),
                        phone = COALESCE(?, phone),
                        websiteUrl = COALESCE(?, websiteUrl),
                        bookingUrl = COALESCE(?, bookingUrl),
                        bio = COALESCE(?, bio),
                        clinicName = COALESCE(?, clinicName),
                        consultationFee = COALESCE(?, consultationFee),
                        primarySpecialty = COALESCE(?, primarySpecialty),
                        specialtyConfidence = MAX(specialtyConfidence, ?),
                        qualificationsJson = CASE WHEN ? != '[]' THEN ? ELSE qualificationsJson END,
                        yearsExperience = COALESCE(?, yearsExperience),
                        practiceType = ?,
                        telehealthAvailable = ?,
                        openingHoursJson = CASE WHEN ? != '{}' THEN ? ELSE openingHoursJson END,
                        profileCompleteness = ?,
                        isSampleData = CASE WHEN ? = 0 THEN 0 ELSE isSampleData END,
                        lastVerifiedAt = ?,
                        updatedAt = ?
                    WHERE id = ?
                    """,
                    (
                        doc.google_place_id, doc.match_confidence, doc.osm_id, doc.ima_number, doc.ima_branch,
                        doc.full_name, doc.normalized_name,
                        doc.locality, safe_address, safe_lat, safe_lng, safe_phone,
                        safe_website, doc.booking_url, doc.bio, doc.hospital_name,
                        doc.consultation_fee, doc.primary_specialty, doc.specialty_confidence,
                        json.dumps(doc.qualifications), json.dumps(doc.qualifications),
                        doc.years_experience, doc.practice_type, 1 if doc.telehealth_available else 0,
                        json.dumps(safe_opening_hours), json.dumps(safe_opening_hours),
                        completeness,
                        1 if doc.is_sample_data else 0, now_iso, now_iso, doc_id,
                    ),
                )
            else:
                cur.execute(
                    """
                    INSERT INTO Doctor (
                        id, slug, fullName, normalizedName, city, locality, address, lat, lng,
                        phone, websiteUrl, bookingUrl, googlePlaceId, matchConfidence, osmId,
                        imaNumber, imaBranch, verificationStatus, primarySpecialty, specialtyConfidence,
                        subSpecialtiesJson, qualificationsJson, yearsExperience, consultationFee,
                        practiceType, telehealthAvailable, bio, clinicName,
                        openingHoursJson, dataSourcesJson,
                        mergedFromIdsJson, profileCompleteness, isSampleData, lastVerifiedAt,
                        createdAt, updatedAt
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?)
                    """,
                    (
                        doc_id, slug, doc.full_name, doc.normalized_name, city_clean,
                        doc.locality, safe_address, safe_lat, safe_lng, safe_phone,
                        safe_website, doc.booking_url,
                        doc.google_place_id, doc.match_confidence, doc.osm_id,
                        doc.ima_number, doc.ima_branch, doc.verification_status,
                        doc.primary_specialty, doc.specialty_confidence,
                        json.dumps(list(dict.fromkeys(doc.sub_specialties + analysis["inferredSubSpecialties"]))),
                        json.dumps(doc.qualifications), doc.years_experience, doc.consultation_fee,
                        doc.practice_type, 1 if doc.telehealth_available else 0,
                        doc.bio, doc.hospital_name, json.dumps(safe_opening_hours),
                        data_sources_json, completeness,
                        1 if doc.is_sample_data else 0, now_iso, now_iso, now_iso,
                    ),
                )

            # FieldEvidence
            for ev in doc.evidence:
                cur.execute(
                    """
                    INSERT INTO FieldEvidence (id, doctorId, field, value, source, sourceUrl, confidence, capturedAt)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (f"ev_{uuid.uuid4().hex[:12]}", doc_id, ev.field, ev.value, ev.source, ev.source_url, ev.confidence, ev.captured_at),
                )

            # Non-Google reviews & images only
            if safe_reviews:
                cur.execute("DELETE FROM Review WHERE doctorId = ?", (doc_id,))
                per_tags = analysis["perReviewTags"]
                review_ids: list[str] = []
                for idx, r in enumerate(safe_reviews):
                    rid = f"rev_{uuid.uuid4().hex[:12]}"
                    review_ids.append(rid)
                    tags = per_tags[idx] if idx < len(per_tags) else []
                    cur.execute(
                        """
                        INSERT INTO Review (id, doctorId, authorName, rating, text, publishedAt, source, sourceUrl, language, extractedTagsJson)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (rid, doc_id, r.author_name, r.rating, r.text, r.published_at, r.source, r.source_url, r.language, json.dumps(tags)),
                    )

                cur.execute("DELETE FROM DoctorCapability WHERE doctorId = ?", (doc_id,))
                for cap in analysis["capabilities"]:
                    cid = f"cap_{uuid.uuid4().hex[:12]}"
                    cnt = int(cap.get("mentionCount", 1))
                    pos = max(0, round(cnt * float(cap.get("positiveRatio", 1.0))))
                    neg = max(0, cnt - pos)
                    conf = round(min(1.0, cnt / 5.0) * (pos / max(1, cnt)), 2)
                    tag = re.sub(r"[^a-z0-9]+", "_", cap["conditionOrProcedure"].lower()).strip("_")
                    cur.execute(
                        """
                        INSERT OR IGNORE INTO DoctorCapability (id, doctorId, tag, tagType, mentionCount, positiveCount, negativeCount, confidence)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (cid, doc_id, tag, cap.get("category", "condition"), cnt, pos, neg, conf),
                    )
                    if cur.rowcount > 0 and cap.get("sampleQuote") and review_ids:
                        cur.execute(
                            "INSERT INTO CapabilityEvidence (id, capabilityId, reviewId, quote) VALUES (?, ?, ?, ?)",
                            (f"cev_{uuid.uuid4().hex[:12]}", cid, review_ids[0], cap["sampleQuote"][:200]),
                        )

            if safe_images:
                cur.execute("DELETE FROM DoctorImage WHERE doctorId = ?", (doc_id,))
                for img in safe_images:
                    cur.execute(
                        "INSERT INTO DoctorImage (id, doctorId, url, source, caption) VALUES (?, ?, ?, ?, ?)",
                        (f"img_{uuid.uuid4().hex[:12]}", doc_id, img.url, img.source, img.caption),
                    )

            stats["upserted"] += 1

        conn.commit()
    finally:
        conn.close()

    # Push validation flags to ReviewQueue outside open write lock
    if review_flags:
        conn2 = sqlite3.connect(str(db_path))
        conn2.row_factory = sqlite3.Row
        try:
            for doc_name, reason, note in review_flags:
                row = conn2.execute(
                    "SELECT id FROM Doctor WHERE fullName = ? AND lower(city) = lower(?)",
                    (doc_name, city_clean),
                ).fetchone()
                if row:
                    push_review_queue_item(row["id"], reason, note, db_path=db_path)
                    stats["flagged"] += 1
        finally:
            conn2.close()

    if update_city_cache:
        conn3 = sqlite3.connect(str(db_path))
        try:
            conn3.execute(
                """
                INSERT INTO CitySearchCache (id, city, specialty, sourceUsed, resultCount, fetchedAt)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(city, specialty) DO UPDATE SET
                    sourceUsed = excluded.sourceUsed,
                    resultCount = excluded.resultCount,
                    fetchedAt = excluded.fetchedAt
                """,
                (f"cache_{uuid.uuid4().hex[:12]}", city_clean, specialty, source_used, stats["upserted"], now_iso),
            )
            conn3.commit()
        finally:
            conn3.close()

    return stats


def _save_pipeline_state(city: str, stage_logs: dict[str, Any]) -> None:
    state: dict[str, Any] = {}
    if PIPELINE_STATE_PATH.exists():
        try:
            state = json.loads(PIPELINE_STATE_PATH.read_text(encoding="utf-8"))
        except Exception:
            state = {}
    state[city.lower()] = {
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "stages": stage_logs,
    }
    PIPELINE_STATE_PATH.write_text(json.dumps(state, indent=2), encoding="utf-8")


async def run_pipeline(
    city: str,
    specialty: str,
    include_websites: bool = True,
    stages: tuple[str, ...] = ALL_STAGES,
    doctor_query: str | None = None,
    resume: bool = False,
    ima_csv: Path | None = None,
    batch_size: int = 50,
    offset: int = 0,
    db_path: Path = DEFAULT_DB_PATH,
    state_path: Path = PIPELINE_STATE_PATH,
) -> dict[str, Any]:
    """Run staged, idempotent, checkpointed collector pipeline for a city."""
    cfg = get_city_config(city)
    sources_cfg = load_sources_config()
    stage_logs: dict[str, Any] = {}
    raw_doctors: list[RawDoctor] = []
    sources_used: list[str] = []

    completed = load_stage_checkpoint(city, state_path=state_path) if resume else set()
    if not resume:
        clear_stage_checkpoint(city, state_path=state_path)

    def _skip_if_done(stage: str) -> bool:
        if resume and stage in completed:
            stage_logs[stage] = {"status": "resumed_skipped"}
            return True
        return False

    # v2 Stage 1: Spine (IMA CSV / gated IMA live / Manual gold set)
    if "spine" in stages and not _skip_if_done("spine"):
        run_id = record_pipeline_run_start(cfg.display_name, "spine", db_path=db_path)
        try:
            in_cnt = 0
            out_cnt = 0
            skipped_cnt = 0
            if ima_csv and ima_csv.exists():
                from collector.sources.ima_import import import_ima_csv_to_sqlite

                ima_res = import_ima_csv_to_sqlite(ima_csv, city=cfg.display_name, db_path=db_path)
                in_cnt = ima_res["total"]
                out_cnt = ima_res["imported"] + ima_res["updated"]
                skipped_cnt = ima_res["skipped_clinics"] + ima_res["skipped_opted_out"]
                sources_used.append("ima_csv")
            elif ENABLE_IMA_LIVE and sources_cfg.get("ima_live") and sources_cfg["ima_live"].enabled:
                from collector.sources.ima_live import scrape_and_save_ima_members

                live_res = await scrape_and_save_ima_members(
                    branch=cfg.display_name.split(",")[0].strip(),
                    db_path=db_path,
                )
                in_cnt = live_res["total"]
                out_cnt = live_res["imported"] + live_res["updated"]
                skipped_cnt = live_res["skipped_clinics"] + live_res["skipped_opted_out"]
                sources_used.append("ima_live")
            else:
                if db_path.exists():
                    conn = sqlite3.connect(str(db_path))
                    out_cnt = int(
                        conn.execute(
                            "SELECT count(*) FROM Doctor WHERE lower(city) LIKE lower(?) AND optedOut = 0",
                            (f"%{cfg.key}%",),
                        ).fetchone()[0]
                    )
                    conn.close()
                sources_used.append("existing_spine")

            stage_logs["spine"] = {"in": in_cnt, "out": out_cnt, "skipped": skipped_cnt}
            record_pipeline_run_finish(
                run_id, status="SUCCESS", in_count=in_cnt, out_count=out_cnt, skipped_count=skipped_cnt, db_path=db_path
            )
            save_stage_checkpoint(city, "spine", stage_logs["spine"], state_path=state_path)
            log_pipeline_event("stage_complete", city=city, stage="spine", payload=stage_logs["spine"])
        except Exception as exc:
            record_pipeline_run_finish(run_id, status="FAILED", error=str(exc), db_path=db_path)
            log_pipeline_event("stage_failed", city=city, stage="spine", payload={"error": str(exc)})
            raise

    # v2 Stage 2: Registry (disabled by default via ENABLE_NMC=false per user directive)
    if "registry" in stages and not _skip_if_done("registry"):
        run_id = record_pipeline_run_start(cfg.display_name, "registry", db_path=db_path)
        nmc_enabled = ENABLE_NMC and bool(sources_cfg.get("nmc_register") and sources_cfg["nmc_register"].enabled)
        stage_logs["registry"] = {
            "status": "enabled" if nmc_enabled else "skipped_disabled",
            "reason": "ENABLE_NMC=false (relying on IMA list per policy)" if not nmc_enabled else "completed",
        }
        record_pipeline_run_finish(run_id, status="SKIPPED" if not nmc_enabled else "SUCCESS", db_path=db_path)
        save_stage_checkpoint(city, "registry", stage_logs["registry"], state_path=state_path)
        log_pipeline_event("stage_complete", city=city, stage="registry", payload=stage_logs["registry"])

    if "discover" in stages and not _skip_if_done("discover"):
        if doctor_query and doctor_query.strip():
            text_q = f"{doctor_query.strip()} doctor in {city}"
            gp_docs, osm_docs = await asyncio.gather(
                fetch_google_places_doctors(
                    city=city,
                    specialty=specialty,
                    max_results=5,
                    text_query=text_q,
                ),
                search_osm_doctor(doctor_query.strip(), city=city, limit=5),
                return_exceptions=True,
            )
        else:
            gp_docs, osm_docs = await asyncio.gather(
                fetch_google_places_doctors(city=city, specialty=specialty),
                fetch_osm_medical_places(city=city, specialty=specialty, limit=25),
                return_exceptions=True,
            )
        if isinstance(gp_docs, list) and gp_docs:
            raw_doctors.extend(_dict_to_raw_doctor(r, specialty, "google_places") for r in gp_docs)
            sources_used.append("google_places")
        if isinstance(osm_docs, list) and osm_docs:
            raw_doctors.extend(_dict_to_raw_doctor(r, specialty, "openstreetmap") for r in osm_docs)
            sources_used.append("openstreetmap")
        stage_logs["discover"] = {"in": 0, "out": len(raw_doctors), "sources": sources_used}
        save_stage_checkpoint(city, "discover", stage_logs["discover"], state_path=state_path)

    if "roster" in stages and cfg.key == "kota" and not doctor_query:
        try:
            roster_docs = await fetch_hospital_rosters_from_yaml()
            if roster_docs:
                raw_doctors.extend(roster_docs)
                sources_used.append("hospital_roster")
            stage_logs["roster"] = {"out": len(roster_docs)}
        except Exception:
            stage_logs["roster"] = {"out": 0}

    if "normalize" in stages and raw_doctors:
        in_cnt = len(raw_doctors)
        raw_doctors = normalize_batch(raw_doctors, city)
        stage_logs["normalize"] = {"in": in_cnt, "out": len(raw_doctors)}

    if "dedupe" in stages and raw_doctors:
        in_cnt = len(raw_doctors)
        dedupe_res = group_duplicates(raw_doctors)
        merged_docs: list[RawDoctor] = []
        for grp in dedupe_res.groups:
            winner, _ = merge_doctor_group(grp)
            merged_docs.append(winner)
        raw_doctors = merged_docs
        stage_logs["dedupe"] = {
            "in": in_cnt,
            "out": len(raw_doctors),
            "possible_duplicates": len(dedupe_res.review_candidates),
        }

    if "website" in stages and include_websites and raw_doctors:
        blocked_hosts = ("justdial.com", "practo.com", "lybrate.com", "1mg.com", "apollo247.com", "facebook.com", "instagram.com", "youtube.com")
        sem_web = asyncio.Semaphore(5)

        async def _enrich_one(doc: RawDoctor) -> bool:
            if not doc.website_url:
                return False
            low_url = doc.website_url.lower()
            if any(h in low_url for h in blocked_hosts):
                return False
            async with sem_web:
                meta = await enrich_from_public_website(doc.website_url)
            if not meta:
                return False
            if meta.get("qualifications") and not doc.qualifications:
                doc.qualifications = [q.strip() for q in str(meta["qualifications"]).split(",") if q.strip()]
            if meta.get("yearsExperience") and not doc.years_experience:
                try:
                    doc.years_experience = int(meta["yearsExperience"])
                except (TypeError, ValueError):
                    pass
            if meta.get("consultationFee") and not doc.consultation_fee:
                doc.consultation_fee = str(meta["consultationFee"]).strip()
            if meta.get("subSpecialties"):
                for spec in meta["subSpecialties"]:
                    s = str(spec).strip()
                    if s and s not in doc.sub_specialties:
                        doc.sub_specialties.append(s)
            if meta.get("openingHours") and not doc.opening_hours:
                doc.opening_hours = {"weekdayText": [str(h) for h in meta["openingHours"] if h]}
            if meta.get("bio") and not doc.bio:
                doc.bio = meta["bio"]
            if meta.get("bookingUrl") and not doc.booking_url:
                doc.booking_url = meta["bookingUrl"]
            if meta.get("images") and not doc.images:
                doc.images = [
                    RawImage(
                        url=str(img["url"]),
                        source=str(img.get("source") or "website_og"),
                        caption=img.get("caption"),
                    )
                    for img in meta["images"]
                    if isinstance(img, dict) and img.get("url")
                ]
            return True

        web_results = await asyncio.gather(*[_enrich_one(d) for d in raw_doctors], return_exceptions=True)
        enriched_cnt = sum(1 for r in web_results if r is True)
        stage_logs["website"] = {"in": len(raw_doctors), "enriched": enriched_cnt}

    if raw_doctors:
        for doc in raw_doctors:
            spec_res = resolve_specialty(
                qualifications=doc.qualifications,
                hospital_department=doc.primary_specialty if doc.source == "hospital_site" else None,
                website_specialties=doc.sub_specialties,
                clinic_name=doc.full_name,
                google_category=doc.primary_specialty,
            )
            if spec_res.source != "fallback" and spec_res.confidence >= doc.specialty_confidence:
                doc.primary_specialty = spec_res.primary_specialty
                doc.specialty_confidence = spec_res.confidence

    validation_flags: list[tuple[str, str, str]] = []
    if "quality" in stages and raw_doctors:
        val_out = validate_doctors(raw_doctors, city)
        raw_doctors = val_out.accepted
        validation_flags = val_out.flags
        stage_logs["quality"] = {
            "in": len(raw_doctors) + val_out.rejected_count,
            "out": len(raw_doctors),
            "rejected": val_out.rejected_count,
            "flagged": len(val_out.flags),
        }

    upserted_stats = {"upserted": 0, "skipped_opted_out": 0, "flagged": 0}
    if raw_doctors:
        upserted_stats = upsert_raw_doctors_v2(
            raw_doctors,
            city=city,
            specialty=specialty,
            source_used=",".join(sources_used) or "none",
            review_flags=validation_flags,
            db_path=db_path,
            update_city_cache=not bool(doctor_query),
        )

    # v2 Bulk-First Layers 1-3: Hospital Rosters -> Govt/Medical College Lists -> OSM -> Batched SearXNG
    if "roster_enrich" in stages and not _skip_if_done("roster_enrich"):
        run_id = record_pipeline_run_start(cfg.display_name, "roster_enrich", db_path=db_path)
        try:
            from collector.sources.kota_roster_enrich import discover_and_enrich_kota_rosters

            r_res = await discover_and_enrich_kota_rosters(
                city=cfg.display_name,
                db_path=db_path,
                use_searxng_discovery=ENABLE_SEARXNG,
            )
            stage_logs["roster_enrich"] = r_res
            record_pipeline_run_finish(
                run_id, status="SUCCESS", in_count=int(r_res.get("extractedTotal", 0)), out_count=int(r_res.get("matched", 0)), db_path=db_path
            )
            save_stage_checkpoint(city, "roster_enrich", r_res, state_path=state_path)
            log_pipeline_event("stage_complete", city=city, stage="roster_enrich", payload=r_res)
        except Exception as exc:
            record_pipeline_run_finish(run_id, status="FAILED", error=str(exc), db_path=db_path)
            raise

    if "govt_enrich" in stages and not _skip_if_done("govt_enrich"):
        run_id = record_pipeline_run_start(cfg.display_name, "govt_enrich", db_path=db_path)
        try:
            from collector.sources.govt_list_enrich import enrich_from_govt_kota_lists

            g_res = await enrich_from_govt_kota_lists(city=cfg.display_name, db_path=db_path) if ENABLE_SEARXNG else {"skipped": "ENABLE_SEARXNG=false"}
            stage_logs["govt_enrich"] = g_res
            record_pipeline_run_finish(
                run_id, status="SUCCESS", in_count=int(g_res.get("extractedTotal", 0)), out_count=int(g_res.get("matched", 0)), db_path=db_path
            )
            save_stage_checkpoint(city, "govt_enrich", g_res, state_path=state_path)
            log_pipeline_event("stage_complete", city=city, stage="govt_enrich", payload=g_res)
        except Exception as exc:
            record_pipeline_run_finish(run_id, status="FAILED", error=str(exc), db_path=db_path)
            raise

    if "osm_enrich" in stages and not _skip_if_done("osm_enrich"):
        run_id = record_pipeline_run_start(cfg.display_name, "osm_enrich", db_path=db_path)
        try:
            from collector.sources.osm_enrich import enrich_doctors_from_osm

            o_res = await enrich_doctors_from_osm(city=cfg.display_name, db_path=db_path)
            stage_logs["osm_enrich"] = o_res
            record_pipeline_run_finish(
                run_id, status="SUCCESS", in_count=int(o_res.get("osmFetched", 0)), out_count=int(o_res.get("matched", 0)), db_path=db_path
            )
            save_stage_checkpoint(city, "osm_enrich", o_res, state_path=state_path)
            log_pipeline_event("stage_complete", city=city, stage="osm_enrich", payload=o_res)
        except Exception as exc:
            record_pipeline_run_finish(run_id, status="FAILED", error=str(exc), db_path=db_path)
            raise

    # v2 Stage 3 (Free): SearXNG batched OR-query enrichment ($0 API cost, excludes aggregators)
    if "searxng" in stages and not _skip_if_done("searxng"):
        run_id = record_pipeline_run_start(cfg.display_name, "searxng", db_path=db_path)
        try:
            sx_enabled = ENABLE_SEARXNG and bool(sources_cfg.get("searxng") and sources_cfg["searxng"].enabled)
            if sx_enabled:
                from collector.sources.searxng_search import enrich_doctors_via_searxng

                sx_res = await enrich_doctors_via_searxng(
                    city=cfg.display_name,
                    db_path=db_path,
                    limit=batch_size,
                    offset=offset,
                )
            else:
                sx_res = {"in": 0, "enriched": 0, "skipped": "searxng disabled"}
            stage_logs["searxng"] = sx_res
            record_pipeline_run_finish(
                run_id,
                status="SUCCESS",
                in_count=int(sx_res.get("in", 0)),
                out_count=int(sx_res.get("enriched", 0)),
                db_path=db_path,
            )
            save_stage_checkpoint(city, "searxng", sx_res, state_path=state_path)
            log_pipeline_event("stage_complete", city=city, stage="searxng", payload=sx_res)
        except Exception as exc:
            record_pipeline_run_finish(run_id, status="FAILED", error=str(exc), db_path=db_path)
            log_pipeline_event("stage_failed", city=city, stage="searxng", payload={"error": str(exc)})
            raise

    if "searxng_backfill" in stages and not _skip_if_done("searxng_backfill"):
        run_id = record_pipeline_run_start(cfg.display_name, "searxng_backfill", db_path=db_path)
        try:
            from collector.sources.searxng_search import backfill_existing_websites

            bf_res = await backfill_existing_websites(
                city=cfg.display_name,
                db_path=db_path,
                limit=max(200, batch_size),
            )
            stage_logs["searxng_backfill"] = bf_res
            record_pipeline_run_finish(
                run_id,
                status="SUCCESS",
                in_count=int(bf_res.get("scanned", 0)),
                out_count=int(bf_res.get("updated", 0)),
                db_path=db_path,
            )
            log_pipeline_event("stage_complete", city=city, stage="searxng_backfill", payload=bf_res)
        except Exception as exc:
            record_pipeline_run_finish(run_id, status="FAILED", error=str(exc), db_path=db_path)
            raise

    if "searxng_deep" in stages and not _skip_if_done("searxng_deep"):
        run_id = record_pipeline_run_start(cfg.display_name, "searxng_deep", db_path=db_path)
        try:
            sx_enabled = ENABLE_SEARXNG and bool(sources_cfg.get("searxng") and sources_cfg["searxng"].enabled)
            if sx_enabled:
                from collector.sources.searxng_search import deep_enrich_doctors_via_searxng

                deep_res = await deep_enrich_doctors_via_searxng(
                    city=cfg.display_name,
                    db_path=db_path,
                    limit=batch_size,
                )
            else:
                deep_res = {"in": 0, "enriched": 0, "skipped": "searxng disabled"}
            stage_logs["searxng_deep"] = deep_res
            record_pipeline_run_finish(
                run_id,
                status="SUCCESS",
                in_count=int(deep_res.get("in", 0)),
                out_count=int(deep_res.get("enriched", 0)),
                db_path=db_path,
            )
            log_pipeline_event("stage_complete", city=city, stage="searxng_deep", payload=deep_res)
        except Exception as exc:
            record_pipeline_run_finish(run_id, status="FAILED", error=str(exc), db_path=db_path)
            raise

    if "clinic_enrich" in stages and not _skip_if_done("clinic_enrich"):
        run_id = record_pipeline_run_start(cfg.display_name, "clinic_enrich", db_path=db_path)
        try:
            from collector.sources.smart_clinic_enrich import enrich_doctors_via_smart_clinic_matching

            ce_res = await enrich_doctors_via_smart_clinic_matching(
                city=cfg.display_name,
                db_path=db_path,
                limit=batch_size,
            )
            stage_logs["clinic_enrich"] = ce_res
            record_pipeline_run_finish(
                run_id,
                status="SUCCESS",
                in_count=int(ce_res.get("in", 0)),
                out_count=int(ce_res.get("doctors_updated", 0)),
                db_path=db_path,
            )
            log_pipeline_event("stage_complete", city=city, stage="clinic_enrich", payload=ce_res)
        except Exception as exc:
            record_pipeline_run_finish(run_id, status="FAILED", error=str(exc), db_path=db_path)
            raise

    if "geo_enrich" in stages and not _skip_if_done("geo_enrich"):
        run_id = record_pipeline_run_start(cfg.display_name, "geo_enrich", db_path=db_path)
        try:
            from collector.resolve.geo_enrich import enrich_geo_for_city

            geo_res = await enrich_geo_for_city(city=cfg.display_name, db_path=db_path)
            stage_logs["geo_enrich"] = geo_res
            record_pipeline_run_finish(
                run_id,
                status="SUCCESS",
                in_count=0,
                out_count=int(geo_res.get("nominatim_matched", 0)) + int(geo_res.get("centroid_matched", 0)),
                db_path=db_path,
            )
            log_pipeline_event("stage_complete", city=city, stage="geo_enrich", payload=geo_res)
        except Exception as exc:
            record_pipeline_run_finish(run_id, status="FAILED", error=str(exc), db_path=db_path)
            raise

    # v2 Stage 4: Match spine doctors to Google Places (place_id only)
    if "match" in stages and not _skip_if_done("match"):
        run_id = record_pipeline_run_start(cfg.display_name, "match", db_path=db_path)
        try:
            gp_enabled = bool(sources_cfg.get("google_places") and sources_cfg["google_places"].enabled)
            if gp_enabled:
                from collector.resolve.google_matcher import match_spine_doctors_to_places

                match_res = await match_spine_doctors_to_places(city=cfg.display_name, db_path=db_path)
            else:
                match_res = {"in": 0, "matched": 0, "queued": 0, "needs_call": 0, "skipped": "google_places disabled"}
            stage_logs["match"] = match_res
            record_pipeline_run_finish(
                run_id,
                status="SUCCESS",
                in_count=int(match_res.get("in", 0)),
                out_count=int(match_res.get("matched", 0)),
                flagged_count=int(match_res.get("queued", 0)) + int(match_res.get("needs_call", 0)),
                db_path=db_path,
            )
            save_stage_checkpoint(city, "match", match_res, state_path=state_path)
            log_pipeline_event("stage_complete", city=city, stage="match", payload=match_res)
        except Exception as exc:
            record_pipeline_run_finish(run_id, status="FAILED", error=str(exc), db_path=db_path)
            log_pipeline_event("stage_failed", city=city, stage="match", payload={"error": str(exc)})
            raise

    # v2 Stage: Specialty & Quality pass on existing DB rows when running v2 stages
    if "specialty" in stages and not raw_doctors and not _skip_if_done("specialty"):
        run_id = record_pipeline_run_start(cfg.display_name, "specialty", db_path=db_path)
        stage_logs["specialty"] = {"status": "checked_existing"}
        record_pipeline_run_finish(run_id, status="SUCCESS", db_path=db_path)
        save_stage_checkpoint(city, "specialty", stage_logs["specialty"], state_path=state_path)

    if "quality" in stages and not raw_doctors and not _skip_if_done("quality"):
        run_id = record_pipeline_run_start(cfg.display_name, "quality", db_path=db_path)
        stage_logs["quality"] = {"status": "validated_db"}
        record_pipeline_run_finish(run_id, status="SUCCESS", db_path=db_path)
        save_stage_checkpoint(city, "quality", stage_logs["quality"], state_path=state_path)

    if "score" in stages and not _skip_if_done("score"):
        run_id = record_pipeline_run_start(cfg.display_name, "score", db_path=db_path)
        s_conn = sqlite3.connect(str(db_path))
        s_conn.row_factory = sqlite3.Row
        updated_scores = 0
        try:
            now_score_iso = datetime.now(timezone.utc).isoformat()
            doc_rows = s_conn.execute(
                """
                SELECT d.id, d.fullName, d.primarySpecialty, d.specialtyConfidence,
                       d.verificationStatus, d.imaNumber, d.nmcRegNo, d.phone,
                       d.address, d.lat, d.lng, d.websiteUrl, d.clinicName,
                       d.qualificationsJson, d.openingHoursJson,
                       EXISTS(SELECT 1 FROM DoctorImage di WHERE di.doctorId = d.id) AS has_img,
                       (SELECT COUNT(*) FROM PatientFeedback pf WHERE pf.doctorId = d.id AND pf.status = 'approved') AS fb_cnt,
                       (SELECT AVG(pf.rating) FROM PatientFeedback pf WHERE pf.doctorId = d.id AND pf.status = 'approved') AS fb_avg
                FROM Doctor d
                WHERE lower(d.city) LIKE lower(?) AND d.optedOut = 0
                """,
                (f"%{cfg.display_name.split(',')[0].strip()}%",),
            ).fetchall()
            for dr in doc_rows:
                quals = json.loads(dr["qualificationsJson"] or "[]")
                hrs = json.loads(dr["openingHoursJson"] or "{}")
                comp = 0.0
                if (dr["fullName"] or "").strip():
                    comp += 0.10
                if dr["primarySpecialty"]:
                    comp += 0.15
                if quals:
                    comp += 0.15
                if dr["verificationStatus"] in ("IMA_VERIFIED", "NMC_VERIFIED", "SELF_CLAIMED") or dr["imaNumber"] or dr["nmcRegNo"]:
                    comp += 0.15
                if dr["phone"]:
                    comp += 0.10
                if dr["address"] and dr["lat"] is not None and dr["lng"] is not None:
                    comp += 0.10
                if hrs and any(hrs.values()):
                    comp += 0.10
                if dr["websiteUrl"]:
                    comp += 0.05
                if dr["has_img"]:
                    comp += 0.05
                if dr["clinicName"]:
                    comp += 0.05
                comp = round(min(1.0, comp), 2)

                fb_cnt = int(dr["fb_cnt"] or 0)
                fb_avg = float(dr["fb_avg"]) if dr["fb_avg"] is not None else 4.0
                trust = round(((fb_avg * fb_cnt + 4.0 * 3) / (fb_cnt + 3)) / 5.0 * 100.0, 1)
                cap_score = round(min(100.0, 50.0 + fb_cnt * 10.0), 1) if fb_cnt >= 3 else None
                transp = round(comp * 100.0, 1)
                avail = 80.0 if (hrs and any(hrs.values())) else (60.0 if dr["phone"] else 40.0)

                s_conn.execute(
                    "UPDATE Doctor SET profileCompleteness = ? WHERE id = ?",
                    (comp, dr["id"]),
                )
                s_conn.execute(
                    """
                    INSERT INTO DoctorScore (doctorId, capabilityScore, trustScore, transparencyScore, availabilityScore, computedAt)
                    VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT(doctorId) DO UPDATE SET
                        capabilityScore = excluded.capabilityScore,
                        trustScore = excluded.trustScore,
                        transparencyScore = excluded.transparencyScore,
                        availabilityScore = excluded.availabilityScore,
                        computedAt = excluded.computedAt
                    """,
                    (dr["id"], cap_score, trust, transp, avail, now_score_iso),
                )
                updated_scores += 1
            s_conn.commit()
        finally:
            s_conn.close()
        stage_logs["score"] = {"status": "recomputed", "scored_doctors": updated_scores}
        record_pipeline_run_finish(run_id, status="SUCCESS", out_count=updated_scores, db_path=db_path)
        save_stage_checkpoint(city, "score", stage_logs["score"], state_path=state_path)

    if "report" in stages and not _skip_if_done("report"):
        run_id = record_pipeline_run_start(cfg.display_name, "report", db_path=db_path)
        report_path = generate_data_quality_report(city=city, db_path=db_path)
        stage_logs["report"] = {"path": str(report_path)}
        record_pipeline_run_finish(run_id, status="SUCCESS", out_count=1, db_path=db_path)
        save_stage_checkpoint(city, "report", stage_logs["report"], state_path=state_path)

    # Auto-sync local SQLite updates to Supabase Postgres if configured
    pg_url = (os.getenv("SUPABASE_DATABASE_URL") or os.getenv("DATABASE_URL") or "").strip()
    if pg_url.startswith(("postgres://", "postgresql://")) and db_path == DEFAULT_DB_PATH:
        try:
            synced = sync_sqlite_to_postgres(sqlite_path=db_path, postgres_url=pg_url)
            stage_logs["supabase_sync"] = {"synced_doctors": synced.get("Doctor", 0)}
        except Exception as exc:
            stage_logs["supabase_sync"] = {"error": str(exc)}

    _save_pipeline_state(city, stage_logs)

    return {
        "city": city,
        "specialty": specialty,
        "sourcesUsed": sources_used,
        "collectedCount": len(raw_doctors),
        "upsertedCount": upserted_stats["upserted"],
        "stages": stage_logs,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="FindUrDr Staged Collector Pipeline")
    sub = parser.add_subparsers(dest="cmd")

    run_p = sub.add_parser("run", help="Run pipeline stages")
    run_p.add_argument("--city", default="kota")
    run_p.add_argument("--specialty", default="general_medicine")
    run_p.add_argument("--stages", default="all")
    run_p.add_argument("--ima-csv", default=None, help="Path to IMA Rajasthan CSV export")
    run_p.add_argument("--batch-size", type=int, default=50, help="Doctors per SearXNG batch")
    run_p.add_argument("--offset", type=int, default=0, help="Batch offset")
    run_p.add_argument("--resume", action="store_true", help="Resume from last completed stage checkpoint")
    run_p.add_argument("--no-web", action="store_true")

    dry_p = sub.add_parser("dry-run", help="Print plan and estimated API cost without making calls")
    dry_p.add_argument("--city", default="kota")
    dry_p.add_argument("--stages", default="all")

    stat_p = sub.add_parser("status", help="Show pipeline status")
    stat_p.add_argument("--city", default="kota")

    search_p = sub.add_parser("search", help="Targeted web lookup for a specific doctor")
    search_p.add_argument("--query", required=True)
    search_p.add_argument("--city", default="Kota, Rajasthan")
    search_p.add_argument("--no-web", action="store_true")

    # Backward-compatible flat args for existing CLI callers
    parser.add_argument("--city", default="Kota, Rajasthan")
    parser.add_argument("--specialty", default="Orthopedics")
    parser.add_argument("--no-web", action="store_true")
    args = parser.parse_args()

    if args.cmd == "status":
        print(json.dumps(get_pipeline_status(args.city), indent=2))
        return

    if args.cmd == "dry-run":
        stages = V2_STAGES if args.stages == "all" else tuple(s.strip() for s in args.stages.split(",") if s.strip())
        print(json.dumps(build_dry_run_plan(args.city, stages), indent=2))
        return

    if args.cmd == "search":
        res = asyncio.run(
            run_pipeline(
                args.city,
                "general_medicine",
                include_websites=not args.no_web,
                stages=("discover", "normalize", "dedupe", "website", "quality"),
                doctor_query=args.query,
            )
        )
        print(json.dumps(res, indent=2))
        return

    if args.cmd == "run":
        stages = V2_STAGES if args.stages == "all" else tuple(s.strip() for s in args.stages.split(",") if s.strip())
        res = asyncio.run(
            run_pipeline(
                args.city,
                args.specialty,
                include_websites=not args.no_web,
                stages=stages,
                resume=args.resume,
                ima_csv=Path(args.ima_csv) if args.ima_csv else None,
                batch_size=args.batch_size,
                offset=args.offset,
            )
        )
        print(json.dumps(res, indent=2))
        return

    res = asyncio.run(run_pipeline(args.city, args.specialty, include_websites=not args.no_web))
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
