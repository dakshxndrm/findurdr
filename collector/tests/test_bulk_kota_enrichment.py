"""Offline unit tests for Bulk-First 4-Tier Kota Enrichment (Rosters, Govt, OSM, Batched SearXNG)."""

from __future__ import annotations

import asyncio
import json
import shutil
import sqlite3
from pathlib import Path

import httpx

from collector.config import DEFAULT_DB_PATH
from collector.enrich.llm_extract import RuleFallbackLLMClient
from collector.http_client import PoliteHttpClient
from collector.resolve.doctor_matcher import (
    merge_enrichment_into_existing_doctors,
    names_refer_to_same_doctor,
)
from collector.models import RawDoctor
from collector.sources.osm_enrich import enrich_doctors_from_osm
from collector.sources.searxng_search import (
    build_batch_or_query,
    enrich_doctors_via_searxng,
    hit_mentions_doctor,
)


def _seed_two_ima_doctors(tmp_path: Path) -> Path:
    db_file = tmp_path / "bulk_test.db"
    shutil.copyfile(DEFAULT_DB_PATH, db_file)
    conn = sqlite3.connect(str(db_file))
    for tbl in ("FieldEvidence", "OpdSlot", "DoctorPrivateContact", "ReviewQueue", "Doctor"):
        conn.execute(f"DELETE FROM {tbl}")
    conn.execute(
        """
        INSERT INTO Doctor (id, slug, fullName, normalizedName, city, imaNumber, verificationStatus, primarySpecialty, specialtyConfidence, lastVerifiedAt, createdAt, updatedAt)
        VALUES
          ('doc_aakash', 'dr-aakash-verma-kota', 'Dr. Aakash Verma', 'aakash verma', 'Kota', 'IMA-1', 'IMA_VERIFIED', 'general_medicine', 0.2, '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z'),
          ('doc_rangwala', 'dr-a-f-rangwala-kota', 'Dr. A. F. Rangwala', 'a f rangwala', 'Kota', 'IMA-2', 'IMA_VERIFIED', 'general_medicine', 0.2, '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z')
        """
    )
    conn.commit()
    conn.close()
    return db_file


def test_strict_name_matching_prevents_first_name_false_positives():
    assert names_refer_to_same_doctor("Dr. Aakash Verma", "Dr Aakash Verma") is True
    assert names_refer_to_same_doctor("Dr. A. F. Rangwala", "Dr A F Rangwala") is True
    assert names_refer_to_same_doctor("Dr. Aakash Verma", "Dr. Akash Parihar") is False

    assert hit_mentions_doctor("Dr. Aakash Verma", "Kota", "Dr. Akash Parihar Psychiatrist Kota", "Kota clinic") is False
    assert hit_mentions_doctor("Dr. A. F. Rangwala", "Kota", "Dr A F Rangwala MD Medicine Kota", "Talwandi Kota") is True


def test_roster_and_osm_merge_only_onto_existing_doctors(tmp_path: Path):
    db_file = _seed_two_ima_doctors(tmp_path)

    # Roster candidate: one matching IMA doctor, one non-matching doctor, one clinic-only name
    roster_cands = [
        RawDoctor(
            full_name="Dr. Aakash Verma",
            city="Kota",
            qualifications=["MBBS", "MD Medicine"],
            primary_specialty="general_medicine",
            specialty_confidence=0.95,
            hospital_name="Sudha Hospital",
            phone="+917442436000",
            source="hospital_roster",
            source_url="https://sudhahospitalkota.com/",
            confidence=0.85,
        ),
        RawDoctor(
            full_name="Dr. Someone Not In Db",
            city="Kota",
            source="hospital_roster",
        ),
        RawDoctor(
            full_name="Kota Ortho Clinic",
            city="Kota",
            source="hospital_roster",
        ),
    ]
    res = merge_enrichment_into_existing_doctors(roster_cands, "Kota", source_label="Hospital Roster", db_path=db_file)
    assert res["matched"] == 1
    assert res["skipped_unmatched"] == 2

    # OSM enrich matches Dr. A. F. Rangwala and skips clinic-only nodes
    async def fake_osm_fetch(**_kw):
        return [
            {"name": "Talwandi Clinic", "address": "Talwandi, Kota", "latitude": 25.15, "longitude": 75.84},
            {
                "name": "Dr. A. F. Rangwala",
                "address": "Gumanpura, Kota",
                "latitude": 25.17,
                "longitude": 75.85,
                "phone": "07442390011",
                "dataSources": [{"url": "https://osm.org/node/1"}],
            },
        ]

    osm_res = asyncio.run(enrich_doctors_from_osm("Kota", db_path=db_file, fetch_fn=fake_osm_fetch))
    assert osm_res["matched"] == 1
    assert osm_res["skippedClinics"] == 1

    conn = sqlite3.connect(str(db_file))
    conn.row_factory = sqlite3.Row
    assert conn.execute("SELECT count(*) FROM Doctor").fetchone()[0] == 2
    r1 = conn.execute("SELECT * FROM Doctor WHERE id = 'doc_aakash'").fetchone()
    assert json.loads(r1["qualificationsJson"]) == ["MBBS", "MD Medicine"]
    assert r1["clinicName"] == "Sudha Hospital"
    r2 = conn.execute("SELECT * FROM Doctor WHERE id = 'doc_rangwala'").fetchone()
    assert r2["locality"] == "Gumanpura"
    assert r2["phone"] == "+917442390011"
    conn.close()


def test_batched_or_query_and_resume_checkpoint(tmp_path: Path):
    db_file = _seed_two_ima_doctors(tmp_path)
    q = build_batch_or_query(["Dr. Aakash Verma", "Dr. A. F. Rangwala"], "Kota")
    assert '"Dr Aakash Verma" OR "Dr A F Rangwala" Kota' == q

    seen_queries: list[str] = []

    def sx_handler(request: httpx.Request) -> httpx.Response:
        seen_queries.append(request.url.params.get("q", ""))
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "url": "https://www.practo.com/kota/dr-aakash",
                        "title": "Dr. Aakash Verma - Practo",
                        "content": "Kota",
                    },
                    {
                        "url": "https://hospital.example.in/rangwala",
                        "title": "Dr. A F Rangwala Orthopedic Clinic Kota",
                        "content": "MS Orthopaedics in Talwandi, Kota. Desk: 0744 2401122",
                    },
                ]
            },
        )

    client = PoliteHttpClient(min_delay_s=0.0, check_robots=False, transport=httpx.MockTransport(sx_handler))
    client.min_delay_s = 0.0

    res1 = asyncio.run(
        enrich_doctors_via_searxng(
            "Kota",
            db_path=db_file,
            searxng_url="http://127.0.0.1:8080",
            client=client,
            fetch_websites=False,
            limit=10,
            group_size=4,
        )
    )
    assert res1["queries"] == 1
    assert res1["enriched"] == 1  # Only Dr. A. F. Rangwala matched (Practo was excluded)

    # Second run skips both already-attempted doctors cleanly!
    res2 = asyncio.run(
        enrich_doctors_via_searxng(
            "Kota",
            db_path=db_file,
            searxng_url="http://127.0.0.1:8080",
            client=client,
            fetch_websites=False,
            limit=10,
            group_size=4,
        )
    )
    assert res2["in"] == 0
    assert res2["queries"] == 0
