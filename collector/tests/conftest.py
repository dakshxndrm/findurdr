"""Session-level pytest fixture to initialize v2 SQLite schema + starter doctors on clean CI checkouts."""

from __future__ import annotations

import sqlite3

import pytest

from collector.config import DEFAULT_DB_PATH
from collector.db_init import migrate_and_purge_sqlite
from collector.pipeline import normalize_batch, upsert_raw_doctors_v2
from collector.seed_kota import KOTA_STARTER_DOCTORS, _dict_to_raw_doctor


@pytest.fixture(scope="session", autouse=True)
def ensure_ci_sqlite_fixture() -> None:
    """Create and seed DEFAULT_DB_PATH if missing (e.g., fresh CI checkout without prisma/dev.db)."""
    needs_seed = not DEFAULT_DB_PATH.exists()
    if not needs_seed:
        try:
            conn = sqlite3.connect(str(DEFAULT_DB_PATH))
            count = conn.execute("SELECT count(*) FROM Doctor").fetchone()[0]
            conn.close()
            if count < 13:
                needs_seed = True
        except sqlite3.Error:
            needs_seed = True

    if not needs_seed:
        return

    migrate_and_purge_sqlite(DEFAULT_DB_PATH)
    raw_docs = [
        _dict_to_raw_doctor(dict(doc), doc["primarySpecialty"], "starter_sample")
        for doc in KOTA_STARTER_DOCTORS
    ]
    upsert_raw_doctors_v2(
        normalize_batch(raw_docs, "Kota"),
        city="Kota",
        specialty="All",
        source_used="starter_sample,hospital_roster",
        db_path=DEFAULT_DB_PATH,
    )
