"""Phase A verification tests: taxonomy schema, Pydantic models, config, and v2 DB migration."""

from __future__ import annotations

import sqlite3
from collector.config import DEFAULT_DB_PATH, get_city_config, load_taxonomy
from collector.models import FieldEvidenceItem, OpdTiming, RawDoctor, ReviewExtraction, RosterDoctor


REQUIRED_SPECIALTIES = {
    "general_medicine",
    "cardiology",
    "orthopedics",
    "dermatology",
    "pediatrics",
    "gynecology_obstetrics",
    "ent",
    "dentistry",
    "ophthalmology",
    "neurology",
    "gastroenterology",
    "urology",
    "psychiatry",
    "pulmonology",
    "endocrinology",
    "nephrology",
    "general_surgery",
    "oncology",
    "physiotherapy",
    "ayush",
}


def test_taxonomy_has_all_required_specialties_and_valid_refs():
    tax = load_taxonomy()
    specs = tax["specialties"]
    assert REQUIRED_SPECIALTIES.issubset(set(specs.keys()))

    for key, spec in specs.items():
        assert spec["label"]
        assert len(spec["degrees"]) >= 1
        for cond_key in spec.get("conditions", []):
            assert cond_key in tax["conditions"], f"{key} references missing condition {cond_key}"
        for proc_key in spec.get("procedures", []):
            assert proc_key in tax["procedures"], f"{key} references missing procedure {proc_key}"


def test_pydantic_models_and_city_config():
    kota = get_city_config("Kota, Rajasthan")
    assert kota.key == "kota"
    assert "Talwandi" in kota.localities

    doc = RawDoctor(
        full_name="Dr. Rajesh Sharma",
        city="Kota",
        opd_slots=[OpdTiming(day_of_week=1, start_min=600, end_min=840, source="hospital_site")],
        evidence=[FieldEvidenceItem(field="primarySpecialty", value="orthopedics", source="nmc", confidence=0.95)],
    )
    assert doc.opd_slots[0].end_min == 840

    rev = ReviewExtraction(review_id="r1", conditions=["knee_pain"], sentiment="positive", quote="Good knee care")
    assert rev.conditions == ["knee_pain"]

    roster = RosterDoctor(full_name="Dr. Arvind Mathur", source_snippet="Dr. Arvind Mathur, DM Cardiology")
    assert roster.full_name == "Dr. Arvind Mathur"


def test_v2_sqlite_schema_and_preserved_records():
    conn = sqlite3.connect(str(DEFAULT_DB_PATH))
    tables = {
        row[0]
        for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
    }
    expected_tables = {
        "Doctor",
        "DoctorPrivateContact",
        "OpdSlot",
        "FieldEvidence",
        "DoctorCapability",
        "CapabilityEvidence",
        "Review",
        "PatientFeedback",
        "DoctorImage",
        "DoctorScore",
        "ReviewQueue",
        "OptOutRegistry",
        "PipelineRun",
        "ApiUsage",
    }
    assert expected_tables.issubset(tables)
    assert "Hospital" not in tables
    assert "DoctorHospital" not in tables
    doc_count = conn.execute("SELECT count(*) FROM Doctor").fetchone()[0]
    google_only_count = conn.execute(
        "SELECT count(*) FROM Doctor WHERE verificationStatus = 'GOOGLE_ONLY'"
    ).fetchone()[0]
    assert doc_count >= 13
    assert google_only_count == 0
    conn.close()
