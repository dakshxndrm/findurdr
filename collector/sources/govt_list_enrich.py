"""Layer 2: Public Rajasthan Govt / GMC / RGHS / CGHS Kota doctor list enrichment ($0 cost)."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

from collector.config import DEFAULT_DB_PATH
from collector.enrich.llm_extract import LLMClient, get_llm_client
from collector.enrich.website_scraper import is_safe_public_url
from collector.http_client import PoliteHttpClient
from collector.models import RawDoctor
from collector.resolve.doctor_matcher import merge_enrichment_into_existing_doctors
from collector.sources.hospital_roster import extract_roster_from_html
from collector.sources.searxng_search import query_searxng


GOVT_KOTA_QUERIES = (
    'site:rajasthan.gov.in "Kota" doctor OR faculty OR specialist',
    '"Government Medical College Kota" department faculty MBBS MD MS',
    '"RGHS" Kota empanelled hospital doctors specialist',
    '"CGHS" Kota specialist doctors list',
)


async def enrich_from_govt_kota_lists(
    city: str = "Kota",
    *,
    db_path: Path = DEFAULT_DB_PATH,
    searxng_url: str | None = None,
    llm_client: LLMClient | None = None,
    http_client: PoliteHttpClient | None = None,
) -> dict[str, Any]:
    """Query SearXNG for public govt/medical-college Kota doctor lists and merge onto existing doctors."""
    llm = llm_client or get_llm_client()
    sx_client = http_client or PoliteHttpClient(min_delay_s=2.0, check_robots=False, timeout_s=12.0)
    web_client = http_client or PoliteHttpClient(min_delay_s=2.0, check_robots=True, timeout_s=12.0)

    urls: list[tuple[str, str]] = []
    seen: set[str] = set()
    for q in GOVT_KOTA_QUERIES:
        try:
            hits = await query_searxng(q, searxng_url=searxng_url, client=sx_client, max_results=3)
            for h in hits:
                u = h["url"]
                if u not in seen and is_safe_public_url(u):
                    seen.add(u)
                    urls.append((h["title"] or "Rajasthan Govt Health", u))
        except Exception:
            continue

    extracted: list[RawDoctor] = []
    for title, url in urls[:10]:
        try:
            resp = await web_client.get(url)
            if resp.status_code != 200 or not resp.text.strip():
                continue
            docs = await extract_roster_from_html(
                html=resp.text,
                hospital_name=title.split("|")[0].split("-")[0].strip()[:80],
                city=city.split(",")[0].strip(),
                locality=None,
                source_url=url,
                llm_client=llm,
            )
            for d in docs:
                d.source = "govt_rajasthan"
            extracted.extend(docs)
        except Exception:
            continue

    merge_stats = merge_enrichment_into_existing_doctors(
        extracted,
        city=city,
        source_label="Rajasthan Govt / Medical College",
        db_path=db_path,
    )
    return {"urlsScanned": len(urls), "extractedTotal": len(extracted), **merge_stats}


if __name__ == "__main__":
    print(json.dumps(asyncio.run(enrich_from_govt_kota_lists()), indent=2))
