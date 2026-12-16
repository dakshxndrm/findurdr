"""IMA Rajasthan CSV Importer & Shared Persistence — Identity Spine (v2 Section 6.1 & 6.4)."""

from __future__ import annotations

import argparse
import csv
import json
import re
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path

from collector.config import DEFAULT_DB_PATH
from collector.models import RawDoctor
from collector.quality.review_queue import push_review_queue_item
from collector.resolve.normalize import is_business_only_name, normalize_name, normalize_phone_e164
from collector.sources.manual_import import hash_identifier


def make_ima_unique_key(raw_ima_number: str | None, member_id: str | int | None = None) -> str | None:
    """Avoid UNIQUE collisions when public IMA numbers are partially masked (e.g. 'xxx')."""
    cleaned = (raw_ima_number or "").strip()
    if cleaned and "x" not in cleaned.lower():
        return cleaned
    if member_id is not None and str(member_id).strip():
        return f"IMA-MEMBER-{str(member_id).strip()}"
    return cleaned or None


def load_ima_csv(csv_path: Path, city: str = "Kota") -> tuple[list[tuple[RawDoctor, str | None]], int]:
    """
    Parse IMA Rajasthan CSV with columns: name, branch, mobile, ima_number.
    Returns ([(RawDoctor, personal_mobile)], skipped_clinics).
    """
    if not csv_path.exists():
        raise FileNotFoundError(f"IMA CSV not found: {csv_path}")

    city_clean = city.split(",")[0].strip()
    items: list[tuple[RawDoctor, str | None]] = []
    skipped_clinics = 0

    with csv_path.open("r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            raw_name = (row.get("name") or row.get("full_name") or "").strip()
            if not raw_name:
                continue
            if is_business_only_name(raw_name):
                skipped_clinics += 1
                continue

            branch = (row.get("branch") or city_clean).strip()
            ima_number = make_ima_unique_key(row.get("ima_number") or row.get("ima_no"))
            personal_mobile = normalize_phone_e164(row.get("mobile") or row.get("phone"))

            doc = RawDoctor(
                full_name=raw_name if raw_name.lower().startswith("dr") else f"Dr. {raw_name}",
                normalized_name=normalize_name(raw_name),
                city=city_clean,
                ima_number=ima_number,
                ima_branch=branch,
                verification_status="IMA_VERIFIED",
                primary_specialty=None,
                specialty_confidence=0.0,
                source="ima_rajasthan",
                confidence=0.9,
            )
            items.append((doc, personal_mobile))

    return items, skipped_clinics


def upsert_ima_doctors_to_sqlite(
    items: list[tuple[RawDoctor, str | None]],
    *,
    skipped_clinics: int = 0,
    source_url: str | None = None,
    db_path: Path = DEFAULT_DB_PATH,
) -> dict[str, int]:
    """
    Persist IMA Rajasthan doctors into SQLite:
    - Rejects clinics/hospitals
    - Respects OptOutRegistry hashes
    - Stores personal mobile ONLY in DoctorPrivateContact (never in Doctor.phone)
    - Records FieldEvidence (source='ima_rajasthan')
    - Queues doctors missing specialty or clinic info as `needs_call`
    """
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    now_iso = datetime.now(timezone.utc).isoformat()
    stats = {
        "total": len(items) + skipped_clinics,
        "imported": 0,
        "updated": 0,
        "skipped_clinics": skipped_clinics,
        "skipped_opted_out": 0,
        "private_contacts_saved": 0,
        "needs_call_queued": 0,
    }
    needs_call_ids: list[tuple[str, str]] = []

    try:
        cur = conn.cursor()
        for doc, personal_mobile in items:
            if is_business_only_name(doc.full_name):
                stats["skipped_clinics"] += 1
                continue

            opted = False
            if doc.ima_number and cur.execute(
                "SELECT 1 FROM OptOutRegistry WHERE nmcRegHash = ?",
                (hash_identifier(doc.ima_number),),
            ).fetchone():
                opted = True
            if not opted and personal_mobile and cur.execute(
                "SELECT 1 FROM OptOutRegistry WHERE phoneHash = ?",
                (hash_identifier(personal_mobile),),
            ).fetchone():
                opted = True
            if opted:
                stats["skipped_opted_out"] += 1
                continue

            existing = None
            if doc.ima_number:
                existing = cur.execute(
                    "SELECT id, optedOut, dataSourcesJson, primarySpecialty, googlePlaceId, phone FROM Doctor WHERE imaNumber = ?",
                    (doc.ima_number,),
                ).fetchone()
            if not existing:
                existing = cur.execute(
                    "SELECT id, optedOut, dataSourcesJson, primarySpecialty, googlePlaceId, phone FROM Doctor WHERE normalizedName = ? AND lower(city) = lower(?)",
                    (doc.normalized_name, doc.city),
                ).fetchone()

            if existing and existing["optedOut"]:
                stats["skipped_opted_out"] += 1
                continue

            if existing:
                doc_id = str(existing["id"])
                sources = json.loads(existing["dataSourcesJson"] or "[]")
                if not any(s.get("source") == "ima_rajasthan" for s in sources):
                    sources.append({"source": "ima_rajasthan", "label": "IMA Rajasthan", "url": source_url})
                cur.execute(
                    """
                    UPDATE Doctor SET
                        imaNumber = COALESCE(?, imaNumber),
                        imaBranch = COALESCE(?, imaBranch),
                        verificationStatus = CASE
                            WHEN verificationStatus = 'SELF_CLAIMED' THEN 'SELF_CLAIMED'
                            ELSE 'IMA_VERIFIED'
                        END,
                        verifiedAt = COALESCE(verifiedAt, ?),
                        dataSourcesJson = ?,
                        isSampleData = 0,
                        lastVerifiedAt = ?,
                        updatedAt = ?
                    WHERE id = ?
                    """,
                    (
                        doc.ima_number,
                        doc.ima_branch,
                        now_iso,
                        json.dumps(sources),
                        now_iso,
                        now_iso,
                        doc_id,
                    ),
                )
                has_clinic_or_spec = bool(existing["primarySpecialty"]) and bool(
                    existing["googlePlaceId"] or existing["phone"]
                )
                stats["updated"] += 1
            else:
                doc_id = f"doc_{uuid.uuid4().hex[:12]}"
                slug_base = re.sub(r"[^a-z0-9]+", "-", f"{doc.full_name}-{doc.city}".lower()).strip("-")
                slug = f"{slug_base}-{uuid.uuid4().hex[:4]}"
                cur.execute(
                    """
                    INSERT INTO Doctor (
                        id, slug, fullName, normalizedName, city,
                        imaNumber, imaBranch, verificationStatus, verifiedAt,
                        primarySpecialty, specialtyConfidence, dataSourcesJson,
                        isSampleData, lastVerifiedAt, createdAt, updatedAt
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'IMA_VERIFIED', ?, 'general_medicine', 0.2, ?, 0, ?, ?, ?)
                    """,
                    (
                        doc_id,
                        slug,
                        doc.full_name,
                        doc.normalized_name,
                        doc.city,
                        doc.ima_number,
                        doc.ima_branch,
                        now_iso,
                        json.dumps([{"source": "ima_rajasthan", "label": "IMA Rajasthan", "url": source_url}]),
                        now_iso,
                        now_iso,
                        now_iso,
                    ),
                )
                has_clinic_or_spec = False
                stats["imported"] += 1

            for fld, val in (("imaNumber", doc.ima_number or ""), ("imaBranch", doc.ima_branch or "")):
                if val:
                    cur.execute(
                        "INSERT INTO FieldEvidence (id, doctorId, field, value, source, sourceUrl, confidence, capturedAt) "
                        "VALUES (?, ?, ?, ?, 'ima_rajasthan', ?, 0.9, ?)",
                        (f"ev_{uuid.uuid4().hex[:12]}", doc_id, fld, val, source_url, now_iso),
                    )
            for ev in doc.evidence:
                cur.execute(
                    "INSERT INTO FieldEvidence (id, doctorId, field, value, source, sourceUrl, confidence, capturedAt) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (f"ev_{uuid.uuid4().hex[:12]}", doc_id, ev.field, ev.value, ev.source, ev.source_url or source_url, ev.confidence, ev.captured_at),
                )

            if personal_mobile:
                cur.execute(
                    """
                    INSERT INTO DoctorPrivateContact (doctorId, personalMobile, source, createdAt, updatedAt)
                    VALUES (?, ?, 'ima_rajasthan', ?, ?)
                    ON CONFLICT(doctorId) DO UPDATE SET
                        personalMobile = excluded.personalMobile,
                        updatedAt = excluded.updatedAt
                    """,
                    (doc_id, personal_mobile, now_iso, now_iso),
                )
                stats["private_contacts_saved"] += 1

            if not has_clinic_or_spec:
                needs_call_ids.append(
                    (doc_id, f"IMA member ({doc.ima_number or 'no IMA#'}) needs clinic phone & specialty verification.")
                )

        conn.commit()
    finally:
        conn.close()

    for doc_id, note in needs_call_ids:
        push_review_queue_item(doc_id, "needs_call", note, db_path=db_path)
        stats["needs_call_queued"] += 1

    return stats


def import_ima_csv_to_sqlite(
    csv_path: Path,
    city: str = "Kota",
    db_path: Path = DEFAULT_DB_PATH,
) -> dict[str, int]:
    """Import IMA Rajasthan CSV export into SQLite."""
    items, skipped_clinics = load_ima_csv(csv_path, city=city)
    return upsert_ima_doctors_to_sqlite(items, skipped_clinics=skipped_clinics, db_path=db_path)


def main() -> None:
    parser = argparse.ArgumentParser(description="Import IMA Rajasthan CSV export into FindUrDr")
    parser.add_argument("--csv", required=True, help="Path to IMA CSV (name, branch, mobile, ima_number)")
    parser.add_argument("--city", default="Kota", help="Target city name")
    args = parser.parse_args()
    print(json.dumps(import_ima_csv_to_sqlite(Path(args.csv), city=args.city), indent=2))


if __name__ == "__main__":
    main()
