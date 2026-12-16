"""Phase 7 tests: completeness excluding Google fields, healthcheck, alert thresholds, and data quality report."""

from __future__ import annotations

import asyncio
import shutil
import sqlite3
from pathlib import Path
from unittest.mock import patch

import httpx

from collector.alerts import dispatch_alerts, evaluate_alert_conditions
from collector.config import DEFAULT_DB_PATH
from collector.healthcheck import run_healthcheck
from collector.models import RawDoctor, RawImage
from collector.quality.completeness import compute_profile_completeness
from collector.quality.report import generate_data_quality_report


def test_completeness_excludes_google_only_fields():
    google_doc = RawDoctor(
        full_name="Dr. Google",
        city="Kota",
        primary_specialty="orthopedics",
        phone="+919999900000",
        address="Google Addr",
        lat=25.15,
        lng=75.84,
        images=[RawImage(url="/api/photo?name=places/1/photos/2", source="google_places")],
        source="google_places_match",
    )
    # Only full_name (0.10) + specialty (0.15) count; Google phone/addr/images excluded
    assert compute_profile_completeness(google_doc) == 0.25


def test_healthcheck_and_alerts_and_report(tmp_path: Path):
    db_file = tmp_path / "phase7.db"
    shutil.copyfile(DEFAULT_DB_PATH, db_file)

    hc = asyncio.run(run_healthcheck(db_path=db_file, live_probe=False))
    assert hc["overall"] == "PASS"
    assert hc["checks"]["sqlite_schema"]["status"] == "PASS"

    # Trigger >80% daily cap alert
    conn = sqlite3.connect(str(db_file))
    from datetime import datetime, timezone
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    conn.execute("INSERT OR REPLACE INTO ApiUsage (date, api, calls, estCostUsd) VALUES (?, 'google_places', 170, 5.44)", (today,))
    conn.commit()
    conn.close()

    with patch.dict("os.environ", {"GOOGLE_DAILY_REQUEST_CAP": "200", "GOOGLE_MONTHLY_BUDGET_USD": "20.0"}):
        alerts = evaluate_alert_conditions(db_path=db_file, stage_failed="match crashed")
    codes = {a["code"] for a in alerts}
    assert "stage_failed" in codes
    assert "google_daily_cap_80pct" in codes

    sent_payloads = []
    def webhook_handler(request: httpx.Request) -> httpx.Response:
        sent_payloads.append(request.content.decode("utf-8"))
        return httpx.Response(200, text="ok")

    ok = asyncio.run(
        dispatch_alerts(
            alerts,
            webhook_url="https://hooks.example.com/alert",
            transport=httpx.MockTransport(webhook_handler),
        )
    )
    assert ok is True
    assert len(sent_payloads) == 1

    rpt = generate_data_quality_report("Kota", db_path=db_file, reports_dir=tmp_path)
    txt = rpt.read_text(encoding="utf-8")
    assert "Monthly Google API Usage" in txt
    assert "IMA Verified" in txt
