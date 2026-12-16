"""Grounded, taxonomy-only Review Intelligence (Section 7)."""

from __future__ import annotations

import hashlib
import json
import re
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

from langdetect import detect
from rapidfuzz import fuzz

from collector.config import ROOT_DIR, load_taxonomy
from collector.models import ReviewExtraction


PROMPT_VERSION = "v2.0"
REVIEW_CACHE_PATH = ROOT_DIR / "collector" / ".review_cache.json"

HINGLISH_MARKERS = {
    "hai", "aur", "bahut", "accha", "achha", "dard", "me", "ke", "ko", "se",
    "bhaiya", "docter", "dawai", "ilaj", "theek", "ghutne", "pet", "bukhar", "chakkar",
}

CARE_SIGNAL_PATTERNS: list[tuple[str, str, tuple[str, ...]]] = [
    ("listens_patiently", "Listens patiently", (r"\blisten", r"\bpatiently\b", r"\bgives?\s*(?:enough|proper|ample)\s*time\b", r"\bno\s*rush\b")),
    ("clear_explanation", "Clear explanation", (r"\bexplain", r"\bclarity\b", r"\bclearly\b", r"\bunderstand\b")),
    ("honest_minimal_tests", "Honest & minimal tests", (r"\bunnecessary\s*(?:test|medicine|meds|surgery)\b", r"\bhonest\b", r"\bgenuine\b", r"\bno\s*extra\s*test")),
    ("clean_clinic", "Hygienic clinic & staff", (r"\bclean\b", r"\bhygien", r"\bpolite\s*staff\b", r"\bhelpful\s*staff\b")),
    ("long_wait", "Long waiting time", (r"\blong\s*wait", r"\bwaiting\s*time\b", r"\bcrowded\b", r"\bdelay\b")),
    ("good_follow_up", "Good follow-up", (r"\bfollow[\s-]*up\b", r"\brecovery\b", r"\bavailable\s*on\s*call\b")),
]

POSITIVE_SIGNAL_KEYS = {"listens_patiently", "clear_explanation", "honest_minimal_tests", "clean_clinic", "good_follow_up"}


def detect_review_language(text: str) -> str:
    if any("\u0900" <= ch <= "\u097F" for ch in text):
        return "hi"
    tokens = set(re.findall(r"[a-z]+", text.lower()))
    if len(tokens & HINGLISH_MARKERS) >= 2:
        return "hinglish"
    try:
        lang = detect(text)
        return "hi" if lang == "hi" else "en"
    except Exception:
        return "en"


def is_quote_grounded(quote: str, review_text: str) -> bool:
    if not quote or not review_text:
        return False
    q = quote.strip().lower()
    t = review_text.strip().lower()
    if q in t:
        return True
    return fuzz.partial_ratio(q, t) >= 90


def _extract_snippet(text: str, match_start: int, max_len: int = 190) -> str:
    sentences = re.split(r"(?<=[.!?])\s+", text.strip())
    pos = 0
    for sent in sentences:
        end = pos + len(sent)
        if pos <= match_start <= end + 1:
            clean = sent.strip()
            return clean if len(clean) <= max_len else clean[: max_len - 3].rstrip() + "..."
        pos = end + 1
    clean = text.strip()
    return clean if len(clean) <= max_len else clean[: max_len - 3].rstrip() + "..."


def filter_suspicious_reviews(reviews: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Skip reviews < 15 chars, exact duplicates, or single-day 5-star burst spam."""
    seen_texts: set[str] = set()
    date_five_star_counts: Counter[str] = Counter()
    for r in reviews:
        if float(r.get("rating") or 0) >= 5.0 and r.get("publishedAt"):
            date_five_star_counts[str(r["publishedAt"])] += 1

    filtered: list[dict[str, Any]] = []
    for r in reviews:
        text = str(r.get("text") or "").strip()
        if len(text) < 15:
            continue
        norm_text = re.sub(r"\s+", " ", text.lower())
        if norm_text in seen_texts:
            continue
        seen_texts.add(norm_text)
        pub = str(r.get("publishedAt") or "")
        if pub and date_five_star_counts[pub] >= 8 and float(r.get("rating") or 0) == 5.0:
            # Down-weight/skip obvious same-day 5-star burst
            continue
        filtered.append(r)
    return filtered


def _load_review_cache(cache_path: Path = REVIEW_CACHE_PATH) -> dict[str, Any]:
    if not cache_path.exists():
        return {}
    try:
        return json.loads(cache_path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _save_review_cache(cache: dict[str, Any], cache_path: Path = REVIEW_CACHE_PATH) -> None:
    cache_path.write_text(json.dumps(cache, indent=2), encoding="utf-8")


def _extract_taxonomy_hits_deterministic(review_id: str, text: str, rating: float) -> ReviewExtraction:
    tax = load_taxonomy()
    low = text.lower()
    matched_conditions: list[str] = []
    matched_procedures: list[str] = []
    first_match_pos: int | None = None

    for key, cdef in tax["conditions"].items():
        terms = [cdef["label"].lower(), key.replace("_", " ")] + [h.lower() for h in cdef.get("hinglish", [])]
        for term in terms:
            idx = low.find(term)
            if idx != -1:
                matched_conditions.append(key)
                if first_match_pos is None:
                    first_match_pos = idx
                break

    for key, pdef in tax["procedures"].items():
        terms = [pdef["label"].lower(), key.replace("_", " ")] + [h.lower() for h in pdef.get("hinglish", [])]
        for term in terms:
            idx = low.find(term)
            if idx != -1:
                matched_procedures.append(key)
                if first_match_pos is None:
                    first_match_pos = idx
                break

    care_signals: list[Any] = []
    for sig_key, _label, patterns in CARE_SIGNAL_PATTERNS:
        if any(re.search(pat, text, re.IGNORECASE) for pat in patterns):
            if sig_key == "honest_minimal_tests" and re.search(r"\b(?:too\s*many|forced)\s*(?:unnecessary\s*)?tests\b", text, re.IGNORECASE):
                continue
            care_signals.append(sig_key)

    sentiment = "positive" if rating >= 4.0 else ("neutral" if rating >= 3.0 else "negative")
    quote = _extract_snippet(text, first_match_pos or 0, max_len=190) if (matched_conditions or matched_procedures) else ""

    return ReviewExtraction(
        review_id=review_id,
        conditions=matched_conditions,
        procedures=matched_procedures,
        sentiment=sentiment,
        care_signals=care_signals,
        quote=quote,
    )


def analyze_reviews(
    reviews: list[dict[str, Any]],
    doctor_name: str,
    specialty: str,
    min_mentions_for_badge: int = 1,
    total_review_count: int | None = None,
    llm_extractions: list[ReviewExtraction] | None = None,
) -> dict[str, Any]:
    """
    Section 7 Review Intelligence:
      - Filters spam/tiny reviews
      - Enforces taxonomy-only keys & quote grounding (>= 0.90)
      - Computes capability confidence = min(1, mentionCount/5) * (positiveCount/max(1, mentionCount))
      - Enforces cold-start rule (< 5 total reviews -> coldStart = True)
    """
    tax = load_taxonomy()
    allowed_conditions = set(tax["conditions"].keys())
    allowed_procedures = set(tax["procedures"].keys())

    clean_reviews = filter_suspicious_reviews(reviews)
    llm_by_id = {e.review_id: e for e in (llm_extractions or [])}
    cache = _load_review_cache()
    cache_dirty = False

    cap_buckets: dict[str, dict[str, Any]] = {}
    care_counts: Counter[str] = Counter()
    inferred_spec_counts: Counter[str] = Counter()
    per_review_tags: list[list[str]] = []

    for idx, rev in enumerate(reviews):
        rid = str(rev.get("id") or idx)
        text = str(rev.get("text") or "").strip()
        rating = float(rev.get("rating") or 4.0)

        if rev not in clean_reviews:
            per_review_tags.append([])
            continue

        rev_hash = hashlib.sha256(f"{text}|{PROMPT_VERSION}".encode("utf-8")).hexdigest()
        ext = llm_by_id.get(rid)
        if ext is None and rev_hash in cache:
            try:
                ext = ReviewExtraction.model_validate(cache[rev_hash])
            except Exception:
                ext = None

        if ext is None:
            ext = _extract_taxonomy_hits_deterministic(rid, text, rating)
            cache[rev_hash] = ext.model_dump()
            cache_dirty = True

        # Grounding check: drop quotes not grounded in review text, and discard out-of-taxonomy tags
        valid_conds = [c for c in ext.conditions if c in allowed_conditions]
        valid_procs = [p for p in ext.procedures if p in allowed_procedures]
        grounded_quote = ext.quote if (ext.quote and is_quote_grounded(ext.quote, text)) else ""

        if (valid_conds or valid_procs) and not grounded_quote:
            # Grounding failed -> drop extracted capability tags for this review
            valid_conds = []
            valid_procs = []

        tags_for_ui: list[str] = []
        is_pos = ext.sentiment == "positive" or rating >= 3.5

        for tag_key, tag_type in [(c, "condition") for c in valid_conds] + [(p, "procedure") for p in valid_procs]:
            label = (
                tax["conditions"][tag_key]["label"]
                if tag_type == "condition"
                else tax["procedures"][tag_key]["label"]
            )
            tags_for_ui.append(label)

            # Infer specialty hints
            spec_list = (
                tax["conditions"][tag_key]["specialties"]
                if tag_type == "condition"
                else tax["procedures"][tag_key]["specialties"]
            )
            for s in spec_list:
                inferred_spec_counts[s] += 1

            bucket = cap_buckets.setdefault(tag_key, {
                "tag": tag_key,
                "conditionOrProcedure": label,
                "category": tag_type,
                "mentionCount": 0,
                "positiveCount": 0,
                "negativeCount": 0,
                "quotes": [],
            })
            bucket["mentionCount"] += 1
            if is_pos:
                bucket["positiveCount"] += 1
            else:
                bucket["negativeCount"] += 1
            if grounded_quote and grounded_quote not in bucket["quotes"] and len(bucket["quotes"]) < 3:
                bucket["quotes"].append(grounded_quote)

        for sig in ext.care_signals:
            care_counts[sig] += 1

        per_review_tags.append(tags_for_ui)

    if cache_dirty:
        _save_review_cache(cache)

    capabilities: list[dict[str, Any]] = []
    for b in cap_buckets.values():
        cnt = b["mentionCount"]
        pos = b["positiveCount"]
        quotes = b["quotes"]
        if cnt < min_mentions_for_badge or not quotes:
            continue
        conf = round(min(1.0, cnt / 5.0) * (pos / max(1, cnt)), 2)
        capabilities.append({
            "tag": b["tag"],
            "conditionOrProcedure": b["conditionOrProcedure"],
            "category": b["category"],
            "mentionCount": cnt,
            "positiveCount": pos,
            "negativeCount": b["negativeCount"],
            "positiveRatio": round(pos / max(1, cnt), 2),
            "confidence": conf,
            "sampleQuote": quotes[0],
            "quotes": quotes,
        })

    capabilities.sort(key=lambda x: (-x["mentionCount"], -x["confidence"]))

    sig_labels = {k: lbl for k, lbl, _ in CARE_SIGNAL_PATTERNS}
    care_style_tags = [
        {
            "tag": sig_labels.get(k, k),
            "key": k,
            "count": cnt,
            "sentiment": "positive" if k in POSITIVE_SIGNAL_KEYS else "watchout",
        }
        for k, cnt in care_counts.most_common(5)
    ]

    inferred_sub_specs = [
        tax["specialties"][k]["label"]
        for k, _ in inferred_spec_counts.most_common(3)
        if k in tax["specialties"]
    ]

    effective_total = total_review_count if total_review_count is not None else len(reviews)
    is_cold_start = effective_total < 5

    summary = _build_summary(doctor_name, specialty, len(clean_reviews), capabilities, care_style_tags)

    return {
        "capabilities": capabilities[:8],
        "inferredSubSpecialties": inferred_sub_specs,
        "careStyleTags": care_style_tags,
        "reviewSummary": summary,
        "perReviewTags": per_review_tags,
        "isColdStart": is_cold_start,
    }


def _build_summary(
    doctor_name: str,
    specialty: str,
    review_count: int,
    capabilities: list[dict[str, Any]],
    care_style_tags: list[dict[str, Any]],
) -> str:
    if review_count == 0:
        return f"Public profile indexed for {specialty}. Verified patient review insights will appear once enough reviews are collected."

    top_caps = [c["conditionOrProcedure"] for c in capabilities[:3]]
    positives = [s["tag"].lower() for s in care_style_tags if s["sentiment"] == "positive"][:2]
    watchouts = [s["tag"].lower() for s in care_style_tags if s["sentiment"] == "watchout"][:1]

    parts = []
    if top_caps:
        parts.append(
            f"Across {review_count} analyzed public review{'s' if review_count != 1 else ''}, "
            f"patients mention visiting {doctor_name} for {', '.join(top_caps)}."
        )
    else:
        parts.append(
            f"Based on {review_count} analyzed public review{'s' if review_count != 1 else ''} in {specialty}."
        )
    if positives:
        parts.append(f"Reviewers highlight: {' and '.join(positives)}.")
    if watchouts:
        parts.append(f"Note: some visitors mention {watchouts[0]}.")
    return " ".join(parts)


async def enhance_summary_with_gemini(
    doctor_name: str,
    specialty: str,
    reviews: list[dict[str, Any]],
    fallback_summary: str,
) -> str:
    # Deterministic grounded summary is always preferred unless optional LLM summary requested
    del doctor_name, specialty, reviews
    return fallback_summary
