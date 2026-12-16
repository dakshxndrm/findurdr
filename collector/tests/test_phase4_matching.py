"""Phase 4 tests: Google match scoring, thresholds, place_id-only persistence, uncertain queue, and LLM assist."""

from __future__ import annotations

import asyncio
import json
import shutil
import sqlite3
from pathlib import Path

from collector.config import DEFAULT_DB_PATH
from collector.resolve.google_matcher import (
    ScoredCandidate,
    decide_place_match,
    match_spine_doctors_to_places,
    score_place_candidate,
)


def _empty_db(tmp_path: Path) -> Path:
    db_file = tmp_path / "phase4.db"
    shutil.copyfile(DEFAULT_DB_PATH, db_file)
    conn = sqlite3.connect(str(db_file))
    for tbl in (
        "CapabilityEvidence", "DoctorCapability", "OpdSlot", "FieldEvidence",
        "DoctorPrivateContact", "PatientFeedback", "Review", "DoctorImage",
        "DoctorScore", "ReviewQueue", "Doctor", "OptOutRegistry",
    ):
        conn.execute(f"DELETE FROM {tbl}")
    conn.commit()
    conn.close()
    return db_file


def test_google_match_scoring_thresholds_and_tie_gap():
    strong_cand = {
        "placeId": "ChIJStrong1",
        "ephemeralName": "Dr. Rajesh Sharma Orthopedic Clinic",
        "ephemeralAddress": "11-A Talwandi, Kota, Rajasthan",
        "ephemeralPrimaryType": "Orthopedic surgeon",
        "ephemeralTypes": ["doctor", "health"],
    }
    weak_cand = {
        "placeId": "ChIJWeak2",
        "ephemeralName": "Sharma General Store",
        "ephemeralAddress": "Kota, Rajasthan",
        "ephemeralPrimaryType": "Store",
        "ephemeralTypes": ["store"],
    }

    s1 = score_place_candidate("Dr. Rajesh Sharma", "Kota", strong_cand, specialty_key="orthopedics", locality="Talwandi")
    s2 = score_place_candidate("Dr. Rajesh Sharma", "Kota", weak_cand, specialty_key="orthopedics", locality="Talwandi")
    assert s1 >= 0.85
    assert s2 < 0.60

    decision, best = decide_place_match([
        ScoredCandidate("ChIJStrong1", s1, strong_cand["ephemeralName"], "Orthopedic surgeon", strong_cand["ephemeralAddress"]),
        ScoredCandidate("ChIJWeak2", s2, weak_cand["ephemeralName"], "Store", weak_cand["ephemeralAddress"]),
    ])
    assert decision == "AUTO_LINK"
    assert best is not None and best.place_id == "ChIJStrong1"

    # Tie gap < 0.15 forces UNCERTAIN
    decision_tie, _ = decide_place_match([
        ScoredCandidate("ChIJ_A", 0.88, "Dr. A", "doctor", "Kota"),
        ScoredCandidate("ChIJ_B", 0.82, "Dr. A Clinic", "doctor", "Kota"),
    ])
    assert decision_tie == "UNCERTAIN"


def test_match_spine_doctors_persists_only_place_id_and_queues_uncertain(tmp_path: Path):
    db_file = _empty_db(tmp_path)
    conn = sqlite3.connect(str(db_file))
    conn.execute(
        """
        INSERT INTO Doctor (id, slug, fullName, normalizedName, city, imaNumber, verificationStatus, primarySpecialty, specialtyConfidence, lastVerifiedAt, createdAt, updatedAt)
        VALUES
          ('doc_clear', 'dr-rajesh-sharma-kota', 'Dr. Rajesh Sharma', 'rajesh sharma', 'Kota', 'IMA-1', 'IMA_VERIFIED', 'general_medicine', 0.2, '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z'),
          ('doc_ambig', 'dr-amit-gupta-kota', 'Dr. Amit Gupta', 'amit gupta', 'Kota', 'IMA-2', 'IMA_VERIFIED', 'general_medicine', 0.2, '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z'),
          ('doc_none', 'dr-unknown-xyz-kota', 'Dr. Unknown Xyz', 'unknown xyz', 'Kota', 'IMA-3', 'IMA_VERIFIED', 'general_medicine', 0.2, '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z')
        """
    )
    conn.commit()
    conn.close()

    async def fake_search(query: str, max_results: int = 5, db_path: Path = db_file):
        del max_results, db_path
        if "Rajesh Sharma" in query:
            return [{
                "placeId": "ChIJ_RAJESH_ORTHO",
                "ephemeralName": "Dr. Rajesh Sharma Orthopedic Clinic",
                "ephemeralAddress": "Talwandi, Kota, Rajasthan",
                "ephemeralPrimaryType": "Orthopedic clinic",
                "ephemeralTypes": ["doctor"],
            }]
        if "Amit Gupta" in query:
            return [
                {
                    "placeId": "ChIJ_AMIT_1",
                    "ephemeralName": "Gupta Medical Clinic",
                    "ephemeralAddress": "Kota, Rajasthan",
                    "ephemeralPrimaryType": "Clinic",
                    "ephemeralTypes": ["medical_clinic"],
                },
                {
                    "placeId": "ChIJ_AMIT_2",
                    "ephemeralName": "Dr. Amit Dental Care",
                    "ephemeralAddress": "Kota, Rajasthan",
                    "ephemeralPrimaryType": "Dentist",
                    "ephemeralTypes": ["dentist"],
                },
            ]
        return []

    stats = asyncio.run(
        match_spine_doctors_to_places("Kota", db_path=db_file, search_fn=fake_search, use_llm_assist=False)
    )
    assert stats["matched"] == 1
    assert stats["queued"] == 1
    assert stats["needs_call"] == 1

    conn = sqlite3.connect(str(db_file))
    conn.row_factory = sqlite3.Row
    rajesh = conn.execute("SELECT * FROM Doctor WHERE id = 'doc_clear'").fetchone()
    assert rajesh["googlePlaceId"] == "ChIJ_RAJESH_ORTHO"
    assert rajesh["primarySpecialty"] == "orthopedics"  # Inferred cleanly from ephemeral name/type!
    assert rajesh["address"] is None  # Google address NOT persisted
    assert rajesh["phone"] is None    # Google phone NOT persisted

    rq_ambig = conn.execute("SELECT reason, note FROM ReviewQueue WHERE doctorId = 'doc_ambig'").fetchone()
    assert rq_ambig["reason"] == "place_match_uncertain"
    assert "ChIJ_AMIT_1" in json.loads(rq_ambig["note"])["candidates"]

    rq_none = conn.execute("SELECT reason FROM ReviewQueue WHERE doctorId = 'doc_none'").fetchone()
    assert rq_none["reason"] == "needs_clinic_info"
    conn.close()
