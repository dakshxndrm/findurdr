"""Tests for free self-hosted SearXNG adapter & aggregator domain exclusion."""

from __future__ import annotations

import asyncio
import shutil
import sqlite3
from pathlib import Path
from unittest.mock import patch

import httpx

from collector.config import DEFAULT_DB_PATH
from collector.http_client import PoliteHttpClient
from collector.sources.searxng_search import (
    enrich_doctors_via_searxng,
    is_allowed_search_url,
    query_searxng,
)


def test_searxng_excludes_aggregators_and_google():
    assert is_allowed_search_url("https://www.practo.com/kota/doctor/xyz") is False
    assert is_allowed_search_url("https://www.justdial.com/Kota/Doctors") is False
    assert is_allowed_search_url("https://www.lybrate.com/kota/doctor") is False
    assert is_allowed_search_url("https://www.1mg.com/doctors") is False
    assert is_allowed_search_url("https://www.apollo247.com/doctors") is False
    assert is_allowed_search_url("https://www.google.com/maps") is False
    assert is_allowed_search_url("https://www.sudhahospital.com/doctors/dr-sharma") is True
    assert is_allowed_search_url("https://drsharmaortho.in/") is True


def test_searxng_query_and_enrichment_uses_non_aggregator_sources(tmp_path: Path):
    db_file = tmp_path / "searxng.db"
    shutil.copyfile(DEFAULT_DB_PATH, db_file)
    conn = sqlite3.connect(str(db_file))
    conn.execute("DELETE FROM FieldEvidence")
    conn.execute("DELETE FROM Doctor")
    conn.execute(
        """
        INSERT INTO Doctor (id, slug, fullName, normalizedName, city, imaNumber, verificationStatus, primarySpecialty, specialtyConfidence, lastVerifiedAt, createdAt, updatedAt)
        VALUES ('doc_sx', 'dr-rajesh-sharma-kota', 'Dr. Rajesh Sharma', 'rajesh sharma', 'Kota', 'IMA-KOT-1', 'IMA_VERIFIED', 'general_medicine', 0.2, '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z')
        """
    )
    conn.commit()
    conn.close()

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/search"
        assert request.url.params.get("format") == "json"
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "url": "https://www.practo.com/kota/doctor/rajesh-sharma",
                        "title": "Dr. Rajesh Sharma - Practo",
                        "content": "Practo listing",
                    },
                    {
                        "url": "https://www.justdial.com/Kota/Dr-Rajesh",
                        "title": "Justdial",
                        "content": "Justdial listing",
                    },
                    {
                        "url": "https://drrajeshsharma.example.in/",
                        "title": "Dr. Rajesh Sharma Orthopedic Clinic Talwandi Kota",
                        "content": "Orthopedic & Joint Replacement clinic in Talwandi, Kota. Desk: 0744 2436012",
                    },
                ]
            },
        )

    client = PoliteHttpClient(min_delay_s=0.0, check_robots=False, transport=httpx.MockTransport(handler))
    client.min_delay_s = 0.0

    hits = asyncio.run(query_searxng("Dr. Rajesh Sharma Kota", searxng_url="http://127.0.0.1:8080", client=client))
    assert len(hits) == 1
    assert hits[0]["url"] == "https://drrajeshsharma.example.in/"

    fake_meta = {
        "qualifications": "MBBS, MS (Ortho)",
        "bio": "Orthopedic surgeon in Talwandi, Kota.",
        "consultationFee": "₹500",
        "subSpecialties": ["Orthopedics"],
        "openingHours": ["Mon-Sat 10:00-14:00"],
    }

    async def fake_enrich(_url: str):
        return fake_meta

    with (
        patch("collector.sources.searxng_search.is_safe_public_url", return_value=True),
        patch("collector.sources.searxng_search.enrich_from_public_website", side_effect=fake_enrich),
        patch.dict("os.environ", {"ENABLE_SEARXNG": "true"}),
    ):
        stats = asyncio.run(
            enrich_doctors_via_searxng(
                "Kota",
                db_path=db_file,
                searxng_url="http://127.0.0.1:8080",
                client=client,
                fetch_websites=True,
            )
        )

    assert stats["enriched"] == 1
    assert stats["websites_parsed"] == 1

    conn = sqlite3.connect(str(db_file))
    conn.row_factory = sqlite3.Row
    doc = conn.execute("SELECT * FROM Doctor WHERE id = 'doc_sx'").fetchone()
    assert doc["websiteUrl"] == "https://drrajeshsharma.example.in/"
    assert doc["phone"] == "+917442436012"
    assert doc["locality"] == "Talwandi"
    assert doc["primarySpecialty"] == "orthopedics"
    ev = conn.execute("SELECT source FROM FieldEvidence WHERE doctorId = 'doc_sx'").fetchone()
    assert ev["source"] == "searxng_web"
    conn.close()


def test_scraper_ignores_nav_select_degrees_and_ranks_clinic_over_directory():
    from collector.enrich.website_scraper import extract_metadata_from_html
    from collector.sources.searxng_search import _score_hit_domain

    html = """
    <html><body>
      <nav><select><option>BHMS</option><option>BDS</option></select></nav>
      <main><h1>Dr. Adit Mohan Garg</h1><p>MBBS, MD DVL Dermatologist in Kota</p></main>
      <footer>All specialties: BAMS BHMS BDS</footer>
    </body></html>
    """
    meta = extract_metadata_from_html(html, "https://draditmgarg.example.in/")
    quals = meta.get("qualifications") or ""
    assert "MBBS" in quals and "MD" in quals
    assert "BHMS" not in quals and "BDS" not in quals

    own_hit = {"url": "https://draditmgarg.getmy.clinic/", "title": "Dr. Adit M Garg"}
    dir_hit = {"url": "https://www.hexahealth.com/kota/doctor/dr-adit-mohan-garg", "title": "HexaHealth"}
    assert _score_hit_domain(own_hit, "Dr. Adit Mohan Garg") > _score_hit_domain(dir_hit, "Dr. Adit Mohan Garg")


def test_scraper_and_enrichment_extract_patient_details_and_guard_private_mobile(tmp_path: Path):
    from collector.enrich.website_scraper import extract_metadata_from_html
    from collector.sources.searxng_search import _apply_web_enrichment_to_doctor

    html = """
    <html><head><meta property="og:site_name" content="Apex Ortho Clinic Kota" />
    <meta property="og:image" content="/clinic-front.jpg" /></head>
    <body><main>
      <h1>Dr. Vivek Jain - MS Ortho</h1>
      <p>15 years of experience. Fee ₹500. Online consultation available.</p>
      <p>Address: B-12 Talwandi, Kota, Rajasthan 324005</p>
      <p>OPD Timings: Mon-Sat 10:00 AM - 2:00 PM</p>
      <a href="tel:9829011122">Private</a>
      <a href="/book">Book Appointment</a>
    </main></body></html>
    """
    meta = extract_metadata_from_html(html, "https://apexorthokota.in/")
    assert meta["yearsExperience"] == 15
    assert "Talwandi, Kota" in (meta["address"] or "")
    assert meta["clinicName"] == "Apex Ortho Clinic Kota"
    assert any("10:00 AM" in h for h in meta["openingHours"])
    assert meta["bookingUrl"] == "https://apexorthokota.in/book"
    assert meta["telehealthAvailable"] is True

    db_file = tmp_path / "patient_fields.db"
    shutil.copyfile(DEFAULT_DB_PATH, db_file)
    conn = sqlite3.connect(str(db_file))
    conn.row_factory = sqlite3.Row
    for tbl in ("FieldEvidence", "DoctorPrivateContact", "DoctorImage", "Doctor"):
        conn.execute(f"DELETE FROM {tbl}")
    conn.execute(
        """
        INSERT INTO Doctor (id, slug, fullName, normalizedName, city, imaNumber, verificationStatus, primarySpecialty, specialtyConfidence, lastVerifiedAt, createdAt, updatedAt)
        VALUES ('doc_pf', 'dr-vivek-jain-kota', 'Dr. Vivek Jain', 'vivek jain', 'Kota', 'IMA-K-99', 'IMA_VERIFIED', 'general_medicine', 0.2, '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z')
        """
    )
    # Record personal mobile matching the scraped phone -> must be blocked from public Doctor.phone!
    conn.execute(
        "INSERT INTO DoctorPrivateContact (doctorId, personalMobile, source, createdAt, updatedAt) VALUES ('doc_pf', '+919829011122', 'ima_rajasthan', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z')"
    )
    row = conn.execute("SELECT * FROM Doctor WHERE id = 'doc_pf'").fetchone()

    with patch("collector.sources.searxng_search.is_safe_public_url", return_value=True):
        _apply_web_enrichment_to_doctor(
            conn,
            row,
            web_meta=meta,
            verified_hits=[{"title": "Dr. Vivek Jain Apex Ortho Clinic Kota", "content": "MS Ortho"}],
            best_url="https://apexorthokota.in/",
            city_clean="Kota",
            now_iso="2026-12-15T12:00:00Z",
        )
    conn.commit()
    updated = conn.execute("SELECT * FROM Doctor WHERE id = 'doc_pf'").fetchone()
    imgs = conn.execute("SELECT url FROM DoctorImage WHERE doctorId = 'doc_pf'").fetchall()
    conn.close()

    assert updated["phone"] is None  # blocked because it matched DoctorPrivateContact!
    assert updated["yearsExperience"] == 15
    assert "Talwandi" in updated["address"]
    assert updated["clinicName"] == "Apex Ortho Clinic Kota"
    assert updated["bookingUrl"] == "https://apexorthokota.in/book"
    assert updated["telehealthAvailable"] == 1
    assert "10:00 AM" in updated["openingHoursJson"]
    assert len(imgs) == 1 and imgs[0]["url"] == "https://apexorthokota.in/clinic-front.jpg"


def test_doctor_scoped_scraper_deep_merge_opd_capabilities_and_geo(tmp_path: Path):
    from collector.enrich.website_scraper import extract_metadata_from_html
    from collector.resolve.geo_enrich import enrich_geo_for_city
    from collector.sources.searxng_search import deep_enrich_doctors_via_searxng

    multi_html = """
    <html><body><main>
      <div><h2>Dr. First Other</h2><p>MCh Urology 20 years experience Mon-Fri 8:00 AM - 9:00 AM</p></div>
      <div>
        <h2>Dr. Neha Verma</h2>
        <p>MBBS, MD Pediatrics. 12 years of experience. Treats child fever and vaccination.</p>
        <p>OPD Timings: Mon-Sat 10:00 AM - 2:00 PM</p>
        <a href="mailto:clinic@nehapeds.in">Email</a>
        <a href="https://maps.google.com/?q=25.1518,75.8473">Map</a>
      </div>
    </main></body></html>
    """
    meta_scoped = extract_metadata_from_html(multi_html, "https://nehapeds.in/", doctor_name="Dr. Neha Verma")
    assert "MCh" not in (meta_scoped["qualifications"] or "")
    assert "MBBS" in (meta_scoped["qualifications"] or "")
    assert meta_scoped["email"] == "clinic@nehapeds.in"
    assert meta_scoped["lat"] == 25.1518 and meta_scoped["lng"] == 75.8473

    db_file = tmp_path / "deep.db"
    shutil.copyfile(DEFAULT_DB_PATH, db_file)
    conn = sqlite3.connect(str(db_file))
    for tbl in ("CapabilityEvidence", "DoctorCapability", "OpdSlot", "FieldEvidence", "DoctorPrivateContact", "DoctorImage", "Doctor"):
        conn.execute(f"DELETE FROM {tbl}")
    conn.execute(
        """
        INSERT INTO Doctor (id, slug, fullName, normalizedName, city, imaNumber, verificationStatus, primarySpecialty, specialtyConfidence, lastVerifiedAt, createdAt, updatedAt)
        VALUES ('doc_dp', 'dr-neha-verma-kota', 'Dr. Neha Verma', 'neha verma', 'Kota', 'IMA-K-88', 'IMA_VERIFIED', 'general_medicine', 0.2, '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z')
        """
    )
    conn.commit()
    conn.close()

    def sx_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "url": "https://mymedisage.com/profile/dr-neha-verma",
                        "title": "Dr. Neha Verma Pediatrician Kota",
                        "content": "Pediatrician in Kota",
                    },
                    {
                        "url": "https://nehapeds.in/",
                        "title": "Dr. Neha Verma Child Care Talwandi Kota",
                        "content": "MBBS MD Pediatrics Talwandi Kota child fever care 0744 2411223",
                    },
                ]
            },
        )

    client = PoliteHttpClient(min_delay_s=0.0, check_robots=False, transport=httpx.MockTransport(sx_handler))
    client.min_delay_s = 0.0

    with (
        patch("collector.sources.searxng_search.is_safe_public_url", return_value=True),
        patch("collector.sources.searxng_search.enrich_from_public_website", return_value=meta_scoped),
        patch.dict("os.environ", {"ENABLE_SEARXNG": "true"}),
    ):
        stats = asyncio.run(deep_enrich_doctors_via_searxng("Kota", db_path=db_file, client=client, fetch_websites=True))
    assert stats["enriched"] == 1

    # Also test locality + centroid fallback without network
    conn = sqlite3.connect(str(db_file))
    conn.execute("UPDATE Doctor SET lat = NULL, lng = NULL, locality = NULL, address = '12 Vigyan Nagar, Kota' WHERE id = 'doc_dp'")
    conn.commit()
    conn.close()

    geo_stats = asyncio.run(enrich_geo_for_city("Kota", db_path=db_file, use_nominatim=False))
    assert geo_stats["locality_filled"] == 1
    assert geo_stats["centroid_matched"] == 1

    conn = sqlite3.connect(str(db_file))
    conn.row_factory = sqlite3.Row
    doc = conn.execute("SELECT * FROM Doctor WHERE id = 'doc_dp'").fetchone()
    slots = conn.execute("SELECT * FROM OpdSlot WHERE doctorId = 'doc_dp'").fetchall()
    caps = conn.execute("SELECT tag FROM DoctorCapability WHERE doctorId = 'doc_dp'").fetchall()
    conn.close()

    assert doc["primarySpecialty"] == "pediatrics"
    assert doc["websiteUrl"] == "https://nehapeds.in/"
    assert doc["email"] == "clinic@nehapeds.in"
    assert doc["locality"] == "Vigyan Nagar"
    assert doc["lat"] is not None
    assert len(slots) >= 6
    assert any(c["tag"] == "child_fever" for c in caps)
