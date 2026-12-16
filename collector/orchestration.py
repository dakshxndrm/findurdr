"""Pipeline orchestration reliability helpers: PipelineRun, checkpointing, JSONL logs, dead-letter, dry-run."""

from __future__ import annotations

import json
import os
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, TypeVar

from collector.config import (
    DEFAULT_DB_PATH,
    GOOGLE_DAILY_REQUEST_CAP,
    GOOGLE_MONTHLY_BUDGET_USD,
    LOGS_DIR,
    PIPELINE_STATE_PATH,
    get_city_config,
)
from collector.quality.review_queue import push_review_queue_item
from collector.sources.base import load_sources_config
from collector.sources.google_places import ESTIMATED_TEXT_SEARCH_COST_USD


T = TypeVar("T")


def log_pipeline_event(
    event: str,
    *,
    city: str,
    stage: str | None = None,
    payload: dict[str, Any] | None = None,
    logs_dir: Path = LOGS_DIR,
) -> Path:
    """Append a structured JSON line to logs/pipeline-YYYYMMDD.jsonl."""
    logs_dir.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc)
    log_path = logs_dir / f"pipeline-{now.strftime('%Y%m%d')}.jsonl"
    record = {
        "ts": now.isoformat(),
        "event": event,
        "city": city,
        "stage": stage,
        **(payload or {}),
    }
    with log_path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(record, default=str) + "\n")
    return log_path


def record_pipeline_run_start(
    city: str,
    stage: str,
    db_path: Path = DEFAULT_DB_PATH,
) -> str:
    run_id = f"run_{uuid.uuid4().hex[:12]}"
    if not db_path.exists():
        return run_id
    now_iso = datetime.now(timezone.utc).isoformat()
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS PipelineRun (
                id TEXT PRIMARY KEY,
                city TEXT NOT NULL,
                stage TEXT NOT NULL,
                status TEXT NOT NULL,
                inCount INTEGER NOT NULL DEFAULT 0,
                outCount INTEGER NOT NULL DEFAULT 0,
                skippedCount INTEGER NOT NULL DEFAULT 0,
                flaggedCount INTEGER NOT NULL DEFAULT 0,
                error TEXT,
                startedAt TEXT NOT NULL,
                finishedAt TEXT
            )
            """
        )
        conn.execute(
            "INSERT INTO PipelineRun (id, city, stage, status, startedAt) VALUES (?, ?, ?, 'RUNNING', ?)",
            (run_id, city, stage, now_iso),
        )
        conn.commit()
    finally:
        conn.close()
    return run_id


def record_pipeline_run_finish(
    run_id: str,
    *,
    status: str,
    in_count: int = 0,
    out_count: int = 0,
    skipped_count: int = 0,
    flagged_count: int = 0,
    error: str | None = None,
    db_path: Path = DEFAULT_DB_PATH,
) -> None:
    if not db_path.exists():
        return
    now_iso = datetime.now(timezone.utc).isoformat()
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute(
            """
            UPDATE PipelineRun SET
                status = ?,
                inCount = ?,
                outCount = ?,
                skippedCount = ?,
                flaggedCount = ?,
                error = ?,
                finishedAt = ?
            WHERE id = ?
            """,
            (status, in_count, out_count, skipped_count, flagged_count, error, now_iso, run_id),
        )
        conn.commit()
    finally:
        conn.close()


def execute_with_dead_letter(
    doctor_id: str,
    fn: Callable[[], T],
    *,
    attempts: int = 3,
    db_path: Path = DEFAULT_DB_PATH,
) -> T | None:
    """Try `fn` up to 3 times; on repeated failure push record to ReviewQueue(reason='pipeline_error')."""
    last_err: Exception | None = None
    for _ in range(max(1, attempts)):
        try:
            return fn()
        except Exception as exc:
            last_err = exc
    push_review_queue_item(
        doctor_id=doctor_id,
        reason="pipeline_error",
        note=f"Failed after {attempts} attempts: {type(last_err).__name__}: {last_err}",
        db_path=db_path,
    )
    return None


def _read_state(state_path: Path) -> dict[str, Any]:
    if not state_path.exists():
        return {}
    try:
        return json.loads(state_path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def load_stage_checkpoint(city: str, state_path: Path = PIPELINE_STATE_PATH) -> set[str]:
    state = _read_state(state_path)
    city_entry = state.get(city.split(",")[0].strip().lower()) or {}
    return set(city_entry.get("completedStages") or [])


def save_stage_checkpoint(
    city: str,
    completed_stage: str,
    stage_log: dict[str, Any],
    state_path: Path = PIPELINE_STATE_PATH,
) -> None:
    state = _read_state(state_path)
    key = city.split(",")[0].strip().lower()
    entry = state.get(key) or {"stages": {}, "completedStages": []}
    entry.setdefault("stages", {})[completed_stage] = stage_log
    completed = list(dict.fromkeys([*(entry.get("completedStages") or []), completed_stage]))
    entry["completedStages"] = completed
    entry["updatedAt"] = datetime.now(timezone.utc).isoformat()
    state[key] = entry
    state_path.write_text(json.dumps(state, indent=2), encoding="utf-8")


def clear_stage_checkpoint(city: str, state_path: Path = PIPELINE_STATE_PATH) -> None:
    state = _read_state(state_path)
    key = city.split(",")[0].strip().lower()
    if key in state:
        state[key]["completedStages"] = []
        state_path.write_text(json.dumps(state, indent=2), encoding="utf-8")


def build_dry_run_plan(
    city: str,
    stages: tuple[str, ...],
    db_path: Path = DEFAULT_DB_PATH,
) -> dict[str, Any]:
    """Build execution plan & estimated API cost with zero network calls."""
    cfg = get_city_config(city)
    sources = load_sources_config()
    city_clean = cfg.display_name.split(",")[0].strip()

    total_doctors = 0
    unlinked_doctors = 0
    if db_path.exists():
        conn = sqlite3.connect(str(db_path))
        try:
            total_doctors = int(
                conn.execute(
                    "SELECT count(*) FROM Doctor WHERE lower(city) LIKE lower(?) AND optedOut = 0",
                    (f"%{city_clean}%",),
                ).fetchone()[0]
            )
            unlinked_doctors = int(
                conn.execute(
                    "SELECT count(*) FROM Doctor WHERE lower(city) LIKE lower(?) AND optedOut = 0 AND googlePlaceId IS NULL",
                    (f"%{city_clean}%",),
                ).fetchone()[0]
            )
        finally:
            conn.close()

    est_google_calls = (unlinked_doctors * 2) if "match" in stages else 0
    est_cost_usd = round(est_google_calls * ESTIMATED_TEXT_SEARCH_COST_USD, 3)

    daily_cap = int(os.getenv("GOOGLE_DAILY_REQUEST_CAP", str(GOOGLE_DAILY_REQUEST_CAP)) or GOOGLE_DAILY_REQUEST_CAP)
    monthly_budget = float(os.getenv("GOOGLE_MONTHLY_BUDGET_USD", str(GOOGLE_MONTHLY_BUDGET_USD)) or GOOGLE_MONTHLY_BUDGET_USD)

    return {
        "mode": "dry-run",
        "city": city_clean,
        "stages": list(stages),
        "enabledSources": [
            name for name, sc in sources.items() if sc.enabled
        ],
        "disabledSources": [
            name for name, sc in sources.items() if not sc.enabled
        ],
        "doctorsInDb": total_doctors,
        "doctorsNeedingPlaceMatch": unlinked_doctors,
        "estimatedGoogleCalls": est_google_calls,
        "estimatedCostUsd": est_cost_usd,
        "dailyRequestCap": daily_cap,
        "monthlyBudgetUsd": monthly_budget,
        "exceedsDailyCap": est_google_calls > daily_cap,
    }


def get_pipeline_status(city: str, db_path: Path = DEFAULT_DB_PATH, state_path: Path = PIPELINE_STATE_PATH) -> dict[str, Any]:
    key = city.split(",")[0].strip().lower()
    state = _read_state(state_path).get(key, {"status": "never_run"})
    runs: list[dict[str, Any]] = []
    if db_path.exists():
        conn = sqlite3.connect(str(db_path))
        conn.row_factory = sqlite3.Row
        try:
            if conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='PipelineRun'").fetchone():
                rows = conn.execute(
                    "SELECT id, city, stage, status, inCount, outCount, skippedCount, flaggedCount, error, startedAt, finishedAt "
                    "FROM PipelineRun WHERE lower(city) LIKE lower(?) ORDER BY startedAt DESC LIMIT 20",
                    (f"%{key}%",),
                ).fetchall()
                runs = [dict(r) for r in rows]
        finally:
            conn.close()
    return {"city": key, "checkpoint": state, "recentRuns": runs}
