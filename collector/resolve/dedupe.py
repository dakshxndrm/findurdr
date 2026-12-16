"""Entity resolution and deduplication across Google, OSM, Hospital Rosters, NMC, and Manual Gold Set."""

from __future__ import annotations

from dataclasses import dataclass
from math import atan2, cos, radians, sin, sqrt
from typing import Any

from rapidfuzz import fuzz

from collector.models import RawDoctor
from collector.resolve.normalize import normalize_name


def haversine_meters(lat1: float | None, lon1: float | None, lat2: float | None, lon2: float | None) -> float | None:
    if None in (lat1, lon1, lat2, lon2):
        return None
    r = 6371000.0
    dlat = radians(float(lat2) - float(lat1))  # type: ignore[arg-type]
    dlon = radians(float(lon2) - float(lon1))  # type: ignore[arg-type]
    a = sin(dlat / 2) ** 2 + cos(radians(float(lat1))) * cos(radians(float(lat2))) * sin(dlon / 2) ** 2  # type: ignore[arg-type]
    return 2.0 * r * atan2(sqrt(a), sqrt(1.0 - a))


def compute_match_score(a: RawDoctor, b: RawDoctor) -> float:
    """
    Score probability that two RawDoctor records refer to the same person:
      - Same NMC reg no or googlePlaceId: 1.0 (auto-merge)
      - Same E.164 phone: +0.5
      - token_sort_ratio(normalizedName) >= 88: +0.3
      - Geo distance < 100m: +0.2
      - Same hospital + name ratio >= 92: +0.4
    """
    if a.nmc_reg_no and b.nmc_reg_no and a.nmc_reg_no.strip().lower() == b.nmc_reg_no.strip().lower():
        return 1.0
    if a.google_place_id and b.google_place_id and a.google_place_id == b.google_place_id:
        return 1.0

    norm_a = a.normalized_name or normalize_name(a.full_name)
    norm_b = b.normalized_name or normalize_name(b.full_name)
    if not norm_a or not norm_b:
        return 0.0

    name_ratio = fuzz.token_sort_ratio(norm_a, norm_b)
    # Handle "Dr. Arvind Mathur" vs "Dr Arvind Mathur Clinic" (same person tokens + clinic suffix)
    tokens_a = norm_a.split()
    tokens_b = norm_b.split()
    if len(tokens_a) >= 2 and len(tokens_b) >= 2:
        if tokens_a[0] != tokens_b[0] and name_ratio < 88:
            return 0.0
        if set(tokens_a).issubset(set(tokens_b)) or set(tokens_b).issubset(set(tokens_a)):
            extra = (set(tokens_a) ^ set(tokens_b))
            if extra.issubset({"clinic", "hospital", "centre", "center", "care"}):
                name_ratio = max(name_ratio, 94)

    score = 0.0
    if a.phone and b.phone and a.phone == b.phone:
        score += 0.5
    if name_ratio >= 88:
        score += 0.3
    dist = haversine_meters(a.lat, a.lng, b.lat, b.lng)
    if dist is not None and dist < 100.0:
        score += 0.2
    if (
        a.hospital_name
        and b.hospital_name
        and fuzz.token_sort_ratio(a.hospital_name.lower(), b.hospital_name.lower()) >= 85
        and name_ratio >= 92
    ):
        score += 0.4

    return round(min(1.0, score), 2)


@dataclass
class DedupeResult:
    groups: list[list[RawDoctor]]
    review_candidates: list[dict[str, Any]]


def group_duplicates(records: list[RawDoctor]) -> DedupeResult:
    """
    Group records using blocking keys + Section 5 match thresholds:
      >= 0.8: auto-merge
      0.5 .. <0.8: keep separate and flag ReviewQueue ('possible_duplicate')
      < 0.5: keep separate
    """
    groups: list[list[RawDoctor]] = []
    review_candidates: list[dict[str, Any]] = []

    for rec in records:
        if not rec.normalized_name:
            rec.normalized_name = normalize_name(rec.full_name)

        best_idx: int | None = None
        best_score = 0.0

        for idx, grp in enumerate(groups):
            rep = grp[0]
            # Blocking: same city, OR shared phone/place/nmc
            same_city = rep.city.split(",")[0].strip().lower() == rec.city.split(",")[0].strip().lower()
            if not same_city:
                continue
            prefix_match = (rep.normalized_name[:4] == rec.normalized_name[:4]) if (rep.normalized_name and rec.normalized_name) else False
            shared_id = bool(
                (rep.phone and rec.phone and rep.phone == rec.phone)
                or (rep.google_place_id and rec.google_place_id and rep.google_place_id == rec.google_place_id)
                or (rep.nmc_reg_no and rec.nmc_reg_no and rep.nmc_reg_no == rec.nmc_reg_no)
            )
            if not (prefix_match or shared_id):
                continue

            s = compute_match_score(rep, rec)
            if s > best_score:
                best_score = s
                best_idx = idx

        if best_idx is not None and best_score >= 0.8:
            groups[best_idx].append(rec)
        else:
            groups.append([rec])
            if best_idx is not None and 0.5 <= best_score < 0.8:
                review_candidates.append({
                    "reason": "possible_duplicate",
                    "score": best_score,
                    "a_name": groups[best_idx][0].full_name,
                    "b_name": rec.full_name,
                    "a_temp_id": groups[best_idx][0].temp_id,
                    "b_temp_id": rec.temp_id,
                })

    return DedupeResult(groups=groups, review_candidates=review_candidates)
