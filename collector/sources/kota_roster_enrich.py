"""Layer 1: Bulk Kota Hospital & Medical College Roster Enrichment ($0 cost)."""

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
from collector.sources.hospital_roster import (
    HOSPITALS_KOTA_YAML,
    extract_roster_from_html,
    fetch_hospital_rosters_from_yaml,
)
from collector.sources.searxng_search import query_searxng


KOTA_HOSPITAL_DISCOVERY_QUERIES = (
    '"Sudha Hospital" Kota doctors list',
    '"Maitri Hospital" Kota doctors list',
    '"Kota Heart Institute" doctors list',
    '"Bharat Vikas Parishad Hospital" Kota doctors',
    '"Jaiswal Hospital" Kota doctors',
    '"Mittal Hospital" Kota doctors',
    '"Apex Hospital" Kota doctors',
    '"Kothari Hospital" Kota doctors',
    '"Government Medical College" Kota faculty doctors',
    '"NMCH" Kota medical college faculty',
    '"MBS Hospital" Kota doctors department',
    '"JK Lon" Kota hospital doctors',
)


async def discover_and_enrich_kota_rosters(
    city: str = "Kota",
    *,
    db_path: Path = DEFAULT_DB_PATH,
    yaml_path: Path = HOSPITALS_KOTA_YAML,
    searxng_url: str | None = None,
    use_searxng_discovery: bool = True,
    llm_client: LLMClient | None = None,
    http_client: PoliteHttpClient | None = None,
) -> dict[str, Any]:
    """
    Fetch Kota hospital & medical college doctor directories (from YAML + SearXNG discovery),
    extract grounded doctor records, and match ONLY onto existing verified doctors.
    """
    llm = llm_client or get_llm_client()
    all_extracted: list[RawDoctor] = []
    urls_checked: set[str] = set()

    # 1. Existing verified YAML hospital URLs
    try:
        yaml_docs = await fetch_hospital_rosters_from_yaml(yaml_path=yaml_path, llm_client=llm)
        all_extracted.extend(yaml_docs)
        for d in yaml_docs:
            if d.source_url:
                urls_checked.add(d.source_url)
    except Exception:
        pass

    # 2. Discover additional Kota hospital / GMC doctor pages via free SearXNG
    discovered_urls: list[tuple[str, str]] = []
    if use_searxng_discovery:
        client = http_client or PoliteHttpClient(min_delay_s=2.0, check_robots=False, timeout_s=12.0)
        for q in KOTA_HOSPITAL_DISCOVERY_QUERIES:
            try:
                hits = await query_searxng(q, searxng_url=searxng_url, client=client, max_results=3)
                for h in hits:
                    u = h["url"]
                    if u not in urls_checked and is_safe_public_url(u):
                        urls_checked.add(u)
                        discovered_urls.append((h["title"] or "Kota Hospital", u))
            except Exception:
                continue

        web_client = http_client or PoliteHttpClient(min_delay_s=2.0, check_robots=True, timeout_s=12.0)
        for title, url in discovered_urls[:12]:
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
                all_extracted.extend(docs)
            except Exception:
                continue

    merge_stats = merge_enrichment_into_existing_doctors(
        all_extracted,
        city=city,
        source_label="Hospital / Medical College Roster",
        db_path=db_path,
    )
    return {
        "extractedTotal": len(all_extracted),
        "discoveredUrls": len(discovered_urls),
        **merge_stats,
    }


if __name__ == "__main__":
    print(json.dumps(asyncio.run(discover_and_enrich_kota_rosters()), indent=2))
