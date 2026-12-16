"""Source & database healthcheck script (v2 Section 10.3)."""

from __future__ import annotations

import asyncio
import json
import os
import sqlite3
import sys
from pathlib import Path
from typing import Any

from collector.config import DEFAULT_DB_PATH, TAXONOMY_PATH
from collector.sources.base import load_sources_config
from collector.sources.google_places import search_place_candidates_for_doctor


async def run_healthcheck(
    *,
    db_path: Path = DEFAULT_DB_PATH,
    live_probe: bool = False,
) -> dict[str, Any]:
    """Verify DB schema, taxonomy, sources.yaml, and optionally probe enabled network sources."""
    checks: dict[str, dict[str, Any]] = {}
    all_ok = True

    # 1. Taxonomy check
    try:
        data = json.loads(TAXONOMY_PATH.read_text(encoding="utf-8"))
        spec_count = len(data.get("specialties", {}))
        checks["taxonomy"] = {"status": "PASS" if spec_count >= 20 else "FAIL", "specialties": spec_count}
        if spec_count < 20:
            all_ok = False
    except Exception as exc:
        checks["taxonomy"] = {"status": "FAIL", "error": str(exc)}
        all_ok = False

    # 2. SQLite schema & compliance check
    try:
        conn = sqlite3.connect(str(db_path))
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        required = {"Doctor", "DoctorPrivateContact", "PatientFeedback", "PipelineRun", "ApiUsage", "ReviewQueue"}
        missing = sorted(required - tables)
        has_hospital = "Hospital" in tables or "DoctorHospital" in tables
        doc_cols = {r[1] for r in conn.execute("PRAGMA table_info(Doctor)").fetchall()}
        google_only_cnt = conn.execute("SELECT count(*) FROM Doctor WHERE verificationStatus = 'GOOGLE_ONLY'").fetchone()[0]
        conn.close()

        ok = not missing and not has_hospital and "googlePlaceId" in doc_cols and google_only_cnt == 0
        checks["sqlite_schema"] = {
            "status": "PASS" if ok else "FAIL",
            "missingTables": missing,
            "hasForbiddenHospitalTables": has_hospital,
            "googleOnlyRows": google_only_cnt,
        }
        if not ok:
            all_ok = False
    except Exception as exc:
        checks["sqlite_schema"] = {"status": "FAIL", "error": str(exc)}
        all_ok = False

    # 3. Enabled sources check
    sources = load_sources_config()
    gp_cfg = sources.get("google_places")
    if gp_cfg and gp_cfg.enabled:
        has_key = bool(os.getenv("GOOGLE_PLACES_API_KEY", "").strip())
        if live_probe and has_key:
            try:
                cands = await search_place_candidates_for_doctor("Doctor Kota", max_results=1, db_path=db_path)
                checks["google_places"] = {"status": "PASS", "candidates": len(cands)}
            except Exception as exc:
                checks["google_places"] = {"status": "FAIL", "error": str(exc)}
                all_ok = False
        else:
            checks["google_places"] = {
                "status": "PASS" if has_key else "WARN_NO_KEY",
                "keyConfigured": has_key,
            }

    return {"overall": "PASS" if all_ok else "FAIL", "checks": checks}


def main() -> None:
    live_probe = "--live" in sys.argv
    res = asyncio.run(run_healthcheck(live_probe=live_probe))
    print(json.dumps(res, indent=2))
    if res["overall"] != "PASS":
        sys.exit(1)


if __name__ == "__main__":
    main()
