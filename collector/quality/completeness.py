"""Profile completeness calculation excluding Google-only fields (v2 Section 10.1)."""

from __future__ import annotations

from collector.models import RawDoctor


def compute_profile_completeness(doc: RawDoctor) -> float:
    """
    Weighted completeness score (0.0 .. 1.0) using non-Google fields only:
      - name: 0.10
      - specialty: 0.15
      - qualifications: 0.15
      - verified identity (IMA / NMC / Self-Claimed): 0.15
      - clinic phone (non-Google): 0.10
      - address + geo (non-Google): 0.10
      - OPD schedule (non-Google): 0.10
      - website: 0.05
      - photo (non-Google): 0.05
      - clinic/affiliation name: 0.05
    """
    is_google = doc.source in ("google_places", "google_places_match")
    score = 0.0
    if doc.full_name.strip():
        score += 0.10
    if doc.primary_specialty:
        score += 0.15
    if doc.qualifications:
        score += 0.15
    if (
        doc.verification_status in ("IMA_VERIFIED", "NMC_VERIFIED", "SELF_CLAIMED")
        or bool(doc.ima_number)
        or bool(doc.nmc_reg_no)
    ):
        score += 0.15
    if not is_google and doc.phone:
        score += 0.10
    if not is_google and doc.address and doc.lat is not None and doc.lng is not None:
        score += 0.10
    if not is_google and (doc.opd_slots or (doc.opening_hours and any(doc.opening_hours.values()))):
        score += 0.10
    if not is_google and doc.website_url:
        score += 0.05
    if not is_google and any(img.source != "google_places" for img in doc.images):
        score += 0.05
    if doc.hospital_name:
        score += 0.05
    return round(min(1.0, score), 2)
