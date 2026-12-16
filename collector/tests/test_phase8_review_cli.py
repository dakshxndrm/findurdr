"""Phase 8 tests: review_cli edit & queue resolution."""

from __future__ import annotations

import shutil
import sqlite3
from pathlib import Path

from collector.config import DEFAULT_DB_PATH
from collector.review_cli import edit_doctor_from_cli


def test_review_cli_edit_resolves_needs_call(tmp_path: Path):
    db_file = tmp_path / "phase8.db"
    shutil.copyfile(DEFAULT_DB_PATH, db_file)

    conn = sqlite3.connect(str(db_file))
    conn.execute("DELETE FROM ReviewQueue")
    conn.execute("DELETE FROM Doctor")
    conn.execute(
        """
        INSERT INTO Doctor (id, slug, fullName, normalizedName, city, imaNumber, verificationStatus, primarySpecialty, specialtyConfidence, lastVerifiedAt, createdAt, updatedAt)
        VALUES ('doc_call', 'dr-call-kota', 'Dr. Call Test', 'call test', 'Kota', 'IMA-KOT-9', 'IMA_VERIFIED', 'general_medicine', 0.2, '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z')
        """
    )
    conn.execute(
        "INSERT INTO ReviewQueue (id, doctorId, reason, status, createdAt) VALUES ('rq_1', 'doc_call', 'needs_call', 'PENDING', '2026-12-15T00:00:00Z')"
    )
    conn.commit()
    conn.close()

    res = edit_doctor_from_cli(
        "doc_call",
        clinic_phone="07442436012",
        specialty="orthopedics",
        place_id="ChIJVerified123",
        clinic_name="Sharma Ortho Clinic",
        resolve_queue_id="rq_1",
        db_path=db_file,
    )
    assert res["updated"] is True

    conn = sqlite3.connect(str(db_file))
    conn.row_factory = sqlite3.Row
    doc = conn.execute("SELECT * FROM Doctor WHERE id = 'doc_call'").fetchone()
    assert doc["phone"] == "+917442436012"
    assert doc["primarySpecialty"] == "orthopedics"
    assert doc["googlePlaceId"] == "ChIJVerified123"
    assert doc["clinicName"] == "Sharma Ortho Clinic"
    rq = conn.execute("SELECT status FROM ReviewQueue WHERE id = 'rq_1'").fetchone()
    assert rq["status"] == "APPROVED"
    conn.close()
