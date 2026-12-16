"""Phase C verification tests: normalize, dedupe, merge, validators, completeness, quality report."""

from __future__ import annotations

import shutil
import sqlite3
from pathlib import Path

from collector.config import DEFAULT_DB_PATH
from collector.models import OpdTiming, RawDoctor
from collector.quality.completeness import compute_profile_completeness
from collector.quality.report import generate_data_quality_report
from collector.quality.validators import validate_doctors
from collector.resolve.dedupe import compute_match_score, group_duplicates
from collector.resolve.merge import merge_doctor_group
from collector.resolve.normalize import normalize_name, normalize_phone_e164


def test_normalize_names_devanagari_and_phones():
    assert normalize_name("Dr. R.K. Sharma, MBBS MS") == "r k sharma"
    assert normalize_name("डॉ. राजेश शर्मा") == "rajesh sharma"
    assert normalize_phone_e164("07442436012") == "+917442436012"
    assert normalize_phone_e164("9829012345") == "+919829012345"
    assert normalize_phone_e164("not-a-phone") is None


def test_dedupe_merges_same_person_and_separates_same_surname():
    gp = RawDoctor(
        temp_id="gp1",
        full_name="Dr. Rajesh Sharma",
        city="Kota",
        phone="+917442436012",
        lat=25.1518,
        lng=75.8473,
        primary_specialty="general_medicine",
        source="google_places",
        confidence=0.5,
    )
    hosp = RawDoctor(
        temp_id="h1",
        full_name="Dr Rajesh Sharma, MS Ortho",
        city="Kota",
        phone="+917442436012",
        lat=25.1519,
        lng=75.8474,
        primary_specialty="orthopedics",
        qualifications=["MBBS", "MS Ortho"],
        hospital_name="Sudha Hospital",
        source="hospital_roster",
        confidence=0.85,
    )
    other = RawDoctor(
        temp_id="o1",
        full_name="Dr. Neha Sharma",
        city="Kota",
        phone="+917442439999",
        primary_specialty="dermatology",
        source="google_places",
        confidence=0.5,
    )

    assert compute_match_score(gp, hosp) >= 0.8
    assert compute_match_score(gp, other) < 0.5

    res = group_duplicates([gp, hosp, other])
    assert len(res.groups) == 2


def test_merge_respects_source_priority_and_logs_evidence():
    low = RawDoctor(
        temp_id="g1",
        full_name="Dr. Rajesh Sharma",
        city="Kota",
        primary_specialty="general_medicine",
        qualifications=["Fake Review Degree"],
        source="google_places",
        confidence=0.5,
    )
    high = RawDoctor(
        temp_id="m1",
        full_name="Dr. Rajesh Sharma",
        city="Kota",
        primary_specialty="orthopedics",
        qualifications=["MBBS", "MS Ortho"],
        source="nmc",
        confidence=0.95,
    )

    merged, merged_ids = merge_doctor_group([low, high])
    assert merged.primary_specialty == "orthopedics"
    assert merged.qualifications == ["MBBS", "MS Ortho"]
    assert merged_ids == ["g1"]
    assert any(e.field == "primarySpecialty" and e.value == "general_medicine" for e in merged.evidence)


def test_validators_and_completeness_and_report(tmp_path: Path):
    good = RawDoctor(
        full_name="Dr. Arvind Mathur",
        city="Kota",
        address="10-A Talwandi, Kota",
        lat=25.1506,
        lng=75.8462,
        phone="9829012345",
        primary_specialty="cardiology",
        qualifications=["MBBS", "DM Cardiology"],
        verification_status="NMC_VERIFIED",
        nmc_reg_no="RMC-19842",
        website_url="https://www.kotaheart.com",
        hospital_name="Kota Heart Institute",
        opd_slots=[
            OpdTiming(day_of_week=1, start_min=600, end_min=840),
            OpdTiming(day_of_week=2, start_min=840, end_min=600),  # invalid: end <= start
        ],
    )
    biz = RawDoctor(
        full_name="Kota Ortho Clinic",
        city="Kota",
        phone="invalid",
        lat=26.9,  # > 25km outside Kota
        lng=75.8,
        qualifications=["XYZ-UNKNOWN"],
    )
    bad = RawDoctor(full_name="", city="Kota")

    out = validate_doctors([good, biz, bad], city="Kota")
    assert out.rejected_count == 1
    assert len(out.accepted) == 2
    assert len(out.accepted[0].opd_slots) == 1
    assert out.accepted[1].phone is None
    reasons = {f[1] for f in out.flags}
    assert "needs_doctor_name" in reasons
    assert "out_of_city_bounds" in reasons
    assert "unknown_qualification" in reasons

    comp = compute_profile_completeness(out.accepted[0])
    assert comp == 0.95  # missing only image (0.05)

    report_path = generate_data_quality_report("Kota", db_path=DEFAULT_DB_PATH, reports_dir=tmp_path)
    assert report_path.exists()
    content = report_path.read_text(encoding="utf-8")
    assert "Data Quality Report — Kota" in content
    assert "Verification Status Breakdown" in content
