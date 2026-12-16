"""Phase D-F verification tests: NMC adapter, Hospital roster grounding, Specialty resolver, Review Intelligence."""

from __future__ import annotations

import asyncio
from pathlib import Path

from collector.enrich.llm_extract import RuleFallbackLLMClient
from collector.enrich.review_summarizer import analyze_reviews, detect_review_language
from collector.enrich.specialty_resolver import resolve_specialty
from collector.models import ReviewExtraction, RosterDoctor
from collector.sources.hospital_roster import extract_roster_from_html, filter_grounded_roster_doctor
from collector.sources.nmc_register import NmcRegisterAdapter


def test_nmc_adapter_matches_and_detects_ambiguity(tmp_path: Path):
    adapter = NmcRegisterAdapter(cache_path=tmp_path / "nmc_cache.json")
    unique = adapter.evaluate_candidates(
        "Dr. Rajesh Sharma",
        "Rajasthan",
        [
            {
                "reg_no": "RMC-21401",
                "council_name": "Rajasthan Medical Council",
                "full_name": "Rajesh Sharma",
                "qualifications": ["MBBS", "MS Ortho"],
                "state": "Rajasthan",
            }
        ],
    )
    assert unique.status == "VERIFIED"
    assert unique.match is not None
    assert unique.match.reg_no == "RMC-21401"

    ambig = adapter.evaluate_candidates(
        "Dr. Rajesh Sharma",
        "Rajasthan",
        [
            {"reg_no": "RMC-1", "council_name": "Rajasthan Medical Council", "full_name": "Rajesh Sharma", "state": "Rajasthan"},
            {"reg_no": "RMC-2", "council_name": "Rajasthan Medical Council", "full_name": "Dr. Rajesh Sharma", "state": "Rajasthan"},
        ],
    )
    assert ambig.status == "AMBIGUOUS"


def test_hospital_roster_grounding_rejects_ungrounded_fields():
    hallucinated = RosterDoctor(
        full_name="Dr. Arvind Mathur",
        department="Neurology",  # Not in snippet!
        qualifications=["DM Cardiology", "PhD Mars"],  # PhD Mars not in snippet!
        source_snippet="Dr. Arvind Mathur, Senior Consultant Cardiology (DM Cardiology)",
    )
    cleaned = filter_grounded_roster_doctor(hallucinated)
    assert cleaned is not None
    assert cleaned.department is None
    assert cleaned.qualifications == ["DM Cardiology"]

    html = """
    <html><body>
      <h2>Our Medical Team</h2>
      <p>Dr. Anjali Singhania - MBBS, MS OBG - Gynecology &amp; Obstetrics</p>
    </body></html>
    """
    docs = asyncio.run(
        extract_roster_from_html(
            html=html,
            hospital_name="Maitri Hospital",
            city="Kota",
            locality="Talwandi",
            source_url="https://maitrihospital.com/",
            llm_client=RuleFallbackLLMClient(),
        )
    )
    assert len(docs) == 1
    assert docs[0].full_name == "Dr. Anjali Singhania"
    assert "MS OBG" in docs[0].qualifications


def test_specialty_resolver_hierarchy_and_mbbs_only_rule():
    # MBBS-only must stay general_medicine, never a specialist
    mbbs = resolve_specialty(qualifications=["MBBS"], google_category="Cardiology")
    assert mbbs.primary_specialty == "general_medicine"
    assert mbbs.confidence == 0.95

    # Degree (0.95) beats Google category (0.30)
    ortho = resolve_specialty(qualifications=["MBBS", "MS Ortho"], google_category="General Physician")
    assert ortho.primary_specialty == "orthopedics"

    # Conflict between two >= 0.60 sources
    conflict = resolve_specialty(
        qualifications=["MBBS", "MD Dermatology"],
        hospital_department="Cardiology",
    )
    assert conflict.conflict is True
    assert conflict.primary_specialty == "dermatology"


def test_review_summarizer_grounding_threshold_and_cold_start():
    assert detect_review_language("Bahut accha ilaj kiya ghutne ke dard ka") == "hinglish"

    reviews = [
        {"id": "r1", "rating": 5.0, "text": "Great for knee pain and knee replacement recovery. Listens patiently."},
        {"id": "r2", "rating": 5.0, "text": "Consulted for knee pain last month, very clear explanation."},
        {"id": "r3", "rating": 5.0, "text": "Good"},  # < 15 chars, filtered
    ]
    # Enforce mentionCount >= 2 for capability badges
    res = analyze_reviews(reviews, "Dr. Rajesh Sharma", "orthopedics", min_mentions_for_badge=2, total_review_count=3)
    tags = {c["tag"] for c in res["capabilities"]}
    assert "knee_pain" in tags
    assert "knee_replacement" not in tags  # only 1 mention!
    assert res["isColdStart"] is True  # < 5 total reviews

    # Ungrounded LLM quote must be dropped
    bad_llm = [
        ReviewExtraction(
            review_id="r1",
            conditions=["acne_scars"],
            sentiment="positive",
            quote="Completely fabricated quote not in review text",
        )
    ]
    res_bad = analyze_reviews([reviews[0]], "Dr. Test", "dermatology", min_mentions_for_badge=1, llm_extractions=bad_llm)
    assert len(res_bad["capabilities"]) == 0
