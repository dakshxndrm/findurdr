"""Tests for 2-step Doctor -> Related Clinic verification & clinic detail/review enrichment."""

from __future__ import annotations

import asyncio
import shutil
import sqlite3
from pathlib import Path
from unittest.mock import patch

import httpx

from collector.config import DEFAULT_DB_PATH
from collector.enrich.website_scraper import clean_clinic_name
from collector.http_client import PoliteHttpClient
from collector.sources.smart_clinic_enrich import enrich_doctors_via_smart_clinic_matching


def test_clean_clinic_name_strips_role_prefixes_and_rejects_directory_chrome():
    assert clean_clinic_name("eClinicPro") is None
    assert clean_clinic_name("Specialist General Medicine Top Best Doctors Clinic") is None
    assert clean_clinic_name("This profile is compiled from public sources. Clinic") is None
    assert clean_clinic_name("Paediatrician associated with Maitri Hospital, Talwandi, Kota") == "Maitri Hospital"
    assert clean_clinic_name("jaiswal hospital dot com") == "jaiswal hospital"
    assert clean_clinic_name("Jain Surgical Hospital") == "Jain Surgical Hospital"


def test_smart_clinic_match_discovers_clinic_pulls_address_care_and_caches(tmp_path: Path):
    db_file = tmp_path / "smart_clinic.db"
    shutil.copyfile(DEFAULT_DB_PATH, db_file)
    conn = sqlite3.connect(str(db_file))
    for tbl in (
        "CapabilityEvidence", "DoctorCapability", "OpdSlot", "FieldEvidence",
        "DoctorPrivateContact", "DoctorImage", "DoctorScore", "ReviewQueue", "Doctor",
    ):
        conn.execute(f"DELETE FROM {tbl}")
    conn.execute(
        """
        INSERT INTO Doctor (id, slug, fullName, normalizedName, city, imaNumber, verificationStatus, primarySpecialty, specialtyConfidence, clinicName, lastVerifiedAt, createdAt, updatedAt)
        VALUES
          ('doc_s1', 'dr-ravi-mehta-kota', 'Dr. Ravi Mehta', 'ravi mehta', 'Kota', 'IMA-K-11', 'IMA_VERIFIED', 'orthopedics', 0.9, 'eClinicPro', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z'),
          ('doc_s2', 'dr-meena-joshi-kota', 'Dr. Meena Joshi', 'meena joshi', 'Kota', 'IMA-K-12', 'IMA_VERIFIED', 'orthopedics', 0.9, 'Mehta Bone Clinic', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z')
        """
    )
    conn.commit()
    conn.close()

    queries_seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        q = str(request.url.params.get("q") or "")
        queries_seen.append(q)
        if "Mehta Bone Clinic" in q:
            return httpx.Response(
                200,
                json={
                    "results": [
                        {
                            "url": "https://mehtabonekota.example.in/",
                            "title": "Mehta Bone Clinic - Talwandi Kota | Joint Replacement & 24x7 Emergency",
                            "content": "Mehta Bone Clinic 42 Talwandi Kota. Call 0744 2419988. Mon-Sat 10:00 AM - 2:00 PM. Joint replacement & knee pain clinic.",
                        }
                    ]
                },
            )
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "url": "https://dr-ravi-kota.example.in/",
                        "title": "Dr. Ravi Mehta practises at Mehta Bone Clinic in Kota",
                        "content": "Dr. Ravi Mehta works at Mehta Bone Clinic, Talwandi, Kota.",
                    }
                ]
            },
        )

    client = PoliteHttpClient(min_delay_s=0.0, check_robots=False, transport=httpx.MockTransport(handler))
    client.min_delay_s = 0.0

    async def fake_osm(**_kwargs):
        return [
            {
                "name": "Mehta Bone Clinic",
                "address": "42 Talwandi, Kota, Rajasthan 324005",
                "latitude": 25.1518,
                "longitude": 75.8473,
                "phone": "+917442419988",
                "openingHours": {"weekdayText": ["Mon-Sat 10:00 AM - 2:00 PM"]},
            }
        ]

    with (
        patch("collector.sources.smart_clinic_enrich.is_safe_public_url", return_value=True),
        patch("collector.sources.smart_clinic_enrich.enrich_from_public_website", return_value=None),
        patch.dict("os.environ", {"ENABLE_SEARXNG": "true"}),
    ):
        stats = asyncio.run(
            enrich_doctors_via_smart_clinic_matching(
                "Kota",
                db_path=db_file,
                searxng_url="http://127.0.0.1:8080",
                client=client,
                osm_fetch_fn=fake_osm,
            )
        )

    assert stats["cleaned_boilerplate_clinics"] == 1
    assert stats["clinics_found"] == 2
    # Shared clinic resolved ONCE via clinic_cache for both doctors!
    assert stats["clinics_searched"] == 1
    assert stats["doctors_updated"] == 2

    conn = sqlite3.connect(str(db_file))
    conn.row_factory = sqlite3.Row
    d1 = conn.execute("SELECT * FROM Doctor WHERE id = 'doc_s1'").fetchone()
    d2 = conn.execute("SELECT * FROM Doctor WHERE id = 'doc_s2'").fetchone()
    caps = conn.execute("SELECT tag FROM DoctorCapability WHERE doctorId = 'doc_s1'").fetchall()
    slots = conn.execute("SELECT * FROM OpdSlot WHERE doctorId = 'doc_s1'").fetchall()
    conn.close()

    assert d1["clinicName"] == "Mehta Bone Clinic"
    assert d1["locality"] == "Talwandi"
    assert "Talwandi" in d1["address"]
    assert d1["phone"] == "+917442419988"
    assert d1["lat"] == 25.1518
    assert "Clinic notes" in (d1["bio"] or "")
    assert d2["address"] == d1["address"]
    assert len(slots) >= 6
    assert any(c["tag"] == "knee_pain" for c in caps)
