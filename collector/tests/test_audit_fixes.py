"""Tests for audit fixes: photo URL key stripping, SSRF protection, and non-destructive sync."""

from __future__ import annotations

import shutil
import socket
import sqlite3
from pathlib import Path
from unittest.mock import patch

from collector.config import DEFAULT_DB_PATH
from collector.db_sync import sanitize_image_url, sync_sqlite_to_postgres
from collector.enrich.website_scraper import is_safe_public_url
from collector.sources.google_places import build_place_photo_url


def _copy_empty_schema_db(tmp_path: Path) -> Path:
    db_file = tmp_path / "test_sync.db"
    shutil.copyfile(DEFAULT_DB_PATH, db_file)
    conn = sqlite3.connect(str(db_file))
    for tbl in (
        "CapabilityEvidence",
        "DoctorCapability",
        "OpdSlot",
        "FieldEvidence",
        "DoctorPrivateContact",
        "PatientFeedback",
        "Review",
        "DoctorImage",
        "ReviewQueue",
        "CitySearchCache",
        "Doctor",
        "OptOutRegistry",
    ):
        conn.execute(f"DELETE FROM {tbl}")
    conn.commit()
    conn.close()
    return db_file


def test_google_photo_url_never_embeds_api_key():
    url = build_place_photo_url("places/ChIJ123/photos/PH456", max_width_px=640)
    assert url == "/api/photo?name=places%2FChIJ123%2Fphotos%2FPH456&w=640"
    assert "key=" not in url

    legacy = "https://places.googleapis.com/v1/places/ChIJ123/photos/PH456/media?maxWidthPx=800&key=AIzaSECRET"
    sanitized = sanitize_image_url(legacy)
    assert sanitized == "/api/photo?name=places%2FChIJ123%2Fphotos%2FPH456&w=800"
    assert "AIzaSECRET" not in sanitized


def test_website_scraper_blocks_ssrf_targets():
    assert is_safe_public_url("http://127.0.0.1/admin") is False
    assert is_safe_public_url("http://localhost:3000/api") is False
    assert is_safe_public_url("http://169.254.169.254/latest/meta-data/") is False
    assert is_safe_public_url("http://10.0.0.5/internal") is False
    assert is_safe_public_url("file:///etc/passwd") is False

    fake_public = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443))]
    with patch("collector.enrich.website_scraper.socket.getaddrinfo", return_value=fake_public):
        assert is_safe_public_url("https://clinic.example.com/doctors") is True

    fake_loopback = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 80))]
    with patch("collector.enrich.website_scraper.socket.getaddrinfo", return_value=fake_loopback):
        assert is_safe_public_url("https://rebind.example.com/") is False


def test_db_sync_preserves_live_claims_optouts_and_never_truncates(tmp_path: Path):
    db_file = _copy_empty_schema_db(tmp_path)
    conn = sqlite3.connect(str(db_file))
    conn.execute(
        """
        INSERT INTO Doctor (
            id, slug, fullName, normalizedName, city, phone, nmcRegNo,
            verificationStatus, primarySpecialty, specialtyConfidence,
            subSpecialtiesJson, qualificationsJson, practiceType, telehealthAvailable,
            openingHoursJson,
            dataSourcesJson, mergedFromIdsJson, profileCompleteness,
            claimedByDoctor, optedOut, isSampleData, lastVerifiedAt, createdAt, updatedAt
        ) VALUES (
            'doc_public', 'dr-public-kota', 'Dr. Public', 'public', 'Kota', '+919999900001', NULL,
            'IMA_VERIFIED', 'general_medicine', 0.5, '[]', '[]', 'clinic', 0, '{}',
            '[]', '[]', 0.5, 0, 0, 0, '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z'
        ), (
            'doc_claimed_local', 'dr-claimed-kota', 'Dr. Claimed Scraped', 'claimed', 'Kota', '+919829011111', 'RMC-777',
            'IMA_VERIFIED', 'cardiology', 0.5, '[]', '[]', 'clinic', 0, '{}',
            '[]', '[]', 0.5, 0, 0, 0, '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z'
        ), (
            'doc_opted_local', 'dr-opted-kota', 'Dr. Opted', 'opted', 'Kota', '+919829022222', 'RMC-888',
            'IMA_VERIFIED', 'dermatology', 0.5, '[]', '[]', 'clinic', 0, '{}',
            '[]', '[]', 0.5, 0, 0, 0, '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z'
        )
        """
    )
    conn.commit()
    conn.close()

    executed_sql: list[str] = []

    class FakeCursor:
        def __init__(self):
            self._rows = []

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def execute(self, query, params=None):
            text = query.as_string(None) if hasattr(query, "as_string") else str(query)
            executed_sql.append(text)
            if 'FROM "OptOutRegistry"' in text:
                self._rows = [("opt_hash_none", None)]
            elif 'FROM "Doctor"' in text and "SELECT" in text:
                self._rows = [
                    ("doc_live_claimed", "dr-claimed-kota", None, "RMC-777", "+919829011111", None, None, True, "SELF_CLAIMED", False),
                    ("doc_opted_local", "dr-opted-kota", None, "RMC-888", "+919829022222", None, None, False, "GOOGLE_ONLY", True),
                ]
            else:
                self._rows = []

        def executemany(self, query, params_seq):
            text = query.as_string(None) if hasattr(query, "as_string") else str(query)
            executed_sql.append(f"MANY:{text}:{len(params_seq)}")

        def fetchall(self):
            return self._rows

    class FakeConn:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def cursor(self):
            return FakeCursor()

        def commit(self):
            return None

    class FakeSQL:
        def __init__(self, s: str):
            self.s = s

        def format(self, *args, **kwargs):
            return self

        def join(self, items):
            return FakeSQL(", ".join(str(i) for i in items))

        def as_string(self, _):
            return self.s

        def __str__(self):
            return self.s

    import sys
    from types import ModuleType

    fake_psycopg = ModuleType("psycopg")
    fake_psycopg.connect = lambda _url: FakeConn()  # type: ignore[attr-defined]
    fake_sql_mod = ModuleType("psycopg.sql")
    fake_sql_mod.SQL = lambda s: FakeSQL(s)  # type: ignore[attr-defined]
    fake_sql_mod.Identifier = lambda c: FakeSQL(f'"{c}"')  # type: ignore[attr-defined]
    fake_sql_mod.Placeholder = lambda: FakeSQL("%s")  # type: ignore[attr-defined]
    fake_psycopg.sql = fake_sql_mod  # type: ignore[attr-defined]

    with patch.dict(sys.modules, {"psycopg": fake_psycopg, "psycopg.sql": fake_sql_mod}):
        stats = sync_sqlite_to_postgres(sqlite_path=db_file, postgres_url="postgresql://user:pw@localhost/db")

    assert all("TRUNCATE" not in s.upper() for s in executed_sql)
    # Only doc_public is written; doc_claimed_local is preserved & doc_opted_local is skipped
    assert stats["Doctor"] == 1
    assert stats["DoctorSkippedOptOut"] == 1


def test_website_stage_propagates_all_extracted_fields():
    import asyncio
    from collector import pipeline

    sample_meta = {
        "qualifications": "MBBS, MS (Ortho)",
        "yearsExperience": 14,
        "consultationFee": "₹500",
        "subSpecialties": ["Joint Replacement"],
        "openingHours": ["Mo-Sa 10:00-14:00"],
        "bio": "Orthopedic surgeon in Kota.",
        "bookingUrl": "https://clinic.example.com/book",
        "images": [{"url": "https://clinic.example.com/dr.jpg", "source": "schema_org", "caption": "Dr"}],
    }

    async def _fake_enrich(_url: str):
        return sample_meta

    async def _fake_gp(*_a, **_kw):
        return [
            {
                "name": "Dr. Test Ortho",
                "city": "Kota",
                "address": "Talwandi, Kota",
                "websiteUrl": "https://clinic.example.com",
                "dataSources": [{"source": "google_places", "label": "Google Maps"}],
            }
        ]

    async def _fake_osm(*_a, **_kw):
        return []

    captured = {}

    def _fake_upsert(docs, **_kw):
        captured["docs"] = docs
        return {"upserted": len(docs), "skipped_opted_out": 0, "flagged": 0}

    with (
        patch.object(pipeline, "fetch_google_places_doctors", side_effect=_fake_gp),
        patch.object(pipeline, "fetch_osm_medical_places", side_effect=_fake_osm),
        patch.object(pipeline, "enrich_from_public_website", side_effect=_fake_enrich),
        patch.object(pipeline, "upsert_raw_doctors_v2", side_effect=_fake_upsert),
        patch.object(pipeline, "_save_pipeline_state"),
        patch.dict("os.environ", {"SUPABASE_DATABASE_URL": "", "DATABASE_URL": ""}, clear=False),
    ):
        asyncio.run(
            pipeline.run_pipeline(
                "Kota",
                "orthopedics",
                include_websites=True,
                stages=("discover", "website"),
            )
        )

    doc = captured["docs"][0]
    assert doc.years_experience == 14
    assert doc.consultation_fee == "₹500"
    assert "Joint Replacement" in doc.sub_specialties
    assert doc.opening_hours == {"weekdayText": ["Mo-Sa 10:00-14:00"]}
    assert len(doc.images) == 1
    assert doc.images[0].url == "https://clinic.example.com/dr.jpg"


def test_doctor_name_search_pipeline_queries_google_and_osm_targeted():
    import asyncio
    from collector import pipeline

    seen_calls = {}

    async def _fake_gp(city: str, specialty: str, **kwargs):
        seen_calls["gp_text_query"] = kwargs.get("text_query")
        seen_calls["gp_max_results"] = kwargs.get("max_results")
        return [
            {
                "name": "Dr. Arvind Mathur",
                "city": city,
                "address": "Talwandi, Kota",
                "qualifications": "MBBS, DM (Cardiology)",
                "dataSources": [{"source": "google_places", "label": "Google Maps"}],
            }
        ]

    async def _fake_osm(query: str, city: str, limit: int = 5):
        seen_calls["osm_query"] = query
        return []

    def _fake_upsert(docs, **kwargs):
        seen_calls["update_city_cache"] = kwargs.get("update_city_cache")
        seen_calls["primary_specialty"] = docs[0].primary_specialty
        return {"upserted": len(docs), "skipped_opted_out": 0, "flagged": 0}

    with (
        patch.object(pipeline, "fetch_google_places_doctors", side_effect=_fake_gp),
        patch.object(pipeline, "search_osm_doctor", side_effect=_fake_osm),
        patch.object(pipeline, "upsert_raw_doctors_v2", side_effect=_fake_upsert),
        patch.object(pipeline, "_save_pipeline_state"),
        patch.dict("os.environ", {"SUPABASE_DATABASE_URL": "", "DATABASE_URL": ""}, clear=False),
    ):
        res = asyncio.run(
            pipeline.run_pipeline(
                "Kota, Rajasthan",
                "general_medicine",
                include_websites=False,
                stages=("discover",),
                doctor_query="Arvind Mathur",
            )
        )

    assert seen_calls["gp_text_query"] == "Arvind Mathur doctor in Kota, Rajasthan"
    assert seen_calls["gp_max_results"] == 5
    assert seen_calls["osm_query"] == "Arvind Mathur"
    assert seen_calls["update_city_cache"] is False
    assert seen_calls["primary_specialty"] == "cardiology"
    assert res["upsertedCount"] == 1
