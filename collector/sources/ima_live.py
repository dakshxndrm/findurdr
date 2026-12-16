"""Live IMA Rajasthan member directory adapter (imarajasthan.org/user/search-member-new)."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
from pathlib import Path
from typing import Any

from bs4 import BeautifulSoup

from collector.config import DEFAULT_DB_PATH
from collector.http_client import PoliteHttpClient, RobotsDisallowedError
from collector.models import FieldEvidenceItem, RawDoctor
from collector.resolve.normalize import is_business_only_name, normalize_name, normalize_phone_e164
from collector.sources.ima_import import make_ima_unique_key, upsert_ima_doctors_to_sqlite


IMA_SEARCH_PAGE_URL = "https://www.imarajasthan.org/user/search-member-new"
IMA_AJAX_URL = "https://www.imarajasthan.org/user/getaccount_ajax"


class ImaLiveBlockedError(RuntimeError):
    """Raised when IMA live site presents a CAPTCHA, login wall, or robots.txt block."""


def extract_branch_id_from_html(html: str, branch_name: str = "Kota") -> str | None:
    """Find the numeric DataTables `#search1` option value for a given branch name."""
    low = html.lower()
    if any(tok in low for tok in ("captcha", "recaptcha", "g-recaptcha", "cloudflare", "verify you are human")):
        raise ImaLiveBlockedError("CAPTCHA or anti-bot gate detected on IMA Rajasthan search page.")

    soup = BeautifulSoup(html, "html.parser")
    target = branch_name.split(",")[0].strip().lower()
    for opt in soup.select("#search1 option"):
        label = opt.get_text(" ", strip=True).lower()
        val = str(opt.get("value") or "").strip()
        if val and label == target:
            return val
    for opt in soup.select("#search1 option"):
        label = opt.get_text(" ", strip=True).lower()
        val = str(opt.get("value") or "").strip()
        if val and target in label:
            return val
    return None


def parse_ima_response_payload(
    payload: str | dict[str, Any],
    branch: str = "Kota",
) -> tuple[list[tuple[RawDoctor, str | None]], int, int]:
    """
    Parse IMA DataTables JSON (`getaccount_ajax`) or HTML table payload.
    Returns ([(RawDoctor, personal_mobile_or_none)], skipped_clinics, records_filtered).
    """
    items: list[tuple[RawDoctor, str | None]] = []
    skipped_clinics = 0
    city_clean = branch.split(",")[0].strip()

    if isinstance(payload, dict):
        rows = payload.get("data") or payload.get("aaData") or payload.get("members") or []
        total_filtered = int(payload.get("recordsFiltered") or payload.get("recordsTotal") or len(rows))
        for item in rows:
            if not isinstance(item, dict):
                continue
            raw_name = str(item.get("firstname") or item.get("name") or item.get("member_name") or "").strip()
            if not raw_name:
                continue
            if is_business_only_name(raw_name):
                skipped_clinics += 1
                continue

            member_id = item.get("id")
            raw_ima_no = str(item.get("ima_number") or item.get("ima_no") or "").strip()
            ima_key = make_ima_unique_key(raw_ima_no, member_id=member_id)
            branch_val = str(item.get("branch_name") or item.get("branch") or city_clean).strip()

            raw_mobile = str(item.get("mobile") or "").strip()
            # Masked mobile like "100xxxx688" is stored only as internal reference if unmasked, else None
            personal_mobile = (
                normalize_phone_e164(raw_mobile)
                if raw_mobile and "x" not in raw_mobile.lower()
                else None
            )

            ev: list[FieldEvidenceItem] = []
            if raw_ima_no:
                ev.append(
                    FieldEvidenceItem(
                        field="imaNumberRaw",
                        value=raw_ima_no,
                        source="ima_rajasthan",
                        source_url=IMA_SEARCH_PAGE_URL,
                        confidence=0.9,
                    )
                )

            doc = RawDoctor(
                full_name=raw_name if raw_name.lower().startswith("dr") else f"Dr. {raw_name}",
                normalized_name=normalize_name(raw_name),
                city=city_clean,
                ima_number=ima_key,
                ima_branch=branch_val,
                verification_status="IMA_VERIFIED",
                evidence=ev,
                source="ima_rajasthan",
                source_url=IMA_SEARCH_PAGE_URL,
                confidence=0.9,
            )
            items.append((doc, personal_mobile))
        return items, skipped_clinics, total_filtered

    low = payload.lower()
    if any(tok in low for tok in ("captcha", "recaptcha", "g-recaptcha", "cloudflare", "verify you are human")):
        raise ImaLiveBlockedError("CAPTCHA or anti-bot gate detected on IMA Rajasthan; use CSV export.")

    soup = BeautifulSoup(payload, "html.parser")
    for tr in soup.select("table tr"):
        cells = [td.get_text(" ", strip=True) for td in tr.find_all("td")]
        if len(cells) < 2:
            continue
        raw_name = cells[0].strip()
        if not raw_name:
            continue
        if is_business_only_name(raw_name):
            skipped_clinics += 1
            continue
        row_branch = cells[1].strip() if len(cells) > 1 else city_clean
        raw_ima = cells[3].strip() if len(cells) > 3 else None
        doc = RawDoctor(
            full_name=raw_name if raw_name.lower().startswith("dr") else f"Dr. {raw_name}",
            normalized_name=normalize_name(raw_name),
            city=city_clean,
            ima_number=make_ima_unique_key(raw_ima),
            ima_branch=row_branch or city_clean,
            verification_status="IMA_VERIFIED",
            source="ima_rajasthan",
            source_url=IMA_SEARCH_PAGE_URL,
            confidence=0.9,
        )
        items.append((doc, None))
    return items, skipped_clinics, len(items)


async def fetch_ima_kota_members(
    branch: str = "Kota",
    *,
    client: PoliteHttpClient | None = None,
    page_size: int = 100,
    max_pages: int = 50,
) -> tuple[list[tuple[RawDoctor, str | None]], int]:
    """
    Fetch IMA Rajasthan branch members from search-member-new + getaccount_ajax
    when ENABLE_IMA_LIVE=true (default).
    Checks robots.txt, rate limits >= 2.0s per request, and stops cleanly on CAPTCHA/block.
    """
    if os.getenv("ENABLE_IMA_LIVE", "true").strip().lower() != "true":
        return [], 0

    custom_endpoint = os.getenv("IMA_LIVE_ENDPOINT", "").strip()
    http = client or PoliteHttpClient(min_delay_s=2.0, check_robots=True)

    try:
        if custom_endpoint:
            resp = await http.get(custom_endpoint, params={"branch": branch})
            ct = (resp.headers.get("content-type") or "").lower()
            items, skipped, _ = parse_ima_response_payload(
                resp.json() if "application/json" in ct else resp.text,
                branch=branch,
            )
            return items, skipped

        page_resp = await http.get(IMA_SEARCH_PAGE_URL)
        branch_id = extract_branch_id_from_html(page_resp.text, branch_name=branch)
        if not branch_id:
            return [], 0

        all_items: list[tuple[RawDoctor, str | None]] = []
        total_skipped = 0
        start = 0
        draw = 1
        total_records: int | None = None

        for _ in range(max_pages):
            ajax_resp = await http.get(
                IMA_AJAX_URL,
                params={
                    "draw": str(draw),
                    "start": str(start),
                    "length": str(page_size),
                    "search": "",
                    "search1": branch_id,
                },
                headers={"X-Requested-With": "XMLHttpRequest", "Referer": IMA_SEARCH_PAGE_URL},
            )
            ct = (ajax_resp.headers.get("content-type") or "").lower()
            payload: str | dict[str, Any] = (
                ajax_resp.json() if "application/json" in ct else ajax_resp.text
            )
            page_items, page_skipped, filtered_total = parse_ima_response_payload(payload, branch=branch)
            all_items.extend(page_items)
            total_skipped += page_skipped

            if total_records is None:
                total_records = filtered_total
            start += page_size
            draw += 1
            if not page_items or start >= total_records:
                break

        return all_items, total_skipped
    except RobotsDisallowedError as exc:
        raise ImaLiveBlockedError(str(exc)) from exc


async def scrape_and_save_ima_members(
    branch: str = "Kota",
    db_path: Path = DEFAULT_DB_PATH,
    client: PoliteHttpClient | None = None,
) -> dict[str, int]:
    """Scrape IMA Rajasthan branch members and persist to SQLite."""
    items, skipped_clinics = await fetch_ima_kota_members(branch=branch, client=client)
    return upsert_ima_doctors_to_sqlite(
        items,
        skipped_clinics=skipped_clinics,
        source_url=IMA_SEARCH_PAGE_URL,
        db_path=db_path,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Scrape IMA Rajasthan member list for a branch")
    parser.add_argument("--branch", default="Kota", help="Branch name (e.g. Kota)")
    args = parser.parse_args()
    print(json.dumps(asyncio.run(scrape_and_save_ima_members(branch=args.branch)), indent=2))


if __name__ == "__main__":
    main()
