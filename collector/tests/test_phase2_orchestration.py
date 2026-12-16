"""Phase 2 tests: sources.yaml, PoliteHttpClient (robots, retries, 429, rate limit), checkpoint resume, dead-letter, dry-run."""

from __future__ import annotations

import asyncio
import shutil
import sqlite3
from pathlib import Path
from unittest.mock import patch

import httpx
import pytest

from collector.config import DEFAULT_DB_PATH
from collector.http_client import PoliteHttpClient, RobotsDisallowedError
from collector.orchestration import (
    build_dry_run_plan,
    execute_with_dead_letter,
    load_stage_checkpoint,
    save_stage_checkpoint,
)
from collector.pipeline import run_pipeline
from collector.sources.base import load_sources_config


def test_sources_yaml_defaults():
    cfg = load_sources_config()
    assert cfg["ima_csv"].enabled is True
    assert cfg["google_places"].enabled is True
    assert cfg["ima_live"].enabled is True
    assert cfg["nmc_register"].enabled is False
    assert cfg["serpapi_maps"].enabled is False


def test_http_client_robots_retries_and_404():
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nDisallow: /private/\nAllow: /\n")
        if request.url.path == "/private/data":
            return httpx.Response(200, text="secret")
        if request.url.path == "/flaky":
            if calls.count("/flaky") < 3:
                return httpx.Response(503, text="unavailable")
            return httpx.Response(200, text="ok")
        if request.url.path == "/ratelimited":
            if calls.count("/ratelimited") == 1:
                return httpx.Response(429, headers={"Retry-After": "0.05"})
            return httpx.Response(200, text="ok-after-429")
        return httpx.Response(404, text="not found")

    transport = httpx.MockTransport(handler)
    client = PoliteHttpClient(min_delay_s=0.0, transport=transport, check_robots=True)
    # Override min_delay_s to 0 for fast unit test
    client.min_delay_s = 0.0

    with pytest.raises(RobotsDisallowedError):
        asyncio.run(client.get("https://example.org/private/data"))

    r_flaky = asyncio.run(client.get("https://example.org/flaky"))
    assert r_flaky.status_code == 200
    assert calls.count("/flaky") == 3

    r_429 = asyncio.run(client.get("https://example.org/ratelimited"))
    assert r_429.status_code == 200
    assert calls.count("/ratelimited") == 2

    with pytest.raises(httpx.HTTPStatusError):
        asyncio.run(client.get("https://example.org/missing"))
    assert calls.count("/missing") == 1


def test_http_client_rate_limiter_enforces_delay():
    client = PoliteHttpClient(min_delay_s=2.0, check_robots=False)
    sleeps: list[float] = []

    async def fake_sleep(sec: float) -> None:
        sleeps.append(sec)

    async def _run():
        with patch("collector.http_client.asyncio.sleep", side_effect=fake_sleep):
            await client._wait_rate_limit("api.example.org")
            await client._wait_rate_limit("api.example.org")

    asyncio.run(_run())
    assert len(sleeps) == 1
    assert sleeps[0] >= 1.5


def test_dry_run_dead_letter_and_resume(tmp_path: Path):
    db_file = tmp_path / "phase2.db"
    shutil.copyfile(DEFAULT_DB_PATH, db_file)
    state_file = tmp_path / "state.json"

    plan = build_dry_run_plan("kota", ("spine", "match", "report"), db_path=db_file)
    assert plan["mode"] == "dry-run"
    assert plan["city"] == "Kota"
    assert plan["doctorsInDb"] >= 13
    assert plan["estimatedGoogleCalls"] == plan["doctorsNeedingPlaceMatch"] * 2

    # Dead-letter after 3 failures
    def _always_fail():
        raise ValueError("boom")

    assert execute_with_dead_letter("doc_x", _always_fail, attempts=3, db_path=db_file) is None
    conn = sqlite3.connect(str(db_file))
    rq = conn.execute("SELECT reason, note FROM ReviewQueue WHERE doctorId = 'doc_x'").fetchone()
    conn.close()
    assert rq is not None and rq[0] == "pipeline_error"

    # Checkpoint resume skips completed stage
    save_stage_checkpoint("kota", "spine", {"out": 5}, state_path=state_file)
    assert "spine" in load_stage_checkpoint("kota", state_path=state_file)

    with patch.dict("os.environ", {"ENABLE_IMA_LIVE": "false"}):
        res = asyncio.run(
            run_pipeline(
                "kota",
                "general_medicine",
                stages=("spine", "registry"),
                resume=True,
                db_path=db_file,
                state_path=state_file,
            )
        )
    assert res["stages"]["spine"]["status"] == "resumed_skipped"
    assert res["stages"]["registry"]["status"] == "skipped_disabled"
