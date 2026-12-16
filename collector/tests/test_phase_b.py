"""Phase B verification tests: 10-row Gold Set CSV import, 0.95 confidence evidence, override & opt-out."""

from __future__ import annotations

import shutil
import sqlite3
from pathlib import Path

from collector.config import DEFAULT_DB_PATH, ROOT_DIR
from collector.sources.manual_import import hash_identifier, import_gold_set_to_sqlite, parse_opd_timings


SAMPLE_CSV = ROOT_DIR / "collector" / "templates" / "sample_kota_gold_set.csv"


def _copy_empty_schema_db(tmp_path: Path) -> Path:
    db_copy = tmp_path / "test_phase_b.db"
    shutil.copyfile(DEFAULT_DB_PATH, db_copy)
    conn = sqlite3.connect(str(db_copy))
    for tbl in ("CapabilityEvidence", "DoctorCapability", "OpdSlot", "FieldEvidence", "DoctorPrivateContact", "PatientFeedback", "Review", "DoctorImage", "DoctorScore", "Doctor", "OptOutRegistry"):
        conn.execute(f"DELETE FROM {tbl}")
    conn.commit()
    conn.close()
    return db_copy


def test_parse_opd_timings():
    slots = parse_opd_timings("Mon-Sat 10:00-14:00, 17:30-20:00; Sun 10:00-12:00")
    assert len(slots) == 6 * 2 + 1
    assert slots[0].start_min == 600
    assert slots[0].end_min == 840


def test_10_row_gold_set_import_and_override(tmp_path: Path):
    db = _copy_empty_schema_db(tmp_path)

    # Seed a low-confidence Google-only doctor that should be overridden by the CSV row
    conn = sqlite3.connect(str(db))
    conn.execute(
        """
        INSERT INTO Doctor (id, slug, fullName, normalizedName, city, primarySpecialty, specialtyConfidence, verificationStatus, phone, lastVerifiedAt, createdAt, updatedAt)
        VALUES ('doc_low', 'dr-rajesh-sharma-kota', 'Dr. Rajesh Sharma', 'rajesh sharma', 'Kota', 'general_medicine', 0.3, 'UNVERIFIED', '+917442436012', '2026-12-14T00:00:00Z', '2026-12-14T00:00:00Z', '2026-12-14T00:00:00Z')
        """
    )
    conn.commit()
    conn.close()

    stats = import_gold_set_to_sqlite(SAMPLE_CSV, city="Kota", db_path=db)
    assert stats["updated"] == 1
    assert stats["imported"] == 9

    conn = sqlite3.connect(str(db))
    conn.row_factory = sqlite3.Row
    doc = conn.execute("SELECT * FROM Doctor WHERE id = 'doc_low'").fetchone()
    assert doc["primarySpecialty"] == "orthopedics"
    assert doc["nmcRegNo"] == "RMC-21401"
    assert doc["verificationStatus"] == "NMC_VERIFIED"

    ev_rows = conn.execute("SELECT * FROM FieldEvidence WHERE doctorId = 'doc_low' AND source = 'manual'").fetchall()
    assert len(ev_rows) >= 5
    assert all(r["confidence"] == 0.95 for r in ev_rows)

    opd_count = conn.execute("SELECT count(*) FROM OpdSlot WHERE doctorId = 'doc_low'").fetchone()[0]
    assert opd_count == 12
    conn.close()


def test_opt_out_prevents_reingest(tmp_path: Path):
    db = _copy_empty_schema_db(tmp_path)
    conn = sqlite3.connect(str(db))
    conn.execute(
        "INSERT INTO OptOutRegistry (id, nmcRegHash, reason) VALUES ('opt1', ?, 'Doctor requested removal')",
        (hash_identifier("RMC-21401"),),
    )
    conn.commit()
    conn.close()

    stats = import_gold_set_to_sqlite(SAMPLE_CSV, city="Kota", db_path=db)
    assert stats["skipped_opted_out"] == 1
    assert stats["imported"] == 9
