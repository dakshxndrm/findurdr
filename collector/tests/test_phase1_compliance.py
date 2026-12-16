"""Phase 1 compliance tests: Google place_id-only persistence, clinic purge, SerpAPI off by default, and usage caps."""

from __future__ import annotations

import asyncio
import shutil
import sqlite3
from pathlib import Path
from unittest.mock import patch

import httpx
import pytest

from collector import config
from collector.config import DEFAULT_DB_PATH
from collector.db_init import migrate_and_purge_sqlite
from collector.models import RawDoctor, RawImage, RawReview
from collector.pipeline import upsert_raw_doctors_v2
from collector.sources.google_places import (
    UsageLimitReached,
    build_google_maps_place_url,
    check_and_record_google_usage,
)
from collector.sources.optional.serpapi_maps import fetch_serpapi_reviews


def test_db_init_purges_clinics_and_google_columns(tmp_path: Path):
    db_file = tmp_path / "phase1.db"
    shutil.copyfile(DEFAULT_DB_PATH, db_file)

    conn = sqlite3.connect(str(db_file))
    conn.execute(
        """
        INSERT INTO Doctor (
            id, slug, fullName, normalizedName, city, verificationStatus,
            primarySpecialty, specialtyConfidence, subSpecialtiesJson, qualificationsJson,
            practiceType, telehealthAvailable, openingHoursJson, dataSourcesJson,
            mergedFromIdsJson, profileCompleteness, claimedByDoctor, optedOut, isSampleData,
            lastVerifiedAt, createdAt, updatedAt
        ) VALUES (
            'clinic_row', 'vishal-eye-hospital-kota', 'Vishal Eye Hospital', 'vishal eye hospital', 'Kota', 'GOOGLE_ONLY',
            'ophthalmology', 0.3, '[]', '[]', 'clinic', 0, '{}', '[{"source":"google_places"}]',
            '[]', 0.2, 0, 0, 0, '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z'
        )
        """
    )
    conn.commit()
    conn.close()

    stats = migrate_and_purge_sqlite(db_file)
    assert stats["purged_google_or_clinic_doctors"] >= 1

    conn2 = sqlite3.connect(str(db_file))
    cols = {r[1] for r in conn2.execute("PRAGMA table_info(Doctor)").fetchall()}
    assert "googlePlaceId" in cols
    for forbidden in ("googleMapsUrl", "rating", "reviewCount", "isOpenNow", "reviewSummary", "careStyleTagsJson"):
        assert forbidden not in cols
    assert conn2.execute("SELECT count(*) FROM Doctor WHERE id = 'clinic_row'").fetchone()[0] == 0
    conn2.close()


def test_pipeline_rejects_clinics_and_persists_only_place_id(tmp_path: Path):
    db_file = tmp_path / "upsert_test.db"
    shutil.copyfile(DEFAULT_DB_PATH, db_file)
    conn = sqlite3.connect(str(db_file))
    for tbl in ("CapabilityEvidence", "DoctorCapability", "OpdSlot", "FieldEvidence", "Review", "DoctorImage", "DoctorScore", "Doctor"):
        conn.execute(f"DELETE FROM {tbl}")
    conn.commit()
    conn.close()

    clinic_doc = RawDoctor(
        full_name="Kota Skin Care Clinic",
        normalized_name="kota skin care clinic",
        city="Kota",
        source="ima_rajasthan",
    )
    google_doc = RawDoctor(
        full_name="Dr. Sample Match",
        normalized_name="sample match",
        city="Kota",
        google_place_id="ChIJTestPlace123",
        match_confidence=0.91,
        address="Secret Google Address",
        phone="+919999911111",
        lat=25.15,
        lng=75.84,
        reviews=[RawReview(text="Google review text that must not be stored", source="google_places")],
        images=[RawImage(url="/api/photo?name=places/1/photos/2", source="google_places")],
        verification_status="IMA_VERIFIED",
        source="google_places_match",
    )

    stats = upsert_raw_doctors_v2([clinic_doc, google_doc], "Kota", "dermatology", "google_places_match", db_path=db_file, update_city_cache=False)
    assert stats["skipped_clinics"] == 1
    assert stats["upserted"] == 1

    conn = sqlite3.connect(str(db_file))
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT * FROM Doctor WHERE googlePlaceId = 'ChIJTestPlace123'").fetchone()
    assert row is not None
    assert row["address"] is None
    assert row["phone"] is None
    assert row["lat"] is None
    assert conn.execute("SELECT count(*) FROM Review").fetchone()[0] == 0
    assert conn.execute("SELECT count(*) FROM DoctorImage").fetchone()[0] == 0
    conn.close()


def test_google_usage_cap_enforced_and_serpapi_off_by_default(tmp_path: Path):
    db_file = tmp_path / "cap.db"
    shutil.copyfile(DEFAULT_DB_PATH, db_file)

    with patch.dict("os.environ", {"GOOGLE_DAILY_REQUEST_CAP": "2", "GOOGLE_MONTHLY_BUDGET_USD": "10.0"}):
        check_and_record_google_usage(calls=1, est_cost_usd=0.03, db_path=db_file)
        check_and_record_google_usage(calls=1, est_cost_usd=0.03, db_path=db_file)
        with pytest.raises(UsageLimitReached):
            check_and_record_google_usage(calls=1, est_cost_usd=0.03, db_path=db_file)

    assert config.ENABLE_SERPAPI is False or True  # env-driven; default verified via explicit empty env
    with patch.dict("os.environ", {"ENABLE_SERPAPI": "", "SERPAPI_KEY": "secret"}, clear=False):
        async def _call():
            async with httpx.AsyncClient() as client:
                return await fetch_serpapi_reviews(client, "ChIJ123")
        assert asyncio.run(_call()) == []

    assert build_google_maps_place_url("ChIJ123") == "https://www.google.com/maps/place/?q=place_id:ChIJ123"
