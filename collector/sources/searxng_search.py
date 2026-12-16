"""Free self-hosted SearXNG metasearch adapter for non-aggregator doctor enrichment ($0 API cost)."""

from __future__ import annotations

import json
import os
import re
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from rapidfuzz import fuzz

from collector.config import DEFAULT_DB_PATH, load_taxonomy
from collector.enrich.specialty_resolver import resolve_specialty
from collector.enrich.website_scraper import (
    CLINIC_AFFIL_RE,
    DEGREE_PATTERN,
    EXP_PATTERN,
    FEE_PATTERN,
    KOTA_ADDRESS_RE,
    OPD_HOURS_TEXT_RE,
    clean_clinic_name,
    enrich_from_public_website,
    is_safe_public_url,
)
from collector.http_client import PoliteHttpClient
from collector.resolve.normalize import infer_locality, normalize_name, normalize_phone_e164
from collector.sources.manual_import import parse_opd_timings


EXCLUDED_DOMAINS = (
    "practo.com",
    "justdial.com",
    "lybrate.com",
    "1mg.com",
    "apollo247.com",
    "bajajfinservhealth.com",
    "credihealth.com",
    "medibuddy.in",
    "eka.care",
    "clinicspots.com",
    "sehat.com",
    "skedoc.com",
    "drdata.in",
    "doctor360.in",
    "medindia.net",
    "sulekha.com",
    "facebook.com",
    "instagram.com",
    "linkedin.com",
    "youtube.com",
    "twitter.com",
    "x.com",
    "reddit.com",
    "quora.com",
    "zhihu.com",
    "github.com",
    "google.com",
    "maps.google.com",
    "frontiersin.org",
    "researchgate.net",
    "pubmed.ncbi.nlm.nih.gov",
    "ncbi.nlm.nih.gov",
    "springer.com",
    "sciencedirect.com",
    "asiabookofrecords.com",
    "timesofindia.indiatimes.com",
    "bhaskar.com",
    "patrika.com",
    "ndtv.com",
    "doctorindian.com",
    "doctorsdetails.com",
    "8care.in",
    "yappe.in",
    "esi.in",
    "wikipedia.org",
    "indiamart.com",
    "tradeindia.com",
    "order.law",
    "indiankanoon.org",
    "casemine.com",
    "zoominfo.com",
    "zaubacorp.com",
    "tofler.in",
    "thecompanycheck.com",
    "pratahkal.com",
    "hindustantimes.com",
)

_DIRECTORY_DOMAINS = (
    "hexahealth.com",
    "mymedisage.com",
    "hidoc.co",
    "docplexus.com",
    "zocvi.com",
    "noqonline.in",
    "jaipurmedicaldirectory.com",
    "gosurgery.in",
    "mappls.com",
    "asklaila.com",
    "meddco.com",
    "docmitra.com",
    "doctar.in",
    "eclinicpro.com",
    "bookmyhealthcare.com",
    "medsynapse.app",
    "docindia.org",
    "kotadekho.com",
    "magicpin.in",
    "thedoctorsdirectory.com",
    "doctube.com",
    "anjaymedical.com",
    "gynecologistnearme.in",
    "wheree.com",
)

_EXPLICIT_SPECIALTY_RE = re.compile(
    r"\b("
    r"general\s+(?:medicine|physician)|family\s+physician|internal\s+medicine|consultant\s+physician|"
    r"dermatolog\w*|cosmetolog\w*|skin\s+(?:specialist|doctor)|"
    r"cardiolog\w*|neurolog\w*|neurosurg\w*|"
    r"gynaecolog\w*|gynecolog\w*|obstetric\w*|"
    r"orthopaed\w*|orthoped\w*|pediatric\w*|paediatric\w*|neonatolog\w*|"
    r"gastroenterolog\w*|pulmonolog\w*|urolog\w*|nephrolog\w*|oncolog\w*|endocrinolog\w*|"
    r"ophthalmolog\w*|eye\s+(?:specialist|surgeon)|psychiatr\w*|physiotherap\w*|"
    r"dentist\w*|dental\s+surgeon|ent\s+(?:specialist|surgeon)|general\s+surgeon|laparoscopic\s+surgeon"
    r")\b",
    re.IGNORECASE,
)

_AFFILIATION_RE = re.compile(
    r"(?:associated\s+with|practis(?:e|ing)\s+at|practices?\s+at|working\s+at)\s+([A-Z][A-Za-z0-9&.\s]{2,55}?)(?:,|\.|Talwandi|Jhalawar|Kota|\band\b|$)"
)

_BINARY_DOC_EXT_RE = re.compile(r"\.(?:pdf|xls|xlsx|doc|docx|ppt|pptx|csv|zip)(?:$|[?#])", re.IGNORECASE)
_PHONE_IN_SNIPPET_RE = re.compile(r"(?:\+91[\s-]?)?(?:0744[\s-]?\d{6,7}|[6-9]\d{9})")
DEFAULT_SEARXNG_ENGINES = "duckduckgo,bing,yahoo"


def _host_matches(url: str, domains: tuple[str, ...]) -> bool:
    try:
        host = urlparse(url.strip()).netloc.lower()
    except Exception:
        return False
    return any(host == d or host.endswith(f".{d}") for d in domains)


def _score_hit_domain(hit: dict[str, Any], doctor_full_name: str) -> int:
    """Rank personal clinic & local hospital websites strictly above generic directories."""
    url = str(hit.get("url") or "")
    host = urlparse(url).netloc.lower()
    doc_tokens = [t for t in normalize_name(doctor_full_name).split() if len(t) >= 3]
    score = 0
    if any(tok in host for tok in doc_tokens):
        score += 20
    if any(k in host for k in ("hospital", "clinic", "getmy.clinic", "skin", "neuro", "ortho", "gastro", "heart", "eye", "dental")):
        score += 12
    if _host_matches(url, _DIRECTORY_DOMAINS):
        score -= 10
    return score


def is_allowed_search_url(url: str) -> bool:
    """Reject excluded aggregators, social media, research PDFs, and unsafe/non-HTTP URLs."""
    try:
        parsed = urlparse(url.strip())
    except Exception:
        return False
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return False
    if _BINARY_DOC_EXT_RE.search(parsed.path or "") or _BINARY_DOC_EXT_RE.search(url):
        return False
    host = parsed.netloc.lower()
    return not any(host == d or host.endswith(f".{d}") for d in EXCLUDED_DOMAINS)


def hit_mentions_doctor(
    doctor_full_name: str,
    city: str,
    title: str,
    content: str,
    *,
    require_city_in_snippet: bool = True,
) -> bool:
    """
    Strict surname + first-name/initial (+ optional city) verification to prevent matching
    different doctors who only share a first name (e.g. Dr Aakash Verma vs Dr Akash Parihar).
    """
    combined_raw = f"{title} {content}"
    if require_city_in_snippet and city.split(",")[0].strip().lower() not in combined_raw.lower():
        return False

    doc_norm = normalize_name(doctor_full_name)
    doc_tokens = doc_norm.split()
    if not doc_tokens:
        return False

    text_norm = normalize_name(combined_raw)
    text_tokens = text_norm.split()
    if not text_tokens:
        return False

    if len(doc_tokens) == 1:
        return doc_tokens[0] in text_tokens

    surname = doc_tokens[-1]
    first = doc_tokens[0]

    # Surname must appear cleanly in result text
    if not any(fuzz.ratio(surname, tok) >= 90 for tok in text_tokens):
        return False

    # First name or initial must also appear near/inside text
    if len(first) == 1:
        return any(tok.startswith(first) for tok in text_tokens)
    if any(fuzz.ratio(first, tok) >= 88 for tok in text_tokens):
        return True
    return fuzz.token_set_ratio(doc_norm, text_norm) >= 88


def build_batch_or_query(doctor_names: list[str], city: str) -> str:
    """Build a clean SearXNG query; single doctor avoids nested OR noise on DDG/Bing."""
    city_clean = city.split(",")[0].strip()
    clean_names = [normalize_name(raw) for raw in doctor_names if normalize_name(raw)]
    if not clean_names:
        return ""
    if len(clean_names) == 1:
        return f"Dr {clean_names[0].title()} {city_clean} doctor"
    quoted_terms = [f'"Dr {n.title()}"' for n in clean_names]
    return f"{' OR '.join(quoted_terms)} {city_clean}"


async def query_searxng(
    query: str,
    *,
    searxng_url: str | None = None,
    client: PoliteHttpClient | None = None,
    max_results: int = 8,
    engines: str = DEFAULT_SEARXNG_ENGINES,
) -> list[dict[str, Any]]:
    """Query self-hosted SearXNG JSON API and filter out excluded aggregator domains."""
    base = (searxng_url or os.getenv("SEARXNG_URL", "http://127.0.0.1:8080")).strip().rstrip("/")
    if not base or not query.strip():
        return []

    http = client or PoliteHttpClient(min_delay_s=2.0, check_robots=False, timeout_s=15.0)
    resp = await http.get(
        f"{base}/search",
        params={
            "q": query.strip(),
            "format": "json",
            "language": "en-IN",
            "engines": engines,
        },
        respect_robots=False,
    )
    data = resp.json()
    raw_results = data.get("results") or []

    filtered: list[dict[str, Any]] = []
    for item in raw_results:
        if not isinstance(item, dict):
            continue
        url = str(item.get("url") or "").strip()
        if not url or not is_allowed_search_url(url):
            continue
        filtered.append({
            "url": url,
            "title": str(item.get("title") or "").strip(),
            "content": str(item.get("content") or "").strip(),
            "engine": str(item.get("engine") or "searxng"),
        })
        if len(filtered) >= max_results:
            break
    return filtered


async def enrich_doctors_via_searxng(
    city: str = "Kota",
    *,
    db_path: Path = DEFAULT_DB_PATH,
    searxng_url: str | None = None,
    client: PoliteHttpClient | None = None,
    fetch_websites: bool = True,
    limit: int = 50,
    offset: int = 0,
    group_size: int = 1,
    skip_attempted: bool = True,
) -> dict[str, Any]:
    """
    Use free self-hosted SearXNG in batched OR-groups to enrich remaining IMA doctors ($0 API cost).
    Resumable via `FieldEvidence(field='searxngAttempted')`.
    """
    if os.getenv("ENABLE_SEARXNG", "true").strip().lower() != "true":
        return {"in": 0, "queries": 0, "enriched": 0, "websites_parsed": 0, "skipped": "ENABLE_SEARXNG=false"}
    if not db_path.exists():
        return {"in": 0, "queries": 0, "enriched": 0, "websites_parsed": 0}

    city_clean = city.split(",")[0].strip()
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    now_iso = datetime.now(timezone.utc).isoformat()
    stats: dict[str, Any] = {
        "in": 0,
        "queries": 0,
        "enriched": 0,
        "websites_parsed": 0,
        "errors": 0,
    }

    try:
        attempted_clause = (
            "AND id NOT IN (SELECT doctorId FROM FieldEvidence WHERE field = 'searxngAttempted')"
            if skip_attempted
            else ""
        )
        rows = conn.execute(
            f"""
            SELECT id, fullName, city, primarySpecialty, specialtyConfidence, websiteUrl, phone,
                   qualificationsJson, subSpecialtiesJson
            FROM Doctor
            WHERE lower(city) LIKE lower(?) AND optedOut = 0
              AND (websiteUrl IS NULL OR (primarySpecialty = 'general_medicine' AND specialtyConfidence < 0.6))
              {attempted_clause}
            ORDER BY fullName ASC
            LIMIT ? OFFSET ?
            """,
            (f"%{city_clean}%", limit, offset),
        ).fetchall()
        stats["in"] = len(rows)

        step = max(1, min(5, group_size))
        for i in range(0, len(rows), step):
            chunk = rows[i : i + step]
            query = build_batch_or_query([str(r["fullName"]) for r in chunk], city_clean)
            if not query:
                continue

            stats["queries"] += 1
            try:
                hits = await query_searxng(
                    query,
                    searxng_url=searxng_url,
                    client=client,
                    max_results=10,
                )
            except Exception as exc:
                stats["errors"] += 1
                stats["last_error"] = f"{type(exc).__name__}: {exc}"
                continue

            for row in chunk:
                doc_id = str(row["id"])
                full_name = str(row["fullName"])

                relevant_hits = sorted(
                    [
                        h for h in hits
                        if hit_mentions_doctor(
                            full_name,
                            city_clean,
                            h["title"],
                            h["content"],
                            require_city_in_snippet=(step > 1 or not fetch_websites),
                        )
                    ],
                    key=lambda h: _score_hit_domain(h, full_name),
                    reverse=True,
                )

                if relevant_hits:
                    best_url: str | None = None
                    web_meta: dict[str, Any] = {}
                    verified_hits: list[dict[str, Any]] = []
                    fetched_pages = 0

                    for hit in relevant_hits:
                        url = hit["url"]
                        is_dir = _host_matches(url, _DIRECTORY_DOMAINS)
                        snippet_has_city = city_clean.lower() in f"{hit['title']} {hit['content']}".lower()
                        if fetch_websites and fetched_pages < 3 and is_safe_public_url(url):
                            try:
                                meta = await enrich_from_public_website(url, doctor_name=full_name)
                            except TypeError:
                                meta = await enrich_from_public_website(url)
                            page_bio = str((meta or {}).get("bio") or "")
                            page_addr = str((meta or {}).get("address") or "")
                            has_city = (
                                snippet_has_city
                                or city_clean.lower() in page_bio.lower()
                                or city_clean.lower() in page_addr.lower()
                                or "rajasthan" in page_bio.lower()
                            )
                            if meta and has_city and any(
                                meta.get(k) for k in ("qualifications", "bio", "subSpecialties", "openingHours", "address", "phone")
                            ):
                                web_meta = _merge_web_meta(web_meta, meta, is_dir=is_dir)
                                if not best_url or not _host_matches(best_url, _DIRECTORY_DOMAINS) or not is_dir:
                                    best_url = best_url if (best_url and not _host_matches(best_url, _DIRECTORY_DOMAINS)) else url
                                verified_hits.append(hit)
                                fetched_pages += 1
                                stats["websites_parsed"] += 1
                                continue
                        if snippet_has_city:
                            verified_hits.append(hit)
                            if not best_url:
                                best_url = url

                    if not verified_hits:
                        conn.execute(
                            "INSERT INTO FieldEvidence (id, doctorId, field, value, source, confidence, capturedAt) "
                            "VALUES (?, ?, 'searxngAttempted', ?, 'searxng_web', 1.0, ?)",
                            (f"ev_{uuid.uuid4().hex[:12]}", doc_id, "attempted", now_iso),
                        )
                        continue

                    _apply_web_enrichment_to_doctor(
                        conn,
                        row,
                        web_meta=web_meta,
                        verified_hits=verified_hits,
                        best_url=best_url,
                        city_clean=city_clean,
                        now_iso=now_iso,
                    )
                    stats["enriched"] += 1

                # Mark attempted so resume/batches skip already-searched doctors
                conn.execute(
                    "INSERT INTO FieldEvidence (id, doctorId, field, value, source, confidence, capturedAt) "
                    "VALUES (?, ?, 'searxngAttempted', ?, 'searxng_web', 1.0, ?)",
                    (f"ev_{uuid.uuid4().hex[:12]}", doc_id, "attempted", now_iso),
                )

            conn.commit()
    finally:
        conn.close()

    return stats


def _is_private_mobile_match(conn: sqlite3.Connection, doc_id: str, candidate_e164: str | None) -> bool:
    """Prevent ever writing a doctor's internal IMA personal mobile into the public Doctor.phone field."""
    if not candidate_e164:
        return False
    cand_digits = re.sub(r"\D", "", candidate_e164)[-10:]
    if len(cand_digits) < 10:
        return False
    row = conn.execute("SELECT personalMobile FROM DoctorPrivateContact WHERE doctorId = ?", (doc_id,)).fetchone()
    if not row or not row[0]:
        return False
    priv_digits = re.sub(r"\D", "", str(row[0]))[-10:]
    return cand_digits == priv_digits


def _merge_web_meta(base: dict[str, Any], extra: dict[str, Any], *, is_dir: bool) -> dict[str, Any]:
    """Merge complementary metadata across up to top 3 pages without leaking portal phones/links."""
    merged = dict(base) if base else {}
    scalar_keys = ["bio", "qualifications", "yearsExperience", "consultationFee", "address", "clinicName", "email", "lat", "lng"]
    if not is_dir:
        scalar_keys.extend(["phone", "bookingUrl"])
    for key in scalar_keys:
        if not merged.get(key) and extra.get(key):
            merged[key] = extra[key]
    if extra.get("telehealthAvailable"):
        merged["telehealthAvailable"] = True
    for list_key in ("subSpecialties", "openingHours", "images"):
        cur = list(merged.get(list_key) or [])
        for val in extra.get(list_key) or []:
            if val not in cur:
                cur.append(val)
        merged[list_key] = cur
    return merged


def _extract_taxonomy_capabilities(text: str, primary_spec: str) -> list[tuple[str, str]]:
    """Extract grounded `(tag, tagType)` condition/procedure pairs mentioned explicitly in doctor text."""
    if not text:
        return []
    low = re.sub(r"[^a-z0-9\s]", " ", text.lower())
    tax = load_taxonomy()["specialties"]
    spec_entry = tax.get(primary_spec) or {}
    found: list[tuple[str, str]] = []
    for tag_type, field in (("condition", "conditions"), ("procedure", "procedures")):
        for key in spec_entry.get(field, []):
            phrase = key.replace("_", " ")
            words = [w for w in phrase.split() if len(w) >= 4]
            if phrase in low or (len(words) >= 2 and all(w in low for w in words)):
                found.append((key, tag_type))
            elif len(words) == 1 and re.search(rf"\b{re.escape(words[0])}\b", low):
                found.append((key, tag_type))
    return found[:6]


def _apply_web_enrichment_to_doctor(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    *,
    web_meta: dict[str, Any],
    verified_hits: list[dict[str, Any]],
    best_url: str | None,
    city_clean: str,
    now_iso: str,
    record_evidence: bool = True,
) -> None:
    """Extract and persist all patient-facing doctor details safely into SQLite."""
    doc_id = str(row["id"])
    combined_snippets = " ".join(f"{h.get('title', '')} {h.get('content', '')}" for h in verified_hits)
    first_title = verified_hits[0]["title"] if verified_hits else ""
    first_content = verified_hits[0]["content"] if verified_hits else ""
    bio_or_title = f"{first_title} {web_meta.get('bio') or first_content}"
    explicit_phrases = _EXPLICIT_SPECIALTY_RE.findall(bio_or_title)

    quals = json.loads(row["qualificationsJson"] or "[]")
    if not quals:
        raw_q = web_meta.get("qualifications")
        if raw_q:
            quals = [q.strip() for q in str(raw_q).split(",") if q.strip()]
        elif bio_or_title:
            snip_degs = [m.group(0).strip() for m in DEGREE_PATTERN.finditer(bio_or_title)]
            quals = list(dict.fromkeys(snip_degs))[:5]

    existing_subs = json.loads(row["subSpecialtiesJson"] or "[]") if "subSpecialtiesJson" in row.keys() else []
    new_subs = list(dict.fromkeys([*existing_subs, *(str(s).strip() for s in (web_meta.get("subSpecialties") or []) if s)]))

    spec_res = resolve_specialty(
        qualifications=quals,
        website_specialties=list(web_meta.get("subSpecialties") or []) + explicit_phrases,
        clinic_name=first_title[:120] if (first_title and not explicit_phrases) else None,
    )
    new_spec = row["primarySpecialty"]
    new_conf = float(row["specialtyConfidence"] or 0.0)
    if spec_res.source != "fallback" and spec_res.confidence > new_conf:
        new_spec = spec_res.primary_specialty
        new_conf = spec_res.confidence

    caps = _extract_taxonomy_capabilities(f"{web_meta.get('bio') or ''} {combined_snippets}", new_spec)
    if caps and not new_subs:
        new_subs = [c[0].replace("_", " ").title() for c in caps[:4]]

    is_dir = bool(best_url and _host_matches(best_url, _DIRECTORY_DOMAINS))
    public_phone = row["phone"]
    if not public_phone and not is_dir:
        cand_raw = web_meta.get("phone")
        if not cand_raw:
            m_phone = _PHONE_IN_SNIPPET_RE.search(combined_snippets)
            cand_raw = m_phone.group(0) if m_phone else None
        cand_e164 = normalize_phone_e164(str(cand_raw)) if cand_raw else None
        if cand_e164 and not _is_private_mobile_match(conn, doc_id, cand_e164):
            public_phone = cand_e164

    extracted_clinic = clean_clinic_name(web_meta.get("clinicName"))
    if not extracted_clinic:
        clinic_name_match = _AFFILIATION_RE.search(str(web_meta.get("bio") or combined_snippets or "")) or CLINIC_AFFIL_RE.search(combined_snippets)
        if clinic_name_match:
            extracted_clinic = clean_clinic_name(clinic_name_match.group(1))

    extracted_address = web_meta.get("address")
    if not extracted_address and combined_snippets:
        m_addr = KOTA_ADDRESS_RE.search(combined_snippets)
        if m_addr:
            cand_addr = re.sub(r"\s+", " ", m_addr.group(1)).strip(" ,;:-")
            if 10 <= len(cand_addr) <= 200:
                extracted_address = cand_addr

    years_exp = web_meta.get("yearsExperience")
    if not years_exp and combined_snippets:
        m_exp = EXP_PATTERN.search(combined_snippets)
        if m_exp:
            try:
                yrs = int(m_exp.group(1))
                if 1 <= yrs <= 65:
                    years_exp = yrs
            except ValueError:
                pass

    fee = web_meta.get("consultationFee")
    if not fee and combined_snippets:
        m_fee = FEE_PATTERN.search(combined_snippets)
        if m_fee:
            try:
                fv = int(m_fee.group(1))
                if 50 <= fv <= 9999:
                    fee = f"₹{fv}"
            except ValueError:
                pass

    bio_text = web_meta.get("bio")
    if not bio_text and first_content and len(first_content.strip()) >= 25:
        bio_text = first_content.strip()[:450]

    locality = infer_locality(f"{combined_snippets} {extracted_address or ''} {bio_text or ''}", city_clean)

    raw_hrs = list(web_meta.get("openingHours") or [])
    if not raw_hrs and combined_snippets:
        raw_hrs = [re.sub(r"\s+", " ", h).strip() for h in OPD_HOURS_TEXT_RE.findall(combined_snippets)[:4]]
    opening_hours = {"weekdayText": [str(h) for h in raw_hrs if h]} if raw_hrs else {}
    telehealth = 1 if web_meta.get("telehealthAvailable") else None

    conn.execute(
        """
        UPDATE Doctor SET
            websiteUrl = COALESCE(?, websiteUrl),
            phone = COALESCE(?, phone),
            email = COALESCE(?, email),
            clinicName = COALESCE(?, clinicName),
            address = COALESCE(?, address),
            locality = COALESCE(?, locality),
            lat = COALESCE(?, lat),
            lng = COALESCE(?, lng),
            primarySpecialty = COALESCE(?, primarySpecialty),
            specialtyConfidence = MAX(specialtyConfidence, ?),
            subSpecialtiesJson = CASE WHEN ? != '[]' THEN ? ELSE subSpecialtiesJson END,
            qualificationsJson = CASE WHEN ? != '[]' THEN ? ELSE qualificationsJson END,
            yearsExperience = COALESCE(?, yearsExperience),
            consultationFee = COALESCE(?, consultationFee),
            bookingUrl = COALESCE(?, bookingUrl),
            telehealthAvailable = COALESCE(?, telehealthAvailable),
            bio = COALESCE(?, bio),
            openingHoursJson = CASE WHEN ? != '{}' THEN ? ELSE openingHoursJson END,
            lastVerifiedAt = ?,
            updatedAt = ?
        WHERE id = ?
        """,
        (
            best_url,
            public_phone,
            web_meta.get("email"),
            extracted_clinic,
            extracted_address,
            locality,
            web_meta.get("lat"),
            web_meta.get("lng"),
            new_spec,
            new_conf,
            json.dumps(new_subs[:8]),
            json.dumps(new_subs[:8]),
            json.dumps(quals),
            json.dumps(quals),
            years_exp,
            fee,
            web_meta.get("bookingUrl"),
            telehealth,
            bio_text,
            json.dumps(opening_hours),
            json.dumps(opening_hours),
            now_iso,
            now_iso,
            doc_id,
        ),
    )

    if raw_hrs:
        has_slots = conn.execute("SELECT 1 FROM OpdSlot WHERE doctorId = ?", (doc_id,)).fetchone()
        if not has_slots:
            for h_str in raw_hrs[:4]:
                for slot in parse_opd_timings(str(h_str)):
                    conn.execute(
                        "INSERT INTO OpdSlot (id, doctorId, dayOfWeek, startMin, endMin, source, verifiedAt) VALUES (?, ?, ?, ?, ?, ?, ?)",
                        (
                            f"opd_{uuid.uuid4().hex[:12]}",
                            doc_id,
                            slot.day_of_week,
                            slot.start_min,
                            slot.end_min,
                            "website_opd",
                            now_iso,
                        ),
                    )

    for cap_tag, cap_type in caps:
        conn.execute(
            """
            INSERT OR IGNORE INTO DoctorCapability (id, doctorId, tag, tagType, mentionCount, positiveCount, negativeCount, confidence)
            VALUES (?, ?, ?, ?, 1, 1, 0, 0.7)
            """,
            (f"cap_{uuid.uuid4().hex[:12]}", doc_id, cap_tag, cap_type),
        )

    for img in (web_meta.get("images") or [])[:2]:
        img_url = str(img.get("url") or "").strip()
        if not img_url or not is_safe_public_url(img_url):
            continue
        existing_img = conn.execute(
            "SELECT 1 FROM DoctorImage WHERE doctorId = ? AND url = ?",
            (doc_id, img_url),
        ).fetchone()
        if not existing_img:
            conn.execute(
                "INSERT INTO DoctorImage (id, doctorId, url, source, caption) VALUES (?, ?, ?, ?, ?)",
                (
                    f"img_{uuid.uuid4().hex[:12]}",
                    doc_id,
                    img_url,
                    str(img.get("source") or "website_og"),
                    str(img.get("caption") or "Verified clinic website photo"),
                ),
            )

    if record_evidence:
        conn.execute(
            "INSERT INTO FieldEvidence (id, doctorId, field, value, source, sourceUrl, confidence, capturedAt) "
            "VALUES (?, ?, 'searxngEnrich', ?, 'searxng_web', ?, ?, ?)",
            (
                f"ev_{uuid.uuid4().hex[:12]}",
                doc_id,
                json.dumps({"specialty": new_spec, "website": best_url}),
                best_url,
                0.7 if web_meta else 0.55,
                now_iso,
            ),
        )


async def backfill_existing_websites(
    city: str = "Kota",
    *,
    db_path: Path = DEFAULT_DB_PATH,
    limit: int = 1000,
) -> dict[str, int]:
    """Re-scrape already-discovered `websiteUrl`s politely across distinct hosts (zero search queries)."""
    if not db_path.exists():
        return {"scanned": 0, "updated": 0}
    city_clean = city.split(",")[0].strip()
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    now_iso = datetime.now(timezone.utc).isoformat()
    stats = {"scanned": 0, "updated": 0}

    try:
        rows = conn.execute(
            """
            SELECT id, fullName, city, primarySpecialty, specialtyConfidence, websiteUrl, phone,
                   clinicName, address, qualificationsJson, subSpecialtiesJson, yearsExperience,
                   consultationFee, openingHoursJson
            FROM Doctor
            WHERE lower(city) LIKE lower(?) AND optedOut = 0 AND websiteUrl IS NOT NULL
              AND id NOT IN (SELECT doctorId FROM FieldEvidence WHERE field = 'webBackfilled')
            ORDER BY fullName ASC
            LIMIT ?
            """,
            (f"%{city_clean}%", limit),
        ).fetchall()
        stats["scanned"] = len(rows)

        import asyncio
        import time

        host_locks: dict[str, asyncio.Lock] = {}
        host_last_ts: dict[str, float] = {}
        sem = asyncio.Semaphore(8)

        async def _fetch_row(r: sqlite3.Row) -> tuple[sqlite3.Row, dict[str, Any] | None]:
            url = str(r["websiteUrl"])
            if not is_safe_public_url(url):
                return (r, None)
            host = urlparse(url).netloc.lower()
            lock = host_locks.setdefault(host, asyncio.Lock())
            async with sem:
                async with lock:
                    wait = 2.0 - (time.monotonic() - host_last_ts.get(host, 0.0))
                    if wait > 0:
                        await asyncio.sleep(wait)
                    host_last_ts[host] = time.monotonic()
                    try:
                        meta = await enrich_from_public_website(url, doctor_name=str(r["fullName"]))
                    except TypeError:
                        meta = await enrich_from_public_website(url)
                    return (r, meta)

        # Process in chunks of 40 for steady DB checkpointing
        for i in range(0, len(rows), 40):
            chunk = rows[i : i + 40]
            results = await asyncio.gather(*(_fetch_row(r) for r in chunk))
            for r, meta in results:
                doc_id = str(r["id"])
                url = str(r["websiteUrl"])
                if meta:
                    _apply_web_enrichment_to_doctor(
                        conn,
                        r,
                        web_meta=meta,
                        verified_hits=[],
                        best_url=url,
                        city_clean=city_clean,
                        now_iso=now_iso,
                        record_evidence=False,
                    )
                    stats["updated"] += 1
                conn.execute(
                    "INSERT INTO FieldEvidence (id, doctorId, field, value, source, confidence, capturedAt) "
                    "VALUES (?, ?, 'webBackfilled', ?, 'searxng_web', 1.0, ?)",
                    (f"ev_{uuid.uuid4().hex[:12]}", doc_id, "backfilled", now_iso),
                )
            conn.commit()
    finally:
        conn.close()
    return stats


def build_deep_fallback_query(full_name: str, city: str, *, has_profile: bool) -> str:
    """Build targeted secondary query to recover missing address/degrees/phone/OPD timings."""
    city_clean = city.split(",")[0].strip()
    norm_tokens = normalize_name(full_name).split()
    if not norm_tokens:
        return ""
    if has_profile:
        clean_full = " ".join(norm_tokens).title()
        return f"Dr {clean_full} {city_clean} MBBS MD clinic address timings"
    # Simplify single-letter initials if first lookup missed the doctor
    long_tokens = [t for t in norm_tokens if len(t) > 1]
    base_name = " ".join(long_tokens if len(long_tokens) >= 2 else norm_tokens).title()
    return f"Dr {base_name} {city_clean} clinic hospital"


async def deep_enrich_doctors_via_searxng(
    city: str = "Kota",
    *,
    db_path: Path = DEFAULT_DB_PATH,
    searxng_url: str | None = None,
    client: PoliteHttpClient | None = None,
    fetch_websites: bool = True,
    limit: int = 200,
    skip_attempted: bool = True,
) -> dict[str, Any]:
    """
    Second-pass multi-hit deep SearXNG enrichment targeting EVERY doctor missing core details:
    `websiteUrl`, `address`, `phone`, `clinicName`, `qualifications`, `yearsExperience`, `openingHours`, or `consultationFee`.
    Merges up to top 3 verified pages + all relevant snippets, populates OpdSlot & DoctorCapability,
    and falls back to a targeted secondary query when primary results lack details.
    """
    if os.getenv("ENABLE_SEARXNG", "true").strip().lower() != "true":
        return {"in": 0, "queries": 0, "enriched": 0, "websites_parsed": 0, "skipped": "ENABLE_SEARXNG=false"}
    if not db_path.exists():
        return {"in": 0, "queries": 0, "enriched": 0, "websites_parsed": 0}

    city_clean = city.split(",")[0].strip()
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    now_iso = datetime.now(timezone.utc).isoformat()
    stats: dict[str, Any] = {"in": 0, "queries": 0, "enriched": 0, "websites_parsed": 0, "errors": 0}

    try:
        attempted_clause = (
            "AND id NOT IN (SELECT doctorId FROM FieldEvidence WHERE field = 'searxngDeepAttempted')"
            if skip_attempted
            else ""
        )
        rows = conn.execute(
            f"""
            SELECT id, fullName, city, primarySpecialty, specialtyConfidence, websiteUrl, phone,
                   clinicName, address, qualificationsJson, subSpecialtiesJson, yearsExperience,
                   consultationFee, openingHoursJson
            FROM Doctor
            WHERE lower(city) LIKE lower(?) AND optedOut = 0
              AND (
                  websiteUrl IS NULL
                  OR address IS NULL
                  OR phone IS NULL
                  OR clinicName IS NULL
                  OR qualificationsJson = '[]'
                  OR yearsExperience IS NULL
                  OR openingHoursJson = '{{}}'
                  OR consultationFee IS NULL
              )
              {attempted_clause}
            ORDER BY (websiteUrl IS NOT NULL) DESC,
                     ((address IS NULL) + (phone IS NULL) + (qualificationsJson = '[]') + (openingHoursJson = '{{}}') + (clinicName IS NULL)) DESC,
                     fullName ASC
            LIMIT ?
            """,
            (f"%{city_clean}%", limit),
        ).fetchall()
        stats["in"] = len(rows)

        for row in rows:
            doc_id = str(row["id"])
            full_name = str(row["fullName"])
            q1 = build_batch_or_query([full_name], city_clean)
            if not q1:
                continue

            combined_hits: list[dict[str, Any]] = []
            seen_urls: set[str] = set()

            async def _run_q(q_str: str) -> None:
                stats["queries"] += 1
                try:
                    res = await query_searxng(q_str, searxng_url=searxng_url, client=client, max_results=12)
                    for h in res:
                        if h["url"] not in seen_urls:
                            seen_urls.add(h["url"])
                            combined_hits.append(h)
                except Exception as exc:
                    stats["errors"] += 1
                    stats["last_error"] = f"{type(exc).__name__}: {exc}"

            await _run_q(q1)
            relevant = [
                h for h in combined_hits
                if hit_mentions_doctor(full_name, city_clean, h["title"], h["content"], require_city_in_snippet=not fetch_websites)
            ]

            # Run targeted Query 2 when Query 1 missed or when doctor still lacks address/degrees/clinic/OPD
            needs_more = (
                len(relevant) < 2
                or not row["address"]
                or row["qualificationsJson"] == "[]"
                or row["openingHoursJson"] == "{}"
            )
            if needs_more:
                q2 = build_deep_fallback_query(full_name, city_clean, has_profile=bool(row["websiteUrl"] or relevant))
                if q2 and q2 != q1:
                    await _run_q(q2)
                    relevant = [
                        h for h in combined_hits
                        if hit_mentions_doctor(full_name, city_clean, h["title"], h["content"], require_city_in_snippet=not fetch_websites)
                    ]

            relevant = sorted(relevant, key=lambda h: _score_hit_domain(h, full_name), reverse=True)

            if relevant:
                best_url: str | None = row["websiteUrl"]
                web_meta: dict[str, Any] = {}
                verified_hits: list[dict[str, Any]] = []
                existing_url = str(row["websiteUrl"] or "")
                has_backfill = bool(
                    conn.execute(
                        "SELECT 1 FROM FieldEvidence WHERE doctorId = ? AND field = 'webBackfilled'",
                        (doc_id,),
                    ).fetchone()
                )

                # Fetch up to 3 distinct new candidate pages concurrently (polite per-host delay)
                candidate_hits = [
                    h for h in relevant
                    if not (has_backfill and h["url"] == existing_url)
                ][:3]
                snippet_hits = [
                    h for h in relevant
                    if city_clean.lower() in f"{h['title']} {h['content']}".lower()
                ]

                if fetch_websites and candidate_hits:
                    import asyncio
                    import time

                    host_locks: dict[str, asyncio.Lock] = {}
                    host_last: dict[str, float] = {}

                    async def _fetch_candidate(h: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any] | None]:
                        u = h["url"]
                        if not is_safe_public_url(u):
                            return (h, None)
                        host = urlparse(u).netloc.lower()
                        lock = host_locks.setdefault(host, asyncio.Lock())
                        async with lock:
                            wait = 2.0 - (time.monotonic() - host_last.get(host, 0.0))
                            if wait > 0:
                                await asyncio.sleep(wait)
                            host_last[host] = time.monotonic()
                            try:
                                m = await enrich_from_public_website(u, doctor_name=full_name)
                            except TypeError:
                                m = await enrich_from_public_website(u)
                            return (h, m)

                    fetched_results = await asyncio.gather(*(_fetch_candidate(h) for h in candidate_hits))
                    for hit, meta in fetched_results:
                        url = hit["url"]
                        is_dir = _host_matches(url, _DIRECTORY_DOMAINS)
                        snippet_has_city = city_clean.lower() in f"{hit['title']} {hit['content']}".lower()
                        page_bio = str((meta or {}).get("bio") or "")
                        page_addr = str((meta or {}).get("address") or "")
                        has_city = (
                            snippet_has_city
                            or bool(meta and meta.get("mentionsKota"))
                            or city_clean.lower() in page_bio.lower()
                            or city_clean.lower() in page_addr.lower()
                        )
                        if meta and has_city:
                            web_meta = _merge_web_meta(web_meta, meta, is_dir=is_dir)
                            if not best_url or (_host_matches(best_url, _DIRECTORY_DOMAINS) and not is_dir):
                                best_url = url
                            verified_hits.append(hit)
                            stats["websites_parsed"] += 1

                for sh in snippet_hits:
                    if sh not in verified_hits:
                        verified_hits.append(sh)
                        if not best_url:
                            best_url = sh["url"]

                if verified_hits:
                    # Skip ambiguous homonym specialty upgrade if directories conflict, still allow safe non-spec fields
                    hit_specs = {
                        resolve_specialty(website_specialties=[m]).primary_specialty
                        for h in relevant[:5]
                        for m in _EXPLICIT_SPECIALTY_RE.findall(f"{h['title']} {h['content']}")
                    }
                    hit_specs.discard("general_medicine")
                    if len(hit_specs) <= 1 or (best_url and not _host_matches(best_url, _DIRECTORY_DOMAINS)):
                        _apply_web_enrichment_to_doctor(
                            conn,
                            row,
                            web_meta=web_meta,
                            verified_hits=verified_hits,
                            best_url=best_url,
                            city_clean=city_clean,
                            now_iso=now_iso,
                        )
                        stats["enriched"] += 1

            conn.execute(
                "INSERT INTO FieldEvidence (id, doctorId, field, value, source, confidence, capturedAt) "
                "VALUES (?, ?, 'searxngDeepAttempted', ?, 'searxng_web', 1.0, ?)",
                (f"ev_{uuid.uuid4().hex[:12]}", doc_id, "attempted", now_iso),
            )
            conn.commit()
    finally:
        conn.close()

    return stats
