"""Team-verified Gold Set CSV importer (priority 5, confidence 0.95)."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import phonenumbers

from collector.config import DEFAULT_DB_PATH, load_taxonomy
from collector.models import FieldEvidenceItem, OpdTiming, RawDoctor, VerificationStatusType


DAY_MAP = {
    "sun": 0,
    "mon": 1,
    "tue": 2,
    "wed": 3,
    "thu": 4,
    "fri": 5,
    "sat": 6,
}


def normalize_name(name: str) -> str:
    s = name.lower()
    s = re.sub(r"\b(dr|prof|mr|mrs|ms)\b\.?", " ", s)
    s = re.sub(r"\b(mbbs|md|ms|dm|mch|dnb|bds|mds|bams|bhms)\b", " ", s)
    s = re.sub(r"[^a-z0-9\s]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def normalize_phone_e164(phone: str | None, region: str = "IN") -> str | None:
    if not phone or not phone.strip():
        return None
    try:
        parsed = phonenumbers.parse(phone.strip(), region)
        if phonenumbers.is_possible_number(parsed):
            return phonenumbers.format_number(parsed, phonenumbers.PhoneNumberFormat.E164)
    except Exception:
        pass
    digits = re.sub(r"\D", "", phone)
    if len(digits) == 10:
        return f"+91{digits}"
    if len(digits) >= 11 and digits.startswith("91"):
        return f"+{digits}"
    return None


def hash_identifier(val: str) -> str:
    return hashlib.sha256(val.strip().lower().encode("utf-8")).hexdigest()


def _to_24h_time(h: int, m: int, mer: str | None) -> str:
    if mer:
        low = mer.lower()
        if low == "pm" and h < 12:
            h += 12
        elif low == "am" and h == 12:
            h = 0
    return f"{h:02d}:{m:02d}"


def parse_opd_timings(raw: str | None, source: str = "manual") -> list[OpdTiming]:
    if not raw or not raw.strip():
        return []
    normalized = raw.replace("–", "-").replace("—", "-")
    normalized = re.sub(r"\bOPD\s*(?:Timings?|Hours?)?\s*[:\-]?\s*", "", normalized, flags=re.IGNORECASE)
    for full, short in (
        ("sunday", "Sun"),
        ("monday", "Mon"),
        ("tuesday", "Tue"),
        ("wednesday", "Wed"),
        ("thursday", "Thu"),
        ("friday", "Fri"),
        ("saturday", "Sat"),
    ):
        normalized = re.sub(rf"\b{full}\b", short, normalized, flags=re.IGNORECASE)
    normalized = re.sub(r"\bOpen\s+24\s+hours\b", "00:00-23:59", normalized, flags=re.IGNORECASE)
    normalized = re.sub(r"\bto\b", "-", normalized, flags=re.IGNORECASE)
    normalized = re.sub(r"\bDaily\b", "Sun-Sat", normalized, flags=re.IGNORECASE)
    normalized = re.sub(
        r"(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\s*-\s*(\d{1,2})(?::(\d{2}))?\s*(AM|PM)",
        lambda m: f"{_to_24h_time(int(m.group(1)), int(m.group(2) or 0), m.group(3))}-{_to_24h_time(int(m.group(4)), int(m.group(5) or 0), m.group(6))}",
        normalized,
        flags=re.IGNORECASE,
    )
    slots: list[OpdTiming] = []
    # Split clauses by ';'
    for clause in normalized.split(";"):
        clause = clause.strip()
        if not clause:
            continue
        # Detect day range e.g. Mon-Sat or single day e.g. Sun
        day_match = re.match(r"^(sun|mon|tue|wed|thu|fri|sat)(?:\s*-\s*(sun|mon|tue|wed|thu|fri|sat))?[:\s]+(.+)$", clause, re.IGNORECASE)
        if day_match:
            d1 = DAY_MAP[day_match.group(1).lower()]
            d2 = DAY_MAP[day_match.group(2).lower()] if day_match.group(2) else d1
            if d1 <= d2:
                days = list(range(d1, d2 + 1))
            else:
                days = list(range(d1, 7)) + list(range(0, d2 + 1))
            times_part = day_match.group(3)
        else:
            days = [1, 2, 3, 4, 5, 6]
            times_part = clause

        for tm in re.finditer(r"(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})", times_part):
            start_min = int(tm.group(1)) * 60 + int(tm.group(2))
            end_min = int(tm.group(3)) * 60 + int(tm.group(4))
            if end_min > start_min:
                for d in days:
                    slots.append(OpdTiming(day_of_week=d, start_min=start_min, end_min=end_min, source=source))
    return slots


def _resolve_taxonomy_specialty(raw: str | None) -> str | None:
    if not raw or not raw.strip():
        return None
    tax = load_taxonomy()["specialties"]
    low = raw.strip().lower()
    if low in tax:
        return low
    for key, spec in tax.items():
        if spec["label"].lower() == low or any(a.lower() in low for a in spec.get("aliases_en", [])):
            return key
    return None


def load_gold_set_csv(csv_path: Path, city: str = "Kota") -> list[RawDoctor]:
    if not csv_path.exists():
        raise FileNotFoundError(f"CSV not found: {csv_path}")

    doctors: list[RawDoctor] = []
    with csv_path.open("r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            full_name = (row.get("full_name") or "").strip()
            if not full_name:
                continue

            nmc_reg = (row.get("nmc_reg_no") or "").strip() or None
            ima_no = (row.get("ima_no") or row.get("ima_number") or "").strip() or None
            hospital_name = (row.get("hospital") or "").strip() or None
            clinic_name = (row.get("clinic_name") or "").strip() or None
            quals_raw = (row.get("qualifications") or "").strip()
            quals = [q.strip() for q in quals_raw.split(",") if q.strip()] if quals_raw else []
            spec_key = _resolve_taxonomy_specialty(row.get("specialty"))
            phone = normalize_phone_e164(row.get("clinic_phone") or row.get("phone"))
            address = (row.get("address") or "").strip() or None
            locality = (row.get("locality") or "").strip() or None
            website = (row.get("website") or "").strip() or None
            verified_by = (row.get("verified_by") or "Team QA").strip()
            verified_on = (row.get("verified_on") or datetime.now(timezone.utc).date().isoformat()).strip()
            opd_raw = (row.get("opd_timings") or "").strip()

            ver_status: VerificationStatusType = "UNVERIFIED"
            if nmc_reg:
                ver_status = "NMC_VERIFIED"
            elif hospital_name:
                ver_status = "HOSPITAL_LISTED"

            evidence: list[FieldEvidenceItem] = []
            for fld, val in (
                ("fullName", full_name),
                ("primarySpecialty", spec_key or ""),
                ("qualifications", json.dumps(quals) if quals else ""),
                ("nmcRegNo", nmc_reg or ""),
                ("phone", phone or ""),
                ("address", address or ""),
                ("opdTimings", opd_raw),
            ):
                if val:
                    evidence.append(
                        FieldEvidenceItem(
                            field=fld,
                            value=val,
                            source="manual",
                            source_url=website,
                            confidence=0.95,
                            captured_at=f"{verified_on}T00:00:00+00:00",
                        )
                    )

            doctors.append(
                RawDoctor(
                    full_name=full_name,
                    normalized_name=normalize_name(full_name),
                    city=city.split(",")[0].strip(),
                    locality=locality,
                    address=address,
                    phone=phone,
                    website_url=website,
                    ima_number=ima_no,
                    nmc_reg_no=nmc_reg,
                    council_name="Rajasthan Medical Council" if nmc_reg and nmc_reg.upper().startswith("RMC") else None,
                    verification_status=ver_status,
                    primary_specialty=spec_key,
                    specialty_confidence=0.95 if spec_key else 0.0,
                    qualifications=quals,
                    practice_type="both" if (hospital_name and clinic_name) else ("hospital" if hospital_name else "clinic"),
                    opening_hours={"weekdayText": [opd_raw]} if opd_raw else {},
                    hospital_name=hospital_name or clinic_name,
                    hospital_type="HOSPITAL" if hospital_name else "CLINIC",
                    opd_slots=parse_opd_timings(opd_raw, source="manual"),
                    evidence=evidence,
                    source="manual",
                    source_url=website,
                    confidence=0.95,
                    bio=(row.get("notes") or "").strip() or f"Verified by {verified_by} on {verified_on}.",
                )
            )
    return doctors


def import_gold_set_to_sqlite(
    csv_path: Path,
    city: str = "Kota",
    db_path: Path = DEFAULT_DB_PATH,
) -> dict[str, int]:
    """Import Gold Set CSV rows into SQLite, overriding lower-priority fields with confidence 0.95."""
    docs = load_gold_set_csv(csv_path, city=city)
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    now_iso = datetime.now(timezone.utc).isoformat()
    stats = {"imported": 0, "updated": 0, "skipped_opted_out": 0}

    try:
        cur = conn.cursor()
        for doc in docs:
            # Respect OptOutRegistry
            opted = False
            if doc.nmc_reg_no:
                if cur.execute("SELECT 1 FROM OptOutRegistry WHERE nmcRegHash = ?", (hash_identifier(doc.nmc_reg_no),)).fetchone():
                    opted = True
            if not opted and doc.phone:
                if cur.execute("SELECT 1 FROM OptOutRegistry WHERE phoneHash = ?", (hash_identifier(doc.phone),)).fetchone():
                    opted = True
            if opted:
                stats["skipped_opted_out"] += 1
                continue

            # Match existing doctor by nmcRegNo, normalizedName + city, or phone
            existing = None
            if doc.nmc_reg_no:
                existing = cur.execute("SELECT * FROM Doctor WHERE nmcRegNo = ?", (doc.nmc_reg_no,)).fetchone()
            if not existing:
                existing = cur.execute(
                    "SELECT * FROM Doctor WHERE normalizedName = ? AND lower(city) = lower(?)",
                    (doc.normalized_name, doc.city),
                ).fetchone()
            if not existing and doc.phone:
                existing = cur.execute("SELECT * FROM Doctor WHERE phone = ?", (doc.phone,)).fetchone()

            if existing:
                doc_id = existing["id"]
                # Preserve existing dataSources and append manual verification
                existing_sources = json.loads(existing["dataSourcesJson"] or "[]")
                if not any(s.get("source") == "manual" for s in existing_sources):
                    existing_sources.append({"source": "manual", "label": "Team Verified Gold Set"})

                cur.execute(
                    """
                    UPDATE Doctor SET
                        fullName = ?,
                        normalizedName = ?,
                        locality = COALESCE(?, locality),
                        address = COALESCE(?, address),
                        phone = COALESCE(?, phone),
                        websiteUrl = COALESCE(?, websiteUrl),
                        nmcRegNo = COALESCE(?, nmcRegNo),
                        councilName = COALESCE(?, councilName),
                        clinicName = COALESCE(?, clinicName),
                        verificationStatus = ?,
                        verifiedAt = ?,
                        primarySpecialty = COALESCE(?, primarySpecialty),
                        specialtyConfidence = ?,
                        qualificationsJson = ?,
                        openingHoursJson = CASE WHEN ? != '{}' THEN ? ELSE openingHoursJson END,
                        dataSourcesJson = ?,
                        isSampleData = 0,
                        lastVerifiedAt = ?,
                        updatedAt = ?
                    WHERE id = ?
                    """,
                    (
                        doc.full_name,
                        doc.normalized_name,
                        doc.locality,
                        doc.address,
                        doc.phone,
                        doc.website_url,
                        doc.nmc_reg_no,
                        doc.council_name,
                        doc.hospital_name,
                        doc.verification_status,
                        now_iso,
                        doc.primary_specialty,
                        doc.specialty_confidence,
                        json.dumps(doc.qualifications) if doc.qualifications else existing["qualificationsJson"],
                        json.dumps(doc.opening_hours),
                        json.dumps(doc.opening_hours),
                        json.dumps(existing_sources),
                        now_iso,
                        now_iso,
                        doc_id,
                    ),
                )
                stats["updated"] += 1
            else:
                doc_id = f"doc_{uuid.uuid4().hex[:12]}"
                slug = re.sub(r"[^a-z0-9]+", "-", f"{doc.full_name}-{doc.city}".lower()).strip("-") + f"-{uuid.uuid4().hex[:4]}"
                cur.execute(
                    """
                    INSERT INTO Doctor (
                        id, slug, fullName, normalizedName, city, locality, address, phone,
                        websiteUrl, nmcRegNo, councilName, clinicName, verificationStatus, verifiedAt,
                        primarySpecialty, specialtyConfidence, qualificationsJson, practiceType,
                        bio, openingHoursJson, dataSourcesJson, isSampleData, lastVerifiedAt,
                        createdAt, updatedAt
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
                    """,
                    (
                        doc_id, slug, doc.full_name, doc.normalized_name, doc.city,
                        doc.locality, doc.address, doc.phone, doc.website_url,
                        doc.nmc_reg_no, doc.council_name, doc.hospital_name, doc.verification_status,
                        now_iso, doc.primary_specialty, doc.specialty_confidence,
                        json.dumps(doc.qualifications), doc.practice_type, doc.bio,
                        json.dumps(doc.opening_hours),
                        json.dumps([{"source": "manual", "label": "Team Verified Gold Set"}]),
                        now_iso, now_iso, now_iso,
                    ),
                )
                stats["imported"] += 1

            # Replace manual OPD slots cleanly
            if doc.opd_slots:
                cur.execute("DELETE FROM OpdSlot WHERE doctorId = ? AND source = 'manual'", (doc_id,))
                for slot in doc.opd_slots:
                    cur.execute(
                        """
                        INSERT INTO OpdSlot (id, doctorId, dayOfWeek, startMin, endMin, source, verifiedAt)
                        VALUES (?, ?, ?, ?, ?, 'manual', ?)
                        """,
                        (f"opd_{uuid.uuid4().hex[:12]}", doc_id, slot.day_of_week, slot.start_min, slot.end_min, now_iso),
                    )

            # Record confidence 0.95 FieldEvidence rows
            for ev in doc.evidence:
                cur.execute(
                    """
                    INSERT INTO FieldEvidence (id, doctorId, field, value, source, sourceUrl, confidence, capturedAt)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (f"ev_{uuid.uuid4().hex[:12]}", doc_id, ev.field, ev.value, ev.source, ev.source_url, ev.confidence, ev.captured_at),
                )

        conn.commit()
    finally:
        conn.close()

    return stats


def main() -> None:
    parser = argparse.ArgumentParser(description="Import Team-Verified Gold Set CSV into FindUrDr")
    parser.add_argument("--csv", required=True, help="Path to gold set CSV file")
    parser.add_argument("--city", default="Kota", help="City name")
    args = parser.parse_args()

    res = import_gold_set_to_sqlite(Path(args.csv), city=args.city)
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
