"""Full-city multi-source Kota sweep across 14 specialties -> SQLite + Supabase."""

from __future__ import annotations

import asyncio
import json

from collector.db_sync import sync_sqlite_to_postgres
from collector.pipeline import run_pipeline
from collector.quality.report import generate_data_quality_report


CORE_SWEEP_SPECIALTIES = (
    "Orthopedics",
    "Cardiology",
    "Dermatology",
    "Pediatrics",
    "Gynecology & Obstetrics",
    "General Physician",
    "Gastroenterology",
    "Dentistry",
    "Ophthalmology",
    "ENT",
    "Neurology",
    "Psychiatry",
    "Urology",
    "Pulmonology",
)


async def run_full_kota_sweep(city: str = "Kota, Rajasthan") -> dict[str, object]:
    summary: dict[str, object] = {}
    total_upserted = 0

    for idx, spec in enumerate(CORE_SWEEP_SPECIALTIES):
        stages = (
            ("discover", "roster", "normalize", "dedupe", "website", "reviews", "quality", "score")
            if idx == 0
            else ("discover", "normalize", "dedupe", "website", "reviews", "quality", "score")
        )
        res = await run_pipeline(
            city=city,
            specialty=spec,
            include_websites=True,
            stages=stages,
        )
        summary[spec] = {
            "sourcesUsed": res["sourcesUsed"],
            "collected": res["collectedCount"],
            "upserted": res["upsertedCount"],
        }
        total_upserted += int(res["upsertedCount"])

    report_path = generate_data_quality_report(city)
    synced = sync_sqlite_to_postgres()
    return {
        "city": city,
        "totalUpserted": total_upserted,
        "reportPath": str(report_path),
        "supabaseSynced": synced,
        "perSpecialty": summary,
    }


if __name__ == "__main__":
    print(json.dumps(asyncio.run(run_full_kota_sweep()), indent=2))
