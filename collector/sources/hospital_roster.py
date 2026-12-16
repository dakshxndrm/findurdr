"""Generic grounded hospital roster extractor (Section 4.2)."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import httpx
import trafilatura
import yaml
from rapidfuzz import fuzz

from collector.config import BOT_USER_AGENT, MIN_HOST_DELAY_SECONDS, ROOT_DIR
from collector.enrich.llm_extract import LLMClient, get_llm_client
from collector.enrich.website_scraper import _is_allowed_by_robots, is_safe_public_url
from collector.models import FieldEvidenceItem, RawDoctor, RosterDoctor


HOSPITALS_KOTA_YAML = ROOT_DIR / "collector" / "config" / "hospitals_kota.yaml"
_HOST_LAST_FETCH: dict[str, float] = {}


def is_grounded_in_snippet(value: str, snippet: str, threshold: int = 80) -> bool:
    """Verify extracted field value actually appears (fuzzy) in source_snippet."""
    if not value or not snippet:
        return False
    val_low = value.strip().lower()
    snip_low = snippet.strip().lower()
    if val_low in snip_low:
        return True
    return fuzz.partial_ratio(val_low, snip_low) >= threshold


def filter_grounded_roster_doctor(doc: RosterDoctor) -> RosterDoctor | None:
    """Reject ungrounded fields; drop doctor if full_name is not grounded in source_snippet."""
    if not is_grounded_in_snippet(doc.full_name, doc.source_snippet, threshold=85):
        return None
    clean = doc.model_copy(deep=True)
    if clean.department and not is_grounded_in_snippet(clean.department, clean.source_snippet):
        clean.department = None
    if clean.designation and not is_grounded_in_snippet(clean.designation, clean.source_snippet):
        clean.designation = None
    clean.qualifications = [
        q for q in clean.qualifications if is_grounded_in_snippet(q, clean.source_snippet, threshold=85)
    ]
    return clean


def chunk_text(text: str, max_chars: int = 18000) -> list[str]:
    if len(text) <= max_chars:
        return [text]
    chunks: list[str] = []
    lines = text.splitlines()
    buf: list[str] = []
    cur_len = 0
    for ln in lines:
        if cur_len + len(ln) + 1 > max_chars and buf:
            chunks.append("\n".join(buf))
            buf = [ln]
            cur_len = len(ln)
        else:
            buf.append(ln)
            cur_len += len(ln) + 1
    if buf:
        chunks.append("\n".join(buf))
    return chunks


async def extract_roster_from_html(
    html: str,
    hospital_name: str,
    city: str,
    locality: str | None,
    source_url: str,
    hospital_phone: str | None = None,
    llm_client: LLMClient | None = None,
) -> list[RawDoctor]:
    """Clean HTML with trafilatura, run LLM/rule extraction, and enforce grounding checks."""
    cleaned = trafilatura.extract(html, include_tables=True, include_comments=False) or ""
    if not cleaned.strip():
        from bs4 import BeautifulSoup
        cleaned = BeautifulSoup(html, "html.parser").get_text("\n", strip=True)

    client = llm_client or get_llm_client()
    extracted: list[RosterDoctor] = []
    for chunk in chunk_text(cleaned):
        batch = await client.extract_roster(chunk, hospital_name)
        extracted.extend(batch)

    deduped: dict[str, RawDoctor] = {}
    for item in extracted:
        grounded = filter_grounded_roster_doctor(item)
        if not grounded:
            continue
        key = grounded.full_name.lower()
        if key in deduped:
            continue

        evidence = [
            FieldEvidenceItem(
                field="hospitalRoster",
                value=grounded.source_snippet[:200],
                source="hospital_site",
                source_url=source_url,
                confidence=0.85,
            )
        ]
        deduped[key] = RawDoctor(
            full_name=grounded.full_name,
            city=city,
            locality=locality,
            phone=hospital_phone,
            website_url=source_url,
            verification_status="HOSPITAL_LISTED",
            primary_specialty=grounded.department,
            specialty_confidence=0.85 if grounded.department else 0.0,
            qualifications=grounded.qualifications,
            years_experience=grounded.experience_years,
            practice_type="hospital",
            hospital_name=hospital_name,
            hospital_website=source_url,
            hospital_phone=hospital_phone,
            opd_slots=grounded.opd_timings,
            evidence=evidence,
            source="hospital_site",
            source_url=source_url,
            confidence=0.85,
        )

    return list(deduped.values())


async def _polite_get(client: httpx.AsyncClient, url: str) -> httpx.Response | None:
    host = urlparse(url).netloc
    now = asyncio.get_running_loop().time()
    last = _HOST_LAST_FETCH.get(host, 0.0)
    wait_for = MIN_HOST_DELAY_SECONDS - (now - last)
    if wait_for > 0:
        await asyncio.sleep(wait_for)
    _HOST_LAST_FETCH[host] = asyncio.get_running_loop().time()

    if not await _is_allowed_by_robots(client, url):
        return None
    try:
        resp = await client.get(url, headers={"User-Agent": BOT_USER_AGENT}, timeout=10.0)
        if not is_safe_public_url(str(resp.url)):
            return None
        return resp
    except Exception:
        return None


async def fetch_hospital_rosters_from_yaml(
    yaml_path: Path = HOSPITALS_KOTA_YAML,
    llm_client: LLMClient | None = None,
) -> list[RawDoctor]:
    if not yaml_path.exists():
        return []
    cfg = yaml.safe_load(yaml_path.read_text(encoding="utf-8")) or {}
    city = str(cfg.get("city") or "Kota")
    hospitals = cfg.get("hospitals") or []
    all_docs: list[RawDoctor] = []

    async with httpx.AsyncClient(timeout=12.0, follow_redirects=False) as http:
        for hosp in hospitals:
            for url in hosp.get("doctor_list_urls", []):
                resp = await _polite_get(http, url)
                if not resp or resp.status_code != 200:
                    continue
                docs = await extract_roster_from_html(
                    html=resp.text,
                    hospital_name=hosp["name"],
                    city=city,
                    locality=hosp.get("locality"),
                    source_url=str(resp.url),
                    hospital_phone=hosp.get("phone"),
                    llm_client=llm_client,
                )
                all_docs.extend(docs)
    return all_docs
