"""Source-priority field merger with full FieldEvidence audit logging (Section 2 & 5)."""

from __future__ import annotations

import json
from typing import Any

from collector.models import FieldEvidenceItem, RawDoctor, VerificationStatusType


# Lower number = higher trust (Section 2)
SOURCE_PRIORITY: dict[str, int] = {
    "doctor_claim": 1,
    "self_claimed": 1,
    "nmc": 2,
    "nmc_register": 2,
    "abdm": 3,
    "abdm_hpr": 3,
    "hospital_roster": 4,
    "hospital_site": 4,
    "public_website": 4,
    "manual": 5,
    "google_places": 6,
    "openstreetmap": 7,
    "review_llm": 8,
    "starter_sample": 8,
    "unknown": 9,
}


def get_source_rank(source: str | None) -> int:
    return SOURCE_PRIORITY.get((source or "unknown").lower(), 9)


def _pick_higher_status(a: VerificationStatusType, b: VerificationStatusType) -> VerificationStatusType:
    order = {
        "NMC_VERIFIED": 1,
        "SELF_CLAIMED": 2,
        "HOSPITAL_LISTED": 3,
        "GOOGLE_ONLY": 4,
        "UNVERIFIED": 5,
    }
    return a if order[a] <= order[b] else b


def merge_doctor_group(group: list[RawDoctor]) -> tuple[RawDoctor, list[str]]:
    """
    Merge a duplicate group of RawDoctor records field-by-field using Section 2 priority.
    Returns (merged_doctor, merged_from_ids).
    """
    ordered = sorted(group, key=lambda d: (get_source_rank(d.source), -d.confidence))
    winner = ordered[0].model_copy(deep=True)
    merged_from_ids: list[str] = [d.temp_id for d in ordered[1:] if d.temp_id]

    evidence_log: list[FieldEvidenceItem] = list(winner.evidence)
    seen_ev = {(e.field, e.value, e.source) for e in evidence_log}

    def _add_ev(field: str, val: Any, src: str, src_url: str | None, conf: float) -> None:
        sval = json.dumps(val) if isinstance(val, (list, dict)) else str(val)
        key = (field, sval, src)
        if sval and key not in seen_ev:
            seen_ev.add(key)
            evidence_log.append(
                FieldEvidenceItem(
                    field=field,
                    value=sval,
                    source=src,
                    source_url=src_url,
                    confidence=conf,
                )
            )

    # Scalar fields subject to Section 2 priority
    scalar_fields = (
        "full_name", "locality", "address", "lat", "lng", "phone", "email",
        "website_url", "booking_url", "google_maps_url", "google_place_id",
        "osm_id", "nmc_reg_no", "council_name", "abdm_hpr_id", "years_experience",
        "consultation_fee", "bio", "hospital_name", "hospital_address", "hospital_website",
    )

    for candidate in ordered[1:]:
        winner.verification_status = _pick_higher_status(
            winner.verification_status, candidate.verification_status
        )
        for fld in scalar_fields:
            cand_val = getattr(candidate, fld)
            if cand_val in (None, "", []):
                continue
            win_val = getattr(winner, fld)
            if win_val in (None, "", []):
                setattr(winner, fld, cand_val)
                _add_ev(fld, cand_val, candidate.source, candidate.source_url, candidate.confidence)
            elif str(win_val) != str(cand_val):
                # Record overwritten/losing value in FieldEvidence for audit
                _add_ev(fld, cand_val, candidate.source, candidate.source_url, candidate.confidence)

        # Specialty & qualifications special rules (Section 2)
        if candidate.primary_specialty and not winner.primary_specialty:
            winner.primary_specialty = candidate.primary_specialty
            winner.specialty_confidence = candidate.specialty_confidence
        elif candidate.primary_specialty and candidate.primary_specialty != winner.primary_specialty:
            _add_ev("primarySpecialty", candidate.primary_specialty, candidate.source, candidate.source_url, candidate.confidence)

        # Qualifications only accepted from priority 1..5
        if get_source_rank(candidate.source) <= 5 and candidate.qualifications:
            merged_q = list(dict.fromkeys(winner.qualifications + candidate.qualifications))
            winner.qualifications = merged_q

        if candidate.sub_specialties:
            winner.sub_specialties = list(dict.fromkeys(winner.sub_specialties + candidate.sub_specialties))
        if candidate.languages:
            winner.languages = list(dict.fromkeys(winner.languages + candidate.languages))

        if candidate.rating > winner.rating:
            winner.rating = candidate.rating
        if candidate.review_count > winner.review_count:
            winner.review_count = candidate.review_count
        if candidate.is_open_now:
            winner.is_open_now = True
        if not winner.opening_hours and candidate.opening_hours:
            winner.opening_hours = candidate.opening_hours
        if candidate.telehealth_available:
            winner.telehealth_available = True
        if not candidate.is_sample_data:
            winner.is_sample_data = False

        # Union reviews, images, opd_slots, evidence
        seen_revs = {r.text for r in winner.reviews}
        for r in candidate.reviews:
            if r.text not in seen_revs:
                winner.reviews.append(r)
                seen_revs.add(r.text)

        seen_imgs = {i.url for i in winner.images}
        for i in candidate.images:
            if i.url not in seen_imgs:
                winner.images.append(i)
                seen_imgs.add(i.url)

        winner.opd_slots.extend(candidate.opd_slots)
        for ev in candidate.evidence:
            _add_ev(ev.field, ev.value, ev.source, ev.source_url, ev.confidence)

    winner.evidence = evidence_log
    return winner, merged_from_ids
