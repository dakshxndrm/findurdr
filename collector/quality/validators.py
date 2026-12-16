"""Data quality validators per Section 8.2."""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field
import re

from collector.config import get_city_config
from collector.models import RawDoctor
from collector.resolve.dedupe import haversine_meters
from collector.resolve.normalize import is_business_only_name, normalize_phone_e164


KNOWN_DEGREE_TOKENS = {
    "MBBS", "MD", "MS", "DM", "MCH", "DNB", "BDS", "MDS", "BAMS", "BHMS", "BUMS",
    "BPT", "MPT", "DCH", "DGO", "DLO", "DOMS", "DO", "DVD", "DDVL", "DTCD",
    "FRCS", "MRCP", "FACS", "PHD", "FMAS", "FIAGES", "D.ORTHO", "DORTHO",
}


@dataclass
class ValidationOutcome:
    accepted: list[RawDoctor] = field(default_factory=list)
    rejected_count: int = 0
    flags: list[tuple[str, str, str]] = field(default_factory=list)  # (doc_name, reason, note)


def _is_known_qualification(qual: str) -> bool:
    tokens = re.findall(r"[A-Za-z.]+", qual.upper())
    return any(tok in KNOWN_DEGREE_TOKENS for tok in tokens)


def validate_doctors(doctors: list[RawDoctor], city: str) -> ValidationOutcome:
    """Apply Section 8.2 validation rules across a batch of RawDoctor records."""
    outcome = ValidationOutcome()
    cfg = get_city_config(city)
    phone_counts = Counter(d.phone for d in doctors if d.phone)

    for raw in doctors:
        doc = raw.model_copy(deep=True)
        if not doc.full_name.strip() or not doc.city.strip():
            outcome.rejected_count += 1
            continue

        if is_business_only_name(doc.full_name):
            outcome.flags.append((doc.full_name, "needs_doctor_name", "Listing appears to be a facility/clinic name without a doctor name"))

        # Validate & clean phone
        if doc.phone:
            cleaned_phone = normalize_phone_e164(doc.phone)
            if not cleaned_phone:
                doc.phone = None
            else:
                doc.phone = cleaned_phone
                if phone_counts[cleaned_phone] > 5:
                    outcome.flags.append((doc.full_name, "shared_switchboard_phone", f"Phone {cleaned_phone} shared by {phone_counts[cleaned_phone]} records"))

        # Validate geo distance from city center (25 km radius threshold)
        if doc.lat is not None and doc.lng is not None and cfg.center != (0.0, 0.0):
            dist = haversine_meters(doc.lat, doc.lng, cfg.center[0], cfg.center[1])
            if dist is not None and dist > 25000.0:
                outcome.flags.append((doc.full_name, "out_of_city_bounds", f"Coordinates {dist/1000:.1f} km from {cfg.display_name} center"))

        # Validate qualifications
        unknown_quals = [q for q in doc.qualifications if not _is_known_qualification(q)]
        if unknown_quals:
            outcome.flags.append((doc.full_name, "unknown_qualification", f"Unrecognized degrees: {', '.join(unknown_quals)}"))

        # Drop invalid OPD slots where end <= start
        doc.opd_slots = [s for s in doc.opd_slots if s.end_min > s.start_min]

        outcome.accepted.append(doc)

    return outcome
