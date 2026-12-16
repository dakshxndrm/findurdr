"""Monitoring alerts via optional ALERT_WEBHOOK_URL (v2 Section 10.3)."""

from __future__ import annotations

import json
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx

from collector.config import (
    DEFAULT_DB_PATH,
    GOOGLE_DAILY_REQUEST_CAP,
    GOOGLE_MONTHLY_BUDGET_USD,
)


def evaluate_alert_conditions(
    *,
    db_path: Path = DEFAULT_DB_PATH,
    queue_threshold: int = 50,
    stage_failed: str | None = None,
) -> list[dict[str, Any]]:
    """Return active alert dicts for stage failures, queue backlog, or >80% quota usage."""
    alerts: list[dict[str, Any]] = []
    if stage_failed:
        alerts.append({"severity": "critical", "code": "stage_failed", "message": stage_failed})

    if not db_path.exists():
        return alerts

    conn = sqlite3.connect(str(db_path))
    try:
        pending_cnt = int(
            conn.execute("SELECT count(*) FROM ReviewQueue WHERE status = 'PENDING'").fetchone()[0]
        )
        if pending_cnt > queue_threshold:
            alerts.append({
                "severity": "warning",
                "code": "review_queue_high",
                "message": f"ReviewQueue backlog {pending_cnt} exceeds threshold {queue_threshold}.",
            })

        now = datetime.now(timezone.utc)
        today = now.strftime("%Y-%m-%d")
        month_prefix = now.strftime("%Y-%m-")
        daily_cap = int(os.getenv("GOOGLE_DAILY_REQUEST_CAP", str(GOOGLE_DAILY_REQUEST_CAP)) or GOOGLE_DAILY_REQUEST_CAP)
        monthly_budget = float(os.getenv("GOOGLE_MONTHLY_BUDGET_USD", str(GOOGLE_MONTHLY_BUDGET_USD)) or GOOGLE_MONTHLY_BUDGET_USD)

        row_day = conn.execute("SELECT COALESCE(SUM(calls), 0) FROM ApiUsage WHERE date = ?", (today,)).fetchone()
        today_calls = int(row_day[0]) if row_day else 0
        if daily_cap > 0 and today_calls >= daily_cap * 0.8:
            alerts.append({
                "severity": "warning",
                "code": "google_daily_cap_80pct",
                "message": f"Daily Google API usage {today_calls}/{daily_cap} (>= 80%).",
            })

        row_month = conn.execute(
            "SELECT COALESCE(SUM(estCostUsd), 0) FROM ApiUsage WHERE date LIKE ?",
            (f"{month_prefix}%",),
        ).fetchone()
        month_cost = float(row_month[0]) if row_month else 0.0
        if monthly_budget > 0 and month_cost >= monthly_budget * 0.8:
            alerts.append({
                "severity": "warning",
                "code": "google_monthly_budget_80pct",
                "message": f"Monthly Google API spend ${month_cost:.2f}/${monthly_budget:.2f} (>= 80%).",
            })
    finally:
        conn.close()

    return alerts


async def dispatch_alerts(
    alerts: list[dict[str, Any]],
    webhook_url: str | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> bool:
    """Send alerts to ALERT_WEBHOOK_URL if configured; returns True when posted."""
    if not alerts:
        return False
    url = (webhook_url or os.getenv("ALERT_WEBHOOK_URL", "")).strip()
    if not url:
        return False
    async with httpx.AsyncClient(timeout=8.0, transport=transport) as client:
        resp = await client.post(
            url,
            json={
                "service": "findurdr-pipeline",
                "ts": datetime.now(timezone.utc).isoformat(),
                "alerts": alerts,
            },
        )
        return resp.status_code < 400


if __name__ == "__main__":
    print(json.dumps(evaluate_alert_conditions(), indent=2))
