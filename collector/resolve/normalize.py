"""Normalization helpers for doctor names (incl. Devanagari), E.164 phones, and localities."""

from __future__ import annotations

import re
import unicodedata

import phonenumbers

from collector.config import get_city_config


_DEVANAGARI_MAP = {
    "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo",
    "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "क": "k", "ख": "kh",
    "ग": "g", "घ": "gh", "च": "ch", "छ": "chh", "ज": "j", "झ": "jh",
    "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n", "त": "t",
    "थ": "th", "द": "d", "ध": "dh", "न": "n", "प": "p", "फ": "ph",
    "ब": "b", "भ": "bh", "म": "m", "य": "y", "र": "r", "ल": "l",
    "व": "v", "श": "sh", "ष": "sh", "स": "s", "ह": "h",
    "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "े": "e",
    "ै": "ai", "ो": "o", "ौ": "au", "ं": "n", "ँ": "n", "्": "", "ॉ": "o",
}

TITLE_AND_DEGREE_RE = re.compile(
    r"\b(dr|prof|mr|mrs|ms|shri|smt|mbbs|md|ms|dm|mch|dnb|bds|mds|bams|bhms|bums|bpt|mpt|dch|dgo|dlo|doms|dvd|ddvl|frcs|mrcp|facs|phd|d\.?ortho|ortho|orthopaedics|orthopedics)\b\.?",
    re.IGNORECASE,
)

BUSINESS_ONLY_KEYWORDS = (
    "hospital", "clinic", "nursing home", "medical centre", "medical center",
    "diagnostics", "diagnostic", "polyclinic", "dispensary", "care centre",
    "centre", "center", "institute", "foundation", "dental care", "eye care",
    "healthcare", "pharmacy", "health care", "health centre", "multispeciality",
)


_DEVANAGARI_CONSONANTS = set("कखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसह")
_DEVANAGARI_MATRAS_OR_HALANT = set("ािीुूेैोौ्ंँॉ")


def transliterate_devanagari(text: str) -> str:
    if not any("\u0900" <= ch <= "\u097F" for ch in text):
        return text
    cleaned = re.sub(r"डॉ\.?", "dr ", text)
    out: list[str] = []
    n = len(cleaned)
    for i, ch in enumerate(cleaned):
        if ch in _DEVANAGARI_MAP:
            out.append(_DEVANAGARI_MAP[ch])
            # Add inherent 'a' after Devanagari consonant unless followed by matra/halant or end of word
            if ch in _DEVANAGARI_CONSONANTS and i + 1 < n:
                nxt = cleaned[i + 1]
                if nxt in _DEVANAGARI_CONSONANTS:
                    out.append("a")
        else:
            out.append(ch)
    return "".join(out)


def normalize_name(name: str) -> str:
    """Lowercase, transliterate Devanagari, strip honorifics & degrees, and collapse punctuation."""
    s = transliterate_devanagari(name)
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode("ascii")
    s = s.lower()
    # Expand initials like "r.k." -> "r k" before stripping punctuation
    s = re.sub(r"\.", " ", s)
    s = TITLE_AND_DEGREE_RE.sub(" ", s)
    s = re.sub(r"[^a-z0-9\s]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def normalize_phone_e164(phone: str | None, region: str = "IN") -> str | None:
    if not phone or not phone.strip():
        return None
    cleaned = phone.strip()
    try:
        parsed = phonenumbers.parse(cleaned, region)
        if phonenumbers.is_valid_number(parsed) or phonenumbers.is_possible_number(parsed):
            return phonenumbers.format_number(parsed, phonenumbers.PhoneNumberFormat.E164)
    except Exception:
        pass
    digits = re.sub(r"\D", "", cleaned)
    if len(digits) == 10 and digits[0] in "6789":
        return f"+91{digits}"
    if len(digits) == 11 and digits.startswith("0"):
        return f"+91{digits[1:]}"
    return None


def normalize_address(address: str | None, city: str) -> str | None:
    if not address or not address.strip():
        return None
    s = re.sub(r"\s+", " ", address.strip())
    if city.split(",")[0].strip().lower() not in s.lower():
        return f"{s}, {city.split(',')[0].strip()}"
    return s


def infer_locality(address: str | None, city: str) -> str | None:
    if not address:
        return None
    cfg = get_city_config(city)
    low = address.lower()
    for loc in cfg.localities:
        if loc.lower() in low:
            return loc
    return None


def is_business_only_name(name: str) -> bool:
    """Detect listings named after a clinic/hospital without a person's name."""
    low = name.strip().lower()
    if re.search(r"\bdr\.?\s+[a-z]", low):
        return False
    return any(kw in low for kw in BUSINESS_ONLY_KEYWORDS)
