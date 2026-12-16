"""v2 Compliance SQLite & Postgres schema initializer and clinic/Google-data purge."""

from __future__ import annotations

import json
import os
import sqlite3
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

from collector.config import DEFAULT_DB_PATH, ROOT_DIR
from collector.resolve.normalize import is_business_only_name


SQLITE_V2_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS Doctor (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    fullName TEXT NOT NULL,
    normalizedName TEXT NOT NULL,
    city TEXT NOT NULL,
    locality TEXT,
    address TEXT,
    lat REAL,
    lng REAL,
    phone TEXT,
    email TEXT,
    websiteUrl TEXT,
    bookingUrl TEXT,
    googlePlaceId TEXT UNIQUE,
    matchConfidence REAL,
    osmId TEXT,
    imaNumber TEXT UNIQUE,
    imaBranch TEXT,
    nmcRegNo TEXT,
    councilName TEXT,
    abdmHprId TEXT,
    verificationStatus TEXT NOT NULL DEFAULT 'UNVERIFIED',
    verifiedAt TEXT,
    primarySpecialty TEXT,
    specialtyConfidence REAL NOT NULL DEFAULT 0,
    subSpecialtiesJson TEXT NOT NULL DEFAULT '[]',
    qualificationsJson TEXT NOT NULL DEFAULT '[]',
    yearsExperience INTEGER,
    consultationFee TEXT,
    practiceType TEXT NOT NULL DEFAULT 'clinic',
    telehealthAvailable INTEGER NOT NULL DEFAULT 0,
    languages TEXT DEFAULT '["Hindi","English"]',
    bio TEXT,
    clinicName TEXT,
    openingHoursJson TEXT NOT NULL DEFAULT '{}',
    dataSourcesJson TEXT NOT NULL DEFAULT '[]',
    mergedFromIdsJson TEXT NOT NULL DEFAULT '[]',
    profileCompleteness REAL NOT NULL DEFAULT 0,
    claimedByDoctor INTEGER NOT NULL DEFAULT 0,
    optedOut INTEGER NOT NULL DEFAULT 0,
    isSampleData INTEGER NOT NULL DEFAULT 0,
    lastVerifiedAt TEXT NOT NULL DEFAULT (datetime('now')),
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS Doctor_city_primarySpecialty_idx ON Doctor(city, primarySpecialty);
CREATE INDEX IF NOT EXISTS Doctor_normalizedName_city_idx ON Doctor(normalizedName, city);
CREATE INDEX IF NOT EXISTS Doctor_city_locality_idx ON Doctor(city, locality);

CREATE TABLE IF NOT EXISTS DoctorPrivateContact (
    doctorId TEXT PRIMARY KEY REFERENCES Doctor(id) ON DELETE CASCADE,
    personalMobile TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'ima_rajasthan',
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS OpdSlot (
    id TEXT PRIMARY KEY,
    doctorId TEXT NOT NULL REFERENCES Doctor(id) ON DELETE CASCADE,
    dayOfWeek INTEGER NOT NULL,
    startMin INTEGER NOT NULL,
    endMin INTEGER NOT NULL,
    source TEXT NOT NULL,
    verifiedAt TEXT
);

CREATE TABLE IF NOT EXISTS FieldEvidence (
    id TEXT PRIMARY KEY,
    doctorId TEXT NOT NULL REFERENCES Doctor(id) ON DELETE CASCADE,
    field TEXT NOT NULL,
    value TEXT NOT NULL,
    source TEXT NOT NULL,
    sourceUrl TEXT,
    confidence REAL NOT NULL,
    capturedAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS Review (
    id TEXT PRIMARY KEY,
    doctorId TEXT NOT NULL REFERENCES Doctor(id) ON DELETE CASCADE,
    authorName TEXT NOT NULL,
    rating REAL NOT NULL,
    text TEXT NOT NULL,
    publishedAt TEXT,
    source TEXT NOT NULL,
    sourceUrl TEXT,
    externalId TEXT,
    language TEXT NOT NULL DEFAULT 'en',
    analyzedAt TEXT,
    extractedTagsJson TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS PatientFeedback (
    id TEXT PRIMARY KEY,
    doctorId TEXT NOT NULL REFERENCES Doctor(id) ON DELETE CASCADE,
    conditionTagsJson TEXT NOT NULL DEFAULT '[]',
    rating INTEGER NOT NULL,
    careSignalsJson TEXT NOT NULL DEFAULT '[]',
    comment TEXT,
    deviceHash TEXT,
    status TEXT NOT NULL DEFAULT 'PENDING',
    createdAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS DoctorCapability (
    id TEXT PRIMARY KEY,
    doctorId TEXT NOT NULL REFERENCES Doctor(id) ON DELETE CASCADE,
    tag TEXT NOT NULL,
    tagType TEXT NOT NULL DEFAULT 'condition',
    mentionCount INTEGER NOT NULL,
    positiveCount INTEGER NOT NULL,
    negativeCount INTEGER NOT NULL,
    confidence REAL NOT NULL,
    UNIQUE(doctorId, tag)
);

CREATE TABLE IF NOT EXISTS CapabilityEvidence (
    id TEXT PRIMARY KEY,
    capabilityId TEXT NOT NULL REFERENCES DoctorCapability(id) ON DELETE CASCADE,
    reviewId TEXT NOT NULL REFERENCES Review(id) ON DELETE CASCADE,
    quote TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS DoctorImage (
    id TEXT PRIMARY KEY,
    doctorId TEXT NOT NULL REFERENCES Doctor(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    source TEXT NOT NULL,
    caption TEXT
);

CREATE TABLE IF NOT EXISTS DoctorScore (
    doctorId TEXT PRIMARY KEY REFERENCES Doctor(id) ON DELETE CASCADE,
    capabilityScore REAL,
    trustScore REAL NOT NULL,
    transparencyScore REAL NOT NULL,
    availabilityScore REAL NOT NULL,
    computedAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ReviewQueue (
    id TEXT PRIMARY KEY,
    doctorId TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING',
    note TEXT,
    createdAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS OptOutRegistry (
    id TEXT PRIMARY KEY,
    nmcRegHash TEXT UNIQUE,
    phoneHash TEXT UNIQUE,
    reason TEXT,
    createdAt TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS CitySearchCache (
    id TEXT PRIMARY KEY,
    city TEXT NOT NULL,
    specialty TEXT NOT NULL,
    sourceUsed TEXT NOT NULL,
    resultCount INTEGER NOT NULL DEFAULT 0,
    fetchedAt TEXT NOT NULL,
    UNIQUE(city, specialty)
);

CREATE TABLE IF NOT EXISTS PipelineRun (
    id TEXT PRIMARY KEY,
    city TEXT NOT NULL,
    stage TEXT NOT NULL,
    status TEXT NOT NULL,
    inCount INTEGER NOT NULL DEFAULT 0,
    outCount INTEGER NOT NULL DEFAULT 0,
    skippedCount INTEGER NOT NULL DEFAULT 0,
    flaggedCount INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    startedAt TEXT NOT NULL,
    finishedAt TEXT
);

CREATE TABLE IF NOT EXISTS ApiUsage (
    date TEXT NOT NULL,
    api TEXT NOT NULL,
    calls INTEGER NOT NULL DEFAULT 0,
    estCostUsd REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (date, api)
);
"""

_GOOGLE_DOCTOR_COLS = {
    "googleMapsUrl",
    "rating",
    "reviewCount",
    "isOpenNow",
    "reviewSummary",
    "careStyleTagsJson",
}


def _table_exists(conn: sqlite3.Connection, table_name: str) -> bool:
    row = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
        (table_name,),
    ).fetchone()
    return row is not None


def _table_columns(conn: sqlite3.Connection, table_name: str) -> set[str]:
    return {r[1] for r in conn.execute(f"PRAGMA table_info({table_name})").fetchall()}


def _is_clinic_or_hospital_row(full_name: str, data_sources_json: str | None) -> bool:
    if is_business_only_name(full_name):
        return True
    try:
        sources = json.loads(data_sources_json or "[]")
        src_names = {str(s.get("source") or "").lower() for s in sources if isinstance(s, dict)}
        if src_names == {"openstreetmap"}:
            return True
    except Exception:
        pass
    return False


def migrate_and_purge_sqlite(db_path: Path = DEFAULT_DB_PATH) -> dict[str, int]:
    """
    Upgrade SQLite schema to v2 compliance:
    - Drop Hospital & DoctorHospital tables (no clinics/hospitals in DB)
    - Remove Google-persisted Doctor columns (keep googlePlaceId only)
    - Purge GOOGLE_ONLY and clinic/hospital Doctor records, Google reviews/images/capabilities
    - Create DoctorPrivateContact, PatientFeedback, PipelineRun, ApiUsage
    """
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    stats = {
        "purged_google_or_clinic_doctors": 0,
        "purged_reviews": 0,
        "purged_google_images": 0,
        "remaining_doctors": 0,
    }

    try:
        conn.execute("PRAGMA foreign_keys = OFF")

        # 1. Drop Hospital & DoctorHospital cleanly
        conn.execute("DROP TABLE IF EXISTS DoctorHospital")
        conn.execute("DROP TABLE IF EXISTS Hospital")

        # 2. Rebuild Doctor without Google-persisted columns if old columns exist
        if _table_exists(conn, "Doctor"):
            existing_cols = _table_columns(conn, "Doctor")
            if existing_cols & _GOOGLE_DOCTOR_COLS or "imaNumber" not in existing_cols:
                conn.execute("ALTER TABLE Doctor RENAME TO Doctor_old_v1")
                conn.executescript(SQLITE_V2_SCHEMA_SQL)
                keep_cols = [
                    "id", "slug", "fullName", "normalizedName", "city", "locality",
                    "address", "lat", "lng", "phone", "email", "websiteUrl", "bookingUrl",
                    "googlePlaceId", "osmId", "nmcRegNo", "councilName", "abdmHprId",
                    "verificationStatus", "verifiedAt", "primarySpecialty", "specialtyConfidence",
                    "subSpecialtiesJson", "qualificationsJson", "yearsExperience", "consultationFee",
                    "practiceType", "telehealthAvailable", "languages", "bio", "openingHoursJson",
                    "dataSourcesJson", "mergedFromIdsJson", "profileCompleteness",
                    "claimedByDoctor", "optedOut", "isSampleData", "lastVerifiedAt", "createdAt", "updatedAt",
                ]
                present_cols = [c for c in keep_cols if c in existing_cols]
                col_list = ", ".join(present_cols)
                conn.execute(f"INSERT INTO Doctor ({col_list}) SELECT {col_list} FROM Doctor_old_v1")
                conn.execute("DROP TABLE Doctor_old_v1")
            else:
                conn.executescript(SQLITE_V2_SCHEMA_SQL)
        else:
            conn.executescript(SQLITE_V2_SCHEMA_SQL)

        # Ensure OpdSlot no longer holds hospitalId if migrated from v1
        if _table_exists(conn, "OpdSlot") and "hospitalId" in _table_columns(conn, "OpdSlot"):
            conn.execute("ALTER TABLE OpdSlot RENAME TO OpdSlot_old_v1")
            conn.executescript(SQLITE_V2_SCHEMA_SQL)
            conn.execute(
                "INSERT INTO OpdSlot (id, doctorId, dayOfWeek, startMin, endMin, source, verifiedAt) "
                "SELECT id, doctorId, dayOfWeek, startMin, endMin, source, verifiedAt FROM OpdSlot_old_v1"
            )
            conn.execute("DROP TABLE OpdSlot_old_v1")

        # 3. Purge GOOGLE_ONLY and clinic/hospital Doctor records
        rows = conn.execute("SELECT id, fullName, verificationStatus, dataSourcesJson FROM Doctor").fetchall()
        delete_ids = [
            r["id"]
            for r in rows
            if r["verificationStatus"] == "GOOGLE_ONLY"
            or _is_clinic_or_hospital_row(r["fullName"], r["dataSourcesJson"])
        ]
        if delete_ids:
            placeholders = ",".join("?" for _ in delete_ids)
            for child in ("OpdSlot", "FieldEvidence", "Review", "DoctorCapability", "DoctorImage", "DoctorScore"):
                if _table_exists(conn, child):
                    conn.execute(f"DELETE FROM {child} WHERE doctorId IN ({placeholders})", delete_ids)
            conn.execute(f"DELETE FROM ReviewQueue WHERE doctorId IN ({placeholders})", delete_ids)
            conn.execute(f"DELETE FROM Doctor WHERE id IN ({placeholders})", delete_ids)
            stats["purged_google_or_clinic_doctors"] = len(delete_ids)

        # Purge orphaned ReviewQueue clinic prompts
        conn.execute("DELETE FROM ReviewQueue WHERE reason = 'needs_doctor_name'")

        # 4. Purge persisted Google reviews, Google capabilities, and Google images
        cur = conn.execute("DELETE FROM Review WHERE source IN ('google_places', 'serpapi')")
        stats["purged_reviews"] = cur.rowcount or 0
        cur_img = conn.execute("DELETE FROM DoctorImage WHERE source = 'google_places'")
        stats["purged_google_images"] = cur_img.rowcount or 0
        # Remove Google-derived capability evidence & orphaned capabilities
        conn.execute(
            "DELETE FROM CapabilityEvidence WHERE reviewId NOT IN (SELECT id FROM Review)"
        )
        conn.execute(
            "DELETE FROM DoctorCapability WHERE id NOT IN (SELECT DISTINCT capabilityId FROM CapabilityEvidence)"
        )
        # Strip google_places references from dataSourcesJson on surviving rows
        for r in conn.execute("SELECT id, dataSourcesJson FROM Doctor").fetchall():
            try:
                srcs = json.loads(r["dataSourcesJson"] or "[]")
                filtered = [s for s in srcs if isinstance(s, dict) and s.get("source") != "google_places"]
                if len(filtered) != len(srcs):
                    conn.execute(
                        "UPDATE Doctor SET dataSourcesJson = ? WHERE id = ?",
                        (json.dumps(filtered), r["id"]),
                    )
            except Exception:
                pass

        stats["remaining_doctors"] = conn.execute("SELECT count(*) FROM Doctor").fetchone()[0]
        conn.commit()
    finally:
        conn.execute("PRAGMA foreign_keys = ON")
        conn.close()

    return stats


def migrate_and_purge_postgres(postgres_url: str | None = None) -> dict[str, Any]:
    """Apply v2 compliance schema & purge clinics/hospitals and Google-persisted data on Supabase Postgres."""
    load_dotenv(ROOT_DIR / ".env")
    pg_url = (postgres_url or os.getenv("SUPABASE_DATABASE_URL") or os.getenv("DATABASE_URL") or "").strip()
    if not pg_url.startswith(("postgres://", "postgresql://")):
        return {"skipped": True, "reason": "No postgres URL configured"}

    import psycopg  # type: ignore[import-not-found]
    from psycopg import sql  # type: ignore[import-not-found]

    schema_sql = (ROOT_DIR / "supabase" / "schema.sql").read_text(encoding="utf-8")
    with psycopg.connect(pg_url) as conn:
        with conn.cursor() as cur:
            # Apply enum/table additions first
            cur.execute(sql.SQL(schema_sql))  # type: ignore[arg-type]

            # Drop Hospital / DoctorHospital tables and Google-persisted Doctor columns
            cur.execute('DROP TABLE IF EXISTS "DoctorHospital" CASCADE')
            cur.execute('DROP TABLE IF EXISTS "Hospital" CASCADE')
            cur.execute('ALTER TABLE "OpdSlot" DROP COLUMN IF EXISTS "hospitalId"')

            for col in ("googleMapsUrl", "rating", "reviewCount", "isOpenNow", "reviewSummary", "careStyleTagsJson"):
                cur.execute(
                    sql.SQL('ALTER TABLE "Doctor" DROP COLUMN IF EXISTS {}').format(sql.Identifier(col))
                )

            for col_name, col_type in (
                ("matchConfidence", "DOUBLE PRECISION"),
                ("imaNumber", "TEXT UNIQUE"),
                ("imaBranch", "TEXT"),
                ("clinicName", "TEXT"),
            ):
                cur.execute(
                    sql.SQL('ALTER TABLE "Doctor" ADD COLUMN IF NOT EXISTS {} {}').format(
                        sql.Identifier(col_name),
                        sql.SQL(col_type),  # type: ignore[arg-type]
                    )
                )

            # Purge GOOGLE_ONLY and clinic/hospital rows
            cur.execute('SELECT id, "fullName", "verificationStatus"::text, "dataSourcesJson" FROM "Doctor"')
            delete_ids = [
                row[0]
                for row in cur.fetchall()
                if row[2] == "GOOGLE_ONLY" or _is_clinic_or_hospital_row(row[1], row[3])
            ]
            if delete_ids:
                cur.execute('DELETE FROM "ReviewQueue" WHERE "doctorId" = ANY(%s)', (delete_ids,))
                cur.execute('DELETE FROM "Doctor" WHERE id = ANY(%s)', (delete_ids,))

            cur.execute('DELETE FROM "ReviewQueue" WHERE reason = %s', ("needs_doctor_name",))
            cur.execute('DELETE FROM "Review" WHERE source IN (%s, %s)', ("google_places", "serpapi"))
            cur.execute('DELETE FROM "DoctorImage" WHERE source = %s', ("google_places",))
            cur.execute('DELETE FROM "CapabilityEvidence" WHERE "reviewId" NOT IN (SELECT id FROM "Review")')
            cur.execute('DELETE FROM "DoctorCapability" WHERE id NOT IN (SELECT DISTINCT "capabilityId" FROM "CapabilityEvidence")')

            cur.execute('SELECT count(*) FROM "Doctor"')
            cnt_row = cur.fetchone()
            remaining = int(cnt_row[0]) if cnt_row else 0
        conn.commit()

    return {"skipped": False, "purgedDoctors": len(delete_ids), "remainingDoctors": remaining}


if __name__ == "__main__":
    sqlite_res = migrate_and_purge_sqlite()
    pg_res = migrate_and_purge_postgres()
    print(json.dumps({"sqlite": sqlite_res, "postgres": pg_res}, indent=2))
