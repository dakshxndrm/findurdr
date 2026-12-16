"""Confidence-ranked specialty resolver per Section 6."""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

from collector.config import load_taxonomy


@dataclass
class SpecialtyCandidate:
    specialty_key: str
    confidence: float
    source: str


@dataclass
class SpecialtyResolution:
    primary_specialty: str
    confidence: float
    source: str
    is_inferred: bool
    conflict: bool
    conflict_note: str | None = None


_MBBS_ONLY_RE = re.compile(r"\bMBBS\b", re.IGNORECASE)
_SPECIALIST_DEGREE_RE = re.compile(
    r"\b(MD|MS|DM|MCh|DNB|MDS|BDS|BAMS|BHMS|BUMS|BPT|MPT|DCH|DGO|DLO|DOMS|DO|DVD|DDVL|DTCD|D\.?Ortho|FRCS|MRCP)\b",
    re.IGNORECASE,
)


def _match_taxonomy_text(text: str) -> str | None:
    tax = load_taxonomy()["specialties"]
    low = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii").strip().lower()
    if low in tax:
        return low
    # Specific multi-word & clinic-name keywords checked before broad fallbacks
    clinic_hints: list[tuple[str, tuple[str, ...]]] = [
        ("ophthalmology", ("eye", "vision", "retina", "cataract", "netra", "lasik")),
        ("ent", ("ent", "ear nose", "sinus", "tonsil", "head & neck", "head and neck")),
        ("dermatology", ("skin", "derma", "twacha", "hair", "laser", "cosmet")),
        ("orthopedics", ("ortho", "bone", "joint", "spine", "fracture", "arthroscop")),
        ("cardiology", ("heart", "cardio", "cardiac")),
        ("pediatrics", ("child", "pediatric", "paediatric", "kids", "neonat", "vaccination")),
        ("gynecology_obstetrics", ("gynec", "gynaec", "obstetric", "women", "maternity", "pcod", "pcos", "ivf", "fertility")),
        ("dentistry", ("dental", "dentist", "tooth", "teeth", "implant", "orthodont")),
        ("psychiatry", ("psychiatr", "mind", "mental", "counsell", "de-addiction")),
        ("neurology", ("neuro", "brain", "epilepsy", "stroke")),
        ("gastroenterology", ("gastro", "liver", "endoscop", "digestive", "stomach")),
        ("urology", ("urolog", "kidney stone", "androlog", "prostate")),
        ("pulmonology", ("pulmono", "chest", "lung", "respiratory", "asthma")),
        ("endocrinology", ("endocrin", "diabet", "thyroid")),
        ("nephrology", ("nephro", "renal", "dialysis")),
        ("general_surgery", ("general surgeon", "laparoscop", "proctolog", "piles")),
        ("oncology", ("oncolog", "cancer")),
        ("physiotherapy", ("physio", "rehab", "chiropract")),
        ("ayush", ("ayurved", "homeopath", "bams", "bhms")),
    ]
    for key, hints in clinic_hints:
        for h in hints:
            if re.search(rf"\b{re.escape(h)}", low):
                return key

    for key, spec in tax.items():
        if spec["label"].lower() == low:
            return key
        for alias in spec.get("aliases_en", []) + spec.get("aliases_hinglish", []) + spec.get("aliases_hi", []):
            if alias.lower() in low:
                return key
    return None


def resolve_from_degrees(qualifications: list[str]) -> SpecialtyCandidate | None:
    if not qualifications:
        return None
    joined = re.sub(r"\s+", " ", re.sub(r"[()]", " ", " ".join(qualifications))).strip()
    tax = load_taxonomy()["specialties"]

    # Check specific specialist degrees first (skipping general_medicine MBBS)
    for key, spec in tax.items():
        if key == "general_medicine":
            continue
        for deg in spec.get("degrees", []):
            if deg.lower() in joined.lower():
                return SpecialtyCandidate(specialty_key=key, confidence=0.95, source="degree")

    # MBBS only (no specialist PG degree) -> general_medicine, never a specialist
    if _MBBS_ONLY_RE.search(joined) and not _SPECIALIST_DEGREE_RE.search(joined):
        return SpecialtyCandidate(specialty_key="general_medicine", confidence=0.95, source="degree_mbbs_only")

    # MD/DNB Medicine (never match bare MBBS when specialist PG degrees like MD/MS/DNB exist)
    for deg in tax["general_medicine"]["degrees"]:
        if deg.upper() == "MBBS":
            continue
        if deg.lower() in joined.lower():
            return SpecialtyCandidate(specialty_key="general_medicine", confidence=0.95, source="degree")
    return None


def resolve_specialty(
    qualifications: list[str] | None = None,
    hospital_department: str | None = None,
    website_specialties: list[str] | None = None,
    clinic_name: str | None = None,
    review_inferred_specialty: str | None = None,
    review_confidence: float = 0.0,
    google_category: str | None = None,
) -> SpecialtyResolution:
    """
    Resolve canonical primarySpecialty using Section 6 priority:
      1. Degree-based (0.95; MBBS-only -> general_medicine)
      2. Hospital department label (0.85)
      3. Website text / JSON-LD medicalSpecialty (0.75)
      4. Name / clinic keywords (0.60)
      5. Review-inferred (<= 0.60, labelled inferred)
      6. Google category only (0.30)
    """
    candidates: list[SpecialtyCandidate] = []

    deg_cand = resolve_from_degrees(qualifications or [])
    if deg_cand:
        candidates.append(deg_cand)

    if hospital_department:
        k = _match_taxonomy_text(hospital_department)
        if k:
            candidates.append(SpecialtyCandidate(k, 0.85, "hospital_department"))

    for ws in website_specialties or []:
        k = _match_taxonomy_text(ws)
        if k:
            candidates.append(SpecialtyCandidate(k, 0.75, "website_metadata"))
            break

    if clinic_name:
        k = _match_taxonomy_text(clinic_name)
        if k:
            candidates.append(SpecialtyCandidate(k, 0.60, "clinic_name"))

    if review_inferred_specialty:
        k = _match_taxonomy_text(review_inferred_specialty)
        if k:
            candidates.append(SpecialtyCandidate(k, min(0.60, max(0.35, review_confidence)), "review_inferred"))

    if google_category:
        k = _match_taxonomy_text(google_category)
        if k:
            candidates.append(SpecialtyCandidate(k, 0.30, "google_category"))

    if not candidates:
        return SpecialtyResolution(
            primary_specialty="general_medicine",
            confidence=0.2,
            source="fallback",
            is_inferred=True,
            conflict=False,
        )

    candidates.sort(key=lambda c: -c.confidence)
    best = candidates[0]

    # Check conflict between top two distinct specialties >= 0.60
    conflict = False
    conflict_note = None
    for other in candidates[1:]:
        if other.specialty_key != best.specialty_key and other.confidence >= 0.60 and best.confidence >= 0.60:
            conflict = True
            conflict_note = (
                f"Specialty conflict: {best.specialty_key} ({best.source}, {best.confidence}) "
                f"vs {other.specialty_key} ({other.source}, {other.confidence})"
            )
            break

    return SpecialtyResolution(
        primary_specialty=best.specialty_key,
        confidence=best.confidence,
        source=best.source,
        is_inferred=(best.source == "review_inferred"),
        conflict=conflict,
        conflict_note=conflict_note,
    )
