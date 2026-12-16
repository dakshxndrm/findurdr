"""Generate reports/<city>_data_quality.md per Section 8.3."""

from __future__ import annotations

import json
import sqlite3
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

from collector.config import DEFAULT_DB_PATH, REPORTS_DIR


HIGH_TRAFFIC_SPECIALTIES = (
    "general_medicine",
    "pediatrics",
    "orthopedics",
    "gynecology_obstetrics",
    "dermatology",
    "cardiology",
)


def generate_data_quality_report(
    city: str,
    db_path: Path = DEFAULT_DB_PATH,
    reports_dir: Path = REPORTS_DIR,
) -> Path:
    city_norm = city.split(",")[0].strip()
    reports_dir.mkdir(parents=True, exist_ok=True)
    out_path = reports_dir / f"{city_norm.lower().replace(' ', '_')}_data_quality.md"

    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    try:
        docs = conn.execute(
            "SELECT * FROM Doctor WHERE lower(city) LIKE lower(?) AND optedOut = 0",
            (f"%{city_norm}%",),
        ).fetchall()
        total = len(docs)

        spec_counts = Counter((d["primarySpecialty"] or "unassigned") for d in docs)
        ver_counts = Counter(d["verificationStatus"] for d in docs)

        with_quals = sum(1 for d in docs if len(json.loads(d["qualificationsJson"] or "[]")) > 0)
        with_phone = sum(1 for d in docs if bool(d["phone"]))
        with_place_id = sum(1 for d in docs if bool(d["googlePlaceId"]))
        low_conf_places = [
            d for d in docs
            if d["googlePlaceId"] and d["matchConfidence"] is not None and float(d["matchConfidence"]) < 0.85
        ]
        ima_verified_cnt = sum(
            1 for d in docs if d["verificationStatus"] == "IMA_VERIFIED" or bool(d["imaNumber"])
        )
        claimed_cnt = sum(1 for d in docs if bool(d["claimedByDoctor"]))
        with_opd = sum(
            1 for d in docs
            if conn.execute("SELECT 1 FROM OpdSlot WHERE doctorId = ?", (d["id"],)).fetchone()
            or len(json.loads(d["openingHoursJson"] or "{}")) > 0
        )
        with_photo = sum(
            1 for d in docs
            if conn.execute("SELECT 1 FROM DoctorImage WHERE doctorId = ?", (d["id"],)).fetchone()
        )
        fb_counts = {
            r["doctorId"]: int(r["cnt"])
            for r in conn.execute(
                "SELECT doctorId, count(*) as cnt FROM PatientFeedback WHERE status = 'APPROVED' GROUP BY doctorId"
            ).fetchall()
        }
        zero_reviews = sum(1 for d in docs if fb_counts.get(d["id"], 0) == 0)
        low_reviews = sum(1 for d in docs if 0 < fb_counts.get(d["id"], 0) < 3)

        rq_rows = conn.execute(
            "SELECT reason, count(*) as cnt FROM ReviewQueue WHERE status = 'PENDING' GROUP BY reason"
        ).fetchall()

        month_prefix = datetime.now(timezone.utc).strftime("%Y-%m-")
        api_row = conn.execute(
            "SELECT COALESCE(SUM(calls), 0) AS calls, COALESCE(SUM(estCostUsd), 0) AS cost "
            "FROM ApiUsage WHERE date LIKE ?",
            (f"{month_prefix}%",),
        ).fetchone()
        month_calls = int(api_row["calls"]) if api_row else 0
        month_cost = float(api_row["cost"]) if api_row else 0.0

        recent_runs = conn.execute(
            "SELECT stage, status, inCount, outCount, flaggedCount, startedAt "
            "FROM PipelineRun ORDER BY startedAt DESC LIMIT 10"
        ).fetchall()

        unverified = [
            d for d in docs if d["verificationStatus"] in ("UNVERIFIED", "GOOGLE_ONLY")
        ]
        unverified.sort(
            key=lambda d: (
                0 if (d["primarySpecialty"] or "") in HIGH_TRAFFIC_SPECIALTIES else 1,
                -fb_counts.get(d["id"], 0),
                d["fullName"],
            )
        )
        top_20_needed = unverified[:20]

        def pct(n: int) -> str:
            return f"{(n / total * 100):.1f}%" if total else "0.0%"

        lines = [
            f"# Data Quality Report — {city_norm}",
            f"_Generated: {datetime.now(timezone.utc).isoformat()}_",
            "",
            "## Summary Metrics",
            f"- **Total Doctors:** {total}",
            f"- **IMA Verified:** {ima_verified_cnt} ({pct(ima_verified_cnt)})",
            f"- **With Google Place ID Linked:** {with_place_id} ({pct(with_place_id)}) | **Low-Confidence Place Matches (< 0.85):** {len(low_conf_places)}",
            f"- **With Qualifications:** {with_quals} ({pct(with_quals)})",
            f"- **With Non-Google OPD Timings:** {with_opd} ({pct(with_opd)})",
            f"- **With Public Clinic Phone:** {with_phone} ({pct(with_phone)})",
            f"- **Self-Claimed Profiles:** {claimed_cnt} ({pct(claimed_cnt)})",
            f"- **With Non-Google Photo:** {with_photo} ({pct(with_photo)})",
            f"- **0 Feedback:** {zero_reviews} | **< 3 Feedback (Cold-Start):** {low_reviews}",
            f"- **Monthly Google API Usage:** {month_calls} calls (${month_cost:.3f} est.)",
            "",
            "## Verification Status Breakdown",
            *[f"- `{k}`: {v} ({pct(v)})" for k, v in ver_counts.most_common()],
            "",
            "## Doctors per Specialty",
            *[f"- `{k}`: {v}" for k, v in spec_counts.most_common()],
            "",
            "## Open ReviewQueue Items",
            *(
                [f"- `{r['reason']}`: {r['cnt']}" for r in rq_rows]
                if rq_rows
                else ["- None pending"]
            ),
            "",
            "## Recent Pipeline Runs",
            *(
                [
                    f"- `{r['stage']}` [{r['status']}] in={r['inCount']} out={r['outCount']} flagged={r['flaggedCount']} ({r['startedAt']})"
                    for r in recent_runs
                ]
                if recent_runs
                else ["- No runs recorded"]
            ),
            "",
            "## Top Doctors Needing Manual Verification",
            "| Name | Specialty | Status | Feedback | Clinic Phone |",
            "|---|---|---|---|---|",
            *[
                f"| {d['fullName']} | {d['primarySpecialty'] or 'unknown'} | {d['verificationStatus']} | {fb_counts.get(d['id'], 0)} | {d['phone'] or '—'} |"
                for d in top_20_needed
            ],
        ]
        out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
        return out_path
    finally:
        conn.close()
